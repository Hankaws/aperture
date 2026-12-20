import { createFileRoute } from "@tanstack/react-router";

/** Issues a short-lived approval only after the person clicks the sandbox approval card. */
export const Route = createFileRoute("/api/sandbox-approval")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { assertSameSiteRequest } = await import("@/lib/auth/isolation.server");
        try {
          assertSameSiteRequest();
        } catch {
          return new Response("Forbidden", { status: 403 });
        }

        const { agentCaller } = await import("@/lib/agent/public-demo.server");
        const caller = await agentCaller(request);
        if (!caller || caller.signedOut) return Response.json({ error: "Sign in to approve sandbox access." }, { status: 401 });

        const raw = await request.text();
        if (raw.length > 4_000_000) return Response.json({ error: "Request is too large." }, { status: 413 });
        let body: unknown;
        try {
          body = JSON.parse(raw) as unknown;
        } catch {
          return Response.json({ error: "Invalid request." }, { status: 400 });
        }
        if (!body || typeof body !== "object") return Response.json({ error: "Invalid request." }, { status: 400 });
        const input = body as { script?: unknown; workspaceHash?: unknown };
        if (typeof input.script !== "string" || input.script.length > 100 || !/^[a-f0-9]{64}$/.test(String(input.workspaceHash ?? ""))) {
          return Response.json({ error: "Invalid approval scope." }, { status: 400 });
        }

        const { getSql } = await import("@/lib/db");
        const { issueSandboxApproval } = await import("@/lib/sandbox/approval.server");
        const sql = await getSql();
        // The hash is only a binding supplied by the UI; execution recomputes it from the live snapshot.
        const { sandboxAsk } = await import("@/lib/sandbox/policy");
        const files = (body as { files?: unknown }).files;
        if (!files || typeof files !== "object" || Array.isArray(files)) {
          return Response.json({ error: "Workspace snapshot is missing." }, { status: 400 });
        }
        const snapshot = files as Record<string, string>;
        if (Object.keys(snapshot).length > 5000 || Object.values(snapshot).some((value) => typeof value !== "string")) {
          return Response.json({ error: "Workspace snapshot is invalid." }, { status: 400 });
        }
        const { workspaceFingerprint } = await import("@/lib/sandbox/approval");
        if ((await workspaceFingerprint(snapshot)) !== input.workspaceHash) {
          return Response.json({ error: "Workspace changed. Review the approval card again." }, { status: 409 });
        }
        if (!sandboxAsk(snapshot, input.script)) {
          return Response.json({ error: "This script no longer needs external-network approval." }, { status: 409 });
        }
        const result = await issueSandboxApproval(sql, caller.userId, snapshot, input.script);
        if ("error" in result) return Response.json(result, { status: 400 });
        return Response.json(result, { headers: { "cache-control": "no-store" } });
      },
    },
  },
});
