import { test } from "node:test";
import assert from "node:assert/strict";
import { SignInWindow, type SignInWindowClock, type WatchedWindow } from "./sign-in-window.ts";

const ORIGIN = "https://aperturesais.grok.me";

/** A fake clock and message bus, advanced by hand. */
function fakeClock() {
  let now = 0;
  const ticks: Array<() => void> = [];
  const listeners: Array<(origin: string, data: unknown) => void> = [];
  const clock: SignInWindowClock = {
    now: () => now,
    every: (fn) => {
      ticks.push(fn);
      return () => ticks.splice(ticks.indexOf(fn), 1);
    },
    onMessage: (fn) => {
      listeners.push(fn);
      return () => listeners.splice(listeners.indexOf(fn), 1);
    },
  };
  return {
    clock,
    advance(ms: number) {
      const end = now + ms;
      while (now < end) {
        now = Math.min(end, now + SignInWindow.TICK_MS);
        for (const fn of [...ticks]) fn();
      }
    },
    post(origin: string, data: unknown) {
      for (const fn of [...listeners]) fn(origin, data);
    },
    get listening() {
      return listeners.length + ticks.length;
    },
  };
}

function fakeWindow() {
  const visits: string[] = [];
  const win: WatchedWindow & { visits: string[]; closed: boolean } = {
    closed: false,
    visits,
    location: { replace: (url: string) => void visits.push(url) },
    close() {
      win.closed = true;
    },
  };
  return win;
}

function watch(win: WatchedWindow, clock: SignInWindowClock, phases: string[] = []) {
  return SignInWindow.watch(win, {
    origin: ORIGIN,
    clock,
    startUrl: (attempt) => SignInWindow.startUrl(ORIGIN, "grok-google", "/app", attempt),
    onPhase: (phase) => phases.push(phase),
  });
}

test("the notice comes 30 s before the broker's 5-minute state cookie expires", () => {
  assert.equal(SignInWindow.BROKER_STATE_TTL_MS, 300_000);
  assert.equal(SignInWindow.NOTICE_AFTER_MS, 270_000);
  assert.equal(SignInWindow.phase(269_999), "fresh");
  assert.equal(SignInWindow.phase(270_000), "expiring");
  assert.equal(SignInWindow.phase(299_999), "expiring");
  assert.equal(SignInWindow.phase(300_000), "expired");
  assert.equal(SignInWindow.NOTICES.fresh, null);
  assert.match(SignInWindow.NOTICES.expiring!, /restart sign-in/i);
  assert.match(SignInWindow.NOTICES.expired!, /expired/);
});

test("the window is never reloaded or closed on its own while sign-in is under way", async () => {
  const t = fakeClock();
  const win = fakeWindow();
  const phases: string[] = [];
  const w = watch(win, t.clock, phases);
  t.advance(SignInWindow.NOTICE_AFTER_MS - SignInWindow.TICK_MS);
  assert.deepEqual(phases, ["fresh"]);
  t.advance(SignInWindow.TICK_MS);
  assert.deepEqual(phases, ["fresh", "expiring"], "the notice shows at 4:30");
  t.advance(30_000);
  assert.deepEqual(phases, ["fresh", "expiring", "expired"], "expired at 5:00");
  t.advance(60 * 60_000);
  assert.deepEqual(win.visits, [], "an hour on, the window was never sent anywhere");
  assert.equal(win.closed, false, "and never closed");
  assert.equal(phases.length, 3, "phases are reported once each");
  // The person can still finish (for example after logging in to X in the same window).
  t.post(ORIGIN, { source: "grok-auth-popup", ok: true, token: null });
  assert.deepEqual(await w.result, { kind: "signed-in" });
  assert.equal(t.listening, 0, "stops watching once settled");
});

test("only Restart starts the window again, with a fresh 5 minutes", async () => {
  const t = fakeClock();
  const win = fakeWindow();
  const phases: string[] = [];
  const w = watch(win, t.clock, phases);
  t.advance(SignInWindow.BROKER_STATE_TTL_MS);
  assert.deepEqual(phases, ["fresh", "expiring", "expired"]);
  w.restart();
  assert.equal(win.visits.length, 1);
  assert.match(win.visits[0]!, /\/api\/sign-in-window\?providerId=grok-google&next=%2Fapp&attempt=2$/);
  assert.equal(phases.at(-1), "fresh", "the notice clears on restart");
  t.advance(SignInWindow.NOTICE_AFTER_MS - SignInWindow.TICK_MS);
  assert.equal(phases.at(-1), "fresh", "the restarted start gets its own 4:30");
  t.advance(SignInWindow.TICK_MS);
  assert.equal(phases.at(-1), "expiring");
  assert.equal(win.visits.length, 1, "and is not restarted again without a click");
  t.post(ORIGIN, { source: "grok-auth-popup", ok: true, token: null });
  assert.deepEqual(await w.result, { kind: "signed-in" });
});

