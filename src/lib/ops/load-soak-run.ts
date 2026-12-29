/**
 * Phase 8.4: the local load and soak check itself. docs/phase-8-load-soak.md.
 *
 * Everything runs in this process, on a disposable database in memory (PGLite) with the
 * migrations of this folder, and through the app's own primitives:
 *
 * - burst: concurrent rate-limit counts (countWith), project saves and reads, bot chat writes
 *   and reads, background job starts racing for one account's slots (insertQueuedJob), and
 *   /api/health report generation (healthReport) from the database's migration record.
 * - soak: several rounds of mixed work, with memory sampled after each round.
 *
 * No address is contacted: while it runs, fetch and non-loopback socket connections are refused,
 * and DATABASE_URL is not read. The numbers are local disposable measurements on one machine,
 * not production capacity.
 */
import { readdirSync } from "node:fs";
import net from "node:net";
import { performance } from "node:perf_hooks";
import { emptyDatabase, type EmptyDatabase } from "../backup/empty-database.ts";
import { healthReport } from "../health.ts";
import { insertQueuedJob } from "../jobs/slots.ts";
import { poolSize } from "../runtime-database.ts";
import { LIMITS } from "../security/rate-limit.ts";
import { countWith, resetPrune } from "../security/rate-limit-store.ts";
import {
  PROPOSED_BUDGETS,
  assertLocalTarget,
  judgeLoadSoak,
  memoryGrowth,
  summarizeWorkload,
  type InvariantResult,
  type LoadSoakBudgets,
  type LoadSoakVerdict,
  type MemorySample,
  type WorkloadSummary,
} from "./load-soak.ts";

export type LoadSoakOptions = {
  /** An address, accepted only when it is on this computer. The check never contacts it. */
  target?: string | null;
  /** People whose work is sent at once in the burst. */
  burstPeople?: number;
  /** Soak rounds after the baseline sample. */
  soakRounds?: number;
  /** Mixed operations in each soak round. */
  soakOpsPerRound?: number;
  budgets?: LoadSoakBudgets;
};

export type LoadSoakReport = {
  kind: "aperture-local-load-soak";
  note: string;
  database: "PGLite in memory, disposable";
  node: string;
  startedAt: string;
  settings: { burstPeople: number; soakRounds: number; soakOpsPerRound: number };
  documentedLimits: {
    dbConnectionsPerPool: number;
    poolsPerServer: number;
    plainPostgresConnections: number;
    rateLimitsPerMinute: Record<string, number>;
    backgroundJobSlots: string;
  };
  burst: WorkloadSummary[];
  soak: { rounds: WorkloadSummary[]; memory: MemorySample[]; garbageCollected: boolean };
  invariants: InvariantResult[];
  budgets: LoadSoakBudgets;
  verdict: LoadSoakVerdict;
  totalMs: number;
  passed: boolean;
};

const NOTE =
  "Local disposable PGLite measurements on this machine. Not a production capacity claim.";

const PEOPLE = 8;
const PROJECT_BYTES = 20_000;

type Query = EmptyDatabase["query"];

// ---------------------------------------------------------------------------------------------
// No network while the check runs

async function withoutNetwork<T>(work: () => Promise<T>): Promise<T> {
  const realFetch = globalThis.fetch;
  const realConnect = net.Socket.prototype.connect;
  globalThis.fetch = (() =>
    Promise.reject(new Error("The local load and soak check makes no network calls."))) as never;
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    const first = args[0];
    const host =
      typeof first === "object" && first !== null
        ? ((first as { host?: string; path?: string }).path ??
          (first as { host?: string }).host ??
          "localhost")
        : typeof args[1] === "string"
          ? args[1]
          : "localhost";
    if (typeof first === "object" && first !== null && (first as { path?: string }).path)
      return (realConnect as (...a: unknown[]) => net.Socket).apply(this, args);
    try {
      assertLocalTarget(
        `http://${host.includes(":") && !host.startsWith("[") ? `[${host}]` : host}/`,
      );
    } catch {
      throw new Error("The local load and soak check connects to nothing outside this computer.");
    }
    return (realConnect as (...a: unknown[]) => net.Socket).apply(this, args);
  } as typeof net.Socket.prototype.connect;
  try {
    return await work();
  } finally {
    globalThis.fetch = realFetch;
    net.Socket.prototype.connect = realConnect;
  }
}

// ---------------------------------------------------------------------------------------------
// Helpers

type Tally = { ok: number; failed: number; latencies: number[]; elapsedMs: number };

const newTally = (): Tally => ({ ok: 0, failed: 0, latencies: [], elapsedMs: 0 });

async function timed(tally: Tally, work: () => Promise<boolean>): Promise<void> {
  const from = performance.now();
  let ok: boolean;
  try {
    ok = await work();
  } catch {
    ok = false;
  }
  tally.latencies.push(performance.now() - from);
  if (ok) tally.ok++;
  else tally.failed++;
}

