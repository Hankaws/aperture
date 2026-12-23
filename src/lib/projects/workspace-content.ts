import { openFiles } from "../security/at-rest.ts";
import { withoutSecrets } from "../workspace/sync.ts";

/** A failed decryption is not an empty workspace. Never adopt it as one. */
export function readSavedFiles(name: string, stored: unknown): Record<string, string> {
  const files = openFiles(stored);
  if (!name || !files || Object.values(files).some((value) => typeof value !== "string")) {
    throw new Error("The saved project could not be read. Keep the local copy.");
  }
  return withoutSecrets(files);
}
