/** Email saved for a paid plan that is not for sale yet. It stays in this browser. */
const KEY = "aperture-plan-waitlist";

export type WaitlistPlan = "pro" | "team";

export type WaitlistStore = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

type Saved = Partial<Record<WaitlistPlan, string>>;

export function waitlistEmailOk(value: string): boolean {
  const email = value.trim();
  return email.length > 0 && email.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function readAll(store: WaitlistStore): Saved {
  try {
    const raw = store.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Saved;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed;
  } catch {
    return {};
  }
}

export function readWaitlistEmail(plan: WaitlistPlan, store: WaitlistStore): string | null {
  const email = readAll(store)[plan];
  return typeof email === "string" && waitlistEmailOk(email) ? email.trim() : null;
}

/** Removes one plan's saved email. The other plan is left as it was. */
export function clearWaitlistEmail(plan: WaitlistPlan, store: WaitlistStore): void {
  const all = readAll(store);
  delete all[plan];
  store.setItem(KEY, JSON.stringify(all));
}

/** Saves a checked email for one plan. Throws when the address is not usable. */
export function saveWaitlistEmail(plan: WaitlistPlan, email: string, store: WaitlistStore): string {
  const clean = email.trim();
  if (!waitlistEmailOk(clean)) throw new Error("Enter an email address.");
  const all = readAll(store);
  all[plan] = clean;
  store.setItem(KEY, JSON.stringify(all));
  return clean;
}
