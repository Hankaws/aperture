#!/usr/bin/env node
/**
 *   aperture-agent-check [--base origin/main] [--no-tests] [--test-script test]
 *                        [--timeout-minutes 10] [--fail-on red|never] [--cwd .]
 *                        [--mode maintainer]
 */
import * as run from "./main.ts";

void run.main(process.argv.slice(2), process.env).then((code) => {
  process.exitCode = code;
  // The pull request comment, when asked for, is still in flight: Node waits for it
  // before the step ends. It reports its own outcome and never throws.
  return run.pendingComment;
});
