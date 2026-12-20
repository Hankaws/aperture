import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { overLimit } from "@/lib/security/rate-limit";
import { modelTestInput } from "@/lib/security/inputs";
import { TEST_MESSAGES, TEST_TIMEOUT_MS, testError, type ModelTest } from "./model-test";
import { asideFrom, watchCert } from "@/lib/security/cert-left.server";
import { openaiCompatBase } from "@/lib/agent/complete.server";

/**
 * Tests one saved key, or the custom endpoint: resolved exactly as a chat or
 * a run resolves it (so an unreadable key says so), then one tiny request.
 * It spends the person's own key on a few tokens, and is rate-limited as a
 * chat turn is.
 */
export const testModel = createServerFn({ method: "POST" })
  .validator(modelTestInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }): Promise<ModelTest> => {
    const busy = await overLimit("botChat", context.userId);
    if (busy) return { ok: false, error: busy };
    const { resolveModel } = await import("./api");
    const resolved = await resolveModel(context.userId, data.source, { replay: false });
    if (!resolved.ok) return { ok: false, error: resolved.error };
    const { complete } = await import("@/lib/agent/complete.server");
    const started = Date.now();
    const base =
      resolved.base ||
      (resolved.provider === "custom" || resolved.provider === "replay"
        ? ""
        : openaiCompatBase(resolved.provider));
    const cert = watchCert(base || undefined);
    try {
      await complete(
        {
          provider: resolved.provider,
          apiKey: resolved.apiKey,
          base: resolved.base,
          model: resolved.model,
        },
        TEST_MESSAGES,
        false,
        AbortSignal.timeout(TEST_TIMEOUT_MS),
        [],
      );
      const ms = Date.now() - started;
      const note = await asideFrom(ms, cert, 8_000);
      return note ? { ok: true, ms, note } : { ok: true, ms };
    } catch (error) {
      return { ok: false, error: testError(error) };
    }
  });
