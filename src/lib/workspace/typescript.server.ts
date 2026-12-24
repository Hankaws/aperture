/**
 * TypeScript for the server, which reads the files of many people with it. Loaded on the first
 * question, because the compiler is large. One that was stopped in the middle of a file and did not
 * get over it (`isSound`) makes way for a fresh copy.
 */
import { createRequire } from "node:module";
import type ts from "typescript";
import { isSound } from "./ts-parse.ts";

type Ts = typeof ts;

let current: Promise<Ts> | undefined;

export async function serverTs(): Promise<Ts> {
  current ??= import("typescript").then((mod) => mod.default ?? mod);
  const loaded = await current;
  if (isSound(loaded)) return loaded;
  const fresh = freshTs();
  if (fresh) current = Promise.resolve(fresh);
  return fresh ?? loaded;
}

function freshTs(): Ts | null {
  try {
    const require = createRequire(import.meta.url);
    const path = require.resolve("typescript");
    delete require.cache[path];
    return require(path) as Ts;
  } catch {
    // Not there as a file of its own: TypeScript then has no opinion until the server starts again.
    return null;
  }
}
