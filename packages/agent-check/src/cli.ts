#!/usr/bin/env node
/**
 *   aperture-agent-check check [--base origin/main] [--json] [--no-tests] …
 *   aperture-agent-check hook --adapter claude|cursor|codex|copilot …
 *
 * The bundle is CommonJS, so this file cannot use top-level await. The run
 * (and the pull request comment, when one is posted) is a promise Node keeps
 * the process for until it settles.
 */
import { run } from "./command.ts";
import * as checkModule from "./main.ts";

void run(process.argv.slice(2), process.env).then((code) => {
  process.exitCode = code;
  // The pull request comment, when asked for, is still in flight: wait for it before the step
  // ends. It reports its own outcome and never throws.
  return checkModule.pendingComment;
});
