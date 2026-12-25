# When something is wrong on the live site

For the owner of [aperturesais.grok.me](https://aperturesais.grok.me). Work from the top: look first, then stop the harm, then repair.

## How you hear about it

- **An issue called "The live site has a problem".** The "Site watch" workflow opens it when the site is gone or cannot reach its database, three tries in a row. It closes the issue once the site answers again. GitHub mails issues to whoever watches the repository: **Watch → All Activity**, or Custom with Issues ticked.
- **A red "Release check".** Once a day it also looks at the version, and at the two actions built from Aperture.
- **Somebody tells you.** Neither check signs in, opens a project or asks a model, so they cannot see that one of those is broken.

**Neither is a fast alarm.** Site watch asks to run every half hour, but GitHub starts scheduled runs when it has room. In November and December 2026 the daily Release check began between 1.5 and 21 hours after its time. So an outage can last for hours before the issue appears. To look right now: **Actions → Site watch → Run workflow**.

To hear about it within minutes, have an outside uptime service open `https://aperturesais.grok.me/api/health` every few minutes. It answers 200 when all is well and 503 when something is wrong, so the plainest kind of check will do. Several services have a free plan. Read there whether it may be used for a business.

## Look first

Open [/api/health](https://aperturesais.grok.me/api/health). It needs no sign-in and shows nothing secret.

| What it says                          | What that means                                                                                                         | Go to                                                 |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Nothing, or a page that is not a list | The site itself is down, or was not published whole                                                                     | [The site is down](#the-site-is-down)                 |
| `The database cannot be reached.`     | Nobody can sign in or save                                                                                              | [The database is gone](#the-database-is-gone)         |
| `A migration has not run: …`          | The new version is there, and its database is still the old one                                                         | [After publishing](#it-broke-after-publishing)        |
| `"ok": true`, and an old `version`    | The last publish did not arrive. Publish it again                                                                       |                                                       |
| `"ok": true`, and the right `version` | The site and its database are fine. Look at what broke: signing in, one project, one model or everything for one person | [Only one thing is broken](#only-one-thing-is-broken) |

Then answer two questions before you change anything:

1. **When did it start, and was something published just before?** If so, go to [After publishing](#it-broke-after-publishing).
2. **Can people lose work, or see somebody else's?** If so, go to [Work or accounts are at risk](#work-or-accounts-are-at-risk) first.

## What this hosting cannot do

Grok told the owner this on 2026-12-23. It decides what a repair can be:

- **No backup.** The database has no export and no restore. What is deleted there is gone. Never answer a problem by emptying or recreating the database.
- **No secret settings of our own.** So no key can be changed from here, and nothing can be switched off with a setting.

The [recovery runbook](disaster-recovery.md) and the pages it links to are for a site on a host that has backups. They do not help here.

## The site is down

1. Open the site on another network, a phone without Wi-Fi for example. If it works there, the site is fine.
2. Open the project in Grok App Builder and see whether it says anything about the site. If other sites on `grok.me` are down too, it is Grok's hosting: wait, and tell Grok.
3. If it is only this one, publish the version that ran last once more.

What people have open stays in their browser. The bar at the bottom says "Not saved", and the editor keeps trying, at most two minutes apart, so an open project saves itself once the site is back. Ask them not to clear their browser. A project that could not be opened at all has to be reloaded.

## The database is gone

The host runs the database, so there is nothing to repair from here. Wait ten minutes, since a short interruption ends by itself. After that write to Grok, with the time it began and what `/api/health` says. Do not publish in the meantime: every publish changes the database first, and fails without one.

## It broke after publishing

Two ways out. Prefer the first when people can still work and the cause is clear, since it loses nothing.

1. **Repair forward.** A small fix, its own pull request, every check green, a new version.
2. **Go back.** Publish the version from before. Code goes back; the database does not.

   | From   | Back to | What happens                                                                                                                                                                                                                                                                                             |
   | ------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | 0.56.1 | 0.55.2  | Same database. Older bot chats and finished jobs that 0.56.1 removed do not come back; nothing else is lost. No figures per run and no second model until the newer version is back, and Retry starts a job from the beginning. Not 0.55.0: it cannot open the chat of a project with more than 24 notes |
   | 0.55.1 | 0.55.0  | Same database, nothing lost. Gemini stops working again                                                                                                                                                                                                                                                  |
   | 0.55.x | 0.54.8  | Rehearsed. People see their last work from **before** 0.55, not what they did since. That is still there, and comes back with the newer version. What they save meanwhile is kept beside it                                                                                                              |
   | 0.55.x | older   | Never tried. Do not                                                                                                                                                                                                                                                                                      |

   For a later version, its notes in `docs/releases/` say which one is the way back.

If a migration did not run, publish the same version again: each one runs whole or not at all, and those that ran are skipped. If it fails twice, the publish log names the file. Repair that forward. Never edit a migration that has run anywhere.

Afterwards open `/api/health`, then sign in, open a project, change a line, reload, and see that it is still there.

## Only one thing is broken

- **Signing in.** It goes through Google or X, by way of Grok's own sign-in. If both fail and `/api/health` is fine, it is most likely on Grok's side.
- **One model.** People bring their own key, so ask which provider it is and look at that provider's status page. Another model in Settings gets them going again.
- **One project or one person.** Ask for the time, the browser and the words on the screen. Never ask for a key, a password or a copy of a private project.

## Work or accounts are at risk

Somebody sees another person's files, saved keys got out, or work disappears for more than one person:

1. **Stop it.** Going back is right here even if it is a step back for everybody, as long as the older version does not have the fault. If it does, or you cannot tell, unpublish the site if Grok App Builder lets you. Being down is better than showing somebody's code to a stranger.
2. **Write down what you know**, with times: what was seen, by whom, since which version. Put it in a private [security report](https://github.com/Hankaws/aperture/security/advisories/new), never in an issue, which everybody can read.
3. **If saved keys may have got out, tell people to revoke them at the provider**, today. Aperture cannot do that for them: removing a key in Settings only removes the copy here.
4. **Tell the people concerned** what happened, what it means for them and what to do. The law may set a deadline: in the EU it is 72 hours to the authority from when you know. Ask somebody who knows the law where you are.

## Afterwards

Write five lines in the issue, or in the security report if it was one: when it began, who noticed, what it was, what ended it, and what would have shown it sooner. Then add the test or the check that would have.

## Not known yet

Fill these in the first time you find out. No one has gone through this page on the live site.

- How to publish an older version from Grok App Builder, step by step.
- Where Grok App Builder shows the site's log, and how far back it goes. Aperture's own lines there begin with a word in brackets, such as `[db]`, `[health]`, `[auth]` or `[secrets]`.
- Whether a site can be unpublished there, and how fast.
- Whom to write to at Grok about the hosting, and how fast they answer.
