import type { Text } from "@codemirror/state";
import type { LineMark } from "./marks";
import { ED, SYN } from "./theme.ts";

export function paintMinimap(
  host: HTMLElement,
  doc: Text,
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
  marks: LineMark[] = [],
) {
  const h = host.clientHeight || 200;
  const w = host.clientWidth || 52;
  const max = Math.min(doc.lines, 900);
  const lines = doc.iterLines(1, max + 1);
  const lineH = h / Math.max(max, 1);
  const bars: string[] = [];
  for (let i = 0; i < max; i += 1) {
    const t = lines.next().value.trim();
    if (!t) continue;
    const comment = t.startsWith("//") || t.startsWith("#") || t.startsWith("*");
    const width = Math.min(w - 8, Math.max(6, t.length * 1.15));
    bars.push(
      `<i style="top:${(i * lineH).toFixed(2)}px;width:${width.toFixed(1)}px;height:${Math.max(1, lineH - 0.4).toFixed(2)}px;opacity:${comment ? 0.4 : 0.28};background:${comment ? SYN.comment : ED.fg}"></i>`,
    );
  }
  // A tick per marked line, at the line's place in the whole file, so problems below the fold show.
  const total = doc.lines;
  const ticks = [...new Map(marks.map((mark) => [mark.line, mark])).values()].map((mark) => {
    const worst = marks.some((m) => m.line === mark.line && m.severity === "error")
      ? "error"
      : "warning";
    const top = Math.min(h - 3, ((mark.line - 1) / total) * h);
    return `<b class="aperture-minimap-mark" style="top:${top.toFixed(1)}px;background:${worst === "error" ? ED.squiggleError : ED.squiggleWarn}"></b>`;
  });
  host.innerHTML = `<span class="aperture-minimap-slider"></span>${bars.join("")}${ticks.join("")}`;
  moveMinimapSlider(host, scrollTop, clientHeight, scrollHeight, h);
}

/** Scrolling changes the viewport, not the file's bars or diagnostics. */
export function moveMinimapSlider(
  host: HTMLElement,
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
  h = host.clientHeight || 200,
) {
  const slider = host.querySelector<HTMLElement>(".aperture-minimap-slider");
  if (!slider) return;
  const ratio = scrollHeight > 0 ? clientHeight / scrollHeight : 1;
  const top = scrollHeight > 0 ? (scrollTop / scrollHeight) * h : 0;
  slider.style.top = `${top.toFixed(1)}px`;
  slider.style.height = `${Math.max(12, h * ratio).toFixed(1)}px`;
}

export function minimapScrollTo(host: HTMLElement, clientY: number, scrollHeight: number): number {
  const rect = host.getBoundingClientRect();
  const y = Math.min(Math.max(clientY - rect.top, 0), rect.height);
  const ratio = rect.height > 0 ? y / rect.height : 0;
  return ratio * scrollHeight;
}