async function measure(tally: Tally, work: () => Promise<void>): Promise<void> {
  const from = performance.now();
  await work();
  tally.elapsedMs += performance.now() - from;
}

const summary = (name: string, tally: Tally) =>
  summarizeWorkload(name, {
    ok: tally.ok,
    failed: tally.failed,
    elapsedMs: tally.elapsedMs,
    latenciesMs: tally.latencies,
  });

/** Runs `workers` loops, each doing `each` operations one after the other. */
async function concurrently(
  workers: number,
  each: number,
  op: (worker: number, n: number) => Promise<void>,
) {
  await Promise.all(
    Array.from({ length: workers }, async (_, worker) => {
      for (let n = 0; n < each; n++) await op(worker, n);
    }),
  );
}

const person = (i: number) => `load-person-${i}`;
const project = (i: number) => `load-project-${i}`;
const bot = (i: number) => `load-bot-${i}`;

async function seed(db: EmptyDatabase) {
  const files = JSON.stringify({ "src/index.ts": "x".repeat(PROJECT_BYTES) });
  for (let i = 0; i < PEOPLE; i++) {
    await db.query(
      `insert into "user" (id, name, email, "emailVerified") values ($1, $2, $3, true)`,
      [person(i), `Person ${i}`, `${person(i)}@example.test`],
    );
    await db.query("insert into user_projects (id, user_id, name) values ($1, $2, $3)", [
      project(i),
      person(i),
      `Project ${i}`,
    ]);
    await db.query(
      "insert into project_workspaces (project_id, user_id, files, revision) values ($1, $2, $3::jsonb, 1)",
      [project(i), person(i), files],
    );
    await db.query(
      "insert into user_bots (id, user_id, name, repo, personality) values ($1, $2, $3, $4, '')",
      [bot(i), person(i), `Bot ${i}`, "example/repo"],
    );
    await db.query("insert into user_bot_chats (bot_id, user_id, entries) values ($1, $2, '[]')", [
      bot(i),
      person(i),
    ]);
  }
}

const one = async (query: Query, text: string, params: unknown[]) =>
  (await query(text, params))[0] as Record<string, unknown> | undefined;

// ---------------------------------------------------------------------------------------------
// Workloads. Each returns whether the operation did what it should.

/** Saves a project the way the editor does: only on the revision it last read. */
async function saveProject(query: Query, i: number, seen: Map<number, number>): Promise<boolean> {
  const base = seen.get(i) ?? 1;
  const row = await one(
    query,
    "update project_workspaces set revision = revision + 1, updated_at = now() where project_id = $1 and user_id = $2 and revision = $3 returning revision",
    [project(i), person(i), base],
  );
  if (!row) {
    // Somebody saved first: read again, as the editor does on a conflict.
    const fresh = await one(
      query,
      "select revision from project_workspaces where project_id = $1 and user_id = $2",
      [project(i), person(i)],
    );
    seen.set(i, Number(fresh?.revision ?? base));
    return fresh !== undefined;
  }
  seen.set(i, Number(row.revision));
  return true;
}

async function readProject(query: Query, i: number): Promise<boolean> {
  const row = await one(
    query,
    "select files, revision from project_workspaces where project_id = $1 and user_id = $2",
    [project(i), person(i)],
  );
  return row !== undefined;
}

async function writeChat(query: Query, i: number, line: number): Promise<boolean> {
  const rows = await query(
    "update user_bot_chats set entries = (entries::jsonb || $3::jsonb)::text, last_line = $4, updated_at = now() where bot_id = $1 and user_id = $2 returning bot_id",
    [bot(i), person(i), JSON.stringify([{ role: "user", text: `line ${line}` }]), `line ${line}`],
  );
  return rows.length === 1;
}

async function readChat(query: Query, i: number): Promise<boolean> {
  const row = await one(
    query,
    "select entries from user_bot_chats where bot_id = $1 and user_id = $2",
    [bot(i), person(i)],
  );
  return row !== undefined;
}

const SHIPPED = readdirSync(new URL("../../../migrations/", import.meta.url)).filter((name) =>
  name.endsWith(".sql"),
);

async function healthOnce(query: Query): Promise<boolean> {
  const from = performance.now();
  const rows = await query("select * from _migrations", []);
  const report = healthReport({
    version: "0.0.0-load-soak",
    commit: null,
    database: {
      source: "pglite",
      applied: rows.map((row) => String(row.name)),
      since: null,
      ms: performance.now() - from,
    },
    saved: null,
    copies: null,
    shipped: SHIPPED,
  });
  return report.status === 200 && report.body.ok;
}

const jobPayload = { mode: "composer", instruction: "x", history: [], files: [] } as const;

