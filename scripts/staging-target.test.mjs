import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  claimStagingDatabase,
  createStagingAccounts,
  restoreConfiguration,
  requireProtectedSite,
  stagingReady,
  sessionCookie,
  stagingConfiguration,
} from "./staging-target.mjs";

const ID = "3f0c2a52-6a0e-4b0f-9a58-0d6b8f3e7c11";
const good = {
  APERTURE_STAGING_URL: "https://aperture-staging.example.app",
  APERTURE_STAGING_DATABASE_URL: "postgresql://u:hunter2@db.example.com/app?sslmode=verify-full",
  APERTURE_STAGING_ID: ID,
};

test("staging settings are explicit, and DATABASE_URL is never used", () => {
  const config = stagingConfiguration({ ...good, DATABASE_URL: "postgresql://real" });
  assert.equal(config.base, "https://aperture-staging.example.app");
  assert(!JSON.stringify(config).includes("real"));
  assert.deepEqual(config.headers, {});
  assert.equal(config.scheduleSecret, null);
  assert.deepEqual(stagingConfiguration({ ...good, APERTURE_STAGING_BYPASS: "b" }).headers, {
    "x-vercel-protection-bypass": "b",
  });
  assert.throws(() => stagingConfiguration({ DATABASE_URL: "postgresql://u:p@h/d" }));
});

test("the live site, plain http and unverified database connections are refused", () => {
  for (const url of [
    "https://aperturesais.grok.me",
    "https://grok.me",
    "http://aperture-staging.example.app",
    "https://aperture-staging.example.app/app",
    "",
  ])
    assert.throws(
      () => stagingConfiguration({ ...good, APERTURE_STAGING_URL: url }),
      /STAGING_URL/,
    );
  for (const url of [
    "postgresql://u:hunter2@db.example.com/app",
    "postgresql://u:hunter2@db.example.com/app?sslmode=no-verify",
    "postgresql://u:hunter2@db.example.com/?sslmode=verify-full",
    "https://u:hunter2@db.example.com/app?sslmode=verify-full",
  ])
    assert.throws(
      () => stagingConfiguration({ ...good, APERTURE_STAGING_DATABASE_URL: url }),
      (error) => /STAGING_DATABASE_URL/.test(error.message) && !error.message.includes("hunter2"),
    );
  assert.throws(() => stagingConfiguration({ ...good, APERTURE_STAGING_ID: "staging" }));
});

test("a backup is restored only into another database on this machine", () => {
  const local = "postgresql://u:hunter2@127.0.0.1:5432/restored";
  const to = (url, rest = good) =>
    restoreConfiguration({ ...rest, APERTURE_STAGING_RESTORE_DATABASE_URL: url });
  assert.equal(to(local), local);
  for (const url of [
    undefined,
    good.APERTURE_STAGING_DATABASE_URL,
    "postgresql://u:hunter2@db.example.com/restored",
    "postgresql://u:hunter2@127.0.0.1:5432/",
    `${local}?host=db.example.com`,
  ])
    assert.throws(
      () => to(url),
      (error) => /RESTORE_DATABASE_URL/.test(error.message) && !error.message.includes("hunter2"),
    );
  assert.throws(() => to(local, { ...good, APERTURE_STAGING_DATABASE_URL: local }));
});

test("only an empty or matching database is claimed, and never one with a real person in it", async () => {
  const db = new PGlite();
  const dir = new URL("../migrations/", import.meta.url);
  try {
    for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort())
      await db.exec(await readFile(new URL(file, dir), "utf8"));
    const person = (id) =>
      db.query(
        `insert into "user"("id","name","email","emailVerified") values ($1,$1,$1||'@example.test',true)`,
        [id],
      );
    const marker = async () =>
      (
        await db.query(
          "select shobj_description(oid,'pg_database') as m from pg_database where datname=current_database()",
        )
      ).rows[0].m;

    // The stock "postgres" database has a comment of its own, and is refused for it.
    await assert.rejects(claimStagingDatabase(db, ID), /another mark/);
    await db.exec("comment on database postgres is null");

    await person("real");
    await assert.rejects(claimStagingDatabase(db, ID), /did not make/);
    assert.equal(await marker(), null, "a refused database is not marked");
    await db.exec('delete from "user"');

    await person("staging_from_elsewhere");
    await assert.rejects(claimStagingDatabase(db, ID), /no staging mark/);
    await db.exec('delete from "user"');

    await db.exec("comment on database postgres is 'aperture-isolated-recovery:x'");
    await assert.rejects(claimStagingDatabase(db, ID), /another mark/);
    await db.exec("comment on database postgres is null");

    assert.equal(await claimStagingDatabase(db, ID), "new");
    await createStagingAccounts(db);
    assert.equal(await claimStagingDatabase(db, ID), "marked");
    await assert.rejects(claimStagingDatabase(db, ID.replace("3", "4")), /another mark/);

    await person("real-too");
    await assert.rejects(claimStagingDatabase(db, ID), /did not make/);
  } finally {
    await db.close();
  }
});

