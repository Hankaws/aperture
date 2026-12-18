import { useEffect, useRef, useState } from "react";
import { Check, Copy, Download, Share2 } from "lucide-react";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  resultCard,
  wrapText,
  type Card,
  type CardInput,
} from "@/lib/github/result-card";

/** The card is drawn dark whatever the page's theme, so a saved picture reads the same everywhere. */
const INK = {
  bg: "#09090b",
  panel: "#111113",
  border: "#27272a",
  fg: "#f4f4f5",
  muted: "#a1a1aa",
  subtle: "#83838c",
  fail: "#f87171",
  warn: "#fbbf24",
  pass: "#6ee7b7",
  skip: "#52525b",
} as const;

const SANS = "'IBM Plex Sans', system-ui, sans-serif";
const MONO = "'IBM Plex Mono', ui-monospace, monospace";
const PAD = 64;
const INNER = CARD_WIDTH - PAD * 2;

function verdictInk(verdict: Card["verdict"]): string {
  return verdict === "red" ? INK.fail : verdict === "look" ? INK.warn : INK.pass;
}

function statusInk(status: string): string {
  return status === "fail"
    ? INK.fail
    : status === "warn"
      ? INK.warn
      : status === "pass"
        ? INK.pass
        : INK.skip;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Draws `card` at CARD_WIDTH × CARD_HEIGHT (times `scale`) on `ctx`. */
function drawCard(ctx: CanvasRenderingContext2D, card: Card, scale = 1) {
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.textBaseline = "alphabetic";
  // Each measure sets its own font: measureText reads whichever font was set last.
  const fit = (font: string) => (s: string) => {
    ctx.font = font;
    return ctx.measureText(s).width;
  };
  const text = (font: string, ink: string, s: string, x: number, y: number) => {
    ctx.font = font;
    ctx.fillStyle = ink;
    ctx.fillText(s, x, y);
  };

  ctx.fillStyle = INK.bg;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  // Header: the name, and which pull request.
  text(`600 26px ${SANS}`, INK.fg, "Aperture", PAD, 64);
  const where = wrapText(card.where, INNER - 200, fit(`400 22px ${MONO}`), 1)[0] ?? "";
  ctx.textAlign = "right";
  text(`400 22px ${MONO}`, INK.muted, where, CARD_WIDTH - PAD, 64);
  ctx.textAlign = "left";

  // The pull request's title and who wrote it.
  let y = 128;
  for (const line of wrapText(card.title, INNER, fit(`600 44px ${SANS}`), 2)) {
    text(`600 44px ${SANS}`, INK.fg, line, PAD, y);
    y += 54;
  }
  text(
    `400 22px ${SANS}`,
    INK.muted,
    wrapText(card.by, INNER, fit(`400 22px ${SANS}`), 1)[0] ?? "",
    PAD,
    y - 12,
  );

  // The verdict, on its colour, in the editor's words.
  const band = y + 12;
  const tone = verdictInk(card.verdict);
  ctx.save();
  ctx.globalAlpha = 0.14;
  ctx.fillStyle = tone;
  roundRect(ctx, PAD, band, INNER, 68, 16);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = tone;
  roundRect(ctx, PAD, band, 8, 68, 4);
  ctx.fill();
  const headMeasure = fit(`600 30px ${SANS}`);
  const head = wrapText(card.headline, INNER - 48, headMeasure, 1)[0] ?? "";
  const headWidth = headMeasure(head);
  text(`600 30px ${SANS}`, tone, head, PAD + 28, band + 45);
  if (card.detail && fit(`400 20px ${SANS}`)(card.detail) <= INNER - 48 - headWidth - 24)
    text(`400 20px ${SANS}`, INK.muted, card.detail, PAD + 28 + headWidth + 24, band + 44);

  // How it moved since the last check, under the verdict, in its direction's colour; the rows
  // close up a little to make room.
  let below = band + 68;
  if (card.since) {
    const ink =
      card.since.tone === "better" ? INK.pass : card.since.tone === "worse" ? INK.fail : INK.muted;
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.arc(PAD + 7, below + 27, 6, 0, Math.PI * 2);
    ctx.fill();
    const line = wrapText(card.since.text, INNER - 28, fit(`500 21px ${SANS}`), 1)[0] ?? "";
    text(`500 21px ${SANS}`, ink, line, PAD + 28, below + 34);
    below += 40;
  }
  const gap = card.since ? 42 : 48;

  // The checks, in two columns of three.
  const column = (INNER - 48) / 2;
  let rowsEnd = below;
  card.rows.forEach((row, i) => {
    const x = PAD + (i >= 3 ? column + 48 : 0);
    const top = below + 36 + (i % 3) * gap;
    ctx.fillStyle = statusInk(row.status);
    ctx.beginPath();
    ctx.arc(x + 7, top - 7, 7, 0, Math.PI * 2);
    ctx.fill();
    const label = wrapText(row.label, column - 28, fit(`600 22px ${SANS}`), 1)[0] ?? "";
    const labelWidth = fit(`600 22px ${SANS}`)(label);
    text(`600 22px ${SANS}`, INK.fg, label, x + 28, top);
    const left = column - 28 - labelWidth - 14;
    if (left > 60)
      text(
        `400 19px ${SANS}`,
        INK.muted,
        wrapText(row.detail, left, fit(`400 19px ${SANS}`), 1)[0] ?? "",
        x + 28 + labelWidth + 14,
        top,
      );
    rowsEnd = Math.max(rowsEnd, top + 12);
  });
  if (card.moreRows) {
    text(`400 18px ${SANS}`, INK.subtle, card.moreRows, PAD + 28, rowsEnd + 26);
    rowsEnd += 30;
  }

  // What changed, as colour: one square a file, red first.
  if (card.files.length) {
    const top = Math.max(rowsEnd + 28, CARD_HEIGHT - 132);
    card.files.forEach((status, i) => {
      ctx.fillStyle = status === "pass" ? INK.border : statusInk(status);
      roundRect(ctx, PAD + i * 20, top, 14, 14, 3);
      ctx.fill();
    });
    const after = PAD + card.files.length * 20 + 10;
    const note = fit(`400 19px ${SANS}`);
    if (after + note(card.filesNote) <= CARD_WIDTH - PAD)
      text(`400 19px ${SANS}`, INK.muted, card.filesNote, after, top + 13);
    else
      text(
        `400 19px ${SANS}`,
        INK.muted,
        wrapText(card.filesNote, INNER, note, 1)[0] ?? "",
        PAD,
        top + 44,
      );
  }

  // Where to read it in full.
  ctx.strokeStyle = INK.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PAD, CARD_HEIGHT - 76);
  ctx.lineTo(CARD_WIDTH - PAD, CARD_HEIGHT - 76);
  ctx.stroke();
  text(
    `400 20px ${MONO}`,
    INK.subtle,
    wrapText(card.url, INNER, fit(`400 20px ${MONO}`), 1)[0] ?? "",
    PAD,
    CARD_HEIGHT - 38,
  );
}

