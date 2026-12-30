import { useCallback, useRef, useState } from "react";
import type { AgentImage } from "@/lib/agent/images";
import {
  FILE_LIMITS,
  fileName,
  isPicture,
  isTextFile,
  keptBack,
  type ChatFile,
} from "@/lib/bot/attachments";
import { useAttachedImages } from "@/components/ide/use-attached-images";

/** What goes with a message: pictures (`agent/images.ts`) and text files (`attachments.ts`). */
export type Attached = { images: AgentImage[]; files: ChatFile[] };
export const NOTHING_ATTACHED: Attached = { images: [], files: [] };

/** The names a message keeps of what came with it, pictures first. */
export const attachedNames = (a: Attached) => [
  ...a.images.map((i) => i.name),
  ...a.files.map((f) => f.name),
];

/**
 * What waits to go with the next message in a chat: pictures, resized in the
 * browser, and text files, read in it. Each picked, pasted or dropped file
 * goes where it belongs, or `error` says why not.
 */
export function useAttachments() {
  const pictures = useAttachedImages();
  const [files, setFiles] = useState<ChatFile[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [reading, setReading] = useState(false);
  const pending = useRef<Promise<void> | null>(null);
  const latest = useRef<ChatFile[]>([]);

  function replaceFiles(next: ChatFile[]) {
    latest.current = next;
    setFiles(next);
  }

  async function readFiles(list: File[]) {
    const added: ChatFile[] = [];
    for (const file of list) {
      if (!isTextFile(file.name, file.type)) {
        setError(`${fileName(file.name)} isn't a picture or a text file.`);
        continue;
      }
      const kept = keptBack(file.name);
      if (kept) {
        setError(kept);
        continue;
      }
      if (latest.current.length + added.length >= FILE_LIMITS.files) {
        setError(`Attach at most ${FILE_LIMITS.files} files to a message.`);
        break;
      }
      const text = await file.text().catch(() => null);
      if (text === null) {
        setError(`${fileName(file.name)} could not be read.`);
        continue;
      }
      if (text.length > FILE_LIMITS.chars) {
        setError(`${fileName(file.name)} is too long. Attach a shorter file.`);
        continue;
      }
      added.push({ name: fileName(file.name), text });
    }
    // A file may have been removed while another was being read.
    const next = [...latest.current, ...added];
    if (next.reduce((n, f) => n + f.text.length, 0) > FILE_LIMITS.total)
      setError("Those files are too long together. Attach fewer.");
    else replaceFiles(next);
  }

  // Text files keep their selection order without waiting for photo resizing.
  async function queueFiles(list: File[]) {
    if (!list.length) return;
    setReading(true);
    const task = (pending.current ?? Promise.resolve())
      .then(() => readFiles(list))
      .catch(() => setError("Could not read the selected files."));
    pending.current = task;
    await task;
    if (pending.current === task) {
      pending.current = null;
      setReading(false);
    }
  }

  async function attach(list: File[]) {
    setError(null);
    await Promise.all([
      pictures.add(list.filter((file) => isPicture(file.type))),
      queueFiles(list.filter((file) => !isPicture(file.type))),
    ]);
  }

  const { clear: clearPictures } = pictures;
  /** What is attached, handed over and cleared from the box: the message is being sent. */
  const take = useCallback((): Attached => {
    const taken = { images: pictures.images, files };
    clearPictures();
    replaceFiles([]);
    setError(null);
    return taken;
  }, [pictures.images, files, clearPictures]);

  return {
    images: pictures.images,
    files,
    busy: pictures.busy || reading,
    preparingImages: pictures.busy,
    cancelImages: pictures.cancelPending,
    any: pictures.images.length > 0 || files.length > 0,
    error,
    attach,
    take,
    removeImage: pictures.remove,
    removeFile: (index: number) => replaceFiles(latest.current.filter((_, i) => i !== index)),
    /** Says why something could not be added, where the box shows its other errors. */
    fail: (message: string) => setError(message),
  };
}

export type Attachments = ReturnType<typeof useAttachments>;
