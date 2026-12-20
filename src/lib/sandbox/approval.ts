/** Stable, cross-runtime fingerprint of the exact workspace snapshot approved by a person. */
export async function workspaceFingerprint(files: Record<string, string>): Promise<string> {
  const ordered = Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const bytes = new TextEncoder().encode(JSON.stringify(ordered));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
