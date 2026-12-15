/** Composer plans first, remembered in this browser. "0" means edit straight away. */
export const PLAN_FIRST_KEY = "aperture-plan-first";
export const PLAN_FIRST_EVENT = "aperture-plan-first";
export const COMPOSER_CHOICE_EVENT = "aperture-composer-choice";

export type ComposerChoice = "ask" | "plan" | "edit";

/** Ask is for this page only. Plan and Edit survive a reload. */
let published: ComposerChoice | null = null;

export function readPlanFirst(read: () => string | null = () => window.localStorage.getItem(PLAN_FIRST_KEY)): boolean {
  try {
    return read() !== "0";
  } catch {
    return true;
  }
}

export function readComposerChoice(): ComposerChoice {
  if (published) return published;
  return readPlanFirst() ? "plan" : "edit";
}

export function publishComposerChoice(next: ComposerChoice) {
  published = next;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(COMPOSER_CHOICE_EVENT));
}

export function writePlanFirst(on: boolean, write: (value: string) => void = (value) => window.localStorage.setItem(PLAN_FIRST_KEY, value)) {
  try {
    write(on ? "1" : "0");
  } catch {
    // Storage blocked: the page still holds the choice.
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PLAN_FIRST_EVENT));
}
