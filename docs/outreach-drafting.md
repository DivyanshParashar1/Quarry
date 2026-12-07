# Outreach drafting

Drafting turns an outreach session (see `outreach-import.md`) into reviewed cold emails: per company it researches the company, builds one resume, and writes up to two drafts for every contact. Nothing is sent or scheduled until you approve a specific draft.

## Flow

`POST /api/outreach-sessions/:id/draft` (or `quarry outreach-session draft <id>`, or the **Draft emails** button on the Import page after **Start session**) moves the session `draft → drafting` (409 otherwise) and queues one pg-boss job (`outreach.draft`, one per session). The server's worker runs the companies one after another. Every step is saved before the next starts and skipped when already saved, so a crash or restart continues where it stopped (on start the server re-queues sessions that are still `drafting`). A company that fails is marked `failed` with the reason and the next one goes on; when none is left the session becomes `ready`. A failed company is not retried automatically.

`GET /api/outreach-sessions/:id` returns the session plus `companies: [{ companyId, name, status: pending|running|done|failed, researched, resumeVariantId, drafts, error }]` (poll it; the PDF of a resume is `/api/resume-variants/<resumeVariantId>/pdf`). The migration adds `outreach_session_companies` (per-company progress and the stored research) and `review_items.outreach_session_id`.

### 1. Research (`packages/core/src/outreach-drafting/research.ts`)
- Website: the company's stored website domain, else the first company-email domain that is not free mail. The home page plus up to two same-site pages (`/about`, `/product`, `/company`, `/platform`, ...) are read through the existing page fetcher (https only, no private hosts, rate-limited per host, `robots.txt` respected) and turned into text.
- Web search: one LLM call with the `webSearch` flag (the claude-code provider enables its `WebSearch`/`WebFetch` tools). It answers `{ whatTheyDo, knownProblemsOrFeatures[], sources[] }` from the website text and the search. A provider with no search tool answers from the website alone; `research.searched` records which happened.
- Stored per company in `outreach_session_companies.research`.

### 2. Resume
`buildCompanyResume` (`packages/resume-builder`) builds one approved one-page resume per company (LLM spec, lint, fit, review, up to 3 cycles) from `resume/`, written under `resume/builds/<slug>/`. The company info is its name, the research summary and the contacts' notes. It is saved as a `resume_variants` row (no job; `label: "Outreach: <company>"`) whose header keeps the candidate name and the features of exactly the entries on that page. A failed build fails that company only.

### 3. Drafts
For every active contact with an address of the company (the session's contacts: companies chosen at session start; a contact the import included although already contacted is drafted too, and approval still applies the cooldown and first-account rules):
- `simple` (`purpose: cold_simple`): who the sender is, what they built that fits, one ask.
- `researched` (`purpose: cold_research`, `draft.research = { whatTheyDo, connectingProject, theirProblem }`): what the company does, which of the sender's entries connects, and a real problem or well-known feature from the research. Only written when the research found at least one such item.

Facts about the sender come only from the features of the entries on that company's resume; facts about the company only from its research. Each draft is a pending `review_items` row (`kind outreach`, `contact_id`, `company_id`, `outreach_session_id`) with the resume attached (`attachments[].resumeVariantId`); the sending account is the session's.

### 4. The review gate (`gate.ts`)
A port of the `email-reviewer` agent and `email_lint.py`. Code checks: body 110-170 words; subject at most 12 words; greeting; a thank-you; exactly one question mark and a concrete ask; no demanding phrases, flattery ("I love what you're building"), "I hope this finds you well", em dashes or emojis; the opening names the company; no leftover placeholder. A failing draft gets one LLM rewrite that fixes only the listed problems (no new facts), then is checked again. A draft that still fails is kept with `draft.gate = { passed: false, problems }`, which the review card shows. A hand edit (`PATCH /api/review/:id`) recomputes the gate.

## Approving: one paced, scheduled mail
`POST /api/review/:id/approve` on a session draft (`approveSessionDraft`) uses the compose path: recipient checks (bad address, contact status, earlier bounce, per-contact cooldown, company cap), the session account must be the account that first emailed this person, then a slot from `planComposeSchedule` (the `outreach.pacing` window, hourly/daily/per-domain ceilings and gaps, counting everything already queued), `sendAt` set on the draft, a `queued` `sent_emails` row from the session's account, and a Gmail draft with the `X-Quarry-Send-At` header that the Apps Script sends. Never an immediate send. With pacing off (live) or no slot, nothing is approved. In a dry run (`MODE` not live) it is only logged as `dry_run`. The response is the item plus `scheduledFor` and `cancelled`.

A person gets one email: approving one draft cancels the contact's other pending draft (`status cancelled`, reason in `decision_note`); a second approval for the same person is refused. Approvals run one at a time (the `outreach.session.approve` lease in `app_state`, shared across processes), so two quick clicks can neither take the same slot nor send both variants of one contact. The generic `approveReviewItem` (CLI `quarry review approve`) refuses session drafts, since it would skip the paced slot.

## Changing drafts
- Reject with a note (`POST /api/review/:id/reject { reason }`): the draft is rewritten with the note (same variant and contact, through the gate) as a **new pending item** and the old one is rejected with the note; the response carries it as `replacement`. An empty reason only rejects. If the rewrite fails the draft stays pending.
- `POST /api/outreach-sessions/:id/rewrite { itemIds, instruction }` applies one instruction to pending drafts of the session in place (LLM rewrite, gate again) and answers `{ results: [{ id, ok, error? }] }`.
- Chatbot (MCP): `outreach_drafts_list` (session, optional company/status; thin wrapper over `GET /api/review?kind=outreach&session=&company=`) and `outreach_draft_update` (new subject/body via `PATCH`, only for drafts of the named session, or an `instruction` via `/rewrite`). Neither can approve; the MCP `approve` tool is denied to the chatbot and never allowlisted.

## CLI
`quarry outreach-session draft <id>` queues the job only (nothing runs in the CLI process; the server must be running) and prints how to watch. `quarry outreach-session show <id>` prints each company's progress.

## Code
`packages/core/src/outreach-drafting/`: `research`, `resume`, `writer` (LLM prompts), `gate`, `drafts` (write and gate), `run` (the job), `worker` (queue), `approve`, `rewrite`, `progress`. Repo: `packages/db/src/outreach-drafting-repo.ts`. Server wiring: `apps/server/src/drafting-runtime.ts`, `routes-outreach-import.ts`, `routes-outreach.ts`. Web: `features/outreach/DraftProgress.tsx`.
