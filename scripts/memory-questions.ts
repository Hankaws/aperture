/**
 * Project notes and the tasks that need them, for `memory-bench.ts`.
 *
 * Eight made-up projects, each with the notes a team could have saved and with tasks in the
 * words of someone who types into Composer. `questions` maps a task to the keys of the notes
 * it needs. All of it was written before any matching was measured. Four projects are for
 * tuning; the other four are held out.
 *
 * Add new notes and questions rather than rewording these: the numbers in
 * `memory-baseline.json` are for exactly these words.
 */
export type NotesProject = {
  name: string;
  heldOut: boolean;
  /** Each starts with its category. */
  notes: Record<string, string>;
  questions: Record<string, string>;
};

export const PROJECTS: NotesProject[] = [
  {
    name: "Invoices",
    heldOut: false,
    notes: {
      money:
        "Convention: Keep amounts as integer cents in the database and in the API. Convert to a decimal only when showing them.",
      utc: "Decision: Store timestamps in UTC. The browser converts them to the customer's time zone.",
      numbering:
        "Decision: Invoice numbers come from a Postgres sequence per company, never from max(number) + 1. Two people pressing Send at once used to get the same number.",
      pdfFonts:
        "Failure: The PDF worker crashed on names with Polish letters until we bundled Inter with the latin-ext subset. The default Helvetica has no ł or ż.",
      pdfQueue:
        "Decision: PDFs are rendered in the worker (src/worker/pdf.ts), not in the request. A 40-page statement takes 9 seconds.",
      taxRounding:
        "Solution: src/lib/tax.ts — Round VAT per line, then add up. Rounding the total once gave totals one cent off from the accountant's.",
      creditNote:
        "Decision: A sent invoice is never edited. Corrections are made with a credit note that points at the original.",
      softDelete:
        "Convention: Rows are never deleted: set archived_at. Every list query must filter on archived_at is null.",
      emailProvider:
        "Decision: All mail goes through src/lib/mail.ts, which uses Postmark. Do not call the provider from a route.",
      bounce:
        "Solution: Reminders kept going to dead addresses. The webhook at /hooks/postmark now marks the contact as bounced and the reminder job skips it.",
      reminders:
        "Decision: Reminders go out at 9:00 in the customer's own time zone, at most one a week, and stop once there is a payment plan.",
      access:
        "Convention: Check access with can(user, action, company) at the top of each route. Hiding a button is not access control.",
      roles:
        "Decision: There are three roles: owner, bookkeeper and viewer. A viewer can download but not send.",
      migrations:
        "Convention: Migrations only add. Drop a column in a later release, once no running server reads it.",
      testDb:
        "Convention: Tests run against a real Postgres in Docker (npm run db:test). Don't mock the pool.",
      flaky:
        "Failure: The overdue tests failed on the first of each month because they used the real clock. Pass `now` in.",
      currency:
        "Decision: An invoice has one currency, fixed when it is created. Reports convert with the ECB rate of the invoice date.",
      contactSearch:
        "Solution: Customer search took 4 s with 80,000 contacts. A trigram index on lower(name) brought it to 30 ms.",
      csv: "Convention: Exports use semicolons and a BOM, since most customers open them in Excel with a European locale.",
      uiKit:
        "Convention: Use the components in src/ui (Button, Field, Table). No new UI library, and no inline styles.",
      forms:
        "Convention: Forms use react-hook-form with a zod schema that is shared with the server.",
      stripeTwice:
        "Failure: Payments were booked twice when Stripe sent the same webhook again. Save event.id first, and stop if it is already there.",
      config:
        "Convention: Config comes from src/config.ts, which checks the environment once at startup. Don't read process.env elsewhere.",
      i18n: "Convention: Every text the customer sees goes through t(). Keys live in locales/en.json; the others are filled in by the translators.",
    },
    questions: {
      "Let people change the quantity on an invoice they already sent": "creditNote",
      "the total on the invoice is 0.01 different from what the accountant has": "taxRounding",
      "Add a discount field per line": "money taxRounding forms",
      "Customers paid once but we show two payments": "stripeTwice",
      "add a button that deletes a contact": "softDelete access",
      "let our accountant log in and look at reports, but not send anything": "roles",
      "download the list of payments as a spreadsheet": "csv",
      "send a thank-you email when an invoice is paid": "emailProvider i18n",
      "the contact list is slow when you type a name": "contactSearch",
      "Add a German version of the invoice PDF": "i18n pdfFonts",
      "remove the old fax column from companies": "migrations",
      "Show the yearly total in euros, also for invoices in dollars": "currency money",
      "why did the test for late invoices fail today when it passed yesterday?": "flaky",
    },
  },
  {
    name: "Workouts",
    heldOut: true,
    notes: {
      units:
        "Convention: Distances are stored in metres and weights in grams. The screens turn them into miles or pounds from the user's setting.",
      offline:
        "Decision: A workout must be recordable with no signal. Write to SQLite first and sync when the phone is back online.",
      conflict:
        "Decision: When the same workout was edited on two phones, the later edit wins for each field, not for the whole workout.",
      gpsFilter:
        "Solution: src/gps/filter.ts — Points with an accuracy worse than 30 m are dropped. They made a run through a tunnel 2 km longer.",
      battery:
        "Failure: Asking for the position every second drained a phone in three hours. Every five seconds, or every second only while the screen is on.",
      backgroundIos:
        "Failure: iOS stopped the recording after 10 minutes in the background. The location background mode has to be in app.json, and that needs a new build, not an over-the-air update.",
      overTheAir:
        "Decision: Only JavaScript changes go out over the air. Anything native waits for a store release, every second Tuesday.",
      health:
        "Decision: We read from Apple Health and Health Connect but write back only finished workouts, never partial ones.",
      healthTwice:
        "Solution: Runs showed up twice for watch owners. Skip samples whose source is our own bundle id.",
      charts:
        "Convention: Draw charts with victory-native. Never put more than 300 points on one line: thin them out first with src/charts/thin.ts.",
      theme:
        "Convention: Colours and spacing come from src/theme.ts, which has a light and a dark set. No hex values in a component.",
      touch:
        "Convention: Anything you tap is at least 44 points high, since people use the app with sweaty hands while running.",
      strings:
        "Convention: Texts on screen live in src/i18n, in English and Spanish. A missing Spanish text fails the build.",
      analytics:
        "Decision: No third-party analytics. We count a few events on our own server, without an account id.",
      hideHome:
        "Decision: The first and last 200 m of a shared route are hidden, so nobody can see where a person lives.",
      subscriptions:
        'Decision: Paid plans are sold through RevenueCat. Ask its entitlement "plus", never the store receipt.',
      restore:
        "Failure: App review rejected us twice for a missing Restore purchases button. It has to stay on the paywall.",
      permissionPrompt:
        "Convention: Explain why before the system asks for a permission. A refused prompt cannot be shown again.",
      pace: "Solution: Average pace is total time over total distance. Averaging the pace of each kilometre gave wrong numbers for runs with a short last one.",
      restTimer:
        "Failure: The rest timer drifted when the phone slept, because it counted ticks. It now keeps the end time and shows the difference.",
      lists:
        "Convention: Long lists use FlashList with a fixed item height. FlatList stuttered with a year of workouts.",
      tests:
        "Convention: Logic lives in src/core without React Native, so that it is tested with plain vitest. Screens are tested with Maestro flows.",
      streaks:
        "Decision: A streak counts local days. Someone who flies west does not lose theirs, so the day's offset is saved with each workout.",
      strava: "Solution: Strava refused our GPX files until the time of each point ended in Z.",
    },
    questions: {
      "Show my runs in kilometres or miles depending on the country": "units",
      "the countdown between sets is off by half a minute after I lock my phone": "restTimer",
      "Add a heart rate graph to the workout page": "charts theme",
      "let people share a map of their run with friends": "hideHome",
      "my streak disappeared after a flight to New York": "streaks",
      "Offer a yearly plan with a free week": "subscriptions restore",
      "recording a run uses too much battery": "battery",
      "the history screen lags when scrolling": "lists",
      "Track which screens people open most": "analytics",
      "workouts from my watch are listed two times": "healthTwice",
      "add a dark mode to the settings page": "theme",
      "Ask for notification access on first start": "permissionPrompt",
    },
  },
  {
    name: "Recipes",
    heldOut: false,
    notes: {
      servings:
        "Decision: Quantities are saved for one serving and multiplied when shown. Old recipes saved for four were converted in March.",
      measures:
        "Convention: Store grams and millilitres. Cups and ounces are only for display, through src/lib/measure.ts.",
      fractions:
        "Solution: src/lib/measure.ts — Show 0.33 as ⅓, not 0.33. Readers thought it was a bug.",
      photos:
        "Decision: Photos are resized in the browser to 1600 px before the upload, and stored in R2. Never send the original through our server.",
      heic: "Failure: iPhone photos failed to upload because Chrome cannot decode HEIC. They are converted with heic2any, loaded only when needed.",
      alt: "Convention: Every photo needs a description. The form does not save without one.",
      slugs:
        "Decision: A recipe's address never changes after publishing, also when its title does. The old slug stays in the table recipe_slugs and redirects.",
      search:
        "Decision: Search runs in Postgres full text, with the title weighted over the ingredients. No Algolia: it would cost more than the hosting.",
      allergens:
        "Decision: We never say that a recipe is free of an allergen. We only list the ones we found, with a note to check the label.",
      userText:
        "Convention: What people write is plain text. Render it with <UserText>, which escapes it and makes links nofollow.",
      spam: "Solution: Comment spam dropped from 400 a day to 3 with a hidden field and a three-second minimum. A captcha is not needed.",
      rateLimit:
        "Convention: Each write goes through limit(userId, action) in src/lib/limit.ts: 10 a minute for comments, 3 for recipes.",
      cache:
        "Decision: Recipe pages are static and rebuilt with revalidateTag('recipe:<id>') after an edit. Don't read cookies on them, or the whole page turns dynamic.",
      connections:
        "Failure: Serverless functions used up all database connections on a busy Sunday. Everything goes through PgBouncer now, with pgbouncer=true in the URL.",
      seed: "Convention: npm run seed gives 200 recipes with the same ids every time. Tests count on those ids.",
      useClient:
        'Convention: Components are server components unless they need a click. Put "use client" on the smallest part.',
      print:
        "Solution: The printed recipe lost its second page because of overflow: hidden on the layout. Print styles are in print.css, and they reset it.",
      cookingTimers:
        "Decision: Cooking timers are kept in the page only. Notifications needed a permission that 9 out of 10 refused.",
      nutrition:
        "Decision: Calories come from the USDA table that we import twice a year. Don't call an API for each view.",
      formerCook:
        'Decision: When someone deletes their account, their recipes stay, under the name "Former cook", unless they tick the box to remove them.',
      digest:
        "Solution: The weekly email was cut off in Gmail over 102 kB. It shows six recipes now and links to the rest.",
      structured:
        "Convention: Each recipe page has schema.org Recipe data. Check it with Google's Rich Results test after a change, since traffic fell by a third when it broke.",
      dates:
        "Failure: The server and the browser wrote a date differently, and React complained about it. Use <Time>, which formats after loading.",
      admin:
        "Convention: Moderators work at /admin. Every action there writes a row to audit_log with who and why.",
    },
    questions: {
      "let cooks change how many people a recipe is for": "servings",
      "Add a section that tells if a dish has nuts or gluten": "allergens",
      "uploading a picture from my iPhone doesn't work": "heic photos",
      "Rename a recipe without breaking links to it": "slugs",
      "a vegetarian filter on the search page": "search",
      "People post links to casinos under recipes": "spam userText",
      "show calories per portion": "nutrition servings",
      "the edited recipe still shows the old text": "cache",
      "printing cuts off the last steps": "print",
      "Give moderators a button to hide a comment": "admin",
      "Too many connections error from the database this morning": "connections",
      "make the ingredients show in cups for Americans": "measures fractions",
    },
  },
  {
    name: "Help desk",
    heldOut: true,
    notes: {
      tenant:
        "Convention: Every query goes through Ticket.objects.for_org(request.org). Model.objects alone once showed one customer another's tickets.",
      statuses:
        "Decision: A ticket is new, open, waiting or solved. Waiting means that we wait for the customer, and the clock stops.",
      sla: "Decision: Response times count business hours only, from the opening hours of the customer's plan. The sum is in sla/clock.py.",
      inbound:
        "Solution: mail/inbound.py — Match a reply to its ticket by the In-Reply-To header first, then by the [#123] in the subject. Some mail programs drop the header.",
      loops:
        "Failure: Two auto-responders answered each other 9,000 times overnight. Mail with Auto-Submitted or Precedence: bulk gets no automatic reply.",
      attachments:
        "Decision: Attachments go to S3 with a private key and are downloaded through a link that works for five minutes.",
      virus:
        'Decision: Files are scanned by ClamAV in a Celery task. Until it is done the file shows as "Being checked" and cannot be opened.',
      celery:
        "Convention: Tasks take ids, not objects, and must be safe to run twice. Celery delivers a task again when a worker dies.",
      onCommit:
        "Failure: Tasks looked for tickets that did not exist yet, because they started before the transaction ended. Use transaction.on_commit.",
      queries:
        "Convention: List views are checked with assertNumQueries. The ticket list went from 340 queries to 6 with select_related and prefetch_related.",
      htmx: "Decision: The agent screens are Django templates with htmx. No React: three people maintain this.",
      orgRole:
        'Convention: Views use @org_role("agent") or @org_role("admin"). A light agent can only leave internal notes.',
      internalNotes:
        "Failure: An internal note was mailed to a customer. Notes are a separate model now, and the mail code cannot read it.",
      macros:
        "Solution: Macros replace {{customer.first_name}} with a plain string lookup, not the template engine, since agents could read settings with it.",
      localtime:
        "Convention: Show times in the agent's time zone with |localtime. Reports use the organisation's.",
      search:
        "Decision: Search uses Postgres tsvector, kept up to date by a trigger. Elasticsearch was removed: nobody looked after it.",
      merge:
        "Decision: Merging keeps the older ticket. The newer one is closed with a link to it, and its messages are copied, not moved.",
      survey:
        "Decision: The survey is sent 24 hours after solving, once for each ticket, and never to people who turned it off.",
      erase:
        "Decision: Deleting a person empties their name, address and messages but keeps the ticket, for the statistics.",
      webhooks:
        "Solution: Outgoing webhooks are signed with HMAC and tried again for a day with growing pauses. After that the address is switched off and its owner gets a mail.",
      apiVersions:
        "Convention: The public API is versioned by date in a header. A field is never renamed within a version.",
      factories:
        "Convention: Factories are in tests/factories.py. Don't use fixtures: they went stale.",
      indexLock:
        "Failure: A migration locked the messages table for 11 minutes. Add an index with AddIndexConcurrently, in a migration of its own.",
      gettext:
        "Convention: Mark texts with gettext. The language of a mail is the customer's, not the agent's.",
    },
    questions: {
      "customers of other companies are counted in our ticket total": "tenant",
      "Pause the deadline while we wait for an answer": "statuses sla",
      "answers to our emails open a second ticket": "inbound",
      "Let agents write a comment that the customer doesn't see": "internalNotes orgRole",
      "the ticket overview takes six seconds to open": "queries",
      "Send a message to Slack when a ticket is urgent": "webhooks celery",
      "a customer asks us to remove all their data": "erase",
      "add an index on messages.created_at": "indexLock",
      "combine two tickets about the same problem": "merge",
      "Ask customers how happy they are with the answer": "survey",
      "downloading a PDF from a ticket gives access denied": "attachments",
      "translate the closing email into French": "gettext",
    },
  },
  {
    name: "Backup tool",
    heldOut: false,
    notes: {
      exitCodes:
        "Convention: Exit codes: 0 done, 1 some files skipped, 2 nothing was saved. Scripts depend on them.",
      stdout:
        "Convention: Data goes to stdout and everything else to stderr, so that --json can be piped.",
      chunks:
        "Decision: Files are cut into chunks of about 1 MB by content, not by position. One byte added at the start must not upload the whole file again.",
      encryption:
        "Decision: Chunks are encrypted with XChaCha20-Poly1305 before they leave the machine. The server never sees a key or a file name.",
      lostPassword:
        "Decision: There is no way to recover a lost password, and the setup says so twice. Do not add a reset.",
      lock: "Failure: Two backups at the same time broke the index. One run holds a lock file with its process id; a stale lock is taken over after a check that the process is gone.",
      prune:
        "Decision: Pruning only marks chunks. They are removed after seven days, so a mistake can be undone.",
      slowDown:
        "Solution: internal/store/s3.go — Slow uploads are tried again with a growing pause and a limit of two minutes. S3 answers 503 SlowDown when we push too hard.",
      memory:
        "Convention: Never read a whole file into memory. People run this on a NAS with 512 MB.",
      symlinks:
        "Decision: Symbolic links are saved as links, not followed. One pointed at / and the backup never ended.",
      windowsPaths:
        "Failure: Paths over 260 characters failed on Windows until we added the \\\\?\\ prefix in internal/fs/path_windows.go.",
      ownership:
        "Solution: Restoring as a normal user fails on files owned by root. We go on, list them at the end, and exit with 1.",
      progress:
        "Convention: Show progress only on a terminal, at most ten times a second. In a log file it made 2 GB of lines.",
      settings:
        "Decision: Settings come from the flags, then the environment, then ~/.config/vault/config.toml, in that order.",
      dependencies:
        "Convention: Standard library first. A new module needs a reason in the pull request, since every one ends up in the audit.",
      errors:
        'Convention: Wrap errors with %w and what was being done: "read index: %w". Never log and return the same error.',
      tests:
        "Convention: Tests write to t.TempDir() and use the fake store in internal/store/fake. None may use the network.",
      release:
        "Convention: Releases are built by goreleaser from a tag, for six platforms. Nothing is built on a laptop.",
      verify:
        "Decision: vault check reads back a random 1% of the chunks each night, and all of them within 100 days.",
      snapshotOrder:
        "Failure: Snapshots were listed in the wrong order after the clocks went back. They are sorted by their number, not by their time.",
      ignoreFile:
        'Solution: Patterns in .vaultignore follow the rules of .gitignore. Our own matcher missed "**/", so we use go-gitignore.',
      openFiles:
        "Decision: On Windows we read open files through a shadow copy. Without it Outlook's mailbox was never saved.",
      noCalls: "Decision: The tool never calls home. Not for updates, not for crashes.",
      indexVersion:
        "Decision: The index has a version number. An older tool refuses a newer index instead of guessing.",
    },
    questions: {
      "Check for a new version at startup and tell the user": "noCalls",
      "my cron script can't tell whether files were missed": "exitCodes",
      "Speed up the second backup of large virtual machine images": "chunks",
      "vault uses 4 GB of RAM on my Synology": "memory",
      "add a forgot password command": "lostPassword",
      "Print the list of snapshots as JSON": "stdout snapshotOrder",
      "leave out node_modules folders": "ignoreFile",
      "uploads stop with a 503 after some hours": "slowDown",
      "Restore brings back files with the wrong owner": "ownership",
      "delete snapshots older than a year": "prune",
      "Outlook's data file isn't in the backup": "openFiles",
      "what happens when I start a second backup while one is running": "lock",
    },
  },
  {
    name: "Shop",
    heldOut: true,
    notes: {
      prices:
        "Decision: The price is read from the database when the order is placed, never from the cart in the browser.",
      stock:
        "Failure: We sold 14 of the last 3 lamps on Black Friday. Stock is taken with one update ... where stock >= quantity, inside the order's transaction.",
      reserve:
        "Decision: An item in the cart is not reserved. It is reserved for 15 minutes once the payment page opens.",
      paid: "Decision: An order becomes paid only from Stripe's webhook, not from the thank-you page. People close the tab.",
      refunds:
        "Convention: Refunds are made in our admin, not in Stripe's dashboard, so that stock and the invoice follow.",
      vat: "Decision: Tax depends on where the parcel goes, not on the billing address. Stripe Tax works it out.",
      shipping:
        "Solution: app/lib/shipping.ts — Weight is rounded up to the next 500 g, as the carrier does. We lost two euros on each heavy parcel.",
      postcode:
        "Failure: Customers in Ireland could not check out, because the postcode was required. It depends on the country now, see app/lib/countries.ts.",
      productImage:
        "Convention: Product photos go through <ProductImage>, with a width and a height. Without them the page jumps and our score drops.",
      cart: "Decision: Carts live in a signed cookie up to 20 items. Signed-in customers also have theirs in the database, and the two are joined at sign-in.",
      loaders: "Convention: Read data in loaders and write it in actions. No fetch in a component.",
      noScript:
        "Convention: Buying has to work without JavaScript. We test it that way every week.",
      oneCode:
        "Decision: One code per order. A code does not apply to items that are already on sale.",
      giftCards:
        "Decision: A gift card is money, not a discount: tax is paid when it is used, not when it is bought.",
      filterPages:
        "Solution: Filter pages were indexed 40,000 times. They have a canonical link to the category now, and noindex from the second filter on.",
      search:
        "Decision: Search is Meilisearch. The index is filled by a nightly job and by a hook on each product change.",
      orderMail:
        "Convention: Order mails are React Email templates in app/emails. Preview them with npm run email, since Outlook shows half of CSS.",
      returns:
        "Decision: A return is accepted for 30 days after delivery, not after the order. The date comes from the carrier's tracking.",
      adminLog:
        "Convention: Each change to a price or to stock in the admin is written to product_events with the person's name.",
      csp: "Failure: The payment form stayed empty after we tightened the content security policy. js.stripe.com and its frame have to be allowed.",
      consent:
        "Decision: No tracking before consent. The basket and the language are necessary cookies and need none.",
      soldOut:
        "Decision: Sold-out products stay online with a form to be told when they are back. Taking them down cost us their place in Google.",
      checkoutTest:
        "Convention: The checkout has an end-to-end test with Stripe's test cards. Run it before each release: npm run e2e:checkout.",
      eurosOnly:
        "Decision: We sell in euros only. Showing other currencies led to questions about the bank's rate.",
    },
    questions: {
      "two people bought the last chair at the same moment": "stock",
      "Add a coupon field to the checkout": "oneCode",
      "customer paid but the order says unpaid": "paid",
      "Show the price in Swiss francs": "eurosOnly",
      "delivery costs are too low for a sofa": "shipping",
      "hide products that are out of stock": "soldOut",
      "the credit card box is blank": "csp",
      "let someone send back a broken vase": "returns refunds",
      "Sell vouchers for 25, 50 and 100 euros": "giftCards",
      "a faster product page on phones": "productImage",
      "Change the confirmation message people get after buying": "orderMail",
      "the basket is empty after logging in": "cart",
    },
  },
  {
    name: "Puzzle game",
    heldOut: false,
    notes: {
      fixedSteps:
        "Decision: The game runs in fixed steps of 1/60 s and draws in between. A replay has to give the same result on every machine.",
      random:
        "Convention: Use rng() from src/core/random.ts with the level's seed, never Math.random. Replays and the daily puzzle depend on it.",
      daily:
        "Decision: The daily puzzle changes at midnight UTC for everyone, so that people can compare their scores.",
      saves:
        "Decision: Progress is in IndexedDB under a version number. Each change of the format comes with a step that upgrades old saves.",
      safariSaves:
        "Failure: Safari deleted saves after seven days without a visit. We ask for persistent storage and offer an export to a file.",
      input:
        "Convention: All input becomes an action in src/core/input.ts: keys, touch and gamepad. Levels never listen to keys themselves.",
      sharpCanvas:
        "Solution: src/render/canvas.ts — The picture was blurry on phones. The canvas is sized by devicePixelRatio, at most 2, since 3 halved the frame rate.",
      garbage:
        "Convention: No new objects in the loop. Reuse vectors from the pool: the collector made the game stutter every few seconds.",
      patterns:
        "Convention: Never tell pieces apart by colour alone. Each has a pattern too, for colour-blind players.",
      audioUnlock:
        "Failure: There was no sound on iPhones, because audio may only start after a tap. unlockAudio() runs on the first one.",
      volumes:
        "Decision: Music and effects have separate volumes, and both remember their setting.",
      levelFiles:
        "Decision: Levels are text files in levels/, one character for each tile. The editor reads and writes the same files.",
      solver:
        "Solution: tools/solve.ts checks each level in CI and writes down the fewest moves. Level 41 could not be finished for two weeks.",
      stars:
        "Decision: Three stars for the fewest moves, two for up to a quarter more, one for finishing.",
      undo: "Decision: Undo has no limit and keeps the actions, not the boards.",
      htmlText:
        "Convention: Text is drawn by HTML on top of the canvas, so that screen readers and translations work.",
      leaderboard:
        "Decision: The server plays the sent actions again and works out the score itself. We had 900 impossible scores in the first week.",
      size: "Convention: The first level has to load in under 500 kB. Everything else is loaded later.",
      atlas:
        "Convention: Sprites are packed by npm run atlas into one picture. Don't add single images.",
      reducedMotion: "Convention: Respect reduced motion: no screen shake and no particles.",
      noAds: "Decision: No ads and no energy timers. The game is paid once.",
      tutorial:
        "Solution: Half of the players left at the second screen of text. The first three levels teach by playing now.",
      boardTests:
        "Convention: Rules are tested without a screen: run actions against a board and compare it as text.",
      hiddenTab:
        "Failure: The clock went on when the tab was hidden. The game pauses on visibilitychange.",
    },
    questions: {
      "make the screen shake when something explodes": "reducedMotion",
      "Add a level with moving ice blocks": "levelFiles solver",
      "someone got a score of 99999999": "leaderboard",
      "the game looks fuzzy on my new phone": "sharpCanvas",
      "players lose their progress on iPad": "safariSaves",
      "spawn a random power-up every ten moves": "random",
      "support playing with a controller": "input",
      "Red and green gems are hard to tell apart": "patterns",
      "the game freezes briefly now and then": "garbage",
      "add a hint button that shows the next move": "solver",
      "no sound on iOS": "audioUnlock",
      "Rename a field in the saved game": "saves",
    },
  },
  {
    name: "Greenhouse sensors",
    heldOut: true,
    notes: {
      twice:
        "Decision: Devices publish with QoS 1, so a reading can arrive twice. The table is unique on (device, time) and ignores the second.",
      deviceClock:
        "Failure: A board without a battery started at 1970 after a power cut and its readings vanished. The server stamps a reading itself when the device's time is more than a day off.",
      units:
        "Convention: Temperatures are in Celsius and pressure in hPa everywhere in the code. The screen changes them for the person who looks.",
      calibration:
        "Decision: Raw values are stored as measured. The correction is applied on reading, from the table calibrations, so that it can be fixed later.",
      averages:
        "Decision: Charts over more than two days read the hourly averages, not the raw table. A month of raw data took 20 seconds.",
      retention: "Decision: Raw readings are kept for 90 days, hourly averages for ten years.",
      gaps: "Convention: A gap in the data stays a gap in the chart. Drawing a line over it hid a broken pump for a week.",
      alarms:
        "Decision: An alarm goes off after three readings in a row over the limit, and is over two degrees below it. One reading caused 60 texts in a night.",
      quietNights:
        "Decision: At night only alarms marked critical send a text message. The rest waits for the morning mail.",
      firmware:
        "Solution: firmware/ota.c — The update is written to the second partition and confirmed only after the device has reached the server. Four devices had to be collected by hand before that.",
      certificates:
        "Convention: Each device has its own certificate. A lost one is revoked by itself, without touching the others.",
      certificateEnd:
        "Failure: All devices went silent on the same morning, because their certificates ended. They last ten years now, and a job warns 60 days ahead.",
      async:
        "Convention: Endpoints are async and use asyncpg. One blocking call in a handler stops all of them.",
      batches:
        "Solution: ingest/writer.py — Readings are written in batches, every second or every 500. One insert for each of them used the whole disk.",
      live: "Decision: The dashboard gets live values over server-sent events, not by asking every second. WebSockets were dropped by the farm's proxy.",
      signIn:
        "Decision: People sign in through the farm's Microsoft account. We have no passwords of our own.",
      visibleSites:
        "Convention: A worker sees only the greenhouses they are assigned to. Use visible_sites(user) in every query.",
      coordinates:
        "Convention: Coordinates are written latitude first, as in the API. Leaflet does the same, GeoJSON the other way round.",
      broker:
        "Convention: Tests start a Mosquitto in Docker, see tests/conftest.py. The fake client hid two bugs.",
      valve:
        "Decision: A valve closes by itself after 30 minutes, in the firmware. The server may never be the only thing that stops the water.",
      export:
        "Solution: The export of a year ran out of memory. It is streamed row by row now, as CSV.",
      battery:
        "Solution: Sending every ten minutes instead of every minute made a battery last two years instead of two months.",
      uplot:
        "Convention: Charts use uPlot. It draws 100,000 points without trouble, where Recharts took seconds.",
      names:
        "Convention: A device is shown by the name people gave it, never by its serial number alone.",
    },
    questions: {
      "show the last year of humidity in one graph": "averages uplot",
      "farmers get woken up by too many messages": "quietNights alarms",
      "Add a password reset page": "signIn",
      "the line in the chart is straight while the sensor was off": "gaps",
      "some readings have a date in 1970": "deviceClock",
      "Let the app turn on the sprinklers from the phone": "valve",
      "the same measurement is saved two times": "twice",
      "display degrees Fahrenheit for American growers": "units",
      "a stolen sensor should no longer be able to send": "certificates",
      "download all data of 2025 as a spreadsheet": "export retention",
      "send a new version to all boards": "firmware",
      "a new employee sees every greenhouse": "visibleSites",
    },
  },
];
