# Compose and the Sent log

The **Compose** tab is for writing one personal mail yourself (usually a referral ask or a direct application), with help. The **Sent** tab is a log of every email Quarry has sent.

## Compose

The left side is a normal mail editor: To, their name, an optional Company, Subject, Body and attachments. The right side is the **Generate** panel:

| Field | What it's for |
|---|---|
| What is it for? | Referral ask, cold intro, follow-up, thank-you, coffee chat, direct application. Sets the shape of the request. |
| What is the mail about? | Your words: the role, the req id, why you're writing. |
| About *the receiver* | Your words about this person: who they are, how you know them, what to mention. **This is the only thing the generator knows about them.** Quarry never looks people up. |
| About the company | What the receiver's company does. **Research company** fills it in; you can edit it or type it yourself. Drafts use at most one detail from it, where it connects to a project or the ask. |
| Projects to mention | Tick projects from your profile (`project` facts), plus optional notes on them. A ticked project's `details` (its full summary, set in `facts.yaml` or the Profile tab) goes to the generator as background; matching and resumes ignore it. |
| Tone, length | Formal / neutral / casual. Short (~90 words), medium (~150), full (~230). |

### Research company

The **Research company** box (top of the right column) takes a company name (it defaults to the recipient's Company) and up to 5 links, such as a careers page, an engineering blog post or the job posting. Quarry fetches the links itself (https only, rate-limited per host, robots.txt respected, local and private addresses refused) and gives their text to the LLM, which also runs its own web search. You get back:

- a short summary, products, tech stack and recent news, written into **About the company**. Re-researching replaces it only if it is empty or still holds the previous result, so your edits survive;
- suggested projects, each with a one-line reason and a *suggested* badge in the project list. **Select suggested** ticks exactly those;
- the sources used, and which links couldn't be read and why.

The research only reads; nothing is sent. If the configured provider has no web search (e.g. an OpenRouter model without the web plugin), the box says so and the answer rests on the model's own knowledge plus your links. `POST /api/compose/research` is the same call; `POST /api/compose/job-posting` is **Read posting**.

Anything you type in the **body** before generating is treated as must-include notes. Press **Generate 2 drafts** to get two drafts side by side, each taking a different angle and with its own subject. **Use this one** puts a draft in the editor, where you can keep editing. **Regenerate this one** replaces one draft and keeps the other.

After you pick a draft, your original notes are kept below the editor. They are used for any regeneration and saved in the log.

The rules for the generator: it may only use what you wrote, the company info and the projects you ticked. It must not invent anything about the receiver or about you, and it must not leave placeholders such as `[Name]`.

### Direct application

Choose **Direct application** when you're applying by email for a job you saw on a company's careers page. The mail itself is the application: it says what you're good at and what you've done, and asks to be considered. Length switches to full; you can change it.

A **The job** section appears in the Generate panel, and Generate needs at least the role:

- **Role**, and a **link** to the posting. **Read posting** fetches the page (same safeguards as Research company) and puts its text in the box, with no LLM call. If the page can't be read, as with many script-only careers sites, paste the description yourself.
- The posting text is what drafts match your experience against. Its link is also read by Research company.

Unlike the other purposes, a direct application also gives the generator your whole profile: `experience`, `skill`, `education` and `achievement` facts, years of experience, and your LinkedIn, GitHub and website links. It may only claim what's there, in the projects you tick, or in your notes. Attach your resume yourself, ideally one made for this job.

Before sending, you're warned if no resume is attached, or if this address already got an application for the same role. **Send anyway** overrides both. The 30-day cooldown doesn't apply, so you can apply for several roles through one inbox.

With **Company** filled in, a mail to a nameless inbox like `careers@` still gets reply tracking, through an `<Company> Hiring Team` contact (source `compose_application`). That contact is left out of referral fan-out, the autopilot and enrichment, so it's never asked for a referral. Without Company, there's no reply tracking.

A direct application doesn't change the job's stage in the pipeline.

### Several recipients (batch)

Use **Add recipient** to add another person. The new recipient starts from the current mail. Purpose, about, projects, tone and length are shared across the batch. To, name, company, about the receiver and the body are separate for each person. **For all N** generates drafts for every recipient. **Send to N** sends one mail per person: each gets its own review item and its own log row, linked by a batch id. If any recipient is blocked, nothing in the batch is sent.

### Attachments

**Attach file** uploads a file (10 MB max, up to 5 per mail). Uploads are kept in `data/compose-attachments/`, which is gitignored, so the log can always link to them. **Attach a resume…** adds a rendered PDF from the Resumes library.

### Before sending

- **Blocked:** To is missing or invalid; the body is empty; the person is marked bounced or do-not-contact; for a referral ask or intro, the person was already asked within the cooldown (`outreach.perContactCooldownDays`, 30 days); the Gmail sender daily limit would be exceeded; the same address appears twice in the batch.
- **Warnings** (you can **Send anyway**): the body mentions an attachment but nothing is attached; a direct application has no attachment, or repeats one to the same address for the same role; a placeholder like `[Name]` or `{{company}}` is left; the subject is empty.

The cooldown can only apply if Quarry knows the person. It finds them by email address, or creates the contact when you fill in **Company**. Filling in Company also turns on reply tracking for that mail. Thank-yous, follow-ups, coffee chats and direct applications don't count toward the cooldown.

### Sending is the approval

Pressing **Send** (or **Schedule**) is your approval. Quarry creates one `compose` review item per recipient, already approved by you, and sends it right away through `actor-gmail-outreach`. The send tick's spacing doesn't apply to an immediate send. The usual rules still hold: without `MODE=live`, the page shows **Dry run** and nothing is sent, but the mail is still logged. A compose mail that fails to send is marked failed and is never retried in the background. Resend it from the page.

A signature from `plugins.actor-gmail-outreach.signature` is added to the end of the body.

### Sending account (several Gmail accounts)

With more than one Gmail account connected (`quarry gmail auth` per account, see `docs/outreach.md`), `POST /api/compose/send` and `POST /api/compose/schedule-preview` take an optional `from`: an alias (`user2`) or an address. Omitted, the default account sends (`GMAIL_DEFAULT_ACCOUNT`, else `user1`). An unknown or disconnected account is a 400 with the reason. The chosen address is stored on the mail's `sent_emails.from_address`; a scheduled mail's draft is saved in that account, and Cancel, reconcile and Resend all go through it (Resend keeps the original sender unless `from` is given). Rows logged before multi-account have no sender and belong to the default account.

`GET /api/compose/context` keeps `gmail.connected` / `gmail.address` (the default account) and adds `gmail.accounts`: `[{ alias, slot, address, connected, error, isDefault, sentToday, scheduledToday }]`, counted per sending address for the current local day in the pacing timezone. `GET /api/gmail/accounts` returns the same list as `{ accounts }`, read-only (MCP: `list_gmail_accounts`).

### Paced scheduling (several roles at one company)

Send with `pace: true` and every recipient gets **its own** send time instead of one shared `sendAt`, which is what you want for a batch of different roles at the same company: the mails are drafted separately and go out spread apart, not as one blast. `sendAt` then means *not before* rather than *exactly at*.

The slots come from `outreach.pacing` (`packages/core/src/pacing.ts`), and the point of every rule is that the sending doesn't *look* automated:

| Rule | Default | Why |
|---|---|---|
| `windowLocal`, `days` | 09:30–18:30 Asia/Kolkata, Mon–Fri | A hard boundary. Slots are random inside it and never outside it, so nothing goes at 03:00 or on a Sunday. |
| `gapMinutes` | 8–24 min, random | Two mails a minute apart is the clearest bulk signal there is. |
| `maxPerHour` | 5, any rolling 60 min | Caps a burst even when the random gaps happen to come out short. |
| `maxPerDay` | 30 | The product cap. Gmail's own 500 is a technical limit, not the one that matters. |
| `perDomainPerDay`, `perDomainGapMinutes` | 3 a day, 45 min apart | Four mails to one company's mail server inside an hour is what their filter sees, not your four roles. The rest roll to the next working day. |
| `gridMinutes` | 5 | The Apps Script trigger's own interval; it adds 0–5 min of jitter on top. |
| `warmupPerDay` | `[15, 18, 21, 24, 27]` | A jump from no cold mail to thirty a day is itself a pattern. Counts distinct days already sent on. |
| `leadMinutes` | 10 | Nothing fires in the next few minutes. |
| `maxDaysAhead` | 7 | A mail with no slot in that span is **blocked with its reason**, never crammed in. |

On the Compose tab, tick **Spread over the sending window** (it appears only when pacing is on) and press **Preview slots** to see the time each mail would get, grouped by day, before approving anything. With it ticked the schedule time means *not before* and can be left empty. `POST /api/compose/schedule-preview` is the same call, and writes nothing.

A slot that one of the rules pushed would otherwise sit exactly on the boundary — three roles at one company landing 45 minutes apart to the minute — so those slots get jittered a few grid steps further. Slots the rules didn't move already carry a random gap. Anything already sent or already scheduled counts against the same ceilings, so two separately scheduled batches can't collide.

**Per account vs. across accounts.** Each Gmail account has its own `maxPerDay`, `maxPerHour`, minimum gap and `senderDailyLimit`: mail queued from `user1` doesn't use up `user2`'s day. The company rules (`perDomainPerDay`, `perDomainGapMinutes`) and the per-person cooldown count mail from **all** accounts, so one company still sees at most 3 mails a day from you. (`planSendSlots` takes the sender's own mail as `existing` and the other accounts' as `existingOtherSenders`; `splitBySender` does the split, a row with no sender counting as the default account's.)

The referral fan-out (`runSendTick`) obeys the same window, hourly and daily ceilings, and takes its gap from `pacing.gapMinutes` while pacing is on. `enabled` is off in the shipped defaults and on in this machine's `config.yaml`; turning it off restores the old behaviour (`spacingMinutes`, no window).

## Scheduled sending (happens in Google, works with Quarry off)

Gmail's API has no scheduled send, so Quarry saves a scheduled mail as a **Gmail draft** with an `X-Quarry-Send-At` header. A small **Google Apps Script** running in your Google account sends due drafts every 5 minutes. Quarry doesn't need to be running.

One-time setup (the **How scheduling works** link on the Compose page has the script and a Copy button):

1. Run `pnpm quarry gmail auth` once more. Scheduling needs the `gmail.compose` (drafts) permission, which older logins don't have.
2. Open [script.google.com](https://script.google.com/home/projects/create), create a new project, paste the script (also at `GET /api/compose/apps-script`) and save.
3. Choose `install` and press **Run**, then allow access. To stop, run `uninstall`.
4. **Several Gmail accounts**: repeat steps 2–3 signed in as **each** account you schedule from. The script sends only the drafts of the account it runs in, and a scheduled mail's draft is saved in the account it goes out from.

The script only touches drafts that carry the Quarry header. To unschedule a mail, delete the draft in Gmail or press **Cancel scheduled send** on the Sent tab. Mails go out within about 5 minutes of the set time.

Quarry finds out what happened on its next hourly sweep (the `scheduled` step, which also runs on server start), and whenever the Sent tab opens:
- the draft is gone and a sent message is in its thread: **Sent**, and reply tracking starts;
- the draft is gone and nothing was sent: **Cancelled**.

## The Sent log

The `sent_emails` table records every email Quarry sends: compose mails, outreach, referral asks and follow-ups from the send tick. Emails sent before this log existed were backfilled by migration `0020`. Each row holds:

- what went out: from, to, subject, body, attachments (filename, type, size, sha256, and the kept file, downloadable from the Sent tab), and the Gmail message, thread and draft ids;
- status: `queued`, `sent`, `scheduled`, `dry_run`, `failed`, `cancelled`, `bounced` or `standby`, plus the reply or bounce state from the outreach thread;
- for compose mails, **everything you put in**: the form, receiver info, your notes, both drafts you saw, which one you picked, and whether you edited it after picking;
- for outreach mails, how the draft was grounded (fact ids, confidence, who approved it) and the draft before your edits.

API: `GET /api/sent-emails?status=&source=&q=&from=` (`status` takes a comma list, including `bounced` and `standby`; rows carry `bouncedAt`, `bounceReason`, `replacedBy`, `replaces`, `replacedByTo`, `replacesTo`, `standbyForDomain`, `standbyRank`) (`from` = sending address, exact, case-insensitive; every row has `fromAddress`), `GET /api/sent-emails/:id`, `GET /api/sent-emails/:id/attachments/:n`, `POST /api/sent-emails/:id/cancel`, `POST /api/sent-emails/reconcile`, `POST /api/sent-emails/detect-bounces`.

## Bounces and standby backfill

A cold mail to an address that doesn't exist comes back as Gmail's **Address not found** / **Message not delivered**. That mail never reached anyone, so its place in the day's sending budget is free. Quarry can fill it with a mail you approved in advance.

### The standby pool

A standby mail is a finished compose mail you approve now and send later: **Add to standby** on the Compose tab (next to Schedule), `quarry standby add <built.json>`, or `POST /api/compose/send` with `standby: true`. It gets the same approved `compose` review item as a Send, but no slot and no Gmail draft. Standby mails don't count toward pacing or the sender limit, and the send tick never sends them.

- Optional `standbyForDomain` (`--for-domain acme.com`): preferred when a mail to that company's domain bounces, e.g. `careers@acme.com` as the alternate for a bounced `talent@acme.com`.
- Optional `standbyRank` (`--rank n`): lower goes first; ties go oldest first. `quarry standby add` numbers a file's mails `n, n+1, …`.
- `from` (`--from user2`): the mail only fills bounces from that account. Without it (the default from the Compose tab), it fills a bounce from any account and goes out from that account.
- The usual blocking checks apply when it is added (bad address, empty body, bounced or do-not-contact person, an address that bounced before, the referral/intro cooldown, the same address twice) plus "already in the pool". A send time or `pace` is refused.
- **Remove** on the Sent tab (Standby pool), `quarry standby remove <id>` or `POST /api/sent-emails/:id/cancel` cancels it and withdraws the approval.

`quarry standby add` reads an array of `{ to, company, role, subject, body }` (the shape of `data/batch_*.built.json`). Each mail goes through the compose path as a direct application (`--purpose` to change), with `--attach <uploadId>` (a file uploaded on the Compose tab, e.g. your resume) on every mail. Warnings stop a mail until you pass `--yes`.

### Detecting bounces

The hourly sweep (step `bounces`, right after `scheduled`), `quarry bounces --detect` and `POST /api/sent-emails/detect-bounces` look at compose mails marked **Sent** in the last 14 days, in the Gmail account each one went from:

1. the mail's own thread (mails sent in the last 3 days), where Gmail files the delivery-failure notice;
2. a search for `from:mailer-daemon` / `from:postmaster` since the last check (minus two days of overlap): a notice in one of our threads, or whose `X-Failed-Recipients` names exactly one mail we sent (several mails to that address: the one whose Message-ID the notice quotes).

Rules: the notice must be a permanent failure (delay notices don't count), come after the send, and name the mail's recipient (or, in the mail's own thread, nobody). Anything ambiguous is reported, never marked. A bounce sets the row to **Bounced** with `bounced_at` and a short `bounce_reason`, and appends `compose.bounced`. If the mail had a contact, the contact is marked bounced and its thread closed, as the outreach tracker does. Rows already bounced are not checked again.

### Backfill

With `outreach.backfill.enabled` (off by default; set it in `config.yaml`), each bounce from the last 3 days that nothing replaced yet promotes **one** standby mail:

1. Candidates: standby mails for the bounced recipient's domain first, then by rank, then oldest; only those pinned to the bounced mail's account or to none.
2. The blocking checks run again, plus: the address was mailed since the mail joined the pool, or an attachment is gone. A mail that fails is skipped, stays in the pool, and gets a `compose.standby_skipped` event (once a day).
3. The slot comes from the bounced mail's account's pacing (`planSendSlots`). The bounced mail no longer counts toward that day, so the replacement lands the same day when the window allows, otherwise in the next free slot. The per-company and per-person rules still count every account.
4. The normal paced compose send then saves the Gmail draft with `X-Quarry-Send-At` in that account, and the Apps Script sends it. The bounced row gets `replaced_by`, the new one `replaces`; event `compose.backfilled`.

`outreach.backfill.maxPerDay` (10) caps backfills per account per local day. An empty pool logs `compose.backfill_empty` once per bounce and raises one `attention` item a day; the sweep doesn't fail. A standby mail added later still fills a bounce from the last 3 days. Without `MODE=live`, backfill only logs what it would schedule.

```yaml
outreach:
  backfill:
    enabled: true
    maxPerDay: 10
```

`quarry bounces` lists bounced mails and what replaced them; the Sent tab shows Bounced in red with the reason and a **Replaced by →** link, and the Standby pool as its own filter. MCP: `list_standby` (read-only).
