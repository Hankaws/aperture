/** Offline read-only extension manifest: IDs and digests, never test text. */
import { extensionManifest } from "../src/lib/bench/agent/extension/manifest.ts";
process.stdout.write(JSON.stringify(extensionManifest(), null, 2) + "\n");
