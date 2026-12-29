import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { EARLY_TAP_MS, EARLY_TAP_SCRIPT, repeatEarlyTap } from "./early-tap.ts";

/** A button of the page, with its mark, and how often it was pressed by the page itself. */
function button(name: string) {
  let mark: string | null = name;
  const it = {
    pressed: 0,
    getAttribute: () => mark,
    removeAttribute: () => void (mark = null),
    click: () => void it.pressed++,
    /** What the browser finds from a tap on it. */
    closest: (selector: string) => (selector === "[data-early]" && mark ? it : null),
  };
  return it;
}

/** A page whose scripts are not there yet: only the one in its head has run. */
function page() {
  const listeners = new Map<string, (event: object) => void>();
  const window: Parameters<typeof repeatEarlyTap>[1] = {};
  vm.runInNewContext(EARLY_TAP_SCRIPT, {
    window,
    document: {
      addEventListener: (type: string, run: (event: object) => void) => listeners.set(type, run),
    },
    Date,
  });
  return {
    tap: (target: object) => listeners.get("click")!({ target }),
    type: () => listeners.get("input")!({ target: {} }),
    works: (it: ReturnType<typeof button>, later = 0) => {
      repeatEarlyTap(it, window, Date.now() + later);
      return it.pressed;
    },
  };
}

test("a tap before the page's scripts are there is done once the button works, and once only", () => {
  const early = page();
  const menu = button("menu");
  early.tap(menu);
  early.tap(menu);
  assert.equal(early.works(menu), 1);
  assert.equal(early.works(menu), 1, "not again");
  // A tap that the button answers itself is not kept for a button that comes later.
  early.tap(menu);
  assert.equal(early.works(button("menu")), 0);
});

test("the tap is for the button it was on, also when the page built that one anew", () => {
  const early = page();
  early.tap(button("menu"));
  assert.equal(early.works(button("theme")), 0);
  assert.equal(early.works(button("menu")), 1);
});

test("a tap is let go once the person did something else, or when it is long ago", () => {
  const elsewhere = page();
  const menu = button("menu");
  elsewhere.tap(menu);
  elsewhere.tap({ closest: () => null });
  assert.equal(elsewhere.works(menu), 0);

  const typed = page();
  const second = button("menu");
  typed.tap(second);
  typed.type();
  assert.equal(typed.works(second), 0);

  const old = page();
  const third = button("menu");
  old.tap(third);
  assert.equal(old.works(third, EARLY_TAP_MS + 1), 0);
});

test("nothing tapped, no button, or a target that is no element: nothing happens", () => {
  assert.equal(page().works(button("menu")), 0);
  assert.doesNotThrow(() => repeatEarlyTap(null, {}));
  assert.doesNotThrow(() => page().tap({}));
});
