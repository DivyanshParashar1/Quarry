# Next Quarry update: brief

As of 2026-12-07. Branch `next-update` on GitHub; `main` untouched. Full decision detail: `docs/next-update-decisions.md`.
LinkedIn notes: `docs/next-update-notes.md`.

## The update bucket
| # | Feature | State |
|---|---|---|
| 1 | New resume builder | Built, pushed |
| 2 | New UI (incl. job-search pages) | Built, pushed; not run on the real server |
| 3 | Everything working again | Deferred (you) |
| 4 | Fewer features | Deferred (you) |
| 5 | Flagship cold emailing | Import and drafting pushed; drafting not run for real |
| 6 | One-time onboarding | Built, pushed; not run with a real LLM |

## What changed

### 1. Resume builder (`packages/resume-builder`)
- Resume content lives in `resume/` (gitignored): template, every section/entry as `.tex`, a `<key>.notes.yaml` of
  features beside each project and job, `rules.yaml`. A fictional `resume.example/` is tracked.
- Filled once from resume-pile by an importer (kit + 15 newest resumes).
- Per company: one LLM spec that cites feature ids → code lint (no numbers/claims beyond features, 3–4 projects,
  4–6 skill lines, banned phrases) → assemble → fit to exactly one full page → final LLM reviewer (no negativity,
  nothing unbacked, readable, nothing missing). Rejected → regenerated with the notes, up to 3 cycles.
- Old Quarry resume data deleted (231 resumes, fact bank, block profile; backup in `data/backups/2026-12-06-resume-purge/`).
- CLI `quarry resume-build`, `quarry resume-content import`; API spec/build, `POST /api/resume/render` (live
  preview), `GET /api/resume/content` (catalog for the studio).

### 2. UI (`apps/web`)
- Futuristic + Apple-like minimal design, D1 pick-plane logo, light/dark, ⌘K palette, Assistant drawer.
- Rail: Home, Jobs (+ Sources), Applications (+ Auto-apply), Outreach, Resume, Sent, Assistant, Settings; old
  Companies/Contacts/Health/Profile under "More". Old Compose, Resumes, Chat and job panels removed.
- PDFs always inline (blob URL in a frame), never a tab or download. Resume studio re-renders on every change.

### 5. Cold emailing
- **Import (pushed):** any `.xlsx`/`.csv`; sidebar preview; map columns by dropdown or by clicking a column; no
  LLM. Company + email required; notes can span columns. Row statuses incl. already contacted (skipped unless
  included). Sessions: one sending account; a contact always goes from the account that first emailed them.
- **Drafting (pushed, not run for real):** per company: website + Claude web search research, one resume (linked so
  the UI shows which resume went where), then two drafts per contact: simple and researched. Facts about you only
  from resume features; about them only from research. Review gate in code (110–170 words, polite, one ask,
  company named, no flattery) + one LLM fix; a still-failing draft is flagged. Approve = one paced slot from the
  session's account (never immediate) and cancels the contact's other version. Reject with a note → rewritten.
  Assistant can edit one or many drafts, never approve.

### 6. Onboarding
- Triggers: Settings "Run onboarding", Home banner when `resume/` is missing, `pnpm quarry onboard`, the Assistant.
- Takes resumes (PDF/.tex/.txt/.md), GitHub repo or profile links, a free-text note. Nothing invented: every fact
  must appear in a source. Staged first; you tick entries; Apply backs up `resume/` then writes it.

## Key decisions (made with you)
- Resume-pile method inside Quarry; quality over tokens; 3–4 projects, LLM picks; final no-negativity reviewer.
- Cold emailing: user brings the list; finding companies/emails waits for the next update.
- One-click approval per draft; nothing scheduled before approval; Quarry's paced scheduler only.
- Logo D1. Commits under your name with no AI attribution.

## Key decisions (made without you; review)
- Repo is public: `resume/`, onboarding staging and your outreach batch files in `data/` are gitignored.
- Facts your sources disagree on are kept off the resume until you settle them: crdt_editor 575 orders, flashseat
  k6 numbers, Quarry test count 97 vs 110, ripple 49x vs ~50x, Screenify MongoDB vs PostgreSQL.
- A skills line over 125 characters is an error; unbacked skills are errors.
- Resume cost is ~140k tokens in / ~35k out per cycle via the Claude Code CLI (not the 3–5k first guessed);
  `CLAUDE_TIMEOUT_MS=900000` recommended.
- Onboarding: new `resume/` starts with empty rules; apply merges by key; name not found in sources = stop.
- Drafting:
  - Researched draft only when research found a real problem/feature.
  - `quarry review approve` refuses session drafts (would skip pacing).
  - Live approval needs pacing on and a free slot.
  - Failed companies aren't retried automatically.
  - Sessions still drafting are re-queued on server start.
- Platform recommendation (not built): Electron + embedded Postgres; first step a `pnpm quarry up` launcher.

## Pending
1. Drafting code reviewed and pushed (migration 0026, `packages/core/src/outreach-drafting/`, endpoints, CLI, MCP,
   web progress view). Review added: approvals run one at a time (no shared slot, never both variants); the
   assistant's text edits only touch drafts of the named session.
2. **First real run with `MODE=dry_run`:** server + new UI, onboarding with a real LLM/GitHub, a drafting session
   (web search, site fetch, resume build, scheduled-send path). None of these have run for real.
3. **Your input needed:**
   - what "LLM-decided template" means (pick from a set vs design one)
   - settle the 5 conflicting facts
   - review `resume/rules.yaml` (e.g. the Rekognition ban)
   - delete `profile/resume-rules.yaml`
4. Finish the v2 comparison: LSEG and Ensemble builds (stopped by the rate limit).
5. Items 3 and 4 of the bucket (yours), then merge `next-update` into `main`.
6. Next update: finding companies and emails inside Quarry; Electron app.
