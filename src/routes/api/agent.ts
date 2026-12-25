import { createFileRoute } from "@tanstack/react-router";
import type { AgentStreamEvent } from "@/lib/agent/events";
import { turnDeadline } from "@/lib/agent/turn-budget";
import { failureLine } from "@/lib/billing/link-check";
import { certSoonNote, joinNotes, slowNote } from "@/lib/agent/turn-note";

export const Route = createFileRoute("/api/agent")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        // The whole request, setup included, ends before the function's time limit.
        const deadline = turnDeadline();
        const { assertSameSiteRequest } = await import("@/lib/auth/isolation.server");
        try {
          assertSameSiteRequest();
        } catch {
          return new Response("Forbidden", { status: 403 });
        }

        // Signed in, or signed out on a replay deployment (the public demo), where runs cost nothing.
        const { agentCaller } = await import("@/lib/agent/public-demo.server");
        const caller = await agentCaller(request);
        if (!caller) return Response.json({ error: "Unauthorized" }, { status: 401 });
        const { userId, signedOut } = caller;

        const { MAX_AGENT_BODY, sanitizeAgentInput } =
          await import("@/lib/security/agent-guard.server");
        const { overLimit } = await import("@/lib/security/rate-limit");
        const busy =
          (await overLimit("composer", userId)) ??
          (signedOut ? await overLimit("demo", "signed-out") : null);
        if (busy) return Response.json({ error: busy }, { status: 429 });

        const { readText } = await import("@/lib/security/read-capped");
        const raw = await readText(request, MAX_AGENT_BODY);
        if (raw === null) {
          return Response.json({ error: "Request is too large." }, { status: 413 });
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw) as unknown;
        } catch {
          return Response.json({ error: "Invalid request" }, { status: 400 });
        }
        // A request may carry only what changed since the saved copy: make it whole first.
        if (parsed && typeof parsed === "object" && "base" in parsed) {
          const { expandAgentFiles } = await import("@/lib/workspace/agent-base");
          const { RESEND_FILES } = await import("@/lib/agent/wire");
          const { getSql } = await import("@/lib/db");
          const sql = await getSql();
          const whole = await expandAgentFiles(
            (text, params) => sql.query(text, params),
            parsed as Record<string, unknown>,
            signedOut ? null : userId,
          );
          if (!whole.ok)
            return Response.json({ error: RESEND_FILES, resend: true }, { status: 409 });
          parsed = whole.raw;
        }
        const input = sanitizeAgentInput(parsed);
        if ("error" in input) {
          return Response.json({ error: input.error }, { status: 400 });
        }

        // External agents run on their own accounts: they are for people who signed in.
        if (signedOut && input.agentId) {
          return Response.json({ error: "Unauthorized" }, { status: 401 });
        }

        if (input.agentId) {
          const { loadProjectExecutionPolicy } =
            await import("@/lib/agent/execution-policy.server");
          const { allowsOpaqueAgent } = await import("@/lib/agent/execution-policy");
          const policy = await loadProjectExecutionPolicy(userId, input.projectId ?? null);
          if (!allowsOpaqueAgent(policy)) {
            return Response.json(
              {
                error:
                  "This project's execution policy restricts one or more capabilities required by external agents.",
              },
              { status: 403 },
            );
          }
          const { planFor } = await import("@/lib/billing/plan.server");
          const { acpAgentNames } = await import("@/lib/acp/kinds");
          if (!(await planFor(userId)).acp) {
            return Response.json(
              {
                error: `External agents (${acpAgentNames("or")}) are not on this plan.`,
              },
              { status: 403 },
            );
          }
        }

        const encoder = new TextEncoder();
        const { finishAfterHangUp } = await import("@/lib/jobs/keep-alive.server");
        const stream = finishAfterHangUp(async (controller) => {
          const started = Date.now();
          let certNote: string | null = null;
          let noteTurn = false;
          const send = (text: string) => {
            try {
              controller.enqueue(encoder.encode(text));
            } catch {
              // stream already closed
            }
          };
          // Nothing is said while a person decides, and a proxy may cut a line that is silent.
          const pulse = setInterval(() => send(": \n\n"), 15_000);
          const emit = (event: AgentStreamEvent) => {
            const next =
              event.type === "done" && noteTurn
                ? {
                    ...event,
                    aside: joinNotes(slowNote(Date.now() - started), certNote) ?? undefined,
                  }
                : event;
            send(`data: ${JSON.stringify(next)}\n\n`);
          };
          try {
            if (input.agentId) {
              const { runAcpSession } = await import("@/lib/acp/session.server");
              const result = await runAcpSession(input, {
                userId,
                emit,
                signal: request.signal,
                deadline,
                canAsk: true,
              });
              // A refusal before the session started (no key, no agent) has emitted nothing yet.
              if (!result.ok && !request.signal.aborted)
                emit({ type: "error", error: result.error });
            } else {
              const { resolveModel, recordAgentRun, canAffordRuns } =
                await import("@/lib/billing/api");
              const resolved = await resolveModel(userId, input.source);
              if (!resolved.ok) {
                emit({ type: "error", error: resolved.error });
                return;
              }
              noteTurn = true;
              const base =
                resolved.base ||
                (resolved.provider === "custom" || resolved.provider === "replay"
                  ? ""
                  : (await import("@/lib/agent/complete.server")).openaiCompatBase(
                      resolved.provider,
                    ));
              if (base.startsWith("https://")) {
                void import("@/lib/security/cert-left.server")
                  .then(({ cachedCertDays }) => cachedCertDays(base))
                  .then((days) => {
                    certNote = days === null ? null : certSoonNote(days);
                  })
                  .catch(() => undefined);
              }
              const { runComposerStreaming } = await import("@/lib/agent/fanout.server");
              const { bills } = await runComposerStreaming(
                input,
                {
                  provider: resolved.provider,
                  apiKey: resolved.apiKey,
                  base: resolved.base,
                  model: resolved.model,
                  hosted: resolved.hosted,
                  cents: resolved.cents,
                  // Without it the agent cannot run the project's checks: runs are per account.
                  userId,
                  deadline,
                },
                emit,
                request.signal,
                (n) => canAffordRuns(userId, resolved.source, n),
                async (source) => {
                  // A recorded run stays recorded, and a real one never gets a recorded helper.
                  const extra =
                    resolved.provider === "replay"
                      ? resolved
                      : await resolveModel(userId, source ?? resolved.source, { replay: false });
                  if (!extra.ok) throw new Error(extra.error);
                  return {
                    provider: extra.provider,
                    apiKey: extra.apiKey,
                    base: extra.base,
                    model: extra.model,
                    hosted: extra.hosted,
                    cents: extra.cents,
                  };
                },
              );
              if (!signedOut) {
                for (const bill of bills) {
                  await recordAgentRun(userId, bill.hosted, bill.cents);
                }
              }
            }
          } catch (error) {
            const aborted =
              request.signal.aborted ||
              (error instanceof Error &&
                (error.name === "AbortError" || error.message === "This operation was aborted"));
            if (aborted) return;
            const message = failureLine(error, "Agent failed");
            emit({ type: "error", error: message });
          } finally {
            clearInterval(pulse);
            try {
              controller.close();
            } catch {
              // already closed
            }
          }
        });

        return new Response(stream, {
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            ...(signedOut?.cookie ? { "Set-Cookie": signedOut.cookie } : {}),
          },
        });
      },
    },
  },
});
