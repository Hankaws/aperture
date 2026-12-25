import assert from "node:assert/strict";
import test from "node:test";
import { quickly } from "../test-helpers.ts";
import { isSecretPath, redactSecrets, sanitizeFileMap } from "./redact.ts";

const CODE = "src/a.ts";
/** Drawn at random, as a token is. */
const RANDOM = "9f86d081884c7d659a2feaa0c55ad015";

const MUST_REDACT: Array<[line: string, path: string | undefined, secret: string]> = [
  ['const apiKey = "sk-live-abcdefghijklmnop1234";', CODE, "sk-live-abcdefghijklmnop1234"],
  ["  password: 'correct horse battery'", CODE, "correct horse battery"],
  ['client_secret: "abc123def456"', CODE, "abc123def456"],
  ["secret_key = 'django-insecure-1234567890'", CODE, "django-insecure-1234567890"],
  ['export AUTH_TOKEN="tok_1234567890abcdef"', CODE, "tok_1234567890abcdef"],
  [
    'headers: { Authorization: "Bearer abcdefghijklmnopqrstuvwxyz0123" }',
    CODE,
    "abcdefghijklmnopqrstuvwxyz0123",
  ],
  [
    "fetch(url, { headers: { Authorization: `Bearer ${token}` }, auth: 'Bearer abcdefghijklmnopqrstuvwxyz0123' })",
    CODE,
    "abcdefghijklmnopqrstuvwxyz0123",
  ],
  ['const t = "ghp_abcdefghijklmnopqrstuvwxyz0123";', CODE, "ghp_abcdefghijklmnopqrstuvwxyz0123"],
  [`use("${"AQ."}Ab8abcdefghijklmnop-0123_4567")`, CODE, "Ab8abcdefghijklmnop-0123_4567"],
  ['  "password": "hunter2hunter2",', "config.json", "hunter2hunter2"],
  ["PASSWORD=hunter2hunter2", ".env.example", "hunter2hunter2"],
  ["DB_PASSWORD=pa55w0rd!", ".env.example", "pa55w0rd!"],
  ["      POSTGRES_PASSWORD: s3cretpass", "docker-compose.yml", "s3cretpass"],
  ["log in with password: hunter2hunter2", undefined, "hunter2hunter2"],
  // Code gives a name its value in more ways than these two.
  ['const apiKey: string = "abcdef123";', CODE, "abcdef123"],
  ["private token?: string | null; password: string = 'abcdef123'", CODE, "abcdef123"],
  ['password := "hunter2hunter2"', "main.go", "hunter2hunter2"],
  ['headers["X-API-Key"] = "abcdef123";', CODE, "abcdef123"],
  ['os.environ["SECRET_KEY"] = "abcdef123"', "app.py", "abcdef123"],
  ["'password' => 'hunter2hunter2',", "config.php", "hunter2hunter2"],
  // What a variable is without one, written into the code.
  ['const key = process.env.JWT_SECRET || "dev-secret-change";', CODE, "dev-secret-change"],
  ['const key = process.env["JWT_SECRET"] ?? "dev-secret-change";', CODE, "dev-secret-change"],
  ['KEY = os.getenv("SECRET_KEY", "django-insecure-abc")', "app.py", "django-insecure-abc"],
  ["define('DB_PASSWORD', 'hunter2hunter2');", "wp-config.php", "hunter2hunter2"],
  ["- name: DB_PASSWORD\n  value: hunter2hunter2", "deploy.yml", "hunter2hunter2"],
  ['{ "name": "DB_PASSWORD", "value": "hunter2hunter2" }', "task.json", "hunter2hunter2"],
  // Names of much else too: the value tells.
  [`const WEATHER_KEY = "${RANDOM}";`, CODE, RANDOM],
  [`const token = "${RANDOM}";`, CODE, RANDOM],
  [`my API key is ${RANDOM}`, undefined, RANDOM],
  [`vercel deploy --token ${RANDOM}`, "deploy.sh", RANDOM],
  ['totpSecret: "JBSWY3DPEHPK3PXP"', CODE, "JBSWY3DPEHPK3PXP"],
  ['auth: { user: "me@example.com", pass: "hunter2hunter2" }', CODE, "hunter2hunter2"],
  ['auth: {\n  user: "me",\n  pass: "abcd efgh ijkl mnop",\n}', CODE, "efgh"],
  ["SMTP_PASS=abcd efgh ijkl mnop", ".env.example", "efgh"],
  ['mnemonic: "abandon ability able about above absent absorb"', CODE, "ability"],
  // In an address and in a connection string, in code too.
  [`fetch("https://api.example.com/v1?api_key=abcdef123456&q=1")`, CODE, "abcdef123456"],
  [`fetch("https://api.example.com/v1?q=1&token=${RANDOM}")`, CODE, RANDOM],
  ['"Server=db;User Id=sa;Password=hunter2;Encrypt=true"', "Program.cs", "hunter2"],
  ['curl -s -u "app:hunter2hunter2" https://example.com', "README.md", "hunter2hunter2"],
  // A text that ends inside the value, as what is before the cursor does.
  ['const password = "hunter2hun', CODE, "hunter2hun"],
];

