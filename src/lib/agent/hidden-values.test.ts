import { test } from "node:test";
import assert from "node:assert/strict";
import { redactSecrets } from "../security/redact.ts";
import { putBack } from "./hidden-values.ts";

const path = "src/config.ts";
/** What comes of a change the agent made to what it saw of `real`. */
const put = (real: string, change: (shown: string) => string, at = path) =>
  putBack(at, real, change(redactSecrets(real, at)));
/** The same change, made to the real text: what it should come to. */
const keeps = (real: string, change: (text: string) => string, at = path) => {
  assert.notEqual(redactSecrets(real, at), real, "the file hides nothing");
  assert.notEqual(change(real), real, "the change does nothing");
  assert.deepEqual(put(real, change, at), { text: change(real), gone: [], copied: false });
};

const one = `export const db = {
  host: "localhost",
  password: "dev-horse-battery"
};
`;
const envs = `export const config = {
  dev: {
    host: "dev.example.com",
    port: 3000,
    password: "dev-horse-battery",
  },
  test: {
    host: "test.example.com",
    port: 3000,
    password: "test-horse-battery",
  },
  live: {
    host: "live.example.com",
    port: 3000,
    password: "live-horse-battery",
  },
};
`;
/** The lines of one of its blocks. */
const block = (name: string) => new RegExp(`  ${name}: \\{[^}]*\\},\\n`).exec(envs)![0];

test("a value keeps its place when the agent changes what is around it", () => {
  for (const change of [
    (text: string) => text.replace(/^ {2}/gm, "\t\t"),
    (text: string) => text.replace(/battery"\n|redacted\]"\n/, (end) => end.replace("\n", ",\n")),
    (text: string) => text.replace(/^.*password.*$/m, "$& // from the vault"),
    (text: string) => text.replace(/^.*password.*$/m, "  // the local one\n$&\n  // that was it"),
    (text: string) => text.replace(/^(.*password: )/m, "$1\n      "),
    (text: string) => text.replace(/(.*host.*\n)(.*password.*)\n/, "$2,\n$1"),
    (text: string) => text.replace('host: "localhost"', 'host: "db", port: 5432'),
  ])
    keeps(one, change);
});

test("values of one name stay with their blocks", () => {
  for (const change of [
    // Taken out, moved, renamed, indented.
    (text: string) => text.replace(/ {2}dev: \{[^}]*\},\n/, "").replace("test:", "test: "),
    (text: string) => text.replace(/( {2}dev: \{[^}]*\},\n)( {2}test: \{[^}]*\},\n)/, "$2$1"),
    (text: string) => text.replace("dev:", "development:"),
    (text: string) => text.replace("dev:", "development:").replace("live:", "production:"),
    (text: string) => text.replace(/^/gm, "  "),
    // Other lines of theirs changed.
    (text: string) => text.replace(/3000/g, "4000"),
    (text: string) => text.replace('"dev.example.com"', "devHost"),
    (text: string) =>
      text.replace(/( {4}port.*\n)/g, "$1    // rotated monthly\n    user: 'app',\n"),
    (text: string) => text.replace(/^(.*password: )/gm, "$1\n      "),
  ]) {
    const out = put(envs, change);
    assert.equal(out?.text, change(envs));
    assert.equal(out.copied, false);
  }
  assert.deepEqual(put(envs, (text) => text.replace(/ {2}test: \{[^}]*\},\n/, ""))?.gone, [
    "test-horse-battery",
  ]);
});

test("a value the agent replaced is named, and the others stay", () => {
  const change = (text: string) =>
    text.replace(/(test: \{[^}]*password: )"[^"]*"/, "$1process.env.TEST_PASSWORD");
  assert.deepEqual(put(envs, change), {
    text: change(envs),
    gone: ["test-horse-battery"],
    copied: false,
  });
  // One moved out of the file altogether is gone as well.
  assert.deepEqual(put(one, () => "export {};\n")?.gone, ["dev-horse-battery"]);
});

