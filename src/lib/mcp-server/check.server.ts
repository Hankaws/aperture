/**
 * `check_change` on the server: the editor's checks with the TypeScript
 * compiler in this process. Nothing the caller sent is executed, stored or
 * logged.
 *
 * The compiler's library files are bundled with the server (`ts-libs.server`).
 */
import type ts from "typescript";
import { stretch } from "@/lib/security/time-limit";
import type { CheckRow } from "@/lib/workspace/checks";
import { staticChangeChecks } from "@/lib/workspace/static-checks";
import { askTs } from "@/lib/workspace/ts-parse";
import { compilerOptions, type TscCache } from "@/lib/workspace/tsc-core";
import { serverLibs, serverLibTexts } from "@/lib/workspace/ts-libs.server";
import { serverTs } from "@/lib/workspace/typescript.server";
import type { CheckInput } from "./protocol";

/** Parsed library files only, so each is the same size whoever calls. */
const caches = new WeakMap<typeof ts, TscCache>();

/** How long one check may take: its files are the caller's, and the largest allowed take half of this. */
const CHECK_MS = 30_000;

/**
 * The compiler holds the process while it runs, and the rate limit is per
 * account, so many accounts at once could queue checks without end. Past this
 * many in flight on one instance, a caller is told to come back.
 */
const MAX_IN_FLIGHT = 2;
let inFlight = 0;

export async function checkChange(input: CheckInput): Promise<CheckRow[]> {
  if (inFlight >= MAX_IN_FLIGHT) {
    throw new Error("Aperture is busy checking other changes. Try again in a few seconds.");
  }
  inFlight += 1;
  try {
    return await runChecks(input);
  } finally {
    inFlight -= 1;
  }
}

async function runChecks(input: CheckInput): Promise<CheckRow[]> {
  const tsc = await serverTs();
  const limited = <T>(run: () => T): T => {
    const done = askTs(tsc, stretch(CHECK_MS), run);
    if (done) return done.value;
    // The compiler may have been halfway through one of the library files it keeps there.
    caches.delete(tsc);
    throw new Error(
      "This change takes too long to check here. Agent Check reads any size in the repository's own CI.",
    );
  };
  for (const files of [{ ...input.files, ...input.changes }, input.files])
    await serverLibs(
      tsc,
      limited(() => compilerOptions(tsc, files)),
    );
  const cache = caches.get(tsc) ?? new Map();
  caches.set(tsc, cache);
  return limited(() =>
    staticChangeChecks({
      tsc,
      readLib: (name) => serverLibTexts.get(name),
      cache,
      before: input.files,
      changes: input.changes,
      tests: {
        state: "unsupported",
        reason:
          "this server does not run code. Run the project's tests before you apply the change.",
      },
      description: input.summary || "Change from an agent",
    }),
  );
}
