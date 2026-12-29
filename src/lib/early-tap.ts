import { useEffect, type RefObject } from "react";

/**
 * On a slow connection a page can be read seconds before its scripts are there, and a tap on a
 * button in that time did nothing. A small script in the page's head remembers the last tap on a
 * button marked `data-early="<name>"`, and the button repeats it once it works.
 *
 * Mark only buttons that can be pressed without harm: links and forms work without scripts.
 */

/** Longer ago than this, the person has moved on, and a menu opening by itself would surprise. */
export const EARLY_TAP_MS = 12_000;

type Holder = { __earlyTap?: { name: string; at: number } | null };

/** Inlined into the document head. A later tap elsewhere, or typing, says the first one is no longer wanted. */
export const EARLY_TAP_SCRIPT =
  "(function(w,d){" +
  'd.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest("[data-early]");' +
  'w.__earlyTap=b?{name:b.getAttribute("data-early"),at:Date.now()}:null},true);' +
  'd.addEventListener("input",function(){w.__earlyTap=null},true)})(window,document)';

type EarlyButton = Pick<HTMLElement, "getAttribute" | "removeAttribute" | "click">;

/** The button works now: takes its mark away, and does what an early tap on it asked for. */
export function repeatEarlyTap(
  button: EarlyButton | null,
  holder: Holder = window as Holder,
  now = Date.now(),
) {
  const name = button?.getAttribute("data-early");
  if (!button || !name) return;
  button.removeAttribute("data-early");
  const tap = holder.__earlyTap;
  if (tap?.name !== name) return;
  holder.__earlyTap = null;
  if (now - tap.at < EARLY_TAP_MS) button.click();
}

/** For a button marked `data-early`. An effect of its own component runs once React has the button. */
export function useEarlyTap(button: RefObject<HTMLButtonElement | null>) {
  useEffect(() => repeatEarlyTap(button.current), [button]);
}