const MUST_KEEP = [
  "{setup.secret === null && !setup.isAdmin",
  "const secret = setup.workflow?.secret ?? PROVIDER_SECRET[provider];",
  "const headers = { Authorization: `Bearer ${token}` };",
  'placeholder="Bearer token, optional"',
  "  password: string;",
  'const [form, setForm] = useState({ email: "", password: "" });',
  'apiKey: decryptSecret(row.custom_key) ?? "",',
  'const password = form.get("password");',
  'autoComplete={mode === "up" ? "new-password" : "current-password"}',
  "const auth = useAuth();",
  "if (isSecret = true) {}",
  '"Protected by this deployment\'s sign-in secret: if that changes, keys have to be added again."',
  "if (workflow?.secret) secret = names.includes(workflow.secret);",
  "clientSecret: grokClientSecret as string,",
  '  "sign-in-secret": "Protected by this deployment\'s sign-in secret: if that changes, keys have to be added again.",',
  'export const APP_KEY_SECRET = "APERTURE_BOT_PRIVATE_KEY";',
  'headers: { Authorization: "Bearer " + token }',
  'headers.set("Authorization", `Bearer ${token}`)',
  'const token = "session-token";',
  `const publicKey = "${RANDOM}";`,
  'const tokenAddress = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";',
  'cacheKey: "user-profile-v2-2024", model: { key: "gpt-4o-mini-2024-07-18" }',
  '<li key="row-12-b" />',
  'const fields = ["password", "username", "email"];',
  'const names = ["API_KEY", "API_SECRET"];',
  '{ label: "Password", value: "password" }',
  'const Field = { Password: "password" };',
  'errors.password || "Password is required"',
  'assert(!sent.includes(SECRET), "The password was sent");',
  'const tone = { pass: "text-green-500", fail: "text-red-500" };',
  "let a=1;password=read();b=2",
  'if (password === "hunter2hunter2") {}',
  '"postgres://" + user + ":" + password + "@" + host',
  "`postgres://${user}:${password}@${host}/app`",
  '"http://localhost:3000/@vite/client"',
  '"sha512-a1B2a1B2a1B2a1B2a1B2a1B2a1B2a1B2a1B2a1B2a1B2a1B2=="',
];

/** Not in code: `[path, text]`, each of which stays. */
const MUST_KEEP_ELSEWHERE: Array<[path: string, text: string]> = [
  [".env.example", "API_KEY=\nAPI_SECRET=\nNEXT_PUBLIC_URL=http://localhost:3000"],
  [".env.example", "API_KEY=YOUR_API_KEY"],
  ["compose.yml", "secrets:\n  db_password:\n    file: ./password.txt"],
  ["en.yml", "forgot_password: Forgot your password?"],
  ["ci.yml", "key: ${{ runner.os }}-node-${{ hashFiles('**/package-lock.json') }}"],
  ["ci.yml", "password: ${{ secrets.DB_PASSWORD }}"],
  ["README.md", "Authorization: Bearer <token>"],
  ["README.md", 'curl -H "Authorization: Bearer $TOKEN" https://api.example.com'],
  ["README.md", "JWT_SECRET is required, and `password: string` too."],
  ["README.md", "postgresql://postgres:[YOUR-PASSWORD]@db.example.co:5432/postgres"],
  ["README.md", "postgres://postgres:postgres@localhost:5432/app"],
  ["schema.graphql", "type User { password: String! }"],
  ["main.tf", "password = var.db_password"],
  ["login.html", 'const password = document.getElementById("password").value;'],
  ["login.html", "Password: <input type='password'>"],
  ["app.css", ":root { --global-navigation-height: 10px } .sk-folding-cube { color: red }"],
];

