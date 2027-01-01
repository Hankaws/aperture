import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { portablePort } from "./portable-demo-config.mjs";
import { nodeEnvironment, NODE_PORT_KEY, reportNodeError } from "./portable-node-config.mjs";
import { verifyArtifact } from "./portable-node-artifact.mjs";

try {
  const port = portablePort(process.argv.slice(2));
  const root = fileURLToPath(new URL("./", import.meta.url));
  const env = nodeEnvironment(process.env);
  env[NODE_PORT_KEY] = String(port);
  verifyArtifact(root);
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("./runtime.mjs", import.meta.url))],
    {
      cwd: root,
      env,
      stdio: "inherit",
      shell: false,
    },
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
