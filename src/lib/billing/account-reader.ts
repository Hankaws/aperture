/** What the page knows about the account that is open. */
export type AccountState<A> = {
  userId: string | null;
  /** The last one read. An outage keeps it: a plan and its keys don't go away with the connection. */
  account: A | null;
  loading: boolean;
  /** Why the last read brought nothing. Without an answer, another one follows by itself. */
  failed: "no-answer" | "signed-out" | null;
};

type Ports<A> = {
  read: () => Promise<A>;
  /** Told whenever the account is read, changed or closed. */
  note?: (account: A | null) => void;
  retryMs?: readonly number[];
};

/** Pauses before a read without an answer is tried again; the last one repeats. */
const RETRY_MS = [2_000, 5_000, 15_000, 45_000, 120_000];

const CLOSED = { userId: null, account: null, loading: false, failed: null } as const;

const signedOut = (error: unknown) => error instanceof Error && error.message === "Unauthorized";

/**
 * One account for the whole page. Every part that shows something of it shares one read, and one
 * that fails is tried again, so a moment without the server doesn't take the model menu away until
 * the page is loaded again.
 */
export function createAccountReader<A>(ports: Ports<A>) {
  let state: AccountState<A> = CLOSED;
  // Goes up when the person changes or the account is set by hand: an older answer then counts no more.
  let epoch = 0;
  let misses = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let flight: Promise<A | null> | null = null;
  let next: Promise<A | null> | null = null;
  const listeners = new Set<() => void>();

  function put(change: Partial<AccountState<A>>) {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  }

  function clearTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function keep(account: A) {
    ports.note?.(account);
    // The same one stays the same object, so nothing on the page is drawn again for it.
    const same = state.account && JSON.stringify(state.account) === JSON.stringify(account);
    put({ account: same ? state.account : account, failed: null });
  }

  async function readOnce(): Promise<A | null> {
    const token = epoch;
    clearTimer();
    put({ loading: true });
    try {
      const account = await ports.read();
      if (token !== epoch) return state.account;
      misses = 0;
      keep(account);
      return account;
    } catch (error) {
      if (token !== epoch) return state.account;
      // Signed out elsewhere: nothing of the account stays on the page, and asking again is no use.
      if (signedOut(error)) {
        ports.note?.(null);
        put({ account: null, failed: "signed-out" });
        return null;
      }
      misses++;
      put({ failed: "no-answer" });
      if (listeners.size) {
        const pauses = ports.retryMs ?? RETRY_MS;
        timer = setTimeout(() => void join(), pauses[Math.min(misses, pauses.length) - 1]);
      }
      return null;
    } finally {
      if (token === epoch) put({ loading: false });
    }
  }

  /** The read under way, or a new one. */
  function join(): Promise<A | null> {
    if (!state.userId) return Promise.resolve(null);
    if (flight) return flight;
    const mine: Promise<A | null> = readOnce().finally(() => {
      if (flight === mine) flight = null;
    });
    flight = mine;
    return mine;
  }

  return {
    state: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        // Nobody shows the account any more.
        if (!listeners.size) clearTimer();
      };
    },
    /** A part of the page that shows the account came up, for this person. */
    open(userId: string | null) {
      if (userId !== state.userId) {
        epoch++;
        misses = 0;
        flight = null;
        next = null;
        clearTimer();
        if (state.account || !userId) ports.note?.(null);
        put({ ...CLOSED, userId });
      }
      void join();
    },
    /** Something may have changed the account just now: an answer already on its way can be too old. */
    refresh(): Promise<A | null> {
      if (!flight) return join();
      const mine: Promise<A | null> = (next ??= flight.then(() => {
        if (next === mine) next = null;
        return join();
      }));
      return mine;
    },
    /** What the server answered to a change made here. */
    set(account: A | null) {
      epoch++;
      misses = 0;
      flight = null;
      next = null;
      clearTimer();
      ports.note?.(account);
      put({ account, loading: false, failed: null });
    },
    /** The browser is online again: a read that failed doesn't wait for its pause. */
    online() {
      if (state.failed === "no-answer") void join();
    },
  };
}
