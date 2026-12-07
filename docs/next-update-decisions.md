# Next update: decisions made without you (review these)

Log started 2026-12-07 while you were AFK. Each entry is something I (or a sub-agent I briefed) decided on my own.
Most important first within each section.

## Git and privacy
- The repo is **public**. Personal data is never committed:
  - `resume/` (your resume content: phone, email, projects) is gitignored like `profile/`; a fictional
    `resume.example/` is tracked instead.
  - Outreach batch files in `data/` (recipient lists, built emails, batch scripts) stay untracked and are added to
    `.gitignore`.
- Work goes on a branch `next-update`, pushed to GitHub, not straight onto `main`. Commits use your git identity
  with no AI attribution lines (Quarry's CLAUDE.md rule).
- Your 3 unpushed commits on `main` and the uncommitted source changes that were already in the tree (Gmail
  accounts, pacing, universe, standby/backfill, etc.) are the first commit on the branch. Files both they and the
  new work changed (api.ts, the CLI index, schema, lockfile, some docs) went into that commit whole, so it holds a
  little wiring for the later commits too.
- Then one commit per feature: resume builder, outreach import, onboarding, web UI, docs.
- Added to `.gitignore`: `data/onboarding/`, `data/batch_*.json`, `data/build_*.py`, and the `amazon_batch/`,
  `fampay/`, `nvidia/`, `yc_batch/` folders (recipient lists and send scripts).
- Two old tests read your personal `profile/` (purged); they now read `profile.example/`.

## Resume builder
- Old Quarry resume data deleted (you approved): 231 generated resumes, the fact bank rows and `facts.yaml`, the old
  block profile. Backup: `data/backups/2026-12-06-resume-purge/`. The fact-bank *code* is still there; matching and
  the Compose generator now get no facts until they read the new content (part of "fewer features").
- Every resume has 3–4 projects (you asked); the LLM picks 3 or 4.
- New store: `resume/` (gitignored) with `templates/jake/`, `sections/<section>/<key>.tex` and a `<key>.notes.yaml`
  beside each experience/project entry (features, keywords, honesty, banned phrases, conflicts). `rules.yaml` moved
  from `profile/resume-rules.yaml` into `resume/rules.yaml`; the old file is still there; delete it when you like.
- `resume/` was filled once by an importer from resume-pile (`quarry resume-content import --from <dir>`), which
  reads the kit plus your 15 newest resumes. Where the sources disagree, the fact is kept **out** of the features and
  listed under `conflicts` for you to settle:
  - crdt_editor: "575 delivery orders" (resumes) vs README-only/sampled.
  - flashseat: the k6 "~450 RPS, p95 < 180 ms" claim has no committed result.
  - quarry: Vitest files 97 vs 110.
  - ripple: 49x vs ~50x ingestion speedup.
  - screenify: MongoDB vs PostgreSQL.
- Features whose numbers aren't stated in their source are dropped (strict, so a few true ones went: quarry's
  "4 adapters", amazon_ml's "Stage 1/Stage 2").
- Every bullet must cite feature ids of its own entry; numbers must be in those features. Unbacked skills are now
  errors. Added: a skills line over 125 characters is an error (it wrapped on the page).
- Final reviewer: up to 3 cycles of generate → lint → fit → review; a rejection (negativity, unbacked claim, bad
  English, missing section) is fed back into the next spec; after 3 rejections nothing is written. The reviewer
  ignores the heading, dates and Education (fixed template text).
- Built files are named from the name in your heading (was hard-coded to your name), so a fresh clone works.
- Cost is higher than my earlier estimate: through the Claude Code CLI one cycle is ~140k tokens in / ~35k out
  (CLI overhead included), and a spec call can pass the CLI's 300 s timeout; set `CLAUDE_TIMEOUT_MS=900000`.
  Harmony needed 2 cycles. LSEG and Ensemble builds did not finish (rate limit), so no v2 comparison yet.
- Live preview: `POST /api/resume/render` compiles a manual selection without any LLM and overwrites
  `resume/builds/_preview/preview.{tex,pdf}`.

## UI design
- Logo: D1-a (balanced pick-plane) in the side menu; D1-c (app tile) intended for favicon/dock.
- Rail order: Home, Jobs, Applications, Outreach, Resume, Sent, Assistant, Settings. Sources is reached from Jobs.
- Old pages kept under "More" (Companies, Contacts, Health, Profile), restyled through shared tokens only. Removed:
  old Compose, Resumes, Chat (now the Assistant drawer), job detail referral/outreach panels, review queue.
- Hash routing, no router dependency; no new dependencies at all. Fonts (Inter, JetBrains Mono) from Google Fonts.
- Theme follows the OS, with System/Light/Dark in Settings.
- PDFs are fetched and shown from a blob URL in an inline frame, so even endpoints that send
  `Content-Disposition: attachment` never download or open a tab.
- The UI was checked in a browser against a mock API only: `.env` has `MODE=live` and autopilot is on, so starting
  the real server could have sent mail. **Run it once yourself with `MODE=dry_run`.**
- Not built (no backend yet): Settings LLM-key form/backups/delete-all, Resume studio build history, the
  "Researched" draft panel only shows when a draft carries research data (the drafting pipeline doesn't yet).

## Excel import
- No LLM anywhere in the import: columns are matched to Quarry's fields by header synonyms (suggested mapping
  only); you confirm or change it in the sidebar. `.xlsx` and `.csv` are accepted; old `.xls` is rejected (415).
- Every row of the sheet is imported, not just the 50-row preview.
- Row statuses: ready, already contacted, invalid email, duplicate, and an extra **missing company** status for
  rows with an email but no company name.
- "Already contacted" = an email to that address was sent, scheduled or queued, or there is an email outreach
  thread with it. Dry runs, bounces and cancelled sends don't count.
- Committing never overwrites an existing contact or company; a blank contact name is derived from the email
  (`jane.doe@x.com` → "Jane Doe").
- Imported contacts are tagged with the import id (a later import of the same contact re-tags it); companies get
  an `import:<id>` tag.
- Starting a session with an account that conflicts with a contact's first-used account returns 409 and creates
  nothing; the response lists the conflicting contacts.
- The CLI (`pnpm quarry outreach-import`) has no flag to include already-contacted rows; that is UI-only for now.
- Uploaded files are stored under `data/imports/` (gitignored).

## Onboarding
- Four triggers: Settings → "Run onboarding", a Home banner when `resume/` is missing or doesn't load,
  `pnpm quarry onboard --resume <file> --github <url> --about "<text>" [--apply]`, and the Assistant ("start
  onboarding" uses new MCP tools `onboarding_start/apply/status`). The Onboarding page also has "Do it in chat".
- Input: resumes (PDF, .tex, .txt, .md; max 10 files, 10 MB each), GitHub repo or profile links (a profile takes
  the 8 most recently pushed non-fork repos; optional `GITHUB_TOKEN`), and a free-text note.
- Nothing is invented: names, contact details, skills, URLs, entry names and every number (dates included) must
  appear in the sources; failing features are dropped and listed. If your name isn't found, onboarding stops.
- Two steps: results are staged in `data/onboarding/<id>/` (gitignored) and shown with a checkbox per project and
  job; only "Apply" writes `resume/`, after copying the old one to `data/backups/resume-<time>/`. Applying merges:
  same key is replaced, other entries stay.
- A brand-new `resume/` starts with empty rules (no copy of the example's "Final-year B.Tech." ending).
- The first 3 features of each entry become its default bullets; each source is capped at 12,000 characters.
- Not run against a real LLM or the live GitHub API yet; the page was typechecked and tested but not opened in a
  browser.

## Platform
- Recommendation (not built): an Electron desktop app that bundles the server, the built web UI and an embedded
  Postgres (embedded-postgres, or PGlite with pgvector), with the Claude Code CLI as the LLM. Cheapest first step:
  one `pnpm quarry up` command that starts Postgres, migrates, builds the web UI, starts the server in dry-run and
  opens the browser.

## Not done in this pass
- Drafting for an outreach session is now built (`docs/outreach-drafting.md`): research, one resume per company,
  simple + researched drafts through the review gate, approval → one paced Gmail-draft send. Not yet run for real:
  web search, website fetches, the LaTeX resume build and the Apps Script send were only exercised with fakes.
- "LLM-decided template": still to define with you (pick from a set of templates vs design one).
- LSEG and Ensemble v2 resume builds (rate limit), so the v2-vs-resume-pile comparison isn't redone.
- Items 3 (everything working again) and 4 (fewer features), as you said.
- The new UI has not been run against the real server (needs `MODE=dry_run` first).