test("a copy of a hidden value stays [redacted], and the first one keeps its value", () => {
  const stage = (text: string) =>
    text.replace(
      / {2}live: /,
      `${redactSecrets(block("test"), path).replace("test:", "stage:")}  live: `,
    );
  assert.deepEqual(put(envs, stage), { text: stage(envs), gone: [], copied: true });
  const twice = (text: string) =>
    text.replace(/( {2}password: ).*\n/, '$&  // again\n  other: { password: "[redacted]" },\n');
  const real = one.replace('battery"\n', 'battery",\n');
  assert.deepEqual(put(real, twice), { text: twice(real), gone: [], copied: true });
  // Under another name too, but a [redacted] that is no value of anything is the agent's own.
  const last = (line: string) => (text: string) => text + line;
  const renamed = last('export const spareToken = { secret: "[redacted]" };\n');
  assert.deepEqual(put(one, renamed), { text: renamed(one), gone: [], copied: true });
  const own = last('log("[redacted]");\n');
  assert.deepEqual(put(one, own), { text: own(one), gone: [], copied: false });
});

test("nothing is guessed where the text does not tell", () => {
  const list = `export const logins = [
  { password: "dev-horse-battery" },
  { password: "test-horse-battery" },
  { password: "live-horse-battery" },
];
`;
  const entry = '  { password: "[redacted]" },\n';
  // Which of three that look the same was taken out, or replaced?
  assert.equal(
    put(list, (text) => text.replace(entry, "")),
    null,
  );
  assert.equal(
    put(list, (text) => text.replace('"[redacted]"', "env.PASSWORD")),
    null,
  );
  keeps(list, (text) => text.replace("logins", "users"));
  // Another name, with its value gone from the old one.
  assert.equal(
    put(one, (text) => text.replace("password:", "secretToken:")),
    null,
  );
  // One block went, and another came somewhere else.
  const moved = (text: string) =>
    text
      .replace(/ {2}dev: \{[^}]*\},\n/, "")
      .replace(/\};\n$/, `  stage: {\n    password: "[redacted]",\n  },\n};\n`);
  assert.equal(put(envs, moved), null);
});

test("entries of a list are told by the lines above their value", () => {
  const list = `export const logins = [
  {
    email: "ann@example.com",
    password: "dev-horse-battery",
  },
  {
    email: "bob@example.com",
    password: "test-horse-battery",
  },
  { email: "cat@example.com", password: "live-horse-battery" },
  { email: "dan@example.com", password: "last-horse-battery" },
];
`;
  const without = (from: string, to: string) => (text: string) =>
    text.slice(0, text.indexOf(from)) + text.slice(text.indexOf(to));
  for (const [change, gone] of [
    [without('  {\n    email: "ann', '  {\n    email: "bob'), ["dev-horse-battery"]],
    [without('  { email: "cat', '  { email: "dan'), ["live-horse-battery"]],
    [(text: string) => text.replace("bob@", "ben@"), []],
    [(text: string) => text.replace("cat@", "cleo@"), []],
  ] as const) {
    assert.deepEqual(put(list, change), { text: change(list), gone, copied: false });
  }
});

test("other kinds of files work the same way", () => {
  const compose = `services:
  db:
    environment:
      POSTGRES_PASSWORD: dev-horse-battery
  web:
    image: shop
    environment:
      POSTGRES_PASSWORD: test-horse-battery
`;
  keeps(
    compose,
    (text) => text.replace("image: shop", "image: shop:2\n    restart: always"),
    "compose.yml",
  );
  keeps(compose, (text) => text.replace("  db:", "  database:"), "compose.yml");
  const without = (text: string) => text.replace(/ {2}db:\n(.*\n){2}/, "");
  assert.equal(put(compose, without, "compose.yml")?.text, without(compose));
  const ini = `[dev]
host = localhost
password = dev-horse-battery

[live]
host = db
password = live-horse-battery
`;
  keeps(ini, (text) => text.replace("host = db", "host = db2\nport = 5432"), "app.ini");
  const swapped = (text: string) => text.replace(/^([^]*)\n(\[live\][^]*)$/, "$2\n$1");
  keeps(ini, swapped, "app.ini");
  const form = `<Field
  label="Password"
  passwordHint="At least twelve"
/>
<Field
  label="Again"
  passwordHint="The same one"
/>
`;
  keeps(form, (text) => text.replace('label="Again"', 'label="Repeat it"'), "src/form.tsx");
  const last = (text: string) => text.slice(text.lastIndexOf("<Field"));
  assert.equal(put(form, last, "src/form.tsx")?.text, last(form));
});

