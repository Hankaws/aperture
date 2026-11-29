import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { MailNotConfiguredError, Mailer } from "./mailer.ts";

const message = { to: "ada@example.com", subject: "Hi", text: "link", html: "<p>link</p>" };

test("production with no provider has no transport, and sending says what to set", async () => {
  const env = { NODE_ENV: "production" };
  assert.equal(Mailer.transport(env), null);
  assert.equal(Mailer.configured(env), false);
  await assert.rejects(Mailer.send(message, env), (error: unknown) => {
    assert.ok(error instanceof MailNotConfiguredError);
    assert.match(error.message, /RESEND_API_KEY and APERTURE_MAIL_FROM/);
    return true;
  });
});

test("a Resend key without a from-address is not enough, and the reason says so", () => {
  const env = { NODE_ENV: "production", RESEND_API_KEY: "re_test" };
  assert.equal(Mailer.transport(env), null);
  assert.match(Mailer.notConfiguredReason(env), /APERTURE_MAIL_FROM is not/);
});

test("the provider is chosen from the environment", () => {
  const prod = { NODE_ENV: "production" };
  assert.equal(
    Mailer.transport({
      ...prod,
      RESEND_API_KEY: "re_test",
      APERTURE_MAIL_FROM: "Aperture <a@b.dev>",
    })?.name,
    "resend",
  );
  assert.equal(Mailer.transport({ ...prod, APERTURE_MAIL_OUTBOX: "/tmp/x" })?.name, "outbox");
  assert.equal(Mailer.transport({ NODE_ENV: "development" })?.name, "console");
  assert.equal(Mailer.transport({ ...prod, RESEND_API_KEY: " ", APERTURE_MAIL_FROM: " " }), null);
});

test("Resend gets the message from the configured address, and a refusal is an error", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const ok = Mailer.resend("re_test", "Aperture <a@b.dev>", async (url, init) => {
    calls.push({ url: String(url), init: init! });
    return new Response("{}", { status: 200 });
  });
  await ok.send(message);
  assert.equal(calls[0]!.url, "https://api.resend.com/emails");
  const body = JSON.parse(String(calls[0]!.init.body));
  assert.deepEqual(body.to, ["ada@example.com"]);
  assert.equal(body.from, "Aperture <a@b.dev>");
  assert.equal((calls[0]!.init.headers as Record<string, string>).authorization, "Bearer re_test");

  const refused = Mailer.resend(
    "re_test",
    "a@b.dev",
    async () => new Response("domain not verified", { status: 403 }),
  );
  await assert.rejects(
    refused.send(message),
    /Resend refused the email \(403\): domain not verified/,
  );
});

test("the outbox appends one JSON line per message", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "mail-")), "outbox.jsonl");
  await Mailer.outbox(path).send(message);
  await Mailer.outbox(path).send({ ...message, to: "bo@example.com" });
  const lines = readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  assert.deepEqual(
    lines.map((l) => l.to),
    ["ada@example.com", "bo@example.com"],
  );
});
