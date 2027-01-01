/**
 * Offline, read-only preview of the agent benchmark corpus identity.
 * The report contains hashes and IDs, never source or held-out test text.
 * Review an intentional corpus change before replacing the checked-in manifest.
 */
import { FIXTURES } from "../src/lib/bench/cases.ts";
import { corpusManifest } from "../src/lib/bench/agent/corpus.ts";
import { AGENT_TASKS } from "../src/lib/bench/agent/tasks.ts";

process.stdout.write(JSON.stringify(corpusManifest(AGENT_TASKS, FIXTURES), null, 2) + "\n");
