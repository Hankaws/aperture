#!/usr/bin/env node
/**
 *   aperture-agent-check check [--base origin/main] [--json] [--no-tests] …
 *   aperture-agent-check hook --adapter claude|cursor|codex|copilot …
 */
import { run } from "./command.ts";
import { pendingComment } from "./main.ts";

process.exitCode = run(process.argv.slice(2), process.env);
// The pull request comment, when asked for, is still in flight: Node waits for it before the step
// ends. It reports its own outcome and never throws.
void pendingComment;