function startJob(query: Query, id: string, userId: string, cap: number) {
  return insertQueuedJob(
    query,
    {
      id,
      userId,
      projectId: null,
      kind: "composer",
      agentId: null,
      instruction: "load soak",
      payload: { ...jobPayload, history: [], files: [] },
    },
    cap,
  );
}

// ---------------------------------------------------------------------------------------------
// Invariants

async function rateLimitInvariant(
  db: EmptyDatabase,
  people: number,
  invariants: InvariantResult[],
  tally: Tally,
) {
  const sql = { query: (text: string, params?: unknown[]) => db.query(text, params ?? []) };
  const limit = LIMITS.composer;
  const now = Date.now();
  const allowed = new Map<number, number>();
  const calls = limit * 3;
  resetPrune();
  await measure(tally, () =>
    Promise.all(
      Array.from({ length: PEOPLE }, (_, account) =>
        concurrently(Math.max(2, Math.ceil(people / PEOPLE)), calls, async () => {
          await timed(tally, async () => {
            const ok = await countWith(sql, `composer:${person(account)}`, limit, 60_000, now);
            if (ok) allowed.set(account, (allowed.get(account) ?? 0) + 1);
            return true;
          });
        }),
      ),
    ).then(() => undefined),
  );
  const counts = [...allowed.values()];
  const most = counts.length ? Math.max(...counts) : 0;
  const least = counts.length === PEOPLE ? Math.min(...counts) : 0;
  invariants.push({
    id: "rate-limit-never-over-limit",
    workload: "rate-limit",
    ok: most <= limit && least === limit,
    detail: `${PEOPLE} accounts, each counted by ${Math.max(2, Math.ceil(people / PEOPLE))} workers at once, sent ${calls * Math.max(2, Math.ceil(people / PEOPLE))} Composer counts each against a limit of ${limit} a minute: each was let through ${least} to ${most} times.`,
  });
  // Other people's counts are separate.
  const rows = await db.query(
    "select count(distinct key)::int as keys from rate_limit_counts where key like 'composer:load-person-%'",
    [],
  );
  invariants.push({
    id: "rate-limit-keys-apart",
    workload: "rate-limit",
    ok: Number(rows[0]?.keys) === PEOPLE,
    detail: `${Number(rows[0]?.keys)} of ${PEOPLE} people have a count of their own.`,
  });
}

async function jobSlotInvariant(
  query: Query,
  round: string,
  invariants: InvariantResult[],
  tally: Tally,
) {
  for (const cap of [1, 3]) {
    const userId = person(cap);
    const tries = 12;
    const results: boolean[] = [];
    await measure(tally, () =>
      Promise.all(
        Array.from({ length: tries }, (_, n) =>
          timed(tally, async () => {
            results.push(await startJob(query, `load-job-${round}-${cap}-${n}`, userId, cap));
            return true;
          }),
        ),
      ).then(() => undefined),
    );
    const live = await query(
      "select slot from user_jobs where user_id = $1 and status in ('queued','running','paused') and slot is not null order by slot",
      [userId],
    );
    const slots = live.map((row) => Number(row.slot));
    const distinct = new Set(slots).size === slots.length;
    const started = results.filter(Boolean).length;
    invariants.push({
      id: `job-slots-cap-${cap}-${round}`,
      workload: "job-slots",
      ok: live.length <= cap && distinct && started === live.length && started === cap,
      detail: `${tries} starts at once for one account with ${cap} slot${cap === 1 ? "" : "s"}: ${started} queued, ${live.length} live, slots ${slots.join(",") || "none"}${distinct ? "" : ", repeated"}.`,
    });
    await query("update user_jobs set status = 'done', slot = null where user_id = $1", [userId]);
  }
}

async function revisionInvariant(query: Query, invariants: InvariantResult[]) {
  const rows = await query(
    "select count(*)::int as projects, min(revision)::int as lowest from project_workspaces where project_id like 'load-project-%'",
    [],
  );
  invariants.push({
    id: "projects-saved",
    workload: "projects-and-chats",
    ok: Number(rows[0]?.projects) === PEOPLE && Number(rows[0]?.lowest) > 1,
    detail: `${Number(rows[0]?.projects)} projects, each saved at least once (lowest revision ${Number(rows[0]?.lowest)}).`,
  });
}

// ---------------------------------------------------------------------------------------------
// The check

function sampleMemory(round: number): MemorySample {
  const usage = process.memoryUsage();
  return {
    round,
    rssBytes: usage.rss,
    heapUsedBytes: usage.heapUsed,
    externalBytes: usage.external + usage.arrayBuffers,
  };
}

function collectGarbage(): boolean {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (typeof gc !== "function") return false;
  gc();
  gc();
  return true;
}