test("signing in waits its turn once, and says when it is refused", async (t) => {
  const replies = [429, 200, 429, 429];
  const site = createServer((_, response) => {
    const status = replies.shift();
    const headers = status === 429 ? { "x-retry-after": "0" } : { "set-cookie": "s=1; Path=/" };
    response.writeHead(status, headers).end();
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  t.after(() => site.close());
  const at = { base: `http://127.0.0.1:${site.address().port}`, headers: {} };
  const someone = { email: "a@example.com", password: "p" };
  assert.equal(await sessionCookie(at, someone), "s=1");
  await assert.rejects(sessionCookie(at, someone), /Could not sign in \(429\)/);
  assert.deepEqual(replies, []);
});

test("strict hosted acceptance requires a full candidate and all safety inputs", () => {
  const strict = {
    ...good,
    APERTURE_STAGING_FULL_ACCEPTANCE: "true",
    APERTURE_STAGING_COMMIT: "a".repeat(40),
    APERTURE_STAGING_BYPASS: "b",
    APERTURE_STAGING_SCHEDULE_SECRET: "s",
  };
  assert.equal(stagingConfiguration(strict).fullAcceptance, true);
  for (const override of [
    { APERTURE_STAGING_COMMIT: "a".repeat(12) },
    { APERTURE_STAGING_BYPASS: "" },
    { APERTURE_STAGING_SCHEDULE_SECRET: "" },
    { APERTURE_STAGING_NO_JOURNAL: "true" },
    { APERTURE_STAGING_URL: "http://127.0.0.1:1234" },
  ])
    assert.throws(() => stagingConfiguration({ ...strict, ...override }), /Full acceptance/);
});

test("strict readiness needs the actual twelve-character commit and protection rejects public access", async (t) => {
  const commit = "a".repeat(40);
  let reported = "a";
  let anonymousStatus = 200;
  const server = createServer((req, res) => {
    if (!req.headers["x-vercel-protection-bypass"]) {
      res.writeHead(anonymousStatus).end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, database: { source: "neon" }, commit: reported }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const config = {
    base,
    commit,
    headers: { "x-vercel-protection-bypass": "b" },
    fullAcceptance: true,
  };
  await assert.rejects(stagingReady(config, 30), /not ready/);
  reported = commit.slice(0, 12);
  assert.equal((await stagingReady(config, 100)).commit, reported);
  await assert.rejects(requireProtectedSite(base), /not protected/);
  anonymousStatus = 401;
  await requireProtectedSite(base);
});

test("protection accepts only the exact Vercel authentication redirect without following it", async (t) => {
  let status = 302;
  let location;
  let requests = 0;
  const site = createServer((req, res) => {
    requests++;
    assert.equal(req.url, "/api/health");
    assert.equal(req.headers["x-vercel-protection-bypass"], undefined);
    res.writeHead(status, location ? { location } : {}).end();
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  t.after(() => site.close());
  const base = `http://127.0.0.1:${site.address().port}`;
  const target = encodeURIComponent(`${base}/api/health`);
  const nonce = "a".repeat(64);
  const auth = `https://vercel.com/sso-api?url=${target}&nonce=${nonce}`;
  for (location of [auth, `https://vercel.com/sso-api?nonce=${nonce}&url=${target}`])
    await requireProtectedSite(base);
  for (status of [401, 403]) {
    location = undefined;
    await requireProtectedSite(base);
  }
  for (status of [200, 204, 301, 303, 307, 308, 500]) {
    location = auth;
    await assert.rejects(requireProtectedSite(base), /not protected/);
  }
  status = 302;
  for (location of [
    undefined,
    "https://vercel.com/sso-api",
    auth.replace("https:", "http:"),
    auth.replace("vercel.com", "vercel.com:443"),
    auth.replace("vercel.com", "vercel.com:444"),
    auth.replace("vercel.com", "vercel.com.example.test"),
    auth.replace("vercel.com", "name@vercel.com"),
    auth.replace("vercel.com", "vercel.com@other.example"),
    auth.replace("vercel.com", "VERCEL.COM"),
    auth.replace("/sso-api", "/other"),
    auth.replace("/sso-api", "/other/../sso-api"),
    auth.replace("/sso-api", "/%73so-api"),
    auth.replace(target, encodeURIComponent(`${base}/other`)),
    auth.replace(target, encodeURIComponent(`${base}/api/health?extra=1`)),
    auth.replace(target, encodeURIComponent("https://different.example/api/health")),
    auth.replace(nonce, ""),
    auth.replace(nonce, "a".repeat(63)),
    auth.replace(nonce, "z".repeat(64)),
    auth + "#",
    auth + "#extra",
    auth + "&",
    auth + "&redirect=https%3A%2F%2Fother.example",
    auth + "&nonce=" + nonce,
    auth + "&url=" + target,
    auth + "&%75rl=" + target,
  ]) {
    const before = requests;
    await assert.rejects(requireProtectedSite(base), (error) => {
      assert.match(error.message, /not protected.*HTTP 302/);
      assert(!error.message.includes(nonce));
      assert(!error.message.includes(target));
      return true;
    });
    assert.equal(requests, before + 1, "Redirect must not be followed");
  }
});