test("secrets are hidden", () => {
  for (const [line, path, secret] of MUST_REDACT) {
    const out = redactSecrets(line, path);
    assert.ok(!out.includes(secret), `${line} -> ${out}`);
    assert.match(out, /\[redacted\]/, line);
  }
});

test("ordinary code is left as it is", () => {
  for (const line of MUST_KEEP) assert.equal(redactSecrets(line, CODE), line);
});

test("so are settings, documents and pages without a secret", () => {
  for (const [path, text] of MUST_KEEP_ELSEWHERE)
    assert.equal(redactSecrets(text, path), text, path);
});

test("the keys of many services are known by their form, whatever they are called", () => {
  // Put together here, so that this file's own text holds no key.
  const tail = "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0u1V2w3X4y5Z6";
  const hex = "0123456789abcdef".repeat(4);
  const jwt = ["eyJ" + tail.slice(0, 20), "eyJ" + tail.slice(0, 30), tail.slice(0, 40)].join(".");
  const keys = [
    ...[
      "sk-",
      "sk-ant-api03-",
      "xai-",
      "gsk_",
      "hf_",
      "r8_",
      "pplx-",
      "AIza",
      "AQ.",
      "ya29.",
      "1//0",
    ],
    ...[
      "ghp_",
      "gho_",
      "ghu_",
      "ghr_",
      "github_pat_",
      "glpat-",
      "gldt-",
      "npm_",
      "pypi-",
      "dckr_pat_",
    ],
    ...[
      "GOCSPX-",
      "vcp_",
      "vck_",
      "cfut_",
      "tskey-auth-",
      "hvs.",
      "dp.pt.",
      "sb_secret_",
      "napi_",
      "npg_",
    ],
    ...[
      "sk_live_",
      "sk_test_",
      "rk_live_",
      "whsec_",
      "pdl_live_apikey_",
      "polar_oat_",
      "xoxb-",
      "xapp-",
    ],
    ...["lin_api_", "ntn_", "figd_", "shpat_", "glsa_", "glc_", "sntrys_", "phx_", "pscale_tkn_"],
  ].map((start) => start + tail);
  keys.push(
    ...["dapi", "dop_v1_", "sbp_", "rubygems_", "key-"].map((start) => start + hex),
    `${hex.slice(0, 32)}-us21`,
    `AS${"IA"}${hex.toUpperCase().slice(0, 16)}`,
    `SG.${tail.slice(0, 22)}.${tail.slice(0, 43)}`,
    `re_${tail.slice(0, 8)}_${tail.slice(0, 24)}`,
    `M${tail.slice(0, 25)}.${tail.slice(0, 6)}.${tail.slice(0, 38)}`,
    `bot1234567890:AA${tail.slice(0, 33)}`,
    `pat${tail.slice(0, 14)}.${hex}`,
    jwt,
    // GitHub's newer kind, with its app's number in front.
    `ghs_${"12345"}_${jwt}`,
  );
  for (const key of keys) {
    assert.equal(redactSecrets(`connect("${key}");`, CODE), 'connect("[redacted]");', key);
    assert.equal(redactSecrets(`It uses ${key}. Then`), "It uses [redacted]. Then", key);
  }
  for (const open of ["pk_live_", "sb_publishable_", "phc_"])
    assert.equal(redactSecrets(open + tail, CODE), open + tail);
  for (const start of ["hooks.slack.com/services/", "discord.com/api/webhooks/123456/"])
    assert.equal(
      redactSecrets(`fetch("https://${start}T00/B00/${tail}")`, CODE),
      `fetch("https://${start}[redacted]")`,
    );
});

test("a password in an address goes, and the rest of the address stays", () => {
  for (const [address, shown] of [
    ["postgres://app:hunter2@db.example.com/app", "postgres://app:[redacted]@db.example.com/app"],
    ["mongodb+srv://app:p%40ss@c0.example.net", "mongodb+srv://app:[redacted]@c0.example.net"],
    ["redis://:hunter2@cache:6379", "redis://:[redacted]@cache:6379"],
    ["https://me:hunter2@example.com/a?b=c", "https://me:[redacted]@example.com/a?b=c"],
  ] as const) {
    assert.equal(redactSecrets(`connect("${address}")`, CODE), `connect("${shown}")`);
    assert.equal(redactSecrets(`DATABASE_URL=${address}`, ".env.example"), `DATABASE_URL=${shown}`);
  }
});