export async function runLoadSoakCheck(options: LoadSoakOptions = {}): Promise<LoadSoakReport> {
  assertLocalTarget(options.target);
  const burstPeople = options.burstPeople ?? 32;
  const soakRounds = options.soakRounds ?? 6;
  const soakOpsPerRound = options.soakOpsPerRound ?? 400;
  const budgets = options.budgets ?? PROPOSED_BUDGETS;
  for (const [name, value, max] of [
    ["burstPeople", burstPeople, 500],
    ["soakRounds", soakRounds, 100],
    ["soakOpsPerRound", soakOpsPerRound, 20_000],
  ] as const)
    if (!Number.isInteger(value) || value < 1 || value > max)
      throw new RangeError(`${name} is a whole number from 1 to ${max}.`);

  const startedAt = new Date().toISOString();
  const started = performance.now();
  return withoutNetwork(async () => {
    const db = await emptyDatabase();
    const query = db.query;
    const invariants: InvariantResult[] = [];
    try {
      await seed(db);

      // Burst
      const rate = newTally();
      await rateLimitInvariant(db, burstPeople, invariants, rate);

      const projects = newTally();
      const seen = new Map<number, number>();
      await measure(projects, () =>
        concurrently(Math.max(burstPeople, PEOPLE), 10, async (worker, n) => {
          const i = worker % PEOPLE;
          await timed(projects, () =>
            n % 3 === 2 ? readProject(query, i) : saveProject(query, i, seen),
          );
          await timed(projects, () => (n % 2 === 0 ? writeChat(query, i, n) : readChat(query, i)));
        }),
      );
      await revisionInvariant(query, invariants);

      const jobs = newTally();
      await jobSlotInvariant(query, "burst", invariants, jobs);

      const health = newTally();
      await measure(health, () =>
        concurrently(burstPeople, 10, async () => {
          await timed(health, () => healthOnce(query));
        }),
      );

      // Soak
      const memory: MemorySample[] = [];
      const rounds: WorkloadSummary[] = [];
      const garbageCollected = collectGarbage();
      memory.push(sampleMemory(0));
      const soakSeen = new Map<number, number>();
      for (let round = 1; round <= soakRounds; round++) {
        const tally = newTally();
        const sql = { query: (text: string, params?: unknown[]) => db.query(text, params ?? []) };
        await measure(tally, () =>
          concurrently(Math.min(burstPeople, 16), Math.ceil(soakOpsPerRound / 16), async (w, n) => {
            const i = (w + round) % PEOPLE;
            const kind = (w + n) % 5;
            await timed(tally, async () => {
              if (kind === 0)
                return countWith(sql, `save:${person(i)}`, LIMITS.save, 60_000, Date.now());
              if (kind === 1) return saveProject(query, i, soakSeen);
              if (kind === 2) return readProject(query, i);
              if (kind === 3) return writeChat(query, i, round * 1000 + n);
              return healthOnce(query);
            });
          }),
        );
        if (round % 2 === 0) await jobSlotInvariant(query, `soak-${round}`, invariants, tally);
        rounds.push(summary(`soak-round-${round}`, tally));
        collectGarbage();
        memory.push(sampleMemory(round));
      }

      // Rate-limit rows stay bounded by pruning; record how many there are.
      const kept = await db.query("select count(*)::int as rows from rate_limit_counts", []);
      invariants.push({
        id: "rate-limit-rows-bounded",
        workload: "soak",
        ok: Number(kept[0]?.rows) <= PEOPLE * 2 * 4,
        detail: `${Number(kept[0]?.rows)} rate-limit rows after the soak, for ${PEOPLE} people.`,
      });

      const burst = [
        summary("rate-limit", rate),
        summary("projects-and-chats", projects),
        summary("job-slots", jobs),
        summary("health", health),
      ];
      const growth = memoryGrowth(memory);
      const verdict = judgeLoadSoak(
        { workloads: [...burst, ...rounds], invariants, memory: growth },
        budgets,
      );
      return {
        kind: "aperture-local-load-soak",
        note: NOTE,
        database: "PGLite in memory, disposable",
        node: process.version,
        startedAt,
        settings: { burstPeople, soakRounds, soakOpsPerRound },
        documentedLimits: {
          dbConnectionsPerPool: poolSize(process.env.APERTURE_DB_CONNECTIONS),
          poolsPerServer: 2,
          plainPostgresConnections: 100,
          rateLimitsPerMinute: {
            composer: LIMITS.composer,
            save: LIMITS.save,
            open: LIMITS.open,
            publicCheck: LIMITS.publicCheck,
          },
          backgroundJobSlots: "1 live background job per account on Hobby and Pro, 3 on Team",
        },
        burst,
        soak: { rounds, memory, garbageCollected },
        invariants,
        budgets,
        verdict,
        totalMs: Math.round(performance.now() - started),
        passed: verdict.passed,
      };
    } finally {
      await db.close();
    }
  });
}

export { memoryGrowth };