test("Restart can move to a new window when the old one is closed or cut off", async () => {
  const t = fakeClock();
  const win = fakeWindow();
  const w = watch(win, t.clock);
  t.advance(1_000);
  win.closed = true;
  t.advance(SignInWindow.BROKER_STATE_TTL_MS);
  const fresh = fakeWindow();
  w.restart(fresh);
  assert.deepEqual(win.visits, [], "the closed window is left alone");
  assert.equal(fresh.visits.length, 1);
  t.advance(SignInWindow.DETACHED_WAIT_MS - 1_000);
  t.post(ORIGIN, { source: "grok-auth-popup", ok: true, token: null });
  assert.deepEqual(await w.result, { kind: "signed-in" }, "the closed timer restarted with the new window");
});

test("cancel stops watching without touching the window", async () => {
  const t = fakeClock();
  const win = fakeWindow();
  const w = watch(win, t.clock);
  w.cancel();
  w.restart();
  assert.deepEqual(await w.result, { kind: "cancelled" });
  assert.deepEqual(win.visits, [], "a settled watch ignores restart");
  assert.equal(win.closed, false);
  assert.equal(t.listening, 0);
});

test("a failed callback reports its code; messages from other origins are ignored", async () => {
  const t = fakeClock();
  const win = fakeWindow();
  const done = watch(win, t.clock).result;
  t.post("https://evil.example", { source: "grok-auth-popup", ok: true, token: null });
  t.post(ORIGIN, { source: "something-else", ok: true });
  t.post(ORIGIN, {
    source: "grok-auth-popup",
    ok: false,
    token: null,
    error: "account_not_linked",
  });
  assert.deepEqual(await done, { kind: "failed", error: "account_not_linked" });
});

test("a window sent to /login?error=... finishes with that code and closes", async () => {
  const t = fakeClock();
  const win = fakeWindow();
  let at: string | null = null;
  const done = SignInWindow.watch(win, {
    origin: ORIGIN,
    clock: t.clock,
    startUrl: (attempt) => SignInWindow.startUrl(ORIGIN, "grok-x", "/app", attempt),
    peek: () => at,
  }).result;
  t.advance(2_000);
  at = "https://evil.example/login?error=x";
  t.advance(1_000);
  at = ORIGIN + "/login?error=access_denied";
  t.advance(1_000);
  assert.deepEqual(await done, { kind: "failed", error: "access_denied" });
  assert.equal(win.closed, true);
});

test("a window cut off by X's opener policy still signs in via the channel", async () => {
  const t = fakeClock();
  const win = fakeWindow();
  const done = watch(win, t.clock).result;
  t.advance(1_000);
  win.closed = true; // what the opener sees once x.com/i/flow/login loads
  t.advance(6 * 60_000);
  assert.deepEqual(win.visits, [], "a cut-off window is never restarted");
  t.post(ORIGIN, { source: "grok-auth-popup", ok: true, token: null });
  assert.deepEqual(await done, { kind: "signed-in" });
});

test("a window that stays closed settles as closed after DETACHED_WAIT_MS", async () => {
  const t = fakeClock();
  const win = fakeWindow();
  const done = watch(win, t.clock).result;
  win.closed = true;
  t.advance(SignInWindow.DETACHED_WAIT_MS + SignInWindow.TICK_MS);
  assert.deepEqual(await done, { kind: "closed" });
});

test("the deployed finish page never carries the session token", () => {
  assert.deepEqual(SignInWindow.finishMessage(null, "secret-token", false), {
    source: "grok-auth-popup",
    ok: true,
    token: null,
  });
  assert.deepEqual(SignInWindow.finishMessage(null, "secret-token", true).token, "secret-token");
  assert.equal(SignInWindow.finishMessage(null, null, false).ok, false);
  assert.deepEqual(SignInWindow.finishMessage("state_mismatch", "secret-token", true), {
    source: "grok-auth-popup",
    ok: false,
    token: null,
    error: "state_mismatch",
  });
});

test("parseMessage keeps older preview messages working", () => {
  assert.equal(SignInWindow.parseMessage({ source: "grok-auth-popup", token: "t" })?.ok, true);
  assert.equal(SignInWindow.parseMessage({ source: "grok-auth-popup", token: null })?.ok, false);
  assert.equal(SignInWindow.parseMessage("grok-auth-popup"), null);
});

test("next is a same-origin path only", () => {
  assert.equal(SignInWindow.safeNext("/app"), "/app");
  assert.equal(SignInWindow.safeNext("//evil.example"), "/");
  assert.equal(SignInWindow.safeNext("https://evil.example"), "/");
  assert.equal(SignInWindow.safeNext("/\\evil.example"), "/");
  assert.equal(SignInWindow.safeNext(null), "/");
});

test("errorDestination adds the code the sign-in page explains", () => {
  assert.equal(
    SignInWindow.errorDestination("/login", "state_mismatch"),
    "/login?error=state_mismatch",
  );
  assert.equal(
    SignInWindow.errorDestination("/login?next=%2Fapp", "x"),
    "/login?next=%2Fapp&error=x",
  );
});
