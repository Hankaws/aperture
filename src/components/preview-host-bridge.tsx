/**
 * Mount once in `__root.tsx` so the Grok preview chrome can drive navigation
 * (and later receive registered routes). Noops when the app is not embedded.
 *
 * The installer and its zod parsers load only when this page is actually
 * framed, so top-level landing pages do not download them.
 */

import { useEffect } from "react";
import { useRouter } from "@tanstack/react-router";
import { resolveCurrentEmbedderOrigin } from "@/lib/preview-embedder-origin";

export function PreviewHostBridge() {
  const router = useRouter();

  useEffect(() => {
    if (resolveCurrentEmbedderOrigin() === null) return;

    let cancelled = false;
    let dispose = () => {};
    void import("@/lib/preview-host-bridge").then((m) => {
      if (cancelled) return;
      dispose = m.installPreviewHostBridge({
        navigate: (path) => {
          router.history.push(path);
        },
        getRoutePaths: () => m.collectRoutePathsFromTree(router.routeTree),
      });
    });

    return () => {
      cancelled = true;
      dispose();
    };
  }, [router]);

  return null;
}
