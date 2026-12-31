import { fileURLToPath } from "node:url";
import { realpathSync } from "node:fs";
import { PortableDemoError } from "./portable-demo-config.mjs";
import {
  assertNodeEnvironment,
  clearNodePreviewPointer,
  NODE_OUTPUT_KEY,
  preflightNodeBuild,
  rejectNodeBuildInputs,
  validateActiveNodeOutput,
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
  function checkBuild() {
    if (assertNodeEnvironment(process.env, NODE_OUTPUT_KEY) !== output) {
      throw new PortableDemoError("The standalone build target changed.");
    }
    rejectNodeBuildInputs(root);
    validateActiveNodeOutput(root, output);
  }

  function checkResolved(config) {
    checkBuild();
    if (
      config.envDir !== false ||
      config.mode !== "production" ||
      realpathSync(config.root) !== realpathSync(root) ||
      config.define?.__BUILT_WITH_DATABASE__ !== "false" ||
      config.env.VITE_AUTH_ENABLED !== "false" ||
      Object.keys(config.env).some((key) => key.startsWith("VITE_") && key !== "VITE_AUTH_ENABLED")
    ) {
      throw new PortableDemoError("Could not confirm isolated standalone build settings.");
    }
  }

  const guard = {
    name: "aperture:portable-node-build-guard",
    enforce: "pre",
    config: {
      order: "pre",
      handler() {
        assertNodeEnvironment(process.env, NODE_OUTPUT_KEY);
        preflightNodeBuild(root);
        validateNodeOutput(root, output);
      },
    },
    configResolved: { order: "pre", handler: checkResolved },
  };
  // The pinned TanStack hook mutates process.env synchronously in configResolved.
  // Recheck after it and all other config hooks, and again before bundling.
  const finalGuard = {
    name: "aperture:portable-node-build-final-guard",
    enforce: "post",
    configResolved: { order: "post", handler: checkResolved },
    buildStart: { order: "pre", handler: checkBuild },
  };
  const builder = await createBuilder({
    root,
    configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
    mode: "production",
    envDir: false,
    plugins: [guard, finalGuard],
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
