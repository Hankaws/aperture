import { createFileRoute } from "@tanstack/react-router";
import { checkCooldown, COOLDOWN_MS } from "@/lib/sandbox/check-cooldown";

/**
 * GET performs one real run through the agent's sandbox path, for checking a deployment's
 * wiring: sign-in, file upload, the package-registry allowlist and the
 * command runner. GET is hidden (404) unless the deployment sets
 * `APERTURE_SANDBOX_CHECK=1`. A real check starts a billed sandbox, so one
 * runs at most every ten minutes across every server copy; calls in between get
 * the last answer, with `cached: true`, or 429 on a copy that did not run it.
 *
 * The project installs one small package (the registry must be reachable) and
 * then tries a host outside the allowlist (which must be blocked), so a pass
 * means both halves of the network policy hold.
 */
const CHECK_FILES: Record<string, string> = {
  "package.json": JSON.stringify(
    {
      name: "aperture-sandbox-check",
      private: true,
      type: "module",
      scripts: { test: "node check.js" },
      dependencies: { "is-number": "7.0.0" },
    },
    null,
    2,
  ),
  "check.js": [
    'import isNumber from "is-number";',
    'console.log("node", process.version);',
    'console.log("package from the registry:", isNumber(5) ? "ok" : "broken");',
    "try {",
    '  await fetch("https://example.com", { signal: AbortSignal.timeout(5000) });',
    '  console.log("host outside the allowlist: REACHABLE");',
    "  process.exit(1);",
    "} catch {",
    '  console.log("host outside the allowlist: blocked");',
    "}",
    'console.log("sandbox ok");',
    "",
  ].join("\n"),
};

// One real check every ten minutes across every server copy, not per copy.
const throttled = checkCooldown(Date.now, async () => {
  const { withinLimit } = await import("@/lib/security/rate-limit");
  return withinLimit("sandbox-check", 1, COOLDOWN_MS);
});

export const Route = createFileRoute("/api/sandbox-check")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const headers = { "cache-control": "no-store" };
        const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
        const { assertSameSiteRequest } = await import("@/lib/auth/isolation.server");
        try {
          assertSameSiteRequest();
        } catch {
          return reply({ error: "Forbidden" }, 403);
        }
        const { agentCaller } = await import("@/lib/agent/public-demo.server");
        const caller = await agentCaller(request);
        if (!caller || caller.signedOut)
          return reply({ error: "Sign in to approve sandbox access." }, 401);
        const { overLimit } = await import("@/lib/security/rate-limit");
        const busy = await overLimit("checks", caller.userId);
        if (busy) return reply({ error: busy }, 429);
        const limit = 4_000_000;
        if (Number(request.headers.get("content-length")) > limit)
          return reply({ error: "Request is too large." }, 413);
        const raw = await request.text();
        if (new TextEncoder().encode(raw).byteLength > limit)
          return reply({ error: "Request is too large." }, 413);
        let data: unknown;
        try {
          data = JSON.parse(raw);
        } catch {
          return reply({ error: "Invalid request." }, 400);
        }
        const { validateApprovalRequest } = await import("@/lib/sandbox/approval");
        const scope = await validateApprovalRequest(data);
        if (!scope)
          return reply(
            { error: "The script, hosts or workspace changed. Review the approval card again." },
            409,
          );
        const { getSql } = await import("@/lib/db");
        const { issueSandboxApproval } = await import("@/lib/sandbox/approval.server");
        const result = await issueSandboxApproval(await getSql(), {
          userId: caller.userId,
          projectId: scope.card.projectId,
          files: scope.files,
          script: scope.card.script,
        });
        return reply(result, "error" in result ? 403 : 200);
      },
      GET: async () => {
        const { env } = await import("@/lib/env.server");
        if (env("APERTURE_SANDBOX_CHECK") !== "1")
          return new Response("Not found", { status: 404 });

        const { sandboxMode, VercelSandboxRunner } = await import("@/lib/sandbox/vercel.server");
        const mode = sandboxMode();
        const headers = { "cache-control": "no-store" };
        if (!mode) {
          return Response.json(
            { ok: false, mode: null, error: "No sandbox is configured." },
            { status: 503, headers },
          );
        }

        const { status, body, cached } = await throttled(async () => {
          const { planRun, sandboxEnv, clampTimeout } = await import("@/lib/sandbox/policy");
          const plan = planRun(CHECK_FILES, "test");
          if (!plan.ok)
            return { status: 500, body: { ok: false, mode: mode.kind, error: plan.error } };

          const outcome = await new VercelSandboxRunner().run({
            files: CHECK_FILES,
            steps: plan.steps,
            env: sandboxEnv(),
            timeoutMs: clampTimeout(120_000),
          });
          const passed = outcome.ok && outcome.passed;
          return { status: passed ? 200 : 502, body: { ok: passed, mode: mode.kind, outcome } };
        });
        return Response.json({ ...body, cached }, { status, headers });
      },
    },
  },
});
