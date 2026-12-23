/**
 * Runs one test bundle from stdin and prints its result. The agent benchmark starts this
 * as its own process, with an empty environment and Node's permission model, because the
 * code was written by a model and `node:vm` is not a sandbox (see `grade.ts`).
 */
import { executeBundle } from "../../runner/node-exec.ts";

let code = "";
for await (const part of process.stdin.setEncoding("utf8")) code += part;
const done = await executeBundle(code, Number(process.argv[2]));
// The line's end says the result is whole. Code that left a timer behind would keep this
// process alive, so the parent stops it there.
process.stdout.write(`${JSON.stringify(done)}\n`);