test("a header keeps its first word, and loses all of the token", () => {
  for (const path of ["api.yaml", "README.md", "api.http", undefined]) {
    assert.equal(
      redactSecrets("Authorization: Bearer abcdefghijklmnop", path),
      "Authorization: Bearer [redacted]",
    );
    assert.equal(
      redactSecrets("authorization: Basic dXNlcjpwYXNz", path),
      "authorization: Basic [redacted]",
    );
  }
  assert.equal(
    redactSecrets('headers.set("Authorization", "Basic dXNlcjpwYXNz")', CODE),
    'headers.set("Authorization", "Basic [redacted]")',
  );
});

test("in a settings file a password of several words is hidden to the end of its line", () => {
  for (const [path, line, shown] of [
    ["app.yaml", "password: correct horse battery staple", "password: [redacted]"],
    ["app.yaml", "password: correct horse # for dev", "password: [redacted] # for dev"],
    [
      "app.yaml",
      "db: { password: hunter2hunter2, user: a }",
      "db: { password: [redacted], user: a }",
    ],
    ["app.yaml", "env:\n  API_KEY:\n    abcdef123", "env:\n  API_KEY:\n    [redacted]"],
    ["app.ini", "password = pa,ss;word!", "password = [redacted]"],
  ] as const)
    assert.equal(redactSecrets(line, path), shown);
});

test("a quoted secret keeps its quotes, so the line still parses", () => {
  assert.equal(redactSecrets('password: "hunter2hunter2"', CODE), 'password: "[redacted]"');
  assert.equal(
    redactSecrets("const apiKey = 'abcdefgh123';", CODE),
    "const apiKey = '[redacted]';",
  );
});

test("in code, a bare value is an expression; elsewhere it may be the secret", () => {
  assert.equal(redactSecrets("password = hunter2hunter2", CODE), "password = hunter2hunter2");
  assert.equal(redactSecrets("password = hunter2hunter2", "app.ini"), "password = [redacted]");
  assert.equal(redactSecrets("PASSWORD=${DB_PASSWORD}", ".env.example"), "PASSWORD=${DB_PASSWORD}");
  assert.equal(redactSecrets("secret: true", "config.yml"), "secret: true");
});

test("code in a text without a file's name is code, and a password beside it is none", () => {
  const code = [
    'const password = randomBytes(24).toString("hex");',
    "login({ user, password: account.password });",
    "secret: config.scheduleSecret,",
    "password = password;",
  ];
  for (const line of code) assert.equal(redactSecrets(line), line);
  assert.equal(redactSecrets("password: correct.horse, ok"), "password: [redacted], ok");
  assert.equal(redactSecrets("password: my.battery"), "password: [redacted]");
});

test("a private key block is hidden whole", () => {
  const pem =
    "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----";
  assert.equal(redactSecrets(`const k = \`${pem}\`;`, CODE), "const k = `[redacted private key]`;");
});

/** Put together here, so that this file's own text holds no line that starts a key. */
const keyLine = (which: string) => `${"-".repeat(5)}${which} PRIVATE KEY${"-".repeat(5)}`;
const KEY_LINES = [1, 2, 3].map((n) => `${n}${"aB3+/".repeat(12)}xyz`);

test("a private key without its last line stays, and so does what comes after it", () => {
  const begin = keyLine("BEGIN RSA");
  const end = keyLine("END RSA");
  assert.equal(redactSecrets(`${begin}\nMIIE\n`), `${begin}\nMIIE\n`);
  assert.equal(
    redactSecrets(`a\n${begin}\nMII\n${end}\nb\n${begin}\n${begin}\n${end}\nc\n${begin}`),
    `a\n[redacted private key]\nb\n[redacted private key]\nc\n${begin}`,
  );
});

