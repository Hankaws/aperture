import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { PortableDemoError } from "./portable-demo-config.mjs";
import {
  allocateNodeOutput,
  nodeEnvironment,
  NODE_OUTPUT_KEY,
  preflightNodeBuild,
  reportNodeError,
} from "./portable-node-config.mjs";

try {
  if (process.argv.length !== 2) throw new PortableDemoError("Usage: npm run portable:build");
  const root = fileURLToPath(new URL("../", import.meta.url));
  const env = nodeEnvironment(process.env);
  preflightNodeBuild(root);
  env[NODE_OUTPUT_KEY] = allocateNodeOutput(root);
  env.XDG_CONFIG_HOME = join(dirname(env[NODE_OUTPUT_KEY]), "config");
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("./portable-node-build-worker.mjs", import.meta.url))],
    { cwd: root, env, stdio: "inherit", shell: false },
  );
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.once(signal, () => child.kill(signal));
  }
  child.once("error", (error) => {
    reportNodeError(error);
    process.exitCode = 1;
  });
  child.once("exit", (code) => {
    process.exitCode = code ?? 1;
  });
} catch (error) {
  reportNodeError(error);
  process.exitCode = 2;
}
