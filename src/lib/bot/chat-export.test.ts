import assert from "node:assert/strict";
import { test } from "node:test";
import { chatFileName, chatMarkdown } from "./chat-export.ts";
import type { Entry } from "./chat-saved.ts";

const at = new Date("2026-12-11T09:30:00Z");

test("a chat reads as who said what, with files, what was looked at and the tasks", () => {
  const entries: Entry[] = [
    {
      id: "1",
      role: "user",
      text: "Why does the cart test fail?",
      files: ["log.txt", "screen.png"],
    },
    {
      id: "2",
      role: "assistant",
      text: "The price is read before it loads.\n\n```ts\nawait load();\n```",
      looked: ["#42", "src/cart.ts"],
      cards: [
        {
          number: 42,
          task: "Wait for the price before reading it.",
          sent: { number: 43, url: "https://github.com/acme/shop/pull/43", at: "x" },
        },
        { title: "Flaky cart test", task: "Track the flake.", dismissed: true },
      ],
    },
    { id: "3", role: "assistant", text: "The model's key was refused.", error: true },
  ];
  assert.equal(
    chatMarkdown({ title: "Cart test", botName: "Iris", entries, at }),
    [
      "# Cart test",
      "",
      "Exported from Aperture on 2026-12-11: you and Iris.",
      "",
      "**You**",
      "",
      "Why does the cart test fail?",
      "",
      "_Attached: log.txt, screen.png_",
      "",
      "**Iris**",
      "",
      "The price is read before it loads.\n\n```ts\nawait load();\n```",
      "",
      "_Looked at: #42, src/cart.ts_",
      "",
      "_Suggested a task on #42; sent as [#43](https://github.com/acme/shop/pull/43):_ Wait for the price before reading it.",
      "",
      '_Suggested a task on a new issue, "Flaky cart test"; dismissed:_ Track the flake.',
      "",
      "**Iris**",
      "",
      "_No answer: The model's key was refused._",
      "",
    ].join("\n"),
  );
});

test("earlier versions are said to be left out, and an unnamed bot is still named", () => {
  const entries: Entry[] = [
    {
      id: "1",
      role: "user",
      text: "Second try",
      versions: { others: [[{ id: "0", role: "user", text: "First try" }]], at: 1 },
    },
  ];
  const md = chatMarkdown({ title: "", botName: " ", entries, at });
  assert.match(
    md,
    /^# Chat\n\nExported from Aperture on 2026-12-11: you and Your bot\.\n\n_Earlier versions/,
  );
  assert.doesNotMatch(md, /First try/, "only the version on screen");
});

test("the file is named after the chat and the day", () => {
  assert.equal(
    chatFileName("Why does the cart test fail?", at),
    "why-does-the-cart-test-fail-2026-12-11.md",
  );
  assert.equal(chatFileName("Café: déjà vu", at), "cafe-deja-vu-2026-12-11.md");
  assert.equal(chatFileName("???", at), "chat-2026-12-11.md");
});