test("the lines of a private key go too when its first or its last line was cut off", () => {
  const [begin, end] = [keyLine("BEGIN RSA"), keyLine("END RSA")];
  const lines = [...KEY_LINES, "short=="];
  for (const between of ["\n", "\r\n", "\\n"]) {
    const key = lines.join(between);
    assert.equal(
      redactSecrets(`a${between}${begin}${between}${key}`),
      `a${between}${begin}${between}[redacted private key]`,
    );
    assert.equal(
      redactSecrets(`${key}${between}${end}${between}b`),
      `[redacted private key]${between}${end}${between}b`,
    );
  }
  const old = `Proc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,00\n\n`;
  assert.equal(
    redactSecrets(`${begin}\n${old}${lines.join("\n")}\n`),
    `${begin}\n${old}[redacted private key]\n`,
  );
  // The line before it is no part of it.
  assert.equal(
    redactSecrets(`words\n${KEY_LINES[0]}\n${end}`),
    `words\n[redacted private key]\n${end}`,
  );
});

test("every line can keep its number", () => {
  const [begin, end] = [keyLine("BEGIN"), keyLine("END")];
  const text = `a\n${begin}\n${KEY_LINES.join("\n")}\n${end}\nb\n${begin}\n${KEY_LINES.join("\n")}\nc: 1`;
  const shown = redactSecrets(text, "keys.txt", { keepLines: true });
  assert.equal(
    shown,
    `a\n[redacted private key]\n\n\n\n\nb\n${begin}\n[redacted private key]\n\n\nc: 1`,
  );
  assert.equal(shown.split("\n").length, text.split("\n").length);
  assert.equal(redactSecrets(shown, "keys.txt", { keepLines: true }), shown);
});

test("long texts are read in one pass, however they are written", () => {
  const n = 200_000;
  const pieces = ["\n", " ", "\t", "{ ", ", ", "'", "a", "secret", "password_", "secret ", "-"];
  pieces.push(keyLine("BEGIN"), "-----BEGIN ", "Bearer ", "sk-", "secret: '", "a: ");
  pieces.push("key:", "key=", "x?token=", "--token", "--token ", "secret:abcdef,", "secret: a ");
  pieces.push("a://", "a://b:", "a://b:c@", "eyJ-", "eyJaaaaaaaaaaaa.", "curl -u ", 'SECRET || "');
  pieces.push(`A: ${keyLine("BEGIN")}\n`, `${keyLine("BEGIN")}\n\n`, `${keyLine("END")}\n`);
  pieces.push(`${KEY_LINES[0]}\n`, "pass: a\n", "key is ");
  for (const piece of pieces) {
    const text = piece.repeat(n / piece.length);
    // Each has the time for itself: all of them together are more than a busy machine reads in it.
    for (const path of [CODE, "app.ini"]) quickly(() => redactSecrets(text, path));
  }
});

test("redacting twice gives the same text as once", () => {
  for (const [line, path] of MUST_REDACT) {
    const once = redactSecrets(line, path);
    assert.equal(redactSecrets(once, path), once, line);
  }
});

test("the files that tools keep a sign-in in are secret files, and their look-alikes are not", () => {
  for (const path of [
    ".env",
    "apps/web/.env.production.local",
    ".envrc",
    ".dev.vars",
    "worker/.dev.vars.staging",
    ".git-credentials",
    "home/.pgpass",
    "AppData/postgresql/pgpass.conf",
    ".my.cnf",
    "_netrc",
    ".aws/credentials",
    "home/.AWS/credentials",
    ".docker/config.json",
    ".kube/config",
    ".cargo/credentials.toml",
    "app/.streamlit/secrets.toml",
    "deploy/server.ppk",
    ".psql_history",
    ".bash_history",
  ])
    assert.equal(isSecretPath(path), true, path);
  for (const path of [
    ".env.example",
    ".dev.vars.example",
    "src/credentials/index.ts",
    "docs/credentials",
    "config.json",
    "docker/config.json",
    "src/kube/config",
    ".streamlit/config.toml",
    "src/chat_history.ts",
    "db/schema_history",
  ])
    assert.equal(isSecretPath(path), false, path);
});

test("sanitizeFileMap drops secret files and redacts by each file's kind", () => {
  const out = sanitizeFileMap({
    ".env": "TOKEN=abcdefgh",
    "src/a.ts": "const password = readPassword();\nconst apiKey = 'abcdefgh123';",
    "app.ini": "password = hunter2hunter2",
  });
  assert.deepEqual(Object.keys(out).sort(), ["app.ini", "src/a.ts"]);
  assert.equal(out["src/a.ts"], "const password = readPassword();\nconst apiKey = '[redacted]';");
  assert.equal(out["app.ini"], "password = [redacted]");
});
