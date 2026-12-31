import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  assertPortableEnvironment,
  PORTABLE_HOST,
  PORTABLE_MODE,
  portablePort,
  PortableDemoError,
  rejectDotenv,
  reportPortableError,
} from "./portable-demo-config.mjs";

async function serve() {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const port = portablePort(process.argv.slice(2));

  function preflight() {
    assertPortableEnvironment(process.env);
    rejectDotenv(root);
  }

  preflight();
  // Resolve the API from this checkout's npm-ci-installed Vite, not a global command.
  const { createServer } = await import("../node_modules/vite/dist/node/index.js");
  preflight();

  const guard = {
    name: "aperture:portable-replay-guard",
    enforce: "pre",
    configResolved: {
      order: "pre",
      handler(config) {
        preflight();
        if (
          config.envDir !== false ||
          config.mode !== PORTABLE_MODE ||
          realpathSync(config.root) !== realpathSync(root) ||
          config.server.host !== PORTABLE_HOST ||
          config.server.port !== port ||
          config.server.strictPort !== true ||
          config.server.open !== false ||
          config.server.cors !== false ||
          config.env.VITE_AUTH_ENABLED !== "false" ||
          Object.keys(config.env).some(
            (key) => key.startsWith("VITE_") && key !== "VITE_AUTH_ENABLED",
          )
        ) {
          throw new PortableDemoError(
            "The portable demo could not confirm its local configuration.",
          );
        }
      },
    },
    // Vite runs configureServer hooks in order, before listening. Recheck
    // after environment-loading plugins but before the existing DB bootstrap.
    configureServer: {
      order: "pre",
      handler() {
        preflight();
      },
    },
  };

  const server = await createServer({
    root,
    configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
    mode: PORTABLE_MODE,
    envDir: false,
    plugins: [guard],
    server: {
      host: PORTABLE_HOST,
      port,
      strictPort: true,
      open: false,
      cors: false,
    },
  });
  try {
    await server.listen();
    const address = server.httpServer?.address();
    if (
      !address ||
      typeof address === "string" ||
      address.address !== PORTABLE_HOST ||
      address.port !== port
    ) {
      throw new PortableDemoError("The portable demo could not confirm its loopback listener.");
    }
    console.log(`Portable replay demo: http://${PORTABLE_HOST}:${port}/app`);
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
      process.once(signal, async () => {
        try {
          await server.close();
        } catch (error) {
          reportPortableError(error);
          process.exitCode = 1;
        }
      });
    }
  } catch (error) {
    await server.close();
    throw error;
  }
}

try {
  await serve();
} catch (error) {
  reportPortableError(error);
  process.exitCode = 1;
}
