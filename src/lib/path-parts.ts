/** The folder part of a slash-separated path: "a/b/c.ts" → "a/b", and "c.ts" or "/c.ts" → "". */
export function dirname(path: string): string {
  const i = path.lastIndexOf("/");
  return i <= 0 ? "" : path.slice(0, i);
}

/** The path without the slashes at its end: "a/b//" → "a/b". */
export function withoutEndSlash(path: string): string {
  let end = path.length;
  while (end > 0 && path[end - 1] === "/") end -= 1;
  return path.slice(0, end);
}
