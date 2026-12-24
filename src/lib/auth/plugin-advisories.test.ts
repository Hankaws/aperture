import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * Better Auth before 1.7.16 has published advisories that need a plugin or a setting Aperture does not use:
 *
 * - GHSA-965c-763c-88jm (critical): with `magicLink` and an OAuth provider, OAuth state works as a magic-link
 *   token, so someone can sign in as another user.
 * - GHSA-r4xp-prcw-77qf (high): `oAuthProxy` sharing the global secret trusts a forged profile.
 * - GHSA-q84f-53jg-9ppm (high, fixed in 1.7.0): `deviceAuthorization` approval does not show who is asking.
 * - GHSA-q747-mqgr-4gh7 (high, fixed in 1.7.16): `phoneNumber` takes a number before it is verified.
 * - GHSA-44jh-23m7-hpcf (low, fixed in 1.7.7): with the rate limit's counts in PostgreSQL, requests sent at once
 *   get past it. They are in memory here, the default.
 *
 * 1.7 moves the generic OAuth callback from /api/auth/oauth2/callback/:id to /api/auth/callback/:id, and the
 * Grok auth broker only accepts the first, so the upgrade waits on the broker. Until then this test fails if
 * any of those is switched on while the installed version is still affected.
 */
const RISKY = ["magicLink", "oAuthProxy", "deviceAuthorization", "phoneNumber"] as const;
const FIXED = [1, 7, 16];

function version(): number[] {
  const pkg = JSON.parse(
    readFileSync(
      new URL("../../../node_modules/better-auth/package.json", import.meta.url),
      "utf8",
    ),
  ) as {
    version: string;
  };
  return pkg.version.split(/[.-]/).slice(0, 3).map(Number);
}

function before(a: number[], b: number[]): boolean {
  for (let i = 0; i < 3; i += 1) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  return false;
}

test("nothing in Better Auth with an open advisory is switched on while the installed version is affected", () => {
  if (!before(version(), FIXED)) return;
  const dir = new URL("./", import.meta.url);
  const used: string[] = [];
  for (const file of readdirSync(dir)) {
    if (!/\.tsx?$/.test(file) || file.endsWith(".test.ts")) continue;
    const source = readFileSync(new URL(file, dir), "utf8");
    for (const plugin of RISKY)
      if (new RegExp(`\\b${plugin}\\s*\\(`).test(source))
        used.push(`${plugin} in src/lib/auth/${file}`);
    if (/\brateLimit:[^;]*?\bstorage:\s*"database"/.test(source))
      used.push(`a rate limit in the database in src/lib/auth/${file}`);
  }
  assert.deepEqual(
    used,
    [],
    `upgrade better-auth to ${FIXED.join(".")} or later before turning these on`,
  );
});

test("the version comparison", () => {
  assert.equal(before([1, 6, 34], FIXED), true);
  assert.equal(before([1, 7, 15], FIXED), true);
  assert.equal(before([1, 7, 16], FIXED), false);
  assert.equal(before([2, 0, 0], FIXED), false);
});
