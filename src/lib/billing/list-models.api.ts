import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import {
  modelListKind,
  modelsFrom,
  type ListedModel,
  type ModelListKind,
} from "@/lib/agent/free-models";
import { overLimit } from "@/lib/security/rate-limit";
import { listModelsInput } from "@/lib/security/inputs";

export type ModelList =
  { ok: true; kind: ModelListKind; models: ListedModel[] } | { ok: false; error: string };

/**
 * The models a custom endpoint offers, so Settings can show them instead of
 * asking for an id. OpenRouter is cut to the ones that cost nothing. A key,
 * if one was typed, is sent only to that endpoint and is not stored.
 */
export const listCustomModels = createServerFn({ method: "POST" })
  .validator(listModelsInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }): Promise<ModelList> => {
    const busy = await overLimit("models", context.userId);
    if (busy) return { ok: false, error: busy };
    const kind = modelListKind(data.base);
    if (!kind)
      return {
        ok: false,
        error: "Use http://127.0.0.1 for Ollama or LM Studio, or https for OpenRouter.",
      };
    const key = (data.key ?? "").trim();
    if (key && (key.length > 300 || /\s/.test(key)))
      return { ok: false, error: "That key does not look right." };
    const headers: Record<string, string> = { accept: "application/json" };
    if (key) headers.authorization = `Bearer ${key}`;
    try {
      const { customEndpointFetch } = await import("@/lib/agent/custom-endpoint.server");
      const pinned = await customEndpointFetch(data.base, "/models", {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(15_000),
      });
      try {
        if (!pinned.response.ok) {
          return {
            ok: false,
            error: `The endpoint answered ${pinned.response.status} for its model list.`,
          };
        }
        const body: unknown = await pinned.response.json();
        return { ok: true, kind, models: modelsFrom(body, kind) };
      } finally {
        await pinned.close();
      }
    } catch (error) {
      const message =
        error instanceof Error && error.message ? error.message : "Could not list models.";
      return { ok: false, error: message };
    }
  });
