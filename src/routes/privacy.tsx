import { createFileRoute, Link } from "@tanstack/react-router";
import { makesCopies } from "@/lib/backup/settings";
import { pageHead } from "@/lib/page-head";
import { SitePage } from "@/components/site/site-page";
import { SiteShell } from "@/components/site/site-shell";
import { PrivacyModePicker } from "@/components/site/privacy-mode-picker";

export const Route = createFileRoute("/privacy")({
  head: () => pageHead("privacy"),
  component: PrivacyPage,
});

const SEES = [
  ["Your Grok key", "xAI", "api.x.ai"],
  ["Your GPT key", "OpenAI", "api.openai.com"],
  ["Your Claude key", "Anthropic", "api.anthropic.com"],
  ["Your Gemini key", "Google", "aistudio.google.com"],
  ["Your DeepSeek key", "DeepSeek", "api.deepseek.com"],
  [
    "A custom endpoint",
    "The host you typed",
    "Ollama, LM Studio, OpenRouter, or another OpenAI-compatible URL",
  ],
  [
    "An external agent you added",
    "The server you typed",
    "It gets your instruction, the recent chat, all the project's files with the changes that wait for Apply, the code you have selected and your rules for every project.",
  ],
  [
    "A model on this computer",
    "Only your machine",
    "Your browser tab calls Ollama or LM Studio on localhost. The turn does not pass through Aperture's server.",
  ],
  [
    "A project's second model",
    "The provider you picked for that project, if you picked one",
    "It gets the prompt only when the first provider cannot answer, and the reply says so.",
  ],
  [
    "Another model, in a bot's chat",
    "The provider named on the button, if you press it",
    "The chat offers one you saved a key for when yours cannot answer. It then gets that chat, with what the bot looks up for it, and the answer says who wrote it.",
  ],
  [
    "Replay, including the public demo without a key of your own",
    "Nobody",
    "A recorded answer. No provider is called.",
  ],
] as const;

