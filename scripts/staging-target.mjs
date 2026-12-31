/**
 * What the staging tools may touch. They write test accounts and delete one, so
 * they accept only a database marked as staging that holds no real person, and
 * never read DATABASE_URL, which on a developer's machine could be any database.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { hashPassword } from "better-auth/crypto";
import pg from "pg";
import { fixtureAccounts } from "./smoke-projects.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const MARKER = "aperture-staging:";
const ACCOUNT = "staging_";

const parse = (value) => {
  try {
    return new URL(value);
  } catch {
    return null;
  }
};

export function stagingConfiguration(env) {
  const site = parse(env.APERTURE_STAGING_URL);
  const local = LOOPBACK.has(site?.hostname);
  if (
    !site ||
    site.origin !== env.APERTURE_STAGING_URL ||
    !(site.protocol === "https:" || (local && site.protocol === "http:"))
  )
    throw new Error("APERTURE_STAGING_URL must be the staging site's https origin, with no path.");
  if (/(^|\.)grok\.me$/i.test(site.hostname))
    throw new Error("APERTURE_STAGING_URL is on the live site's host.");

  // Never put the URL in an error: it holds the password.
  const database = parse(env.APERTURE_STAGING_DATABASE_URL);
  if (
    !database ||
    !["postgres:", "postgresql:"].includes(database.protocol) ||
    !database.username ||
    !/^\/[a-zA-Z0-9_-]+$/.test(database.pathname) ||
    !(database.searchParams.get("sslmode") === "verify-full" || LOOPBACK.has(database.hostname))
  )
    throw new Error("APERTURE_STAGING_DATABASE_URL needs a database name and sslmode=verify-full.");

  const id = env.APERTURE_STAGING_ID;
  if (!UUID.test(id ?? "")) throw new Error("APERTURE_STAGING_ID must be a lowercase UUID.");
  const bypass = env.APERTURE_STAGING_BYPASS;
  const fullAcceptance = env.APERTURE_STAGING_FULL_ACCEPTANCE === "true";
  const commit = env.APERTURE_STAGING_COMMIT || null;
  const scheduleSecret = env.APERTURE_STAGING_SCHEDULE_SECRET || null;
  if (fullAcceptance) {
    assert(!local && site.protocol === "https:", "Full acceptance needs a hosted HTTPS site");
    assert(/^[0-9a-f]{40}$/.test(commit ?? ""), "Full acceptance needs the exact candidate SHA");
    assert(
      bypass && scheduleSecret,
      "Full acceptance needs protection bypass and schedule secrets",
    );
    assert(env.APERTURE_STAGING_NO_JOURNAL !== "true", "Full acceptance needs a deletion journal");
  }
  return {
    base: site.origin,
    database: database.href,
    id,
    commit,
    scheduleSecret,
    fullAcceptance,
    headers: bypass ? { "x-vercel-protection-bypass": bypass } : {},
  };
}

/** Marks an empty database; after that, requires the same mark and only test accounts. */
export async function claimStagingDatabase(client, id) {
  const [{ name, marker }] = (
    await client.query(
      `select current_database() as name, shobj_description(d.oid, 'pg_database') as marker
       from pg_database d where d.datname = current_database()`,
    )
  ).rows;
  const [{ people }] = (
    await client.query(
      `select exists (select 1 from "user" where not starts_with("id", $1)) as people`,
      [ACCOUNT],
    )
  ).rows;
  if (people) throw new Error("This database has accounts the staging tools did not make.");
  if (marker === MARKER + id) return "marked";
  if (marker !== null)
    throw new Error("This database already carries another mark or comment. Use a new one.");
  const [{ used }] = (await client.query(`select exists (select 1 from "user") as used`)).rows;
  if (used) throw new Error("This database has accounts but no staging mark.");
  await client.query(
    `comment on database ${pg.escapeIdentifier(name)} is ${pg.escapeLiteral(MARKER + id)}`,
  );
  return "new";
}

/** For a tool that only reads: the mark must be there already, and nobody real. */
export async function requireStagingMark(client, id) {
  const [{ marker, people }] = (
    await client.query(
      `select shobj_description(d.oid, 'pg_database') as marker,
         exists (select 1 from "user" where not starts_with("id", $1)) as people
       from pg_database d where d.datname = current_database()`,
      [ACCOUNT],
    )
  ).rows;
  if (people) throw new Error("This database has accounts the staging tools did not make.");
  if (marker !== MARKER + id)
    throw new Error("This database has no matching staging mark. Run the acceptance test first.");
}

/** Where a backup is restored to: this machine only, so it can never overwrite a hosted database. */
export function restoreConfiguration(env) {
  const target = parse(env.APERTURE_STAGING_RESTORE_DATABASE_URL);
  if (
    !target ||
    !["postgres:", "postgresql:"].includes(target.protocol) ||
    !LOOPBACK.has(target.hostname) ||
    !target.username ||
    !/^\/[a-zA-Z0-9_-]+$/.test(target.pathname) ||
    target.search ||
    target.href === parse(env.APERTURE_STAGING_DATABASE_URL)?.href
  )
    throw new Error(
      "APERTURE_STAGING_RESTORE_DATABASE_URL must be another, empty database on this machine.",
    );
  return target.href;
}

