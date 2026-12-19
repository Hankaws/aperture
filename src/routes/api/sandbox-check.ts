import { createFileRoute } from "@tanstack/react-router";
import { checkCooldown, COOLDOWN_MS } from "@/lib/sandbox/check-cooldown";

/**
 * One real run through the agent's sandbox path, for checking a deployment's
 * wiring: sign-in, file upload, the package-registry allowlist and the
 * command runner. Hidden (404) unless the deployment sets
 * `APERTURE_SANDBOX_CHECK=1`. A real check starts a billed sandbox, so one
 * runs at most every ten minutes across every server copy; calls in between get
 * the last answer, with `cached: true`, or 429 on a copy that did not run it.
 *
 * The project installs one small package (the registry must be reachable) and
 * then tries a host outside the allowlist (which must be blocked), so a pass
 * means both halves of the network policy hold.
 */
const CHECK_FILES: Record<string, string> = {
  "package.json": JSON.stringify(
    {
      name: "aperture-sandbox-check",
      private: true,
      type: "module",
      scripts: { test: "node check.js" },
      dependencies: { "is-number": "7.0.0" },
    },
    null,
    2,
  ),
  "check.js": [
    'import isNumber from "is-number";',
    'console.log("node", process.version);',
    'console.log("package from the registry:", isNumber(5) ? "ok" : "broken");',
    "try {",
    '  await fetch("https://example.com", { signal: AbortSignal.timeout(5000) });',
    '  console.log("host outside the allowlist: REACHABLE");',
    "  process.exit(1);",
    "} catch {",
    '  console.log("host outside the allowlist: blocked");',
    "}",
    'console.log("sandbox ok");',
    "",
  ].join("\n"),
};

// One real check every ten minutes across every server copy, not per copy.
const throttled = checkCooldown(Date.now, async () => {
  const { withinLimit } = await import("@/lib/security/rate-limit");
  return withinLimit("sandbox-check", 1, COOLDOWN_MS);
});

export const Route = createFileRoute("/api/sandbox-check")({
  server: {
    handlers: {
      GET: async () => {
        const { env } = await import("@/lib/env.server");
        if (env("APERTURE_SANDBOX_CHECK") !== "1")
          return new Response("Not found", { status: 404 });

        const { sandboxMode, VercelSandboxRunner } = await import("@/lib/sandbox/vercel.server");
        const mode = sandboxMode();
        const headers = { "cache-control": "no-store" };
        if (!mode) {
          return Response.json(
            { ok: false, mode: null, error: "No sandbox is configured." },
            { status: 503, headers },
          );
        }

        const { status, body, cached } = await throttled(async () => {
          const { planRun, sandboxEnv, clampTimeout } = await import("@/lib/sandbox/policy");
          const plan = planRun(CHECK_FILES, "test");
          if (!plan.ok)
            return { status: 500, body: { ok: false, mode: mode.kind, error: plan.error } };

          const outcome = await new VercelSandboxRunner().run({
            files: CHECK_FILES,
            steps: plan.steps,
            env: sandboxEnv(),
            timeoutMs: clampTimeout(120_000),
          });
          const passed = outcome.ok && outcome.passed;
          return { status: passed ? 200 : 502, body: { ok: passed, mode: mode.kind, outcome } };
        });
        return Response.json({ ...body, cached }, { status, headers });
      },
    },
  },
});
