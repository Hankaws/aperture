#!/usr/bin/env node
/**
 *   aperture-agent-check [--base origin/main] [--no-tests] [--test-script test]
 *                        [--timeout-minutes 10] [--fail-on red|never] [--cwd .]
 *
 * The bundle is CommonJS, so this file cannot use top-level await. The run
 * (and the pull request comment, when one is posted) is a promise Node keeps
 * the process for until it settles.
 */
import * as run from "./main.ts";

void run.main(process.argv.slice(2), process.env).then((code) => {
  process.exitCode = code;
  // The comment, when asked for, is still in flight: wait for it before the step
  // ends. It reports its own outcome and never throws.
  return run.pendingComment;
});
