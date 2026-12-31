# When something is wrong on the live site

For the owner of [aperturesais.grok.me](https://aperturesais.grok.me). Work from the top: look first, then stop the harm, then repair.

## How you hear about it

- **An issue called "The live site has a problem".** The "Site watch" workflow opens it when, three tries in a row, the site is gone, reports a problem, came up with an empty new database, has [filled 80% of its database](#the-database-is-full), lacks its own files or has had no [nightly copy](backup.md) for three days. It closes the issue once it finds nothing wrong. GitHub mails issues to whoever watches the repository: **Watch → All Activity**, or Custom with Issues ticked.
- **A red "Release check".** Once a day it also looks at the version, and at the two actions built from Aperture.
- **Somebody tells you.** Neither check signs in, opens a project or asks a model, so they cannot see that one of those is broken.

**Neither is a fast alarm.** Site watch asks to run every half hour, but GitHub starts scheduled runs when it has room. In November and December 2026 the daily Release check began between 1.5 and 21 hours after its time. So an outage can last for hours before the issue appears. To look right now: **Actions → Site watch → Run workflow**.

**To hear about it within minutes**, let an outside service open the health page every five minutes. UptimeRobot does that for nothing, [for a business too](https://help.uptimerobot.com/en/articles/11604710-who-is-uptimerobot-s-free-plan-for) (read in December 2026):

1. Make an account at [uptimerobot.com](https://uptimerobot.com), and put its app on your phone if you want the alarm there.
2. **Add New Monitor**, type **HTTP(s)**, address `https://aperturesais.grok.me/api/health`, every 5 minutes, with you as the contact to alert.
3. That is all. The page answers 200 when all is well and 503 when something is wrong, so there is nothing else to set.

## Look first

Open [/api/health](https://aperturesais.grok.me/api/health). It needs no sign-in and shows nothing secret.

| What it says                                        | What that means                                                                                                         | Go to                                                               |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Nothing, or a page that is not a list               | The site itself is down, or was not published whole                                                                     | [The site is down](#the-site-is-down)                               |
| `The host started this site without its database …` | The host lost the connection when it published. Nobody can sign in or save                                              | [The database is gone](#the-database-is-gone)                       |
| `The database cannot be reached.`                   | Nobody can sign in or save                                                                                              | [The database is gone](#the-database-is-gone)                       |
| `A migration has not run: …`                        | The new version is there, and its database is still the old one                                                         | [After publishing](#it-broke-after-publishing)                      |
| `Saved projects cannot be opened: …`                | The host gave the site another secret, so what was saved stays locked                                                   | [Saved projects cannot be opened](#saved-projects-cannot-be-opened) |
| `The database is as good as full: …`                | People can still read what is saved. Soon, or already, nobody can sign in or save                                       | [The database is full](#the-database-is-full)                       |
| `Aperture is closed for a repair.`                  | Somebody closed the site on purpose                                                                                     | [Close the site](#close-the-site)                                   |
| `"ok": true`, but `since` is a date of these days   | The site has an empty new database                                                                                      | [The database is gone](#the-database-is-gone)                       |
| `"ok": true`, but `source` is not `neon`            | Only in 0.56.1 and older: the site runs without its database, and what people save is gone within minutes               | [The database is gone](#the-database-is-gone)                       |
| `"ok": true`, and an old `version`                  | The last publish did not arrive. Publish it again                                                                       |                                                                     |
| `"ok": true`, and the right `version`               | The site and its database are fine. Look at what broke: signing in, one project, one model or everything for one person | [Only one thing is broken](#only-one-thing-is-broken)               |

`since` is the day the database was first used, and it never changes. Write it down once: any other date is another database. `visitor` is about whoever opened the page: see [Each visitor by their own address](#each-visitor-by-their-own-address).

Then answer two questions before you change anything:

1. **When did it start, and was something published just before?** If so, go to [After publishing](#it-broke-after-publishing).
2. **Can people lose work, or see somebody else's?** If so, go to [Work or accounts are at risk](#work-or-accounts-are-at-risk) first.

## What this hosting cannot do

**There is no backup.** Grok told the owner on 2026-12-23 that the database has no export and no restore. What is deleted there is gone, unless [nightly copies](backup.md) are set up and one of them still has it. Never answer a problem by emptying or recreating the database.

Two rules follow from what happened to somebody else there:

- **Publish only from the chat in Grok App Builder in which this site was made.** In December 2026 another site on `grok.me` lost the connection to its database when it was published again, and was down for days. Grok's staff said it was a fault on their side. Publishing once more from the original chat brought it back [with all its data](https://forum.cursor.com/t/bug-managed-postgres-database-url-not-injected-into-live-serverless-runtime/180073).
- **Never press Unpublish.** For its other app hosting Grok writes that the database of an unpublished app [cannot be recovered](https://docs.grok.com/build/agents-window/cloud-agent/apps). Nothing is written about `grok.me`, so expect the same.

The [recovery runbook](disaster-recovery.md) and the pages it links to are for a site on a host that has backups. They do not help here.

## Settings

The host has a **Secrets** screen, and the settings for the payments are on it since 26 December 2026. A setting is a name and a value; the [README](../README.md#configuration) says what they do.

- **Publish after every change, and look whether it arrived.** Grok does not say when a changed setting reaches the site.
- **Never add or change `BETTER_AUTH_SECRET`, `GROK_AUTH_CLIENT_SECRET` or `DATABASE_URL`.** The host sets those it needs. What people saved is locked with a key made from the secret for signing in, and with another one [it cannot be opened](#saved-projects-cannot-be-opened).

## Google sign-in without Grok in between

"Continue with Google" goes by way of Grok's sign-in, as "Continue with X" always does. With a Google client of your own it goes straight to Google:

1. Make an OAuth client of the type **Web application** in the [Google Cloud console](https://console.cloud.google.com/auth/clients), with `https://aperturesais.grok.me/api/auth/callback/google` as its redirect address. Under **Audience** choose External and press **Publish app**.
2. Under **Secrets** in Grok App Builder add `APERTURE_GOOGLE_CLIENT_ID` and `APERTURE_GOOGLE_CLIENT_SECRET`, and only these two. The README also names `BETTER_AUTH_URL` and `BETTER_AUTH_SECRET`: the host has set those already, and they stay as they are.
3. Publish, and sign in before anybody else does, in a private window and with the Google account you have always used. Your projects have to be there. If the address bar shows `auth.grok.me` on the way, the settings have not arrived: publish once more.
4. **If you are refused, or find an empty account, take the two settings out and publish again.** Google sign-in then goes by way of Grok as before, and nobody has lost anything.

An existing account is joined by its email address, and only if that address was confirmed when the account was made. Only the live site can show whether Grok's sign-in passed that on, hence step 3.

## Open the administration

`/admin` shows accounts, staff, billing and the log of role changes. Nobody can open it until the site knows who owns it:

1. Under **Secrets** in Grok App Builder add `APERTURE_ADMIN_OWNER_EMAILS` with your address. Several go in with commas between them.
2. Publish, and sign in with Google, using that address. **Settings** then has an **Admin** button.
3. Give other people a role under **Team & Roles**. Each needs an account with a confirmed address first.

If `/admin` says "Access denied" and that your address isn't confirmed, you signed in with X or with an older password account: neither confirms an address. With a password account, press **Confirm with Google** in **Settings**, under **Plan**, and pick the Google account with the same address. If it says so after signing in with Google too, Grok's sign-in did not pass that on, and Google has to be [set up without Grok in between](#google-sign-in-without-grok-in-between). Never set an address to confirmed by hand in the database unless you know whose account it is: whoever holds that account then owns the site.

## Each visitor by their own address

The limits for people without an account, and those for signing in, are counted by address. The site reads it from a header that the host writes. `visitor` on [/api/health](https://aperturesais.grok.me/api/health) says how it read yours:

- `code` stands for your address. It is not the address, and nobody can work the address out from it. Open the page on a computer, and on a phone without Wi-Fi: the two codes have to differ.
- `header` is the header it was read from, and `others` are headers with another address in them. If the two codes are the same, the right header is most likely one of the others. Cloudflare's is `cf-connecting-ip`. If there are no others, the host does not pass visitors' addresses on: ask Grok for it.

To have another header read, set `APERTURE_ADDRESS_HEADER` to its name, publish, and compare the two codes again. A request that comes without that header is counted as before, so naming one that never arrives changes nothing.

Name only a header that the host writes itself, over whatever a visitor sends. To see that it does, send it something else: with `curl -H "cf-connecting-ip: 192.0.2.1" https://aperturesais.grok.me/api/health` the code has to be the same as without the `-H` part.

## The site is down

1. Open the site on another network, a phone without Wi-Fi for example. If it works there, the site is fine.
2. Open the project in Grok App Builder and see whether it says anything about the site. If other sites on `grok.me` are down too, it is Grok's hosting: wait, and tell Grok.
3. If it is only this one, publish the version that ran last once more.

What people have open stays in their browser. The bar at the bottom says "Not saved", and the editor keeps trying, at most two minutes apart, so an open project saves itself once the site is back. Ask them not to clear their browser. A project that could not be opened at all has to be reloaded.

## The database is gone

The host runs the database, so there is nothing to repair in it from here. What to do depends on what `/api/health` says:

- **The site started without its database, or `source` is not `neon`.** Publish the same version again from the original chat, at once. Most likely only the connection is missing, not the data.
- **`since` is a new date.** The site has an empty new database: people can sign in, and find an empty account. Publish once more from the original chat. If the date is still new, [close the site](#close-the-site), so that nobody starts again in the wrong place, and write to Grok. If they cannot bring the old one back, [put a copy back](backup.md#put-a-copy-back).
- **The database cannot be reached, and nothing was published just before.** Wait ten minutes, since a short interruption ends by itself. After that write to Grok, with the time it began and what `/api/health` says. Do not publish in the meantime: every publish changes the database first, and fails without one.

Grok's staff answer in [their forum](https://forum.cursor.com/t/bug-managed-postgres-database-url-not-injected-into-live-serverless-runtime/180073). Everybody can read it: name the site and the time, never a key or anything of a person's.

## The database is full

`room` on `/api/health` says how much room the database takes, as `usedMb`, and how much the host allows, as `allowedMb`. That one is `null` where the host names no limit: then ask Grok for it, and compare the two yourself now and then. Site watch opens its issue at 80%, which leaves time to act.

In a full database everything that was saved is still there and can be read, but nobody can sign in or save. What people have open stays in their browser and saves itself once there is room.

1. Write to Grok and ask for more room for the database.
2. Run the [nightly copy](backup.md) by hand, so that there is one of today: **Actions → Backup → Run workflow** in your private repository. It only reads, so it works in a full database too.

Do not delete people's projects to make room. A database keeps the room of deleted rows for itself, so `usedMb` stays where it is.

## Saved projects cannot be opened

Projects, chats and keys are saved encrypted, with a key made from the secret the host gives the site for signing in. With another secret they stay locked. Nothing is lost by that: Aperture does not save over a project it cannot open.

1. Publish once more from the original chat, and open `/api/health` again.
2. If it still says so, [close the site](#close-the-site) and write to Grok: the secret for signing in has changed, and the site needs the one from before. Close it, because what people save under the new secret is locked in turn once the old one is back.
3. If Grok cannot bring it back, a [nightly copy](backup.md#put-a-copy-back) from before can still be opened. Download it at once, since each is kept for a few days only.

Do not delete anything, and do not ask people to start again.

## It broke after publishing

Two ways out. Prefer the first when people can still work and the cause is clear, since it loses nothing.

1. **Repair forward.** A small fix, its own pull request, every check green, a new version.
2. **Go back.** Publish the version from before. Code goes back; the database does not.

   | From   | Back to | What happens                                                                                                                                                                                                                                                                                             |
   | ------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | 0.59.0 | 0.58.0  | Same database, nothing saved is lost. Pro and Team say “Coming soon” again. The check on pull requests stops, and a repository where it holds back merges stays held: whoever turned that on switches it off in Settings → Plan first, or removes the rule on GitHub                                     |
   | 0.58.0 | 0.57.0  | Same database, nothing saved is lost. There is no Enterprise mode, so people who picked it, and a site that locks it, send as in Standard until the newer version is back. Tell them first. There is no `/team` page either: changes to a team made meanwhile are missing from its log                   |
   | 0.57.0 | 0.56.1  | Same database, nothing saved is lost. A plan paid through Polar does not show until the newer version is back; then check in Polar that its webhook is still on. Read `database.source` on `/api/health` afterwards: 0.56.1 goes on without its database and does not say so                             |
   | 0.56.1 | 0.55.2  | Same database. Older bot chats and finished jobs that 0.56.1 removed do not come back; nothing else is lost. No figures per run and no second model until the newer version is back, and Retry starts a job from the beginning. Not 0.55.0: it cannot open the chat of a project with more than 24 notes |
   | 0.55.1 | 0.55.0  | Same database, nothing lost. Gemini stops working again                                                                                                                                                                                                                                                  |
   | 0.55.x | 0.54.8  | Rehearsed. People see their last work from **before** 0.55, not what they did since. That is still there, and comes back with the newer version. What they save meanwhile is kept beside it                                                                                                              |
   | 0.55.x | older   | Never tried. Do not                                                                                                                                                                                                                                                                                      |

   For a later version, its notes in `docs/releases/` say which one is the way back.

If a migration did not run, publish the same version again: each one runs whole or not at all, and those that ran are skipped. If it fails twice, the publish log names the file. Repair that forward. Never edit a migration that has run anywhere.

**After every publish**, also when nothing broke:

1. Open `/api/health`. It says `"ok": true`, the new `version`, `"source": "neon"` and the same `since` as before.
2. Sign in, open an **old** project, change a line, reload, and see that it is still there.

## Only one thing is broken

- **Signing in.** It goes through Google or X, by way of Grok's own sign-in. If both fail and `/api/health` is fine, it is most likely on Grok's side. If only Google fails and the site has [a Google client of its own](#google-sign-in-without-grok-in-between), look at that client first.
- **One model.** People bring their own key, so ask which provider it is and look at that provider's status page. Another model in Settings gets them going again.
- **One project or one person.** Ask for the time, the browser and the words on the screen. Never ask for a key, a password or a copy of a private project.

## Work or accounts are at risk

Somebody sees another person's files, saved keys got out, or work disappears for more than one person:

1. **Stop it.** Going back is right here even if it is a step back for everybody, as long as the older version does not have the fault. If it does, or you cannot tell, [close the site](#close-the-site). Being closed is better than showing somebody's code to a stranger.
2. **Write down what you know**, with times: what was seen, by whom, since which version. Put it in a private [security report](https://github.com/Hankaws/aperture/security/advisories/new), never in an issue, which everybody can read.
3. **If saved keys may have got out, tell people to revoke them at the provider**, today. Aperture cannot do that for them: removing a key in Settings only removes the copy here.
4. **Tell the people concerned** what happened, what it means for them and what to do. The law may set a deadline: in the EU it is 72 hours to the authority from when you know. Ask somebody who knows the law where you are.

## Close the site

One switch in the code closes the whole site. Nobody can sign in, read or save anything, and every page says so. The database stays as it is.

1. In the original chat in Grok App Builder, send:

   > In `src/lib/site-closed.ts` change `SITE_CLOSED` from `false` to `true`. Change nothing else. Run `npm run build` and tell me whether it succeeded.

2. Press Publish.
3. Open the site in a private window. It has to say "Aperture is closed for a repair", and `/api/health` says the same.

To open it again, publish the repaired version from its tag, as for any release. The switch is off there.

The setting `APERTURE_CLOSED` with the value `1` does the same without a change in the code ([Settings](#settings)): publish with it to close the site, take it out and publish to open it. That was never tried on this host. If the site is still open after the publish, use the switch.

What people had open stays in their browser and saves itself once the site is back. That was tried with this code on a computer, not on the live site.

## Afterwards

Write five lines in the issue, or in the security report if it was one: when it began, who noticed, what it was, what ended it, and what would have shown it sooner. Then add the test or the check that would have.

## Not known yet

Fill these in the first time you find out. No one has gone through this page on the live site.

- Where Grok App Builder shows the site's log, and how far back it goes. Aperture's own lines there begin with a word in brackets, such as `[db]`, `[health]`, `[auth]` or `[secrets]`.
- How long Grok's staff take to answer.
- What Unpublish does to the database of a site on `grok.me`. Ask, do not try.
