import { fileURLToPath } from "node:url";
import { realpathSync } from "node:fs";
import { PortableDemoError, rejectDotenv } from "./portable-demo-config.mjs";
import {
  assertNodeEnvironment,
  clearNodePreviewPointer,
  NODE_OUTPUT_KEY,
  preflightNodeBuild,
  reportNodeError,
  validateNodeOutput,
} from "./portable-node-config.mjs";
import { packageArtifact } from "./portable-node-artifact.mjs";

let owned;
try {
  if (process.argv.length !== 2)
    throw new PortableDemoError("Invalid standalone build invocation.");
  const root = fileURLToPath(new URL("../", import.meta.url));
  const output = assertNodeEnvironment(process.env, NODE_OUTPUT_KEY);
  preflightNodeBuild(root);
  validateNodeOutput(root, output);
  owned = { root, output };
  const { createBuilder } = await import("../node_modules/vite/dist/node/index.js");
  const guard = {
    name: "aperture:portable-node-build-guard",
    enforce: "pre",
    config: {
      order: "pre",
      handler() {
        assertNodeEnvironment(process.env, NODE_OUTPUT_KEY);
        preflightNodeBuild(root);
      },
    },
    configResolved: {
      order: "pre",
      handler(config) {
        assertNodeEnvironment(process.env, NODE_OUTPUT_KEY);
        rejectDotenv(root, "production");
        if (
          config.envDir !== false ||
          config.mode !== "production" ||
          realpathSync(config.root) !== realpathSync(root) ||
          config.env.VITE_AUTH_ENABLED !== "false" ||
          Object.keys(config.env).some(
            (key) => key.startsWith("VITE_") && key !== "VITE_AUTH_ENABLED",
          )
        ) {
          throw new PortableDemoError("Could not confirm isolated standalone build settings.");
        }
      },
    },
  };
  const builder = await createBuilder({
    root,
    configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
    mode: "production",
    envDir: false,
    plugins: [guard],
  });
  await builder.buildApp();
  packageArtifact(root, output);
  clearNodePreviewPointer(root, output);
  owned = undefined;
  console.log("Standalone replay artifact:", output);
  console.log('Start with: node "' + output + '/launch.mjs"');
  console.log("Use the guarded launcher, not Vite preview or the internal Nitro entry.");
} catch (error) {
  reportNodeError(error);
  process.exitCode = 1;
} finally {
  if (owned) {
    try {
      clearNodePreviewPointer(owned.root, owned.output);
    } catch (error) {
      reportNodeError(error);
      process.exitCode = 1;
    }
  }
}
