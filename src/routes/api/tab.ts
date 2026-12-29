import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/tab")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { assertSameSiteRequest } = await import("@/lib/auth/isolation.server");
        const { requireUserId, UnauthorizedError } = await import("@/lib/auth/verify.server");
        try {
          assertSameSiteRequest();
        } catch {
          return new Response("Forbidden", { status: 403 });
        }

        let userId: string;
        try {
          const header = request.headers.get("authorization");
          const bearer = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
          userId = await requireUserId(bearer);
        } catch (error) {
          if (
            error instanceof UnauthorizedError ||
            (error instanceof Error && error.message === "Unauthorized")
          ) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
          }
          throw error;
        }

        const { withinLimit } = await import("@/lib/security/agent-guard.server");
        if (!(await withinLimit(`tab:${userId}`, 20, 60_000))) {
          return Response.json({
            text: "",
            reason: "Tab is waiting. Twenty suggestions a minute.",
          });
        }

        const { readText } = await import("@/lib/security/read-capped");
        const raw = await readText(request, 20_000);
        if (raw === null) {
          return Response.json({ error: "Too large" }, { status: 413 });
        }
        let body: { path?: string; prefix?: string; suffix?: string; privacyMode?: unknown };
        try {
          body = JSON.parse(raw) as typeof body;
        } catch {
          return Response.json({ error: "Invalid request" }, { status: 400 });
        }

        const { PrivacyScope } = await import("@/lib/security/privacy-mode.server");
        const { PrivacyModePolicy } = await import("@/lib/security/privacy-mode");
        if (PrivacyModePolicy.isEnterprise(PrivacyScope.modeFor(body.privacyMode))) {
          return Response.json({ text: "", reason: PrivacyModePolicy.TAB_REFUSED });
        }
        const { safeRelPath } = await import("@/lib/security/redact");
        const path = typeof body.path === "string" ? safeRelPath(body.path) : null;
        const { tabContext } = await import("@/lib/agent/tab-context");
        const context = path ? tabContext(path, body.prefix, body.suffix) : null;
        if (!path || !context || context.prefix.length < 8) {
          return Response.json({ text: "" });
        }
        const { prefix, suffix } = context;

        const { completeTab } = await import("@/lib/agent/tab.server");
        const { tabCacheGet, tabCacheKey, tabCacheSet } = await import("@/lib/agent/tab-cache");
        const cacheKey = tabCacheKey(userId, path, prefix, suffix);
        const cached = tabCacheGet(cacheKey);
        if (cached !== null) {
          return Response.json({ text: cached });
        }

        const { resolveTabModel, recordTabUse } = await import("@/lib/billing/api");
        const resolved = await resolveTabModel(userId);
        if (!resolved.ok) {
          return Response.json({ text: "", reason: resolved.error });
        }
        // Replay has nothing recorded for ghost text (resolveTabModel already refuses it).
        if (resolved.provider === "replay") {
          return Response.json({ text: "", reason: "Tab is off on this deployment." });
        }

        try {
          const text = await completeTab(
            {
              provider: resolved.provider,
              apiKey: resolved.apiKey,
              base: resolved.base,
              model: resolved.model,
            },
            { path, prefix, suffix },
            request.signal,
          );
          tabCacheSet(cacheKey, text);
          if (text) await recordTabUse(userId, resolved.hosted);
          return Response.json({ text });
        } catch {
          return Response.json({ text: "", reason: "Tab did not answer." });
        }
      },
    },
  },
});