async function cardBlob(input: CardInput): Promise<{ blob: Blob; name: string }> {
  const card = resultCard(input);
  // The page loads its fonts as text needs them; the canvas only gets them once they are in.
  await Promise.all(
    [`600 44px ${SANS}`, `400 20px ${SANS}`, `400 20px ${MONO}`].map((font) =>
      document.fonts.load(font).catch(() => []),
    ),
  );
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH * 2;
  canvas.height = CARD_HEIGHT * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw the picture.");
  drawCard(ctx, card, 2);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new Error("This browser cannot draw the picture.");
  return { blob, name: card.fileName };
}

type Drawn = { blob: Blob; name: string; url: string; file: File; text: string };

/**
 * The result as a picture: a preview of it, then Share (where the device can share a file, as
 * phones can), Save, and Copy (where the browser can put a picture on the clipboard). The picture
 * is drawn once, when the result shows, so each of them is immediate.
 */
export function ResultImage({
  input,
  onShared,
}: {
  input: CardInput;
  /** Called when the picture is shared, saved or copied. */
  onShared?: () => void;
}) {
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [canCopy, setCanCopy] = useState(false);
  const [canShare, setCanShare] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  // `input` is made afresh on each render; what the card says is what decides a redraw.
  const key = JSON.stringify(resultCard(input));
  // The newest input, for the drawing below, which runs again only when `key` changes.
  const latest = useRef(input);
  latest.current = input;

  useEffect(() => {
    setCanCopy(
      typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function",
    );
  }, []);

  useEffect(() => {
    let live = true;
    let url = "";
    const now = latest.current;
    cardBlob(now).then(
      ({ blob, name }) => {
        if (!live) return;
        url = URL.createObjectURL(blob);
        const file = new File([blob], name, { type: "image/png" });
        setDrawn({ blob, name, url, file, text: resultCard(now).shareText });
        setCanShare(
          typeof navigator.canShare === "function" && navigator.canShare({ files: [file] }),
        );
      },
      () => {
        // No preview; Save and Copy still try, and say what went wrong.
      },
    );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [key]);

  async function picture(): Promise<{ blob: Blob; name: string }> {
    return drawn ?? cardBlob(input);
  }

  async function share() {
    if (!drawn) return;
    try {
      await navigator.share({ files: [drawn.file], text: drawn.text });
      setSaid({ ok: true, text: "Shared." });
      onShared?.();
    } catch (error) {
      // Closing the share sheet is not a failure.
      if (error instanceof DOMException && error.name === "AbortError") return;
      setSaid({ ok: false, text: "This device would not share the picture. Save it instead." });
    }
  }

  async function save() {
    try {
      const { blob, name } = await picture();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setSaid({ ok: true, text: "Saved." });
      onShared?.();
    } catch (error) {
      setSaid({
        ok: false,
        text: error instanceof Error ? error.message : "Could not save the picture.",
      });
    }
  }

  async function copy() {
    try {
      // Safari wants the item made inside the click, with the picture still to come.
      const png = picture().then(({ blob }) => blob);
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      setSaid({ ok: true, text: "Copied. Paste it into a post or a chat." });
      onShared?.();
    } catch {
      setSaid({ ok: false, text: "This browser would not copy a picture. Save it instead." });
    }
  }

  const button = buttonVariants({ variant: "outline", size: "sm" });
  return (
    <div className="mt-4">
      {drawn && (
        <img
          src={drawn.url}
          alt={`The picture: ${resultCard(input).headline}`}
          width={600}
          height={315}
          className="aspect-[40/21] w-full rounded-lg border border-border"
          data-result-image=""
        />
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {canShare && (
          <button type="button" onClick={share} className={buttonVariants({ size: "sm" })}>
            <Share2 className="size-3.5" aria-hidden /> Share image
          </button>
        )}
        <button type="button" onClick={save} className={button}>
          <Download className="size-3.5" aria-hidden /> Save as image
        </button>
        {canCopy && (
          <button type="button" onClick={copy} className={button}>
            <Copy className="size-3.5" aria-hidden /> Copy image
          </button>
        )}
      </div>
      <p className={cn("mt-2 text-xs text-subtle", !said && "sr-only")} role="status">
        {said?.ok && <Check className="mr-1 inline size-3" aria-hidden />}
        {said?.text ?? ""}
      </p>
    </div>
  );
}
