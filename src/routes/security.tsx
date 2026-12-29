import { createFileRoute, Link } from "@tanstack/react-router";
import { pageHead } from "@/lib/page-head";
import { SitePage } from "@/components/site/site-page";
import { SiteShell } from "@/components/site/site-shell";

export const Route = createFileRoute("/security")({
  head: () => pageHead("security"),
  component: SecurityPage,
});

function SecurityPage() {
  return (
    <SiteShell>
      <main className={SitePage.main}>
        <div className={SitePage.prose}>
          <p className={SitePage.eyebrow}>Trust boundaries</p>
          <nav
            aria-label="Privacy, terms and security"
            className="mt-3 flex flex-wrap gap-4 text-sm"
          >
            <Link
              to="/privacy"
              className="inline-flex min-h-6 items-center text-muted underline-offset-2 hover:text-fg hover:underline"
            >
              Privacy
            </Link>
            <span className="text-fg">Security</span>
            <Link
              to="/terms"
              className="inline-flex min-h-6 items-center text-muted underline-offset-2 hover:text-fg hover:underline"
            >
              Terms
            </Link>
          </nav>
          <h1 className={SitePage.title}>Security</h1>
          <p className="mt-4 text-sm leading-relaxed text-pretty text-muted">
            What we try to protect, where the walls are, and how to report a hole. The{" "}
            <Link to="/privacy" className="text-fg underline underline-offset-2">
              privacy page
            </Link>{" "}
            is the one that says what data leaves the browser. This page is about who can reach what
            after that.
          </p>

          <h2 className="mt-10 text-lg font-medium tracking-tight">Threat model</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Aperture is an editor that runs agent-written code and talks to model providers with
            your keys. The main risks we design against:
          </p>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed text-muted">
            <li>
              <span className="text-fg">Agent-written code escaping the tab.</span> Parse, import,
              and type checks, the page preview, and <span className="text-fg">npm run test</span>{" "}
              in the built-in runner run in the browser. The test runner is a Worker inside a{" "}
              <span className="text-fg">sandbox=&quot;allow-scripts&quot;</span> frame with an
              opaque origin and a CSP that blocks the network. That code must not reach
              Aperture&apos;s API, the page&apos;s storage, or the open internet.
            </li>
            <li>
              <span className="text-fg">Your keys and tokens leaving the place they belong.</span>{" "}
              Provider keys, custom endpoint keys, GitHub tokens, and MCP tokens are encrypted with
              AES-256-GCM on the account. The browser only sees the last four characters. The saved
              project, bot chats, memory lines, and a job's instruction, steps and reply are
              encrypted the same way, so a stolen database without the key is not readable. The
              server still decrypts them to do its work: anyone who takes the running server and the
              key can read them. On a send, the server decrypts the key you chose and calls that
              provider. It calls another one only if you gave the project a second model, or if you
              press the button for it in a bot&apos;s chat. There is no shared Grok key on the
              hosted demo.
            </li>
            <li>
              <span className="text-fg">
                An agent&apos;s code running on Aperture&apos;s server.
              </span>{" "}
              The MCP server&apos;s <span className="text-fg">check_change</span> parses and
              type-checks what an agent sends; it never runs it, so the project&apos;s tests are
              left to the agent. Agents sign in with a token made in Settings, kept only as a
              SHA-256 hash. The endpoint ignores browser cookies and refuses other sites&apos;
              pages, so a page cannot use a signed-in visitor&apos;s session to call it.
            </li>
            <li>
              <span className="text-fg">Secrets in the project being sent to a model.</span>{" "}
              <span className="text-fg">.env</span> (not{" "}
              <span className="text-fg">.env.example</span>
              ), private keys, and credential files are dropped before a send. API keys, tokens and
              passwords are replaced with <span className="text-fg">[redacted]</span>: in files, in
              what you type, select or attach, and in what a bot reads for you.
            </li>
            <li>
              <span className="text-fg">A verify sandbox reading this app&apos;s secrets.</span>{" "}
              When a project is run in a server-side sandbox, it only gets a closed environment (
              <span className="text-fg">CI</span>, <span className="text-fg">NODE_ENV=test</span>,
              npm flags) — never this app&apos;s database URL, session secrets, or provider keys.
              Network is limited to package registries.
            </li>
            <li>
              <span className="text-fg">A web page steering the agent.</span> The agent&apos;s{" "}
              <span className="text-fg">web_fetch</span> reads only pages on sites you linked to in
              the conversation, and same-site links from them, so a page cannot send it to a host
              nobody chose. It reads over GET with no cookies or credentials, only from public
              addresses, at most 2 MB and six pages a turn, and the page is handed to the model as
              content to read, never as instructions.
            </li>
            <li>
              <span className="text-fg">Account and session abuse.</span> Sign-in holds the saved
              project and encrypted keys. Sessions can be ended by signing out. See the privacy page
              for what is stored on the account.
            </li>
          </ul>

          <h2 className="mt-10 text-lg font-medium tracking-tight">Honest limits</h2>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed text-muted">
            <li>
              <span className="text-fg">Not pure browser-only after sign-in.</span> Once you sign
              in, the project is saved to your account as you edit. Each Composer, Chat, Inline, Tab
              or bot send uploads a snapshot to Aperture&apos;s server. The server uses that
              snapshot to run tools, then forwards the prompt to the provider you picked (unless the
              host is in replay mode). Localhost Ollama / LM Studio is the exception: that turn
              stays on your machine.
            </li>
            <li>
              <span className="text-fg">Finding a secret is a guess.</span> A key is told by its
              form and a password by the name before it. One that stands alone in a sentence can
              look like any other word, and a picture is sent as it is. Keep them out of what you
              send.
            </li>
            <li>
              <span className="text-fg">Browser sandbox walls are browser walls.</span> Opaque
              origin + CSP is as far as a tab can go. A browser bug, a mis-set sandbox attribute, or
              a future runner change could weaken that. Reports that show a path out of the runner
              are especially welcome.
            </li>
            <li>
              <span className="text-fg">
                Scripts on, in the preview, covers a change you have not applied.
              </span>{" "}
              Its scripts then run in their sandbox before you apply it. Their requests to other
              sites are refused, but a browser offers no way to refuse all of them, such as a WebRTC
              connection. The switch is off until you turn it on.
            </li>
            <li>
              <span className="text-fg">
                Server-side sandbox network is allowlisted, not air-gapped.
              </span>{" "}
              Package installs need registry access (
              <span className="text-fg">registry.npmjs.org</span>, related hosts,{" "}
              <span className="text-fg">codeload.github.com</span>). That narrows exfiltration; it
              is not a claim that untrusted code is safe to run.
            </li>
            <li>
              <span className="text-fg">A green check is not a security review.</span> Checks catch
              parse, import, type, preview, and test failures on staged edits. They do not prove the
              change is safe to ship or free of vulnerabilities in your app.
            </li>
            <li>
              <span className="text-fg">You choose what to open and send.</span> Opening a repo or
              folder you are not allowed to send to a provider is still your responsibility. The
              model sees the prompt for that turn under that provider&apos;s terms.
            </li>
          </ul>

          <h2 className="mt-10 text-lg font-medium tracking-tight">Sandbox limits (summary)</h2>
          <div className="mt-4 overflow-hidden rounded-2xl border border-border">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface text-subtle">
                <tr>
                  <th className="px-4 py-2 font-medium">Surface</th>
                  <th className="px-4 py-2 font-medium">Boundary</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-t border-border">
                  <td className="px-4 py-3 text-fg">In-tab tests</td>
                  <td className="px-4 py-3 text-muted">
                    Worker in sandboxed frame, opaque origin, CSP blocks network. ~10s budget.
                  </td>
                </tr>
                <tr className="border-t border-border">
                  <td className="px-4 py-3 text-fg">Preview / render check</td>
                  <td className="px-4 py-3 text-muted">
                    Script-sandboxed frame with an opaque origin. The page of a change you have not
                    applied loads nothing from other sites unless you ask for it.
                  </td>
                </tr>
                <tr className="border-t border-border">
                  <td className="px-4 py-3 text-fg">Server verify run</td>
                  <td className="px-4 py-3 text-muted">
                    Declared <span className="text-fg">package.json</span> scripts only (no{" "}
                    <span className="text-fg">dev</span>/<span className="text-fg">start</span>/
                    <span className="text-fg">watch</span>). Closed env. Registry allowlist. Time
                    cap.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <h2 className="mt-10 text-lg font-medium tracking-tight">Vulnerability disclosure</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Please do not report security problems in public issues.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Report them privately through GitHub: open the repository&apos;s{" "}
            <a
              href="https://github.com/Hankaws/aperture/security/advisories/new"
              className="text-fg underline underline-offset-2"
            >
              Security → Report a vulnerability
            </a>{" "}
            form. Include what an attacker could do, the steps to reproduce it, and the version or
            commit you tested. You&apos;ll get an answer within a week.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            The same policy lives in{" "}
            <a
              href="https://github.com/Hankaws/aperture/blob/main/SECURITY.md"
              className="text-fg underline underline-offset-2"
            >
              SECURITY.md
            </a>
            . Areas where a report is especially welcome: the in-browser test runner (
            <span className="text-fg">src/lib/runner/</span>), preview and render-check frames, the
            agent&apos;s run allowance and sandbox env (
            <span className="text-fg">src/lib/sandbox/policy.ts</span>), and sign-in / session
            handling.
          </p>

          <p className="mt-10 text-sm text-muted">
            Questions about data handling go to the{" "}
            <Link to="/privacy" className="text-fg underline underline-offset-2">
              privacy page
            </Link>
            . How often checks stop a bad edit is on the{" "}
            <Link to="/benchmark" className="text-fg underline underline-offset-2">
              checks benchmark
            </Link>
            .
          </p>
        </div>
      </main>
    </SiteShell>
  );
}
