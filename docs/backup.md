# Nightly copies of the database

For the owner of [aperturesais.grok.me](https://aperturesais.grok.me), whose hosting has no backup. Once this is set up, a private repository of yours on GitHub fetches a copy of the database every night. If the database is ever lost, the newest copy goes into the empty one.

A copy is locked before it leaves the site. The key that opens it is on your own computer, and neither the site nor GitHub has it. So nobody else can read a copy, and **without that key you cannot either**.

Until you have done [the setup](#set-it-up), no copy is made.

## What is in a copy

| In it                                                          | Not in it                                                                       |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Accounts with name and e-mail address, their settings and plan | Sign-ins: everybody signs in again                                              |
| Projects with their files, notes, teams and permissions        | Saved model keys, the GitHub connection, connected tools: people add them again |
| Bots with their chats and what they remember                   | Tokens under Settings → Agents: people make new ones                            |
| Background jobs that have ended, with their replies            | The rest of a job that was still running: it comes back as stopped              |
| Schedules, switched off                                        | What people did after the copy was made                                         |

`src/lib/backup/tables.ts` names every table and column, and why one stays behind.

## Set it up

About half an hour, once. The first four steps change nothing on the site.

1. **Make the repository.** Open [github.com/new](https://github.com/new), choose **Private** and tick **Add a README file**. Call it what you like. The site gives its copies to a private repository only.
2. **Add the nightly job.** In that repository press **Add file → Create new file**, name it `.github/workflows/backup.yml`, paste all of [backup.yml](backup.yml) into it, and commit it to `main`.
3. **Run it once.** Press **Actions → Backup → Run workflow**. It turns red, as it should: the site does not know it yet. The run says "The number of this repository is …". That number goes into step 5.
4. **Make your key, on your own computer.** With the free tool [age](https://github.com/FiloSottile/age), version 1.4 or newer (`winget install --id FiloSottile.age` on Windows, `brew install age` on a Mac):

   ```
   age-keygen -o aperture-backup-key.txt
   ```

   Run it in the folder where the command line opens, which is your home folder: the tool below looks for the key there. The file has two halves of a key in it. The line that begins with `AGE-SECRET-KEY-PQ-1` opens copies. Save the whole file in your password manager as well, and never put it into a chat, an issue or a repository. The long one after `# public key:`, which begins with `age1pq1`, only locks. It is no secret. An older age makes another kind of key, which the site refuses.

5. **Tell the site.** The number and the `age1pq1…` half go into `src/lib/backup/settings.ts` by a pull request, and a version with them has to be published. Claude can make that pull request if you give it these two. From then on the privacy page tells people about the copies.
6. **Run it again**, as in step 3. It turns green and says how many accounts and projects the copy has. The copy itself is at the end of the run's page, under **Artifacts**.
7. **Try that copy**, as you will [every month](#every-month). Only then do you have a backup.

## Every month

A copy nobody has opened is only a hope. This takes five minutes:

1. In your private repository, open the newest green run under **Actions** and download the file under **Artifacts**.
2. Get the version the site runs, which `/api/health` names, and let it open the copy. You need [Node](https://nodejs.org) 22.18 or newer:

   ```
   git clone --branch v0.57.0 https://github.com/Hankaws/aperture.git
   cd aperture
   npm ci
   node scripts/backup.ts check ../Downloads/aperture-2027-01-31-0323.age
   ```

   It opens the copy, puts all of it into an empty database in your computer's memory, and says how many accounts and projects are there. Nothing is sent anywhere.

3. Compare the numbers with last month's.
4. Delete the file. The privacy page promises people that every copy is gone after 30 days.

**You hear about it when copies stop.** GitHub mails you when a run fails. "Site watch" opens an issue when the last copy is more than three days old. `/api/health` names the day of the last one, under `copies`.

## Put a copy back

Only when the database is lost for good. First publish once more from the original chat and look whether the old one comes back: [The database is gone](live-site.md#the-database-is-gone).

1. **Choose the copy**, and open it with `check` as above. Usually it is the newest. If the site ran with an empty database for a night, the newest copy is one of that, so take the last one with all your accounts in it.
2. **Close the site for it.** In the original chat in Grok App Builder, send:

   > In `src/lib/site-closed.ts` change `SITE_CLOSED` from `false` to `"restore"`. Change nothing else. Run `npm run build` and tell me whether it succeeded.

   Press Publish. Every page now says that Aperture is closed. Wait five minutes, so that whatever people had just started has ended.

3. **Put it back**, from the folder in which you opened it:

   ```
   node scripts/backup.ts restore ../Downloads/aperture-2027-01-31-0323.age
   ```

   If it breaks off, send the same command again. It goes on, and nothing is there twice. If people have signed up since the loss, it changes nothing and says how many there are. Adding `--replace` with that number removes their accounts first, with all that is in them. If the site has another address by now, add `--site` with that.

4. **Open the site again.** Publish the same version from its tag, as for any release. The switch is off there.
5. **Look at it.** `/api/health` says `"ok": true`. Sign in and open an old project.
6. **Tell people** what they will notice:
   - What they did after the copy was made is missing.
   - They sign in again, and add their model keys, GitHub and agents again.
   - Settings asks them to confirm each project's permissions. Until then it runs as Manual.
   - Schedules are off until they switch them on.
   - Roles in the administration console are not in a copy. The owners named in `APERTURE_ADMIN_OWNER_EMAILS` give them again.
   - An account or a project that somebody deleted after the copy was made is there again, and has to be deleted once more.

GitHub rehearses this for every change to the code: a made-up site with two people on it is copied, lost and put back (`scripts/test-backup-postgres.mjs`). It was never done on the live site.

**A copy fits the version it was made with.** It fits a later one too, unless that one changed the tables in a way older rows do not have. Then the command says which version to publish, closed as in step 2.

**The site has another secret and Grok cannot bring the old one back.** Then the database is there, but [nobody can open what is in it](live-site.md#saved-projects-cannot-be-opened). A copy does not need that secret. Put back the last one that a green run made, as above and with `--replace`.

## Your key

- **It is lost.** Nobody can open the copies that were made for it. Make a new one as in step 4 and put its `age1pq1…` half into the settings. The next copy is locked for that one.
- **It got out.** Whoever has it and a copy can read accounts, projects and chats. Delete every copy, on the page of its run under **Artifacts**, and make a new key. If somebody else could open the repository meanwhile, go on with [Work or accounts are at risk](live-site.md#work-or-accounts-are-at-risk).

Give nobody access to the private repository. Whoever can read it can download the copies, though not open them.

## Good to know

- **How long copies stay:** eight days, and the one made on a Sunday thirty. That is about twelve at a time. GitHub's free plan has [500 MB and about 2,000 minutes a month](https://docs.github.com/en/billing/concepts/product-billing/github-actions) for private repositories (read in December 2026), so each copy can have up to 40 MB. Every run says how large its copy is, and turns red if there is no room.
- **When it runs:** at 03:23 UTC, or hours later when GitHub is busy. GitHub [stops scheduled runs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) in public repositories where nothing happens for 60 days, and not in private ones.
- **While it is made,** people go on working. A copy shows the database at one moment.
- **A red run that kept its copy** says what is wrong with it: no accounts, or saved values the site could not open. Download the older copies then, before their time is over.
- **Without Aperture:** `age -d -i aperture-backup-key.txt -o copy.gz <file>` opens a copy as well. Unpacked, it is text with one JSON value on each line.
- **On a host with settings of its own,** `VITE_BACKUP_REPOSITORY` and `VITE_BACKUP_KEY` stand in for the two values in the code when the app is built, and `APERTURE_CLOSED=restore` closes the site for a copy. `SITE` in the workflow is that site's address. A site with a [journal of deleted accounts](deletion-journal.md) is put back by the [recovery runbook](disaster-recovery.md).