/** Password accounts, which the app itself never creates: sign-up by email is closed. */
export async function createStagingAccounts(client) {
  const accounts = fixtureAccounts().map((account) => ({
    ...account,
    id: ACCOUNT + randomBytes(12).toString("hex"),
  }));
  for (const { id, name, email, password } of accounts) {
    await client.query(
      `insert into "user"("id","name","email","emailVerified") values ($1,$2,$3,true)`,
      [id, name, email],
    );
    await client.query(
      `insert into "account"("id","accountId","providerId","userId","password","createdAt","updatedAt")
       values ($1,$2,'credential',$2,$3,now(),now())`,
      [`cred_${id}`, id, await hashPassword(password)],
    );
  }
  return accounts;
}

/** The tables that still hold something of this person. */
export async function ownedRows(client, id) {
  const rows = async (text, params) => (await client.query(text, params)).rows;
  const tables = await rows(
    `select c.table_name as name from information_schema.columns c
     join information_schema.tables t using (table_schema, table_name)
     where c.table_schema = 'public' and c.column_name = 'user_id' and t.table_type = 'BASE TABLE'`,
  );
  assert(tables.length > 20, "The list of owned tables is incomplete");
  const kept = [];
  for (const { name } of tables)
    if ((await rows(`select 1 from "${name}" where user_id = $1 limit 1`, [id])).length)
      kept.push(name);
  if ((await rows('select 1 from "user" where "id" = $1', [id])).length) kept.push("user");
  return kept;
}

/** Signs in without a browser, for requests made as that person. Waits its turn if told to. */
export async function sessionCookie({ base, headers }, { email, password }) {
  const signIn = () =>
    fetch(`${base}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json", origin: base },
      body: JSON.stringify({ email, password }),
    });
  let reply = await signIn();
  if (reply.status === 429) {
    // Few sign-ins are taken in ten seconds, from everyone at this address together.
    await delay(1000 * Number(reply.headers.get("x-retry-after") ?? 10));
    reply = await signIn();
  }
  if (reply.status !== 200)
    throw new Error(`Could not sign in (${reply.status}): is this the site's own database?`);
  return reply.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

/** Waits for the site to be healthy, on a real database and on the expected commit. */
export async function stagingReady({ base, commit, headers, fullAcceptance }, ms = 15 * 60_000) {
  let last;
  for (const end = Date.now() + ms; ;) {
    try {
      const reply = await fetch(`${base}/api/health`, {
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
      });
      const body = await reply.json().catch(() => null);
      const current = fullAcceptance
        ? Boolean(commit && body?.commit === commit.slice(0, 12))
        : !commit || (body?.commit && commit.startsWith(body.commit));
      if (reply.status === 200 && body?.ok && body.database.source === "neon" && current)
        return body;
      last = !body
        ? `HTTP ${reply.status}, not the app (check APERTURE_STAGING_BYPASS)`
        : body.problems?.join(" ") ||
          `source ${body.database?.source}, commit ${body.commit}, version ${body.version}`;
    } catch (error) {
      last = error.name;
    }
    if (Date.now() > end) throw new Error(`The staging site is not ready: ${last}`);
    await new Promise((resolve) => setTimeout(resolve, Math.min(10_000, ms / 10)));
  }
}

/** Vercel Authentication redirects to its SSO endpoint, not the site's public health page. */
function vercelAuthenticationRedirect(location, requested) {
  // Check the literal prefix before URL normalization: default ports, dot
  // segments, alternate spellings, and userinfo must not be accepted.
  if (
    !location?.startsWith("https://vercel.com/sso-api?") ||
    location.includes("#") ||
    /\s/.test(location)
  )
    return false;
  const redirect = parse(location);
  if (!redirect) return false;
  const parameters = [...redirect.searchParams];
  // Reject even encoded duplicate names and empty extra query segments.
  return (
    location.slice(location.indexOf("?") + 1).split("&").length === 2 &&
    parameters.length === 2 &&
    redirect.searchParams.getAll("url").length === 1 &&
    redirect.searchParams.get("url") === requested &&
    redirect.searchParams.getAll("nonce").length === 1 &&
    /^[0-9a-f]{64}$/i.test(redirect.searchParams.get("nonce") ?? "")
  );
}

/** Confirm the host itself denies an unauthenticated request, before any fixtures are created. */
export async function requireProtectedSite(base) {
  const requested = `${base}/api/health`;
  const reply = await fetch(requested, {
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });
  assert(
    [401, 403].includes(reply.status) ||
      (reply.status === 302 &&
        vercelAuthenticationRedirect(reply.headers.get("location"), requested)),
    `Full acceptance site is not protected (HTTP ${reply.status}; expected HTTP 401, 403 or verified Vercel authentication redirect without bypass)`,
  );
}

/**
 * Connects, claims the database and hands over a client, and a way to open more
 * for holding a lock. All are closed afterwards.
 */
export async function withStagingDatabase({ database, id, fullAcceptance }, run) {
  const clients = [];
  const connect = async () => {
    const client = new pg.Client({
      connectionString: database,
      connectionTimeoutMillis: 15_000,
      statement_timeout: 30_000,
    });
    client.on("error", () => {});
    clients.push(client);
    await client.connect();
    return client;
  };
  try {
    const client = await connect();
    if (fullAcceptance) {
      const { rows } = await client.query(
        "select high_water from account_deletion_journal_binding",
      );
      assert(rows.length === 1, "Full acceptance requires a bound deletion journal");
    }
    await claimStagingDatabase(client, id);
    return await run(client, connect);
  } finally {
    await Promise.all(clients.map((client) => client.end().catch(() => {})));
  }
}