test("a value in an address is another one than the setting of that name", () => {
  const env = "DB_PASSWORD=dev-horse-battery\n";
  const url = (text: string) => `URL=https://db.example.com/?DB_PASSWORD=[redacted]\n${text}`;
  assert.deepEqual(put(env, url, "deploy.txt"), { text: url(env), gone: [], copied: true });
  assert.equal(
    put(env, () => url(""), "deploy.txt"),
    null,
  );
});

test("a private key comes back whole, wherever its line went", () => {
  const key =
    "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----";
  const file = `const pem = \`${key}\`;\n\nexport const label = "Sign in";\n`;
  keeps(
    file,
    (text) => `// The key of the shop.\n${text.replace("Sign in", "Log in")}`,
    "src/k.ts",
  );
});

test("a text with its real values already, and a file that says [redacted] itself, stay as they are", () => {
  const next = envs.replace(/3000/g, "4000");
  assert.deepEqual(putBack(path, envs, next), { text: next, gone: [], copied: false });
  const own = 'log("[redacted]");\nconst password = "[redacted]";\n';
  assert.deepEqual(putBack(path, own, `${own}// more\n`), {
    text: `${own}// more\n`,
    gone: [],
    copied: false,
  });
});

test("thousands of random edits put no value in the wrong place", () => {
  let seed = 1;
  // mulberry32: the same edits every time.
  const random = (below: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), seed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
  const hidden = '"[redacted]"';
  let waited = 0;
  for (let round = 0; round < 4_000; round += 1) {
    let blocks = ["dev", "test", "live", "stage"]
      .slice(0, 2 + random(3))
      .map((name, i) => [
        `  ${name}: {`,
        ...(random(2) ? [`    host: "${name}.example.com",`] : []),
        ...(random(2) ? [`    port: ${3000 + random(2)},`] : []),
        `    password: "horse-${round}-${i}",`,
        ...(random(2) ? ["    retries: 3,"] : []),
        "  },",
      ]);
    const text = (all: string[][]) =>
      ["export const config = {", ...all.flat(), "};", ""].join("\n");
    const real = text(blocks);
    for (let step = 0; step <= random(3) && blocks.length > 0; step += 1) {
      const at = random(blocks.length);
      const lines = [...blocks[at]!];
      const inside = 1 + random(lines.length - 1);
      const kind = random(8);
      if (kind === 0) lines.length = 0;
      if (kind === 1) lines[0] = `  renamed${step}: {`;
      if (kind === 2) lines.splice(inside, 0, `    // note ${step}`);
      if (kind === 3) lines.splice(inside, 0, `    timeout: ${random(9)},`);
      const next = lines.map((line) => {
        if (kind === 4) return `  ${line}`;
        if (kind === 5) return line.replace(/port: .*/, `port: ${3000 + random(2)},`);
        return kind === 6 ? line.replace(/"horse-.*"/, "env.PASSWORD") : line;
      });
      blocks = blocks.map((old, i) => (i === at ? next : old)).filter((old) => old.length > 0);
      if (kind === 7) blocks.reverse();
    }
    const wrote = text(blocks);
    const out = putBack(path, real, wrote.replace(/"horse-.*?"/g, hidden));
    if (out && !out.copied) assert.equal(out.text, wrote, `${real}\n${wrote}`);
    else waited += 1;
  }
  assert.ok(waited < 200, `${waited} of 4,000 waited`);
});
