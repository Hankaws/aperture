import { fileURLToPath } from "node:url";
import { PortableDemoError, PORTABLE_HOST } from "./portable-demo-config.mjs";
import { nodeRuntimePort, reportNodeError } from "./portable-node-config.mjs";
import { verifyArtifact } from "./portable-node-artifact.mjs";
import { guardedServer } from "./portable-node-guard.mjs";

try {
  if (process.argv.length !== 2)
    throw new PortableDemoError("Invalid standalone runtime invocation.");
  const port = nodeRuntimePort(process.env);
  const root = fileURLToPath(new URL("./", import.meta.url));
  const entry = verifyArtifact(root);
  // Only the isolated, integrity-checked child imports Nitro. Its middleware
  // preset does not bind a socket; this wrapper owns the only listener.
  const { middleware } = await import(entry.href);
  if (typeof middleware !== "function") {
    throw new PortableDemoError("The standalone artifact does not expose the guarded handler.");
  }
  const server = guardedServer(middleware, port);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, PORTABLE_HOST, resolve);
  });
  const address = server.address();
  if (
    !address ||
    typeof address === "string" ||
    address.address !== PORTABLE_HOST ||
    address.port !== port
  ) {
    server.close();
    throw new PortableDemoError("Could not confirm the standalone loopback listener.");
  }
  console.log(`Standalone replay: http://${PORTABLE_HOST}:${port}/app`);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.once(signal, () => {
      server.close();
      server.closeAllConnections();
    });
  }
} catch (error) {
  reportNodeError(error);
  process.exitCode = 1;
}