function PrivacyPage() {
  return (
    <SiteShell>
      <main className={SitePage.main}>
        <div className={SitePage.prose}>
          <p className={SitePage.eyebrow}>Data handling</p>
          <nav
            aria-label="Privacy, terms and security"
            className="mt-3 flex flex-wrap gap-4 text-sm"
          >
            <span className="text-fg">Privacy</span>
            <Link
              to="/security"
              className="inline-flex min-h-6 items-center text-muted underline-offset-2 hover:text-fg hover:underline"
            >
              Security
            </Link>
            <Link
              to="/terms"
              className="inline-flex min-h-6 items-center text-muted underline-offset-2 hover:text-fg hover:underline"
            >
              Terms
            </Link>
          </nav>
          <h1 className={SitePage.title}>What leaves the browser</h1>
          <p className="mt-4 text-sm leading-relaxed text-pretty text-muted">
            Aperture is not pure browser-only after you sign in. Two copies can leave this tab: the
            project is saved to your account as you edit, and each send uploads a snapshot through
            Aperture's server before the provider you picked is called. Checks and the in-tab test
            sandbox stay in the browser. Threat model and disclosure are on the{" "}
            <Link to="/security" className="text-fg underline underline-offset-2">
              security page
            </Link>
            .
          </p>

          <h2 className="mt-10 text-lg font-medium tracking-tight">What stays in the tab</h2>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed text-muted">
            <li>
              Signed out, the project stays in this browser, and so do the last three you had open
              before it. A send on the public demo is the exception: that turn&apos;s snapshot goes
              to Aperture&apos;s server, which answers from a recording and saves none of it.
            </li>
            <li>
              Parse, import, and type checks, and the page preview, run in the tab. They do not call
              a model. The page of a change you have not applied loads nothing from other sites; the
              preview names the ones it asks for, and loads them if you say so.
            </li>
            <li>
              <span className="text-fg">npm run test</span> in the built-in runner is a Worker with
              no network access. That code cannot reach Aperture or anything else.
            </li>
            <li>Design mode stays in the tab until you send the capture to Composer.</li>
            <li>
              <span className="text-fg">.env</span>, private keys, and credential files stay on this
              device. They are not saved and they are not sent.
            </li>
          </ul>

          <h2 className="mt-10 text-lg font-medium tracking-tight">
            What is saved when you sign in
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            The rest of the project is saved on the account as you edit. It does not expire. In
            Settings, under Plan, you can delete one project, with its notes, teams, schedules and
            background jobs, or the whole account, with your keys and your GitHub token too. That
            also removes the copy in this browser, with the secret files kept only there, so it is
            not saved again. If a secret file was saved earlier, the next save removes it and does
            not load it back.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            A background job is given a copy of the project. That copy goes when the job is done.
            One that failed or was stopped keeps it, so that you can retry it. While a job runs,
            what each finished step returned is saved too, so that another server can go on with it.
            That goes when the job is done or stopped, and with the job if it failed. A job&apos;s
            instruction and reply are kept for 30 days after it ends, with the models it asked, how
            many tokens they used, an estimate of the cost and the time it took. Only the 30 newest
            of each project are kept, and fewer if yours are very large. A paused job stays until
            you resume or stop it.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            The chat with a team bot is kept until you remove the bot. Of the chats with your own
            bot, the newest 200 are kept, and every one you pinned, until you delete them. The
            project, those chats, a memory line, and a job&apos;s instruction, steps and reply are
            encrypted at rest. A copy of the database without the key cannot be read. The
            account&apos;s name and email are not encrypted, so sign-in can find them, and neither
            is what a job used.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Signing in with Google or X goes through Grok&apos;s sign-in service, or straight to
            Google where this site is connected to it. Each service it goes through sees that you
            sign in here, when, and from which address.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            The account keeps your name, your email, and the sign-in tokens, which are encrypted. If
            the provider sends a profile image, that is kept too. If you set a password, a hash of
            it is stored. A session records the IP address and the browser. It runs out a week after
            you last used it, and is removed then, or when you sign out or delete the account. A
            memory line you keep for a bot is saved until you forget it, remove the bot, or delete
            the account. When an account is deleted, a SHA-256 hash of its internal account ID is
            retained indefinitely to prevent stale sessions and workers from creating its data
            again. The deletion record stores no raw account ID, email, project data, or
            credentials. A new account needs a new internal ID.
          </p>
          <h2 className="mt-10 text-lg font-medium tracking-tight">Who can look up an account</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            The people who run this site have an administration console. In it, those whose role
            allows it can find an account by name or email and see its name, email, internal ID,
            plan, team seat, whether the email is confirmed, and the day it was made. Those who look
            after billing see each team&apos;s name and seats, and whether Polar&apos;s messages
            arrived. The console does not show projects, chats, saved keys or passwords.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            When somebody is given a role there, or loses it, a log keeps who did it, with their
            email, the internal ID of the account it was for, the role before and after, the time,
            and a code made from the address it was done from. The address itself is not kept. The
            log cannot be changed, so these lines stay when one of those accounts is deleted. It
            holds nothing about accounts that never had a role.
          </p>

          <h2 className="mt-10 text-lg font-medium tracking-tight">Payment</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Pro and Team on the hosted site are sold through Polar (polar.sh). Polar receives the
            email on the account, the plan, and the payment details. Aperture does not receive the
            card number. Aperture keeps the plan, for Team the number of seats, Polar's customer id,
            and whether the subscription is still active, so the account can stay on that plan until
            the period ends. Canceling the plan or deleting the account here does not delete Polar's
            record of the payment. In a team, everyone in it sees your name, and its owner, admins
            and viewers see your email too. The team keeps a log of who changed its name, members,
            roles and seats, by email, for the same people to read. Your email goes from it when you
            delete your account, and the whole log goes when nobody is left in the team.
          </p>

          {makesCopies && (
            <>
              <h2 className="mt-10 text-lg font-medium tracking-tight">A copy every night</h2>
              <p className="mt-3 text-sm leading-relaxed text-muted">
                Every night a copy of the database goes to a private repository on GitHub, so that a
                lost database can be put back. This server locks the copy before it leaves, and only
                the person who runs this site has the key, on their own computer. In it are accounts
                with name, email and the hash of a password if there is one, projects, chats, bots
                with their memory lines, background jobs that have ended, and the log of roles given
                in the administration console. Your saved keys, your GitHub connection and your
                sign-ins are not. A copy is deleted after 30 days at the latest, so what you delete
                here is gone from the copies by then. If one is put back, an account or a project
                that was deleted after it was made is there again, and has to be deleted once more.
              </p>
            </>
          )}

          <h2 className="mt-10 text-lg font-medium tracking-tight">What a send includes</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Composer, Chat, Inline, and Tab each take a server hop. The browser uploads a snapshot
            for that turn to Aperture's server. That snapshot is your instruction, your rules for
            every project, recent chat, the file tree, a symbol map, the open file, the selection, a
            short note of the cursor line and anything you just typed or dismissed, files you attach
            with @, and files the agent reads with its tools. The server uses that snapshot to run
            the tools, then forwards the prompt to the provider you picked. The saved project is the
            other copy. A model on this computer (Ollama / LM Studio on localhost) is the exception:
            that turn does not pass through Aperture's server.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            A chat with one of your bots goes through Aperture&apos;s server too, to the model you
            picked there. It carries the latest messages of that chat, the instructions and memory
            lines you gave the bot, and the text files and pictures you attach. A bot that looks
            after a repository adds what it reads on GitHub to answer you: issues, pull requests,
            comments, checks and releases. Your bot in the editor (Ctrl/⌘+J) adds the open file with
            its problems, your selection, the names of the project&apos;s files, small files the
            open one imports, and files it asks to read.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Secret-looking files are dropped before any of this is sent:{" "}
            <span className="text-fg">.env</span> (not <span className="text-fg">.env.example</span>
            ), private keys, and credential files. API keys, tokens and passwords are replaced with{" "}
            <span className="text-fg">[redacted]</span> in the rest, and in what you type, select or
            attach. They are told by their form, or by the name before them, so a password in the
            middle of a sentence can look like any other word and be sent. A picture is sent as it
            is. Your provider key is not put in the prompt.
          </p>

          <h2 id="privacy-modes" className="mt-10 text-lg font-medium tracking-tight">
            Two privacy modes
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            A send can run in one of two modes. The server decides which, and checks it before any
            request leaves for a model provider.
          </p>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed text-muted">
            <li>
              <span className="text-fg">Mode 1, Standard (the default).</span> Aperture runs
              retrieval itself. The model gets your instruction and recent chat, the names of the
              project&apos;s files, a symbol map, and short pieces of the files that matter for the
              task: files you attach with @ (each cut at 4,000 characters), and up to six open or
              recently viewed files (each cut at 2,400 characters). Files the agent asks to read
              come back a piece at a time. The whole project is not dumped into the prompt.
            </li>
            <li>
              <span className="text-fg">Mode 2, Enterprise (spec-only).</span> The model gets what
              you typed in this message and in the recent ones, Aperture&apos;s own rules, and what
              it wrote itself in the same turn. In a chat with a team bot that is also the
              repository&apos;s name and what you told your bots to do. Everything else is withheld
              before a request leaves for an external model provider: project files, their names,
              snippets, diffs, selections, the project&apos;s rules, skills and notes, errors and
              script output, what a tool or a bot read, earlier answers, attached files, and
              pictures. 0% of raw company data reaches an external model provider. So it can write
              new files from your specification, and it cannot change code it has not seen. Tab,
              inline edit and reviews are off, and external agents, which are handed the
              project&apos;s files, are refused.
            </li>
          </ul>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Enterprise limits what the model provider sees. Aperture&apos;s server still receives
            the snapshot of the project for that turn, as described above, to run the tools and the
            checks. A model on this computer is called by your browser tab directly, so nothing goes
            to an outside provider either way. Replay calls no provider. What you paste into your
            own message counts as typed and is sent, except lines that are in the files of that
            turn.
          </p>
          <PrivacyModePicker />

          <h2 className="mt-10 text-lg font-medium tracking-tight">Where keys are stored</h2>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed text-muted">
            <li>
              A provider key, a custom-endpoint key, a GitHub token, and an MCP token are encrypted
              with AES-256-GCM before they are saved on the account.
            </li>
            <li>
              The browser is only sent the last four characters. The full key is not returned.
            </li>
            <li>
              On a send, the server decrypts the key you chose and calls that provider. It calls
              another one only if you gave the project a second model, or if you press the button
              for it in a bot&apos;s chat. There is no shared Grok key. If the key is missing, the
              send stops.
            </li>
          </ul>

          <h2 className="mt-10 text-lg font-medium tracking-tight">What each model can see</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Every real model gets the same prompt for that turn. The difference is who receives it.
            They do not receive your key.
          </p>
          <div className="mt-4 overflow-hidden rounded-2xl border border-border">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface text-subtle">
                <tr>
                  <th className="px-4 py-2 font-medium">You pick</th>
                  <th className="px-4 py-2 font-medium">Who sees the prompt</th>
                </tr>
              </thead>
              <tbody>
                {SEES.map(([pick, who, where]) => (
                  <tr key={pick} className="border-t border-border">
                    <td className="px-4 py-3 text-fg">{pick}</td>
                    <td className="px-4 py-3 text-muted">
                      {who}
                      <span className="mt-0.5 block text-xs text-subtle">{where}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2 className="mt-10 text-lg font-medium tracking-tight">GitHub</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Connecting GitHub stores an encrypted token on the account and uses it to list, read,
            push, and review the repos you granted. Opening a repo downloads the files into the tab.
            A later send can include those files, the same as a folder you dropped. The token itself
            is not sent to the model. Disconnecting GitHub, or deleting the account, deletes it
            here, and Aperture asks GitHub to end it if it came from GitHub&apos;s approval screen.
            A token you made yourself works until you delete it on GitHub.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            If you turn on checks for a repository in Settings, Aperture adds a webhook there, and a
            rule if you ask for one. On each push to a pull request GitHub sends it that pull
            request&apos;s details, and Aperture reads the change and the files it needs, checks
            them in memory and writes the result on GitHub. The code is not saved, run or sent to a
            model. The account keeps the repository&apos;s name, and for its newest 50 pull requests
            the number, the commit and a one-line result, until you turn the checks off. They are
            also turned off when you disconnect GitHub or delete the account.
          </p>

          <h2 className="mt-10 text-lg font-medium tracking-tight">Reporting a problem</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            &ldquo;Report a problem&rdquo; opens a new issue in Aperture&apos;s public GitHub
            repository. The version, the page, your browser&apos;s name and what an error screen
            said are filled in, with keys and passwords hidden. GitHub gets those words when its
            page opens. Everybody can read them once you submit the issue, and you can change them
            before.
          </p>

          <h2 className="mt-10 text-lg font-medium tracking-tight">
            Agents that check their work here
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            An agent you connect in Settings → Agents sends the project's files and its change to
            Aperture's MCP server. The server parses and type-checks them in memory and answers.
            Nothing in them is run, saved, logged, or sent to a model. The agent signs in with a
            token that is shown to you once; the account keeps only a SHA-256 hash of it, with its
            name and when it was last used. Revoking the token, or deleting the account, removes it.
          </p>

          <h2 className="mt-10 text-lg font-medium tracking-tight">What is counted</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            A few numbers a day, to see whether the example result helps and whether results get
            passed on: how often the home page&apos;s glance at a result is opened, how often
            &ldquo;What a result looks like&rdquo; is opened on Check a PR, how often a real pull
            request is checked after an example in the same tab, how often &ldquo;Check every new
            change&rdquo; (or &ldquo;Send this to the person who can&rdquo;) is pressed after one,
            how often a checked result is shared, saved, copied or posted, and how often a
            result&apos;s link someone passed on is opened. The server also counts, for everyone,
            how Check a PR is used: how many pull request links were submitted, how many checks came
            back (red, look closer, or clear), how many failed and why (not a link, no such public
            pull request, too big, GitHub&apos;s limit, too long, or another error), and how long
            checks took and how many files they changed, in ranges. These are counted on the server,
            so they do not depend on your browser&apos;s tracking setting. Each is a count and
            nothing else: no address, account, cookie or anything else that says who. Each counts
            once per tab, and nothing is sent when your browser asks not to be tracked (Do Not Track
            or Global Privacy Control). The counts for the last 30 days are public, at{" "}
            <span className="text-fg">/api/counts</span> and on{" "}
            <Link to="/proof" className="text-fg underline underline-offset-2">
              Proof
            </Link>
            . Each day&apos;s counts are deleted after a year.
          </p>

          <h2 className="mt-10 text-lg font-medium tracking-tight">Grok&apos;s script</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            This site is published with Grok, which adds a script of its own to every page, for the
            &ldquo;Created with Grok&rdquo; banner. Your browser loads it from{" "}
            <span className="text-fg">grok.com</span>, so Grok can see that a page was opened, when,
            and from which address. The script is Grok&apos;s: Aperture cannot change what it does.
          </p>

          <h2 className="mt-10 text-lg font-medium tracking-tight">The public demo</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            On aperturesais.grok.me a send is a recording, and no provider is called, unless you
            sign in and pick a model you saved your own key or endpoint for. Then your send goes to
            that provider, as in the table above, and it bills you. Where the server is started with{" "}
            <span className="text-fg">APERTURE_MODEL=replay</span>, every send is a recording, even
            with your own key saved. On any other host, the key you pick is the one that is called.
            A send without an account puts a random ID in a cookie in this browser, for six months,
            so that each browser has its own limit. A check of a public pull request, or a pull
            request shown as a card in a chat, is limited per address when nobody is signed in. The
            address itself is not kept for that: only a keyed hash of it, deleted within half an
            hour.
          </p>

          <p className="mt-10 text-sm text-muted">
            Keys are added under{" "}
            <Link
              to="/settings"
              search={{ tab: "models" }}
              className="text-fg underline underline-offset-2"
            >
              Settings → Models
            </Link>
            . Sandbox limits and how to report a vulnerability are on the{" "}
            <Link to="/security" className="text-fg underline underline-offset-2">
              security page
            </Link>
            .
          </p>
        </div>
      </main>
    </SiteShell>
  );
}
