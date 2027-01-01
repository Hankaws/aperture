import { createFileRoute } from "@tanstack/react-router";

/** Community retains approval review but never starts a metered server diagnostic. */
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
        const { readCapped } = await import("@/lib/security/read-capped");
        const raw = await readCapped(request, 4_000_000);
        if (raw === null) return reply({ error: "Request is too large." }, 413);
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
      GET: () =>
        new Response("Not found", {
          status: 404,
          headers: { "cache-control": "no-store" },
        }),
    },
  },
});
