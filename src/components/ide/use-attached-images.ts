import { useRef, useState } from "react";
import { toast } from "sonner";
import { toAgentImage } from "@/lib/agent/image-resize";
import { MAX_IMAGES, MAX_IMAGES_CHARS, type AgentImage } from "@/lib/agent/images";

/**
 * The images attached to the next message in the agent panel: pasted,
 * dropped or picked, each made small enough to send (`image-resize.ts`).
 * Past MAX_IMAGES, or the turn's size, the rest are left out with a note.
 */
export function useAttachedImages() {
  const [images, setImages] = useState<AgentImage[]>([]);
  const [busy, setBusy] = useState(false);

  // All pick, paste and drop events share one queue. A removal updates the
  // working list immediately, even while the next photo is being resized.
  const latest = useRef<AgentImage[]>([]);
  const pending = useRef<{ task: Promise<void>; controller: AbortController } | null>(null);

  function replace(next: AgentImage[]) {
    latest.current = next;
    setImages(next);
  }

  function cancelPending() {
    pending.current?.controller.abort();
    pending.current = null;
    setBusy(false);
  }

  async function prepare(files: File[], signal: AbortSignal) {
    for (const file of files) {
      if (signal.aborted) return;
      if (latest.current.length >= MAX_IMAGES) {
        toast.error(`Attach at most ${MAX_IMAGES} images to a message.`);
        break;
      }
      const name = file.name || "screenshot.png";
      const image = await toAgentImage(file, name, signal);
      if (signal.aborted) return;
      if ("error" in image) {
        toast.error(image.error);
        continue;
      }
      const total = latest.current.reduce((n, item) => n + item.data.length, 0);
      if (total + image.data.length > MAX_IMAGES_CHARS) {
        toast.error("Those images are too large together. Attach fewer.");
        break;
      }
      replace([...latest.current, image]);
    }
  }

  async function add(files: File[]) {
    if (files.length === 0) return;
    setBusy(true);
    const controller = pending.current?.controller ?? new AbortController();
    const task = (pending.current?.task ?? Promise.resolve())
      .then(() => prepare(files, controller.signal))
      .catch(() => {
        if (controller.signal.aborted) return;
        toast.error("Could not prepare the image. Try another file.");
      });
    pending.current = { task, controller };
    await task;
    if (pending.current?.task === task) {
      pending.current = null;
      setBusy(false);
    }
  }

  return {
    images,
    busy,
    add,
    remove: (index: number) => replace(latest.current.filter((_, i) => i !== index)),
    cancelPending,
    clear: () => {
      cancelPending();
      replace([]);
    },
  };
}
