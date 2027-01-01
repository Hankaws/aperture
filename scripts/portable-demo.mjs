import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  portableEnvironment,
  portablePort,
  rejectDotenv,
  reportPortableError,
} from "./portable-demo-config.mjs";

function launch() {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const port = portablePort(process.argv.slice(2));
  const env = portableEnvironment(process.env);
  rejectDotenv(root);
  const worker = fileURLToPath(new URL("./portable-demo-server.mjs", import.meta.url));
  const child = spawn(process.execPath, [worker, "--port", String(port)], {
    cwd: root,
    env,
    stdio: "inherit",
    shell: false,
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.once(signal, () => child.kill(signal));
  }
  child.once("error", (error) => {
    reportPortableError(error);
    process.exitCode = 1;
  });
  child.once("exit", (code) => {
    process.exitCode = code ?? 1;
  });
}

try {
  launch();
} catch (error) {
  reportPortableError(error);
  process.exitCode = 2;
}
