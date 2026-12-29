import { Text } from "@codemirror/state";
import assert from "node:assert/strict";
import test from "node:test";
import { moveMinimapSlider, paintMinimap } from "./minimap.ts";

test("scrolling moves the slider without rebuilding line bars or diagnostics", () => {
  let html = "";
  let paints = 0;
  const style = { top: "", height: "" };
  const host = {
    clientHeight: 600,
    clientWidth: 40,
    set innerHTML(value: string) {
      html = value;
      paints++;
    },
    querySelector: (selector: string) =>
      selector === ".aperture-minimap-slider" && html.includes("aperture-minimap-slider")
        ? { style }
        : null,
  } as unknown as HTMLElement;

  moveMinimapSlider(host, 0, 600, 0);
  assert.equal(paints, 0);
  paintMinimap(host, Text.of(Array(5000).fill("let x = 1;")), 0, 600, 40000, [
    { line: 2501, severity: "error", message: "example" },
  ]);
  assert.equal(html.match(/<i /g)?.length, 900);
  assert.match(html, /aperture-minimap-mark" style="top:300\.0px/);
  assert.equal(style.height, "12.0px");
  for (let i = 1; i <= 50; i++) {
    moveMinimapSlider(host, i * 100, 600, 40000);
    assert.equal(style.top, `${(i * 1.5).toFixed(1)}px`);
  }
  assert.equal(paints, 1);
  moveMinimapSlider(host, 600, 600, 1200);
  assert.deepEqual(style, { top: "300.0px", height: "300.0px" });
  paintMinimap(host, Text.of(["edited"]), 0, 600, 0);
  assert.equal(paints, 2);
  assert.equal(html.match(/<i /g)?.length, 1);
  assert.doesNotMatch(html, /aperture-minimap-mark/);
  assert.deepEqual(style, { top: "0.0px", height: "600.0px" });
});
