# Changelog

## [Phase 0] — Scaffold

- pnpm monorepo with workspaces (`apps/*`, `packages/*`, `plugins/*`).
- TypeScript strict (NodeNext, ES2023), ESLint flat config, Prettier, Vitest.
- `docker-compose.yml` with `pgvector/pgvector:pg16`.
- `packages/db` — Drizzle schema for `companies`, `company_sources`, `jobs`, `raw_postings`, `plugin_runs`, `events`; migrator that enables the `vector` extension.
- `packages/shared` — zod-validated env loader (`loadEnv`), pino logger, typed error classes.
- `packages/plugin-sdk`, `packages/core`, `packages/llm`, `packages/embeddings` — type stubs so workspace imports are stable before Phase 1 fills them in.
- `apps/server`, `apps/cli`, `apps/mcp`, `apps/web` — scaffolds.
- `.env.example`, `.gitignore`, `.nvmrc` (Node 22), `CLAUDE.md`.

## [Phase 1] — Spine + first sources

- `packages/plugin-sdk` — full plugin contract: manifest schema (exact-host domain allowlist, semver, actors must be `external`), `PluginContext`, `RawPosting` zod schema, all six stage interfaces, branded `ApprovedDraft`, `HttpError`/`DomainNotAllowedError`, `decodeEntities`; `@jobforge/plugin-sdk/testing` with `fixtureHttp` so plugin tests never touch the network.
- `packages/core`
  - `DomainRateLimiter` / `TokenBucket`: one FIFO token bucket per host, shared across plugins; the stricter limit wins.
  - `createScopedHttp`: allowlist enforced on every redirect hop, https only, timeouts, retry with exponential backoff + `Retry-After` on 408/425/429/5xx, no retry on other 4xx.
  - `loadPlugin` / `PluginRegistry` / `buildContext`: manifest, stage-method and config validation; plugins get only the scoped context.
  - Normalizer: HTML→markdown, title/company/location normalization, seniority heuristic, placeholder-location filtering, sha256 fingerprint (company + title + primary location).
  - `runSourceTarget`: fetch → validate → normalize → dedup upsert → close stale jobs, with `plugin_runs` and `events` rows; never throws for plugin failures.
  - pg-boss `source.fetch` queue: one job per board; permanent failures (e.g. 404 board) complete without retry.
- `packages/db` — migration `0001` (`raw_postings.company_source_id`, `last_seen_at`, indexes); repositories (`upsertCompany`, `upsertCompanySource`, `listSourceTargets`, `recordPosting`, `closeStaleJobs`, `listJobs`, `countJobs`, plugin run + event helpers); `createDb`, `runMigrations`; test helpers that clone a migrated template DB per test file.
- `plugins/source-greenhouse` (2 req/s) and `plugins/source-lever` (1 req/s per Lever's robots.txt `Crawl-delay`), coded against recorded fixtures.
- `apps/cli` — `jf companies import <csv> [--skip-invalid]`, `jf companies list`, `jf fetch [--plugin] [--company] [--concurrency]`, `jf jobs list [--company] [--q] [--limit] [--all]`; root `pnpm jf …` script.
- `apps/server` — hosts the `source.fetch` workers with graceful shutdown.
- `data/companies.seed.csv` — 49 boards (40 Greenhouse, 9 Lever) verified against the live APIs.
- Fixes to Phase 0: missing `@eslint/js` dev dependency (lint was failing), root `"type": "module"`.
- Acceptance run (live, 50 boards incl. one dead token): 49/50 ok in ~31s, 9,629 postings → 9,443 canonical jobs; rerun produced 0 new / 0 closed.

## [Phase 2] — LLM layer, profile, matching, review UI

- `packages/llm` — provider-agnostic `LLMClient` (contract in `@jobforge/shared`): per-task routing (`LLM_PROVIDER` default + `config.yaml` overrides), zod-validated structured output with one repair retry, one `llm_calls` row per call.
  - Claude Code CLI adapter: `claude -p --output-format json --json-schema … --permission-mode dontAsk` (never `--bare`), prompt on stdin, empty temp cwd, concurrency cap, timeout + kill, `structured_output`/usage/`total_cost_usd` parsing; `checkClaudeCli` uses `--version` + `auth status` (no model call).
  - OpenRouter adapter: `response_format: json_schema` with `require_parameters`, falls back to JSON-only prompting per model when rejected; reports usage cost.
  - Contract tests run every adapter with its transport faked (fake CLI script, fake fetch); `pnpm --filter @jobforge/llm smoke` for real providers.
- `packages/embeddings` — `bge-small-en-v1.5` via `@huggingface/transformers` (CLS pooling, normalized, 384 dims), bge query prefix for the profile; deterministic hash embedder for tests.
- `packages/db` — migration `0002`: `jobs.embedding vector(384)` (HNSW, cleared when the description changes), `profile_facts` (stable YAML ids, version bump on change, retired not deleted), `profile_snapshots` (content-hash versions), `match_results` (per job × profile version, method `llm|prefilter|filtered`), `llm_calls`; repositories for profile sync, embeddings, ranked listing, job detail, stats.
- Profile — `profile/facts.yaml` + `preferences.yaml` schemas (roles, seniority, locations, remote policy, stack, salary floor, experience years, graduation year, exclusions, notes); `jf profile load|show`.
- `plugins/matcher-default` — hard filters (exclusions, seniority, location/remote, graduation batch, years of experience) → cosine prefilter (`minSimilarity`, `llmTopK`) → batched LLM rubric (stack/seniority/location/eligibility 0–10, score 0–100, reasons, concerns). Jobs the model omits or whose batch fails are left for the next run.
- `packages/core` — context injects the LLM only for plugins declaring `permissions.llm`; `loadProfile`, `embedPending`, `runMatch` (resumable, idempotent per profile version, `plugin_runs` + `events`).
- `plugins/source-ashby` — public posting API, 2 req/s, skips unlisted postings (fixture is synthetic; see its README).
- `apps/server` — Fastify read-only API (`/api/jobs`, `/api/jobs/:id`, `/api/stats`, `/api/profile`, `/api/companies`) on 127.0.0.1, serves the built dashboard, runs source workers.
- `apps/web` — Vite + React + TanStack Query + Tailwind (shadcn-style components): ranked job list with views (Ranked/All/Unscored/Excluded) and filters kept in the URL; job detail with score, rubric bars, concerns, provider/model, description.
- CLI — `jf embed`, `jf match [--rescore] [--limit] [--no-embed]`, `jf llm check`; `jf jobs list` sorts by score.
- `config.example.yaml`; root scripts `pnpm server`, `pnpm web:dev`, `pnpm web:build`.
- Fix: `pnpm db:migrate` now reads the root `.env`.

## [Phase 3] — Outreach

- `packages/db` — migration `0003`: `contacts`, `review_items` (pending → approved → executed; rejected/failed/cancelled), `actions` (unique idempotency key), `outreach_threads`, `app_state`; company mail domain/MX/pattern columns; repositories incl. send-cap queries and a lease lock.
- `packages/plugin-sdk` — `DnsResolver` and `GmailHandle` capabilities (`permissions.dns`, `permissions.gmail` scopes), `Company` with contacts, `CompanyEnrichment`, `OutreachActionInput`, `EmailDraft` schemas, typed `ActorPlugin<C, I, D, R>`; `fakeGmail` and an RFC 5322 parser for tests.
- `packages/core`
  - Capabilities injected only when declared; Gmail narrowed to the declared scopes; cached MX resolver; rate-limited Gmail client and OAuth helpers (`@googleapis/gmail`).
  - `enrichContacts` (persists mail domain, pattern, inferred addresses; never overwrites manual ones).
  - Outreach engine: `draftOutreach`, `editDraft`, `approveReviewItem` / `rejectReviewItem`; only the core mints an `ApprovedDraft`, from an approved row. `runSendTick`: dry run previews; live sends one email per tick under a lease, enforcing the daily cap (20), 2 people/company/7 days (explicit per-item override), randomized spacing, a status re-check right before sending, and 3 attempts before failing. `draftDueFollowups` (max 2, 5 then 7 days), `pollTracker` (reply → thread replied, follow-ups cancelled, address confirmed; bounce → contact bounced). pg-boss schedules for these loops (send loop only in `MODE=live`).
- `plugins/enricher-contacts-pattern` — pattern inference from trusted known addresses with priors fallback (≤ 40% confidence), bounce evidence, MX gate, no SMTP probing.
- `plugins/actor-gmail-outreach` — grounded LLM drafts (placeholder/length checks drive the repair retry, unknown fact ids dropped, signature appended, follow-ups in-thread); plain-text MIME with CR/LF-stripped headers and a Message-ID derived from the idempotency key; a retry searches Sent first and never resends.
- `plugins/tracker-gmail` — read-only inbox poll classifying replies and bounces, ignoring auto-replies.
- `apps/cli` — `jf gmail auth|status` (loopback OAuth with state check; refresh token written to `.env`, mode 600), `jf contacts add|list|enrich`, `jf review list|show|edit|approve|reject`, `jf outreach draft|send [--live] [--watch]|followups|track|threads`; id prefixes accepted.
- `apps/server` — review/contacts/outreach/pipeline/company/source/profile-fact endpoints; loopback-host check and `x-jobforge` + same-origin requirement for writes (DNS-rebinding and CSRF guards).
- `apps/web` — Review tab (edit, save, approve with confirmation, company-cap override, reject/cancel) and per-job Outreach panel (contacts, add, find emails, draft).
- `apps/mcp` — MCP server over stdio with the PLAN §6 tools (minus `discover_ats`, Phase 5) plus `add_contact`, `find_emails`, `draft_outreach`; `approve` is destructive-annotated and confirms via elicitation; `.mcp.json`.
- `profile_update_fact` edits `facts.yaml` in place, keeping comments.
- `docs/outreach.md` — Gmail setup and the draft → approve → send → track flow.

## [Phase 4] — Tailoring

- `packages/db` — migration `0004`: `resume_variants` (bullets, header, validation report, PDF path, status `rendered | validation_failed | render_failed`, provider/model); `resume-repo.ts` with `insertResumeVariant`, `getResumeVariant`, `listResumeVariantsForJob`, `latestRenderedResumeForJob`.
- `packages/plugin-sdk`
  - `tailor.ts` — `TailoredResume` / `TailoredBullet` / `TailoredHeader` zod schemas, `FactValidation` + `ValidationIssue` for the grounding report; `TailoredArtifacts = TailoredResume`; `defineTailorPlugin` helper.
  - `outreach.ts` — `EmailAttachment` schema and an `attachments` field on `EmailDraft` / `OutreachActionInput`; patch schema accepts attachment edits.
- `plugins/tailor-resume-typst`
  - LLM prompt asks for ≤ `maxBullets` grounded bullets, each citing a fact id, with a 1-2 sentence summary and headline skills.
  - Validator (PLAN.md §7): drops any bullet whose fact id is unknown or that introduces proper terms or numbers not present in the source fact's `content`/`metrics`/`tags`; strips header skills that aren't in the profile; flags long bullets as warnings but keeps them.
- `packages/core/tailor-runner.ts` — `runTailor({jobId})`: resolves job + active profile, runs the plugin, writes `plugin_runs`/`events`, inserts a `resume_variants` row. Renders the Typst template (`templates/resume.typ`) to `data/resumes/<hash>.pdf` by spawning `typst compile`; a missing/failing binary records `render_failed` with a clear error so the bullets + report are still available. `checkTypst()` helper probes the binary.
- `plugins/actor-gmail-outreach`
  - `buildMime` now emits `multipart/mixed` with one base64 part per attachment when `EmailDraft.attachments` is non-empty; falls back to plain-text otherwise.
  - `execute()` reads attachment bytes from disk at send time (never over the DB boundary); dry-run logs the filenames.
- `packages/core/outreach.ts` — `draftOutreach` auto-attaches the latest `rendered` resume variant for the job via `resolveResumeAttachment`; follow-ups do not re-attach.
- `apps/cli` — `jf tailor <jobId>` (id-prefix accepted) runs the tailor and prints the status, kept/dropped counts, dropped-bullet details, and the PDF path. Checks for `typst` up-front and warns if missing.
- `apps/server`
  - Routes: `POST /api/jobs/:id/tailor`, `GET /api/jobs/:id/resume-variants`, `GET /api/resume-variants/:id`, `GET /api/resume-variants/:id/pdf` (streams the PDF under the loopback + CSRF guards; writes still require `x-jobforge`).
  - `runtime.ts` grows `lazyTailorDeps` (shares the LLM client and plugin registry with outreach); `index.ts` wires it in.
- `apps/web` — `ResumePanel` on job detail: "Tailor for this job" / "Retailor" button, status badge, bullets grouped by section with their fact-id citations, header summary + skill chips, expandable validation report, and a link to open the PDF; older variants collapse into a `<details>`.
- `apps/mcp` — adds `tailor_resume(jobId)` and `list_resume_variants(jobId)` tools (both non-destructive; tailor isn't on the `approve` path, so no elicitation).
- `packages/shared/app-config.ts` — new `resume: { name, contact, headline }` section (defaults empty) rendered into the Typst header; never auto-invented.
- `.gitignore` — `data/resumes/` kept out of the tree.

Dependencies: no new third-party packages; `typst` is required at runtime (not at build/test time — tests skip the PDF-render assertion when the binary isn't on PATH).

## [Phase 4.5] — LaTeX swap and LLM-in-the-loop autopilot

- **Resume renderer swapped from Typst to LaTeX.**
  - Deleted `plugins/tailor-resume-typst` and `templates/resume.typ`.
  - New `plugins/tailor-resume-latex` (same grounded-bullet validator; prompt now also asks the LLM to self-report a confidence 0..1 and the plugin penalises it per dropped/warned bullet).
  - New `templates/resume.tex` based on Jake Gutierrez's one-page CV template; renderer fills `%%NAME%%`, `%%CONTACT%%`, `%%SUMMARY%%`, `%%SKILLS%%`, `%%SECTIONS%%` placeholders with LaTeX-escaped bullets grouped by section.
  - `packages/core/tailor-runner.ts`: `renderPdf` now spawns `latexmk -pdf -interaction=nonstopmode -halt-on-error -silent`; `escapeLatex` and `fillLatexTemplate` are exported. `checkTypst` → `checkLatex`, `TYPST_BIN` → `LATEX_BIN`, `DEFAULT_TAILOR = 'tailor-resume-latex'`, template id `'jakes-resume'`.
  - CLI `jf tailor` + MCP tools now reference LaTeX.
- **Confidence scores.** Migration 0005 adds `confidence real` to `match_results`, `resume_variants`, and `review_items`, plus `review_items.decided_by text`. Matcher, tailor, and outreach-actor LLM schemas each include a self-reported `confidence` 0..1. `EmailDraft.confidence` carries it from `prepare` into the review item.
- **Autopilot** (`packages/core/src/autopilot.ts`):
  - Walks top-ranked LLM-scored jobs, enforces deterministic + confidence gates in sequence:
    1. `match_confidence >= floor.match` and `score >= minMatchScore`
    2. no open outreach for the company's contacts and no prior thread
    3. a `rendered` resume variant for the active profile (reused if present, else `runTailor`), with `tailor_confidence >= floor.tailor` and zero validator errors
    4. an active contact with `email_confidence >= minEmailConfidence`
    5. company cap `perCompanyPerWeek` (if already at limit, escalate to human)
    6. `draftOutreach` succeeds and `draft_confidence >= floor.outreach`
    7. autopilot's own `maxAutoApprovesPerDay` budget still has room
  - Items that pass all floors are transitioned `pending → approved` with `decided_by='autopilot'` and a composite confidence; the send loop handles the actual email per MODE=live. Items that fail any floor stay pending for human review (user ask: "only confused jobs go to review"). Each decision is logged with a reason + note.
- **Config.** New `autopilot: { enabled, minMatchScore, confidenceFloor: {match, tailor, outreach}, minEmailConfidence, maxAutoApprovesPerDay, candidateBatch }` with conservative defaults (disabled; 0.75/0.75/0.8 floors; 10 approves/day).
- **CLI.** `jf autopilot [--limit <n>] [--live]` prints a per-job decision table.
- **Server.** `POST /api/autopilot/run` + lazy deps; when `autopilot.enabled && MODE=live`, the server registers an hourly pg-boss cron (`autopilot.hourly`).
- **MCP.** New `run_autopilot(limit?)` tool; still non-destructive (auto-approval honours the server's dry-run gate).
- **DB.** `autopilotApprovesSince`, `transitionReviewItem` accepts `decidedBy` and `confidence`.

Dependencies: no new third-party packages; `latexmk` (TeX Live) is required at runtime for PDF rendering. Tests pre-insert a rendered variant so they don't depend on a local LaTeX install.

## [Phase 5] — Profile editor and LLM "fix" (web UI)

- `packages/shared/profile-files.ts` — `deleteFactInFile` and `writePreferencesFile` round out the YAML writers that preserve top-level comments.
- `apps/server/src/routes-profile.ts` — full profile REST surface:
  - `GET /api/profile/full` returns facts + preferences.
  - `POST /api/profile/facts` creates (body contains id); `PATCH /api/profile/facts/:id` updates; `DELETE /api/profile/facts/:id` removes. Every write re-runs `loadProfile` so the derived DB stays in sync in one request.
  - `PUT /api/profile/preferences` overwrites `preferences.yaml` after schema validation.
  - `POST /api/profile/fix` — one-shot LLM rewrite of any text snippet, with a guard-rail system prompt that forbids inventing facts.
  - `POST /api/profile/import` — multipart PDF upload (10MB cap); `pdf-parse` extracts text, LLM returns up to 40 structured fact drafts the UI stages for per-row confirmation. Nothing is persisted until the user POSTs the fact.
- `apps/server/src/runtime.ts` grows `lazyLLM`; `apps/server/src/api.ts` registers `@fastify/multipart` and mounts the profile routes.
- `apps/web`
  - `/profile` route with three tabs: Facts (grouped by kind, inline create/edit/delete, metrics as JSON), Preferences (lists + salary floor + exclusions + notes), Import (upload PDF → preview drafts → save selected).
  - `FixableField` — Input/Textarea + sparkle button that calls `/api/profile/fix` and replaces the current value with the LLM's tightening pass. Reused throughout the profile editor.
  - `ResumePanel` now renders a 24rem inline PDF iframe for the latest rendered variant.
  - `send()` learns `DELETE`; new `upload()` helper for multipart.
- The redundant `PUT /api/profile/facts/:id` previously living in `routes-outreach.ts` is removed; the MCP server already hits that endpoint via a method that `PATCH` now serves.

Dependencies added (apps/server): `@fastify/multipart ^9`, `pdf-parse ^1.1.1`, `@types/pdf-parse ^1.1.4`. These are server-only and the only sensible path for user-uploaded PDFs; noting the three outside PLAN.md §2.

## [Phase 5.5] — Block-based resume tailor (sub-phase 1: content + deterministic assembler)

Pivot away from fact-grounded resume generation. The LLM no longer authors bullets from `facts.yaml`; instead the user keeps a library of hand-written LaTeX fragments and the tailor only (a) selects which blocks to include per job and (b) rewrites individual bullets when they lack impact for the JD. LaTeX structure is never regenerated.

- `profile/resume/` — new source of truth for resume content:
  - `preamble.tex` — Jake-template preamble + custom commands, extracted verbatim from `my_resume.tex`.
  - `blocks/*.tex` — one self-contained fragment per experience, project, education entry, skills group, and extracurricular (nine blocks total).
  - `manifest.yaml` — declares section wrappers (`\section{...}` + `\resumeSubHeadingListStart` etc. per section), block metadata (section, tags, bullet ids, tech-stack line), budget rules (min/max blocks per section, bullet-count hint).
- `packages/plugin-sdk/src/tailor.ts` — fully replaced schema:
  - `resumeManifestSchema` + `BlockMeta`/`BulletMeta`/`SectionWrapper`/`Budget` zod shapes mirror the YAML.
  - `TailorSelection` carries `included_block_ids` (priority-ordered), `bullet_rewrites`, `tech_stack_rewrites`, `skills_reorder`, `rationale`, `confidence`.
  - `RewriteValidation` + `GuardrailIssue` replace the fact-grounded validator shape; guardrail compares a rewrite to its original bullet (no fact lookup).
  - `TailoredResume` now returns the assembled `.tex` string, compiled PDF bytes, page count, selection, report, status, and provider metadata — the plugin owns rendering.
- `plugins/tailor-resume-latex/` — rewritten end-to-end:
  - `manifest-loader.ts` — reads `profile/resume/manifest.yaml`, validates every referenced fragment exists, loads them into memory.
  - `assembler.ts` — groups selected blocks by section, applies rewrites via exact-string replace against each fragment, emits sections in manifest order with per-section wrappers and inter-block separators.
  - `compile.ts` — `latexmk -pdf -interaction=nonstopmode -halt-on-error` in a temp dir, returns PDF bytes + parsed page count from the log.
  - `index.ts` — Phase 1 is deterministic: pick every manifest block in declared order, no LLM calls. LLM-driven selection + bullet polish land in sub-phase 2.
  - `assembler.test.ts` — verifies the deterministic output matches `my_resume.tex` modulo whitespace, that bullet rewrites apply by string replace, and that `applySkillsReorder` preserves dropped items at the tail.
- `packages/core/src/tailor-runner.ts` — slimmed from 373 to 185 lines; the plugin now assembles + compiles, the runner only persists. The old `escapeLatex`/`fillLatexTemplate` placeholder path is gone. Legacy DB columns (`fact_ids`, `bullets`, `header`) are temporarily reused as metadata carriers (`selectedBlockIds`, `rewrites`) until a sub-phase 2 migration formalises the schema. `templates/resume.tex` is retired.
- `apps/web/src/components/ResumePanel.tsx` + `apps/web/src/lib/api.ts` — `ResumeVariant` reshaped: shows selected block ids as badges, bullet-rewrite diffs under a disclosure, and the guardrail report; keeps the inline PDF viewer.
- `apps/cli/src/index.ts` — `jf tailor` prints `<N> blocks · <M> bullet rewrites` instead of the old "bullets kept / dropped" counters.
- Tests: `tailor-runner.db.test.ts` now uses a stub tailor plugin returning a fixed `TailoredResume`; `autopilot.db.test.ts` pre-inserts a rendered variant in the new shape. 199 tests pass.

Dependencies added (plugins/tailor-resume-latex): `yaml ^2.9.1` (manifest parsing), `tsx ^4` (dev-only).

Next sub-phases: (2) LLM selector picks blocks per JD within budget + shrink-loop verify ≤ 1 page; (3) LLM bullet-rewrite pass with guardrail revert-on-invented-content; (4) DB migration drops legacy `fact_ids`/`bullets`/`header` from `resume_variants` and adds a read-only `/applications` audit page.

## [Phase 5.5] — Block-based resume tailor (sub-phase 2: web editor + LLM selector + skills rewrite)

User-visible shift: the resume is now editable from the dashboard. Each section (experience, projects, …) is a list of hand-written LaTeX blocks the user manages in-app; the LLM only decides which blocks to include for a given job and, as the sole exception, regenerates the "Technical Skills" fragment with new ordering/filtering. No bullet-level rewrites yet — those stay on hold until a later sub-phase.

- **Server** (apps/server):
  - `resume-files.ts` — safe read/write for `profile/resume/manifest.yaml` + `blocks/*.tex`. Block ids are regex-validated (`^[a-z0-9][a-z0-9._-]{0,63}$`), file paths are confined to `<resumeDir>/blocks/`, every write re-validates the manifest against the plugin-sdk schema before touching disk, and YAML comments are preserved via `parseDocument`.
  - `routes-resume.ts` — `GET /api/resume` (manifest + fragments), `POST /api/resume/blocks` (create), `PUT /api/resume/blocks/:id` (update), `DELETE /api/resume/blocks/:id` (removes fragment file too), `PUT /api/resume/order/:section` (reorder within a section).
  - `api.ts` + `index.ts` — register the resume routes and auto-discover `profile/resume/` under the repo root.
- **Web** (apps/web):
  - New `/resume` tab (fourth after jobs/review/profile) rendering `ResumeEditor.tsx` — left sidebar lists sections from `manifest.sections_order` with block counts, right pane shows block list + a form for the selected block (id, title, tags, bullet ids, tech-stack line, always-include, raw LaTeX textarea). Create / Save / Delete all go through the REST surface.
  - `lib/api.ts` gets `ResumeManifest`, `ResumeBlock`, `ResumeData`, etc.
- **Plugin** (plugins/tailor-resume-latex):
  - `selector.ts` — LLM pass that returns `included_block_ids` + rationale + confidence. `enforceRules()` clamps the result against the manifest: unknown ids dropped, duplicates removed, `always_include` blocks force-prepended per section, per-section counts clamped to `budget.{experience,project}_blocks.{min,max}`, result ordered by `sections_order` with the header block first. Bad LLM output can't produce an invalid resume.
  - `skills.ts` — second LLM pass that regenerates only the Technical Skills fragment. Returns raw LaTeX directly (per user ask) but is gated by `validateSkillsLatex`: requires `\begin{itemize}...\end{itemize}` wrapper, only allows commands from a strict allowlist (`begin, end, small, item, textbf, textit, \\`), rejects any forbidden token (`\input`, `\include`, `\write`, `\def`, `\catcode`, `\@`, `\verb`, `\url`, `\href`, …), and refuses any item not present in the original catalogue (so the LLM can never invent a skill). Rejected rewrites fall back to the original fragment and log a warning.
  - `assembler.ts` grows a `fragmentOverrides` field that replaces a block's fragment wholesale — used to apply the LLM-regenerated skills section while leaving every other block exactly as the user wrote it.
  - `compile.ts` adds `-no-shell-escape` to the latexmk invocation. LLM-produced LaTeX can no longer invoke `\write18` even if a crafted fragment slipped past the validator.
  - `index.ts` config: `mode: 'deterministic' | 'llm'` (default `llm` now; deterministic kept for tests), `tailorSkills: boolean` (default true). The provider string on the stored variant becomes `llm+skills` when the skills pass actually took effect.
- **Tests**: 16 new unit tests covering selector hard rules (header, always_include, budget clamp, unknown-id drop), skills validator (invented-item reject, forbidden-token reject, unknown-command reject, missing-wrapper reject), and resume-files writers (create, update, delete, reorder, id validation, unknown section). 215/216 total pass.
- **Dependencies**: `yaml` added to `apps/server`. No new third-party packages elsewhere.

Deferred to sub-phase 3+: compile-and-shrink loop for 1-page enforcement; LLM bullet rewrites with the per-bullet guardrail; DB migration retiring the legacy `fact_ids`/`bullets`/`header` columns; `/applications` audit page.

## [Phase 6] — GCC sources: Workday + SmartRecruiters + tenant discovery

- `packages/plugin-sdk`
  - Manifests accept a leading-label wildcard host (`*.myworkdayjobs.com`); `hostAllowed()` is the single matcher used by ScopedHttp and `fixtureHttp`. Bare `*`, `*.com` and mid-label wildcards are still rejected.
  - `ScopedHttp.getText()` for HTML/XML; `SourceTarget.options` (per-target overrides from `company_sources.config`); optional `RawPosting.companyName` (for non-company sources, used in Phase 7).
  - `source-helpers.ts`: `parseRelativePosted` ("Posted 3 Days Ago"), `matchesLocationFilter`, `remotePolicyFromText`.
  - `ats-tokens.ts`: board-token formats for Workday (`tenant.wdN/Site`, `wdN.myworkdaysite.com/tenant/Site`), SuccessFactors (`career4.successfactors.com/<companyId>` or an SAP-hosted RMK host) and Taleo (`tenant/section`), shared by the plugins and the core detector.
  - `fixtureHttp` serves `"POST <url>"` routes, text/HTML bodies, extra headers, and request-dependent routes (e.g. a page offset in a POST body).
- `packages/db` — migration `0006`: `ats_type` gains `workday`, `smartrecruiters`, `successfactors`, `taleo`; `company_sources.config jsonb` + `detected_by`; `companies.discovered_via`, `discovered_at`, `ats_checked_at`. New `discovery-repo.ts`: `saveDiscoveredCompany` (company + boards in one transaction, deduped by domain then name, fills blanks only), `findCompanyByDomain`, `listCompaniesForAtsCheck`, `markSourceStale`, `listRecentlyDiscovered`, `discoveredCountSince`.
- `plugins/source-workday` — CXS API: paged `POST …/wday/cxs/{tenant}/{site}/jobs` (20/page; `total` read from the first page only) + per-posting detail `GET`. Location filter runs on the list's `locationsText` before any detail request ("N Locations" postings are resolved from the detail). Options `searchText`, `locations`, `maxPostings`, `fetchDetails`, overridable per target. 1 req/s per tenant host. A failing detail keeps the list-level posting; a malformed token is a permanent failure.
- `plugins/source-smartrecruiters` — `GET /v1/companies/{id}/postings` (100/page) + detail for the job ad (sections assembled job → qualifications → additional → company). 2 req/s. Same location filter/options.
- `packages/core/discovery`
  - `detect.ts`: pure `classifyUrl` for all seven ATSs, `scanHtml` (links, embeds, inline Greenhouse/Lever configs, SuccessFactors RMK signature on custom domains), `careerLinks`, `registrableDomain`, `normalizeDomain`, `slugCandidates`.
  - `robots.ts`: RFC 9309 subset (UA groups, longest match, `*`/`$`), per-origin cache; 4xx = allow, 5xx = disallow, network failure = unreachable.
  - `page-fetcher.ts`: the only path for visiting arbitrary company sites — https-only (http upgraded), robots checked on every redirect hop, 1 req/2 s per host, body cap.
  - `discover-ats.ts`: `{domain}/careers`, `/jobs`, `/join-us`, plus `careers.`/`jobs.` subdomains → a redirect onto an ATS host is conclusive (confidence 1) → page scan → one hop of same-site job links → name probes against the Greenhouse/Lever/Ashby/SmartRecruiters public APIs (lower confidence). `discoverAndSave` persists detections ≥ `discovery.minConfidence`.
  - `lists.ts` + `run.ts`: `discover_companies` list adapters — `yc` (yc-oss `all.json`, hiring + region filter, no LLM), `gcc-journal`, `wellfound`, `internshala`, `hirect` (LLM `extract` over page text, chunked). Batch dedupe, skip known companies, detect, save; `plugin_runs` (`discovery:<list>`) + `discovery.run` events.
- `apps/cli` — `jf discover_ats <domain|name> [--name] [--save] [--no-probe]`, `jf discover_ats --missing [--limit]`, `jf discover_companies --list <id> [--max-new] [--dry-run] [--concurrency]`. CSV import understands `workday_tenant` / `workday_site` / `smartrecruiters_company_id` columns (URLs accepted and normalised).
- `apps/server` — `POST /api/companies/discover-ats`, `POST /api/discovery/run` (background, one at a time), `GET /api/companies/discovered`.
- `apps/mcp` — `discover_ats`, `discover_companies`, `recent_companies` tools (none destructive).
- `config.yaml` — new `discovery` section (`minConfidence`, per-list `urls`/`regions`/`maxNew`/`enabled`, `alertThreshold`, `recheckDays`, `nightly`).
- `data/companies.seed.csv` — 280 companies (was 49): 50 Workday tenants, 1 shared-host Workday board and 4 SmartRecruiters boards marked `unverified seed`, plus ~175 GCCs (BFSI, retail, FMCG, pharma, medtech, industrial, semis, SaaS, consulting, Indian majors) seeded with a domain for `jf discover_ats --missing`.

Dependencies: none added.

Known gaps: fixtures for Workday/SmartRecruiters are synthetic (no network access to those hosts while building); the Workday/SR seed boards are from memory and unverified; the "50+ companies from gcc-journal in one run" acceptance needs a live run.

## [Phase 7] — Alert-email + SuccessFactors + Taleo sources

- `packages/plugin-sdk`
  - `GmailHandle.getMessageBody()` (read scope) returns the decoded HTML/text parts; `fakeGmail` supports it plus `from:` search terms and HTML bodies.
  - `ctx.emit(kind, data)`: plugins can append audit events; the core stores them as `plugin.<id>.<kind>`.
  - `markup.ts`: `xmlElements` / `xmlChild` (CDATA-aware) and `sanitizeHtml` — the strict cleanup for ATS-authored HTML (drops inline styles, fonts, spans, MS Office markup, every attribute but `href`).
- `plugins/source-gmail-alerts` — reads the user's job-alert emails (no network permissions; Gmail read only). An HTML-email tokenizer + job-card extractor groups the logo/title/button links of each job by the portal's job id, then reads company/location from the text after (or, for YC, before) the title, skipping experience/salary/"Actively recruiting" noise. One parser file per sender: LinkedIn Job Alerts, Naukri, Wellfound weekly, YC Work at a Startup, Instahyre, Internshala, Unstop. Non-alert mail from the same sender is ignored via a marker; an alert with no recognisable jobs emits `parse_empty`; an exception emits `parse_failed`; neither stops other senders.
- `packages/core`
  - `runAlertSource`: employers in alerts are matched to known companies with a looser key (`companyMatchKey`: "Walmart Global Tech India" → "Walmart Global Tech", "Target Corporation India" → "Target"), otherwise created (`discovered_via = gmail-alert`); postings merge into canonical jobs through the existing fingerprint; alerts never close jobs; a cursor in `app_state` (with a day of overlap) keeps reruns cheap; plugin events are persisted.
  - Gmail client: `getMessageBody` via `format: full` with nested multipart walking (`extractBodies`).
  - `SOURCE_PLUGIN_FOR_ATS` adds successfactors and taleo.
- `plugins/source-successfactors` — two board kinds (token formats from Phase 6): classic `career4.successfactors.com/<companyId>` via the XML job-listing feed (element-name aliases tolerated), and SAP-hosted RMK sites (`jobs.<tenant>.sapsf.com`) via the HTML search pages (`tr.data-row`, 25/page, "of N" total) + job pages. All descriptions go through `sanitizeHtml`. 1 req/s per host.
- `plugins/source-taleo` — best effort: discovers the portal id from `careersection/<section>/jobsearch.ftl` (or takes `company_sources.config.portal`), then pages `rest/jobboard/searchjobs` (25/page) and maps `[title, locations, date]` columns. No descriptions (rendered client-side). 1 req/s per host.
- `discover_ats` already recognised SuccessFactors (`career*.successfactors.*`, `*.sapsf.*`, RMK signature on custom domains) and Taleo (`*.taleo.net/careersection/<section>`) since Phase 6.
- `apps/cli` — `jf fetch` also reads job alerts when Gmail is connected (`--no-alerts` to skip; `--plugin source-gmail-alerts` for alerts only); `jf gmail alerts [--since] [--dump <messageId>]`; `jf gmail subscribe-template` prints the portal alert searches to set up from `preferences.yaml`.
- `apps/server` — polls job alerts every 30 minutes when Gmail is connected (read-only, so in dev mode too).
- `apps/mcp` — `run_source` accepts the new source plugins.

Dependencies: none added. (`@jobforge/source-gmail-alerts` is a dev dependency of `@jobforge/core` for its runner test.)

Known gaps: all fixtures are synthetic; the "5 SuccessFactors + 3 Taleo tenants return postings" and "real inbox" acceptance runs need live access and real tenant ids.

## [Phase 8] — Per-job referral fan-out (10+ contacts per job)

- **Policy change (user-approved in PLAN-phases-6-13):** no global daily send cap and no per-company weekly cap by default. `outreach.dailyCap` / `perCompanyPerWeek` are now `null` (opt-in). Always enforced: `perContactCooldownDays` (30 — a person is never asked twice across any job or channel, counting pending/approved asks too), `perJobReferralCap` (10, overridable per batch), and the sender's technical limit `senderDailyLimit` (400, Gmail). `CLAUDE.md` updated.
- `packages/db` — migrations `0007` + `0008`: `contacts.role_hint`, `seniority_hint`, `department`, `email_candidates`; `companies.linkedin_id`, `linkedin_slug`; review kinds `referral_ask` and `attention`; `job_referral_batches` (one per job: requested/drafted/sent/replied counts, status `drafting → pending_review → sending → sent → replied | closed`); `review_items.batch_id`; `outreach_threads.channel` (`email | linkedin`). `referral-repo.ts`: batches, `lastAskedAt`, `contactsAskedSince`, `committedAsksForJob`, `markBatchReplied` (stops only that batch's follow-ups), hints/LinkedIn identity setters.
- `packages/plugin-sdk`
  - `OutreachActionInput.kind` gains `referral_ask` with `resumeBullets`; `ContactRef` gains role/department/LinkedIn hints; `EmailDraft.resumeBulletId`; `linkedinNoteDraftSchema` (≤ 300 chars) and `LinkedInSendResult`; `EmployeeEnrichment`; `CompanyEnrichment` candidates.
  - Browser capability: `BrowserPage` (a Playwright-compatible subset) + `BrowserHandle`, `SessionBlockedError`; `fakeBrowser` (scripted pages, click handlers, action log) for tests.
  - `linkedin.ts`: `assertNotBlocked` (checkpoint/captcha/authwall/restricted/limit/999), `classifyHeadline` (role/seniority/team), `parsePeopleSearch`, `parseCompanyId`/`Slug`, `peopleSearchUrl`, `canonicalProfileUrl`.
- `packages/core`
  - Outreach engine: per-contact cooldown and per-job cap checked at approval *and* right before sending (an approved item that became invalid fails with the reason); the optional caps only apply when configured; referral asks open threads; sends bump batch counts; a reply on any batch thread marks the batch `replied`, cancels that batch's follow-ups, and emits `referral.replied` for the Phase 12 sequencer. Drafts are validated per actor (email vs LinkedIn note).
  - `referrals.ts`: `fanOutReferrals(jobId, {count})` (one batch per job, ranks reachable engineers → managers → leaders → recruiters, email when confidence ≥ `referralMinEmailConfidence` else LinkedIn, skips cooldowns, optionally finds more people first; resumable — reruns top up without duplicates), `approveBatch` ("one click"), `referralPanel`, resume bullets extracted from the job's tailored `.tex` (fallback: profile facts).
  - `browser.ts`: Playwright launch (lazy import) + `scopeBrowser` (manifest domains on every goto and after clicks, per-domain rate limit). `session-store.ts`: AES-256-GCM session file (mode 600), key from `JOBFORGE_SESSION_KEY`, the OS keychain (`security`/`secret-tool`), or a 600 key file.
  - `linkedin.ts`: gate (`LINKEDIN_ENABLED` + live), health state with doubling cool-down, `pauseLinkedIn` → `attention` review item, `resumeLinkedIn`, `importLinkedInEmployees` (contacts with `source = linkedin` + hints, then email inference), shared browser factory.
- `plugins/enricher-contacts-pattern` — ranked candidate addresses per contact (`candidatesPerContact`, default 3) and `patternCandidates` per company; persisted to `contacts.email_candidates`.
- `plugins/enricher-linkedin-employees` — company search → company id → people search per keyword (`currentCompany` filter), human-ish pauses/mouse/scroll, `searchIntervalSeconds` (60) between searches, 1 navigation / 15 s; dry run never opens LinkedIn; stops on any challenge page.
- `plugins/actor-gmail-outreach` — `referral_ask` prompt: ≤ 90 words, names the role, cites exactly one resume bullet (validated id; repair retry otherwise), always carries the posting URL.
- `apps/cli` — `jf referrals fanout|show|approve <jobId>`, `jf linkedin login|status|resume|employees`; review list/show render LinkedIn notes and attention items.
- `apps/server` — `GET /api/jobs/:id/referrals`, `POST …/referrals/fanout`, `POST …/referrals/approve`, `GET /api/linkedin/status`, `POST /api/linkedin/resume`; review list accepts the new kinds; `attention` approval = "fixed, resume".
- `apps/web` — per-job **Referrals** panel (batch counters, each ask with channel/status/reply, per-row approve, "Approve all N" with confirmation, top-up); review queue dispatches LinkedIn-note and attention cards.
- `apps/mcp` — `fan_out_referrals`, `referral_status`; `approve` confirmation text covers LinkedIn notes, attention items and applications.

Dependencies added: `playwright` (in `packages/core`; listed in PLAN.md §2).

Known gaps: the LinkedIn markup and the alert/ATS fixtures are synthetic; autopilot's `fanOutReferrals` hook is wired in Phase 12 together with the sequencer.

## [Phase 9] — LinkedIn referral actor + tracker (dedicated account)

- `plugins/actor-linkedin-referral` (`sideEffects: external`, `www.linkedin.com` only, LLM + browser)
  - `prepare()`: LLM connection note ≤ 300 characters citing exactly one resume bullet (validated; repair retry), grounded in the Phase 8 referral prompt.
  - `execute()`: profile → pre screenshot → already *Pending* / *1st* = no-op (never twice) → human-ish mouse jitter → Connect (or More → Connect) → Add a note → type the note character by character → Send → post screenshot. Any checkpoint/captcha/login/restricted/weekly-limit page throws `SessionBlockedError`. All selectors in one `SEL` table.
- `plugins/tracker-linkedin` (read-only): accepted connections (connections page, "Connected N ago") and inbox threads whose last message is theirs.
- `packages/core`
  - `runLinkedInSendTick`: dry-run previews without a browser unless `LINKEDIN_ENABLED` + live; live = one request per tick under a lease, `linkedin.dailyConnectionCap` (25), random `actionGapSeconds` (45–120 s), referral limits re-checked; a block pauses all LinkedIn loops, raises an `attention` review item, and leaves the item approved for after the resume; other errors retry up to 3 times. Sent asks open a `channel = linkedin` thread with no follow-ups and bump the batch.
  - `pollLinkedInTracker`: matches events to LinkedIn threads by profile URL (or name); an accepted connection or reply marks the thread replied → batch `replied` → `referral.replied` (Phase 12 signal). Cursor in `app_state`.
  - `coreApprovedDraft()` mints ApprovedDrafts for any actor (core-only); the browser capability is optional at context build (`prepare()` never browses); the LinkedIn browser factory saves refreshed cookies back to the encrypted store.
- `apps/cli` — `jf linkedin send [--live] [--watch]`, `jf linkedin track [--live]`.
- `apps/server` — `linkedin.send` (every minute) and `linkedin.track` (every 30 min) pg-boss loops when `LINKEDIN_ENABLED=true` and `MODE=live`.
- `docs/linkedin.md` — account setup, login, flow, safeguards.

Dependencies: none new (Playwright arrived in Phase 8).

Known gaps: the "one real connection request" and "accepted connection flips the ask" acceptance runs need your dedicated account; they are exercised here with a scripted fake browser, including an injected security-check page.

## [Phase 10] — Deadline inference (LLM + web search)

- `packages/shared` / `packages/llm`
  - New LLM task `research` (routable in `config.yaml`). `LLMRequest.webSearch` asks the provider for a search tool; `LLMResponse.webSearch = { used, citations }` reports whether it actually had one.
  - Claude Code adapter: `webSearch` pre-approves only `WebSearch` and `WebFetch` via `--allowedTools` (everything else stays denied by `--permission-mode dontAsk`).
  - OpenRouter adapter: adds the `web` plugin (`max_results: 5`) and returns `url_citation` annotations; when the plugin is rejected (400/402/404) it answers without search, reports `used: false`, and remembers that for the process.
  - `createFakeProvider` can simulate search results.
- `packages/db` — migration `0009`: `jobs.inferred_deadline date`, `deadline_confidence real`, `deadline_rationale text`, `deadline_sources jsonb`, `deadline_inferred_at timestamptz`, plus `jobs.closed_reason` (`gone | deadline | manual`). A job closed because its deadline passed (or by hand) is **not** reopened when a board lists it again; `closeStaleJobs` now records `gone`. `deadline-repo.ts`: `saveDeadline`, `jobsNeedingDeadline` (LLM-scored ≥ `minMatchScore`, never estimated or older than `staleDays`), `closeExpiredDeadlines`. Job detail and the ranked list carry the deadline.
- `plugins/enricher-deadline` — prompt per the plan ("Given this company + role + 2027 batch, what is the typical application close date? Use web search. Cite sources."), zod-validated `{deadline: YYYY-MM-DD | null, confidence, rationale, sources[]}` (repair retry on malformed dates); provider citations merged into sources; confidence capped at 0.35 without search and 0.5 when nothing was cited; a null deadline has confidence 0.
- `packages/core/deadline-runner.ts` — `runDeadlines` (per-job failures don't stop the batch; `job.deadline_inferred` events), `expireDeadlines` (closes jobs whose deadline passed ≥ `expireGraceDays` ago with confidence ≥ `expireMinConfidence`; `job.expired` events), `isDeadlineImminent(job, now, days)` — the Phase 12 "deadline near" predicate (ignores estimates under 40 % confidence).
- `config.yaml` — `deadlines: { minMatchScore: 60, staleDays: 14, batchSize: 20, expireMinConfidence: 0.6, expireGraceDays: 1, nightly: false }`.
- `apps/cli` — `jf deadlines [--job <id>] [--limit] [--rescore]`; `jf jobs list` shows a DEADLINE column (`?` for low confidence); `jf llm check` lists the research route.
- `apps/server` — `POST /api/jobs/:id/deadline`; optional nightly `deadlines.nightly` loop.
- `apps/web` — job detail **Application deadline** card (date, days left with colour, confidence, expandable rationale with linked sources, Estimate/Re-estimate); the job list shows confident deadlines.
- `apps/mcp` — `infer_deadline(jobId)`.

Dependencies: none.

Known gaps: the "20 real GCC postings with cited deadlines" acceptance needs real LLM calls with search (costs money; not run here).

## [Phase 11] — ATS auto-apply via Playwright (Greenhouse → Lever → Ashby)

- `profile/preferences.yaml` gains an **`application`** section (name, email, phone, location, LinkedIn/GitHub/website, current company/title, university, degree, per-country `work_authorization`, `requires_sponsorship`, `notice_period_days`, recurring `answers` by label substring, optional `eeo` answers where `decline` picks the form's decline option). It is excluded from the profile-version hash, so editing it doesn't force a re-match.
- `packages/plugin-sdk/apply.ts` — `ApplyInput`, `FormQuestion`, `applicationDraftSchema` (fields with value + source, `missingRequired`, preview screenshots, `profileVersion`), `ApplicationResult`; **`mapAnswers`** is deterministic and never invents (free-text "why us?" questions stay blank for the human; select answers must match an existing option); `fillForm` and `runApplyFlow` (fill → full-page screenshot → only when live: submit → wait for confirmation → screenshot; a captcha throws `SessionBlockedError`). `ActorPlugin.preview?()` (no side effects) added to the contract.
- `plugins/actor-apply-greenhouse` — questions from the public job API (`?questions=true`, incl. location and EEOC compliance questions), the classic embedded form (`boards.greenhouse.io/embed/job_app`) with id-addressed fields, `#submit_app`, confirmation detection.
- `plugins/actor-apply-lever` — questions parsed from the hosted apply page (`li.application-question`, ✱ required, `cards[...]` radios, `eeo[...]` selects), `#btn-submit`.
- `plugins/actor-apply-ashby` — form definition via the public non-user GraphQL `ApiJobPosting` query (sections/fieldEntries, Boolean/ValueSelect as radios, EEO section), attribute selectors (UUID paths can start with a digit).
- All three: dry run fills and screenshots but **never clicks submit**; execute refuses while required answers are missing; screenshots go to `data/screenshots/apply/` (absolute repo path regardless of cwd).
- `packages/core/apply.ts` — `draftApplication(jobId)` (resolves the Greenhouse/Lever/Ashby posting behind the canonical job, requires a rendered tailored resume and the `application` section, refuses duplicates, optional preview screenshots stored on the draft); `runApplyTick` (lease, one real submission per tick, idempotency key **`apply:{job_id}:{profile_version}`** — a retried or duplicated application replays the stored result and is marked executed without resubmitting; captcha → `failed` "needs a manual application"; other errors retry once). Editing an application draft (`{fields: [{key, value}]}`) recomputes `missingRequired`; approval is refused until it's empty. `actions.result.screenshots[]` is the audit trail; `application.submitted` events.
- `packages/db` — `applyTargetForJob`, `reassignAction`.
- `apps/cli` — `jf apply draft <jobId> [--no-preview]`, `jf apply send [--live] [--watch]`.
- `apps/server` — `POST /api/jobs/:id/apply`, `GET /api/review/:id/screenshots/:n` (PNG only, confined to `data/screenshots`), `apply.send` loop every 5 minutes in `MODE=live`.
- `apps/web` — job page **Apply** panel; review-queue **Application** card (every answer visible/editable with its source, required gaps highlighted, filled-form preview screenshots, approve disabled until complete).
- `apps/mcp` — `draft_application(jobId)` (approval still goes through `approve` with confirmation).

Deferred per plan: Workday / SuccessFactors / Taleo auto-apply (manual apply with referral + resume prep).

Dependencies: none new.

Known gaps: real submissions (one per ATS) need your live run; the newer React-based Greenhouse forms (job-boards.greenhouse.io) and Ashby's custom select controls may need selector work — the classic Greenhouse embed form is used for that reason.

## [Phase 12] — Autopilot sequencing: referral-first, apply-on-deadline

- `packages/db` — migration `0010`: `job_pipeline_state` (`job_id` PK, `state` enum `candidate | referral_pending | ready_to_apply | applied | expired | failed`, `entered_state_at`, `metadata jsonb`). `pipeline-repo.ts`: `enterPipeline` (idempotent), `transitionPipeline` (row-locked, only from the expected states, writes a `pipeline.transition` event), `updatePipelineMetadata`, `jobsInState`, `pipelineStateCounts`, `listApplications`, `jobTimeline` (transitions + job events + every review item's events, in order).
- `packages/core/sequencer.ts` — `runSequencer` (one tick, under a lease):
  1. expire non-terminal jobs whose posting closed (`deadline_passed` / `posting_closed`) unless an approved application is about to go out;
  2. `ready_to_apply` → `applied` / `failed` / `expired` from the application review item (submitted / failed / rejected by you);
  3. `referral_pending` → `ready_to_apply` on a reply (`referral_replied`), an imminent inferred deadline (`deadline_imminent`, Phase 10 predicate), or `referralWaitDays` after the first ask actually went out (`wait_elapsed`);
  4. queue the application (Phase 11) — or flag `manualApply` when the posting isn't Greenhouse/Lever/Ashby;
  5. admit top-ranked jobs that pass the match + tailor gates, up to `maxConcurrentJobs` in flight;
  6. `candidate` → `referral_pending`: fan out (Phase 8) and auto-approve asks whose draft confidence clears `confidenceFloor.outreach` (budget `maxAutoApprovedAsksPerDay`); no reachable contacts → straight to `ready_to_apply` (`no_referral_contacts`).
  Resumable: every step is state-guarded and the side steps are idempotent (one batch per job that tops up; one application per job + profile), so a run killed mid fan-out finishes on the next tick without duplicate asks.
  `advanceJob` (manual push one step; `ready_to_apply` → `applied` = applied by hand) and `expireJob(reason)`.
- `config.yaml` — `autopilot.strategy: referrals | single_email` (default `referrals`), `referralWaitDays` (2), `deadlineImminentDays` (3), `maxConcurrentJobs` (50), `referralsPerJob` (null = `outreach.perJobReferralCap`), `autoApproveReferrals` (true), `maxAutoApprovedAsksPerDay` (200), `autoApproveApplications` (false). No global send cap.
- `apps/cli` — `jf autopilot` runs one sequencer tick under `strategy: referrals` (the old loop under `single_email`); `jf pipeline list [--state] [--company] | show <jobId> | advance <jobId> | expire <jobId> --reason`.
- `apps/server` — `GET /api/applications`, `GET /api/applications/:jobId/timeline`, `POST /api/jobs/:id/advance`, `POST /api/jobs/:id/expire`, `POST /api/autopilot/sequence`; `/api/autopilot/run` and the hourly cron follow the strategy; `/api/pipeline` includes per-state counts.
- `apps/web` — **Applications** tab: state filter chips with counts, company filter, each job's state, why, asks sent/replied, deadline, application status, manual Advance / Mark applied / Expire, expandable timeline, "Run sequencer now".
- `apps/mcp` — `pipeline_status` now includes per-state counts; new `advance_job(jobId)` and `expire_job(jobId, reason)`.

Dependencies: none.

Known gaps: "20+ real jobs across all states" needs live data; the full flow is exercised end to end in `sequencer.db.test.ts` (admit → fan-out → send → reply / deadline / wait → apply → applied / expired, plus the kill-and-resume case).

## [Phase 13] — Continuous company discovery

- `packages/core/discovery/continuous.ts`
  - `runNightlyDiscovery`: crawls every enabled company list (`discovery.lists.<id>.enabled`, default on), skipping LLM-assisted lists (Wellfound / Internshala / Hirect) when no LLM is configured, runs `discover_ats` on each new candidate, then queues `source.fetch` for every board added during the run. Writes a `discovery.nightly` event with per-list counts.
  - `runAtsRecheck` (plugin run id `enricher-company-ats-recheck`): re-detects the ATS of companies whose `ats_checked_at` is older than `discovery.recheckDays` (30), adds newly found boards (`detected_by = 'recheck'`) and queues them, and marks an old board **stale** (status `paused`, never deleted, reason recorded) only when the careers site now points at a different board *and* the old one is failing or returned 0 postings on its last successful fetch. Name-slug probe hits are ignored for companies that already have an active board.
- `packages/db` — `setCompanyTags`, `addCompanySource`, `newSourceIdsSince`, `lastSuccessfulPostings`, `markAtsChecked(at)`; `listSourceTargets` and the re-check skip companies tagged `excluded`.
- `config.yaml` — `discovery.nightly` (default `false`), `discovery.recheckDays` (30), `discovery.alertThreshold` (40).
- `apps/server` — pg-boss crons `discovery.nightly` (03:41) and `discovery.recheck` (04:13) when `discovery.nightly: true`; `POST /api/discovery/nightly`, `POST /api/discovery/recheck`, `POST /api/companies/:id/tags`; `GET /api/companies/discovered?days=` returns `lastDay` / `alert`.
- `apps/web` — **Companies** tab: companies discovered in the last 1 / 7 / 30 days with their boards (stale ones struck through), Exclude / Include, add / remove tags, "Run discovery now", "Re-check ATSs". A dashboard-wide amber banner appears when discovery added more than `alertThreshold` companies in 24h.
- `apps/cli` — `jf discover_companies --all` (the nightly run, once), `jf discover_ats --recheck [--limit N]`.
- `apps/mcp` — `tag_company(companyId, add?, remove?)`.

Dependencies: none.

Known gaps: "10–30 new companies/week, each with a working source" needs the live crawl (egress is blocked here). The Greenhouse → Workday move and the no-duplicates property are covered in `continuous.db.test.ts`.

## [Phase 14, partial] — Review-queue backpressure

- `config.yaml` — `autopilot.maxPendingReviews` (default 300, `null` = never pause).
- `packages/core/sequencer.ts` — when at least that many review items are pending, the tick still expires, syncs, advances and queues applications for jobs already in flight, but admits no new jobs and fans out no new asks. The summary / `autopilot.sequence` event carry `paused: "review_queue_full (N pending ≥ max)"`; the Applications page shows it after "Run sequencer now".

The other Phase 14 items (plugin process isolation, funnel analytics, daily digest email) are not started.

## [Fixes after Phases 6–14] — issues from the agent log, verified against live sites

- **Shared plugin list**: `@jobforge/plugins` (`createRegistry`) replaces the two copies in the CLI and server (the server's lacked `matcher-default`); a test fails if a `plugins/*` package isn't registered.
- **Contacts**: identity is the LinkedIn profile when there is one, the name otherwise (migration `0011`: partial unique indexes, stored profile URLs normalised). Two same-name people are two contacts; a bare name matching several profiles is refused (CLI error, HTTP 409). The LinkedIn tracker no longer guesses between same-name contacts.
- **Bounces**: a bounced pattern-guessed address moves to the next ranked candidate; known addresses and exhausted candidates still mark the contact bounced. `contacts.bounced_emails` (migration `0012`) stops re-enrichment from re-picking a bounced address. A bounced ask doesn't count toward the cooldown or the job's referral cap, so the fan-out can re-ask at the new address.
- **Bug**: `contactsAskedSince` had an unparenthesised `or` in raw SQL that escaped the other filters.
- **source-workday**: stub list entries (`bulletFields` only) are skipped instead of failing the board; a 422 says the tenant/site may have moved. Fixtures recorded from State Street and Abbott.
- **Seeds**: all 52 Workday/SmartRecruiters boards checked live. Walmart (`wd504`), Lilly (`wd115`) and Expedia (`wd108`) moved data centre; Qualcomm and Dell left Workday (domain only now); Franklin Templeton and Visa are correct but returned 0 postings. 50/52 return postings.
- **Apply forms**: the Greenhouse, Lever and Ashby question parsers were run against live public forms (Stripe, Spotify, Linear) and read every question correctly (no submission made).
- **Misc**: `.gitignore` restored for `my_resume.tex`; `--allowedTools` is passed as one comma-joined value; `docker-compose.yml` pins `max_connections=100` (initdb had chosen 20, which the parallel DB tests exhaust).

Dependencies: none added (`@jobforge/plugins` is a workspace package).

## [Phase 15] — Resume engine: one-page fit + skills rewrite v2

- `plugins/tailor-resume-latex/src/fit.ts` — deterministic one-page fit loop after assembly: compile; while over one page, rescale every LaTeX size command for the whole document (10pt → 9.5 → 9pt, floor `fit.minFontPt`), then `\linespread` (1.0 → 0.97 → 0.94, floor `fit.minLinespread`), then LLM bullet shortening; still over → `overflow`. Typography goes into a `%%FIT%%` slot if the preamble has one, else just before `\begin{document}`; `preamble.tex` is never edited. `fix-cm` is loaded when the font is scaled so `\Huge`/`\LARGE` scale exactly.
- `plugins/tailor-resume-latex/src/shorten.ts` — length-only shortening of the `fit.shortenBullets` (4) longest bullets, up to `fit.maxShortenRounds` (2) rounds. Guardrail (`validateShortening`, `RewriteValidation` shape) reverts any rewrite that adds a number, a proper noun / tech term, or a LaTeX command, isn't shorter, is empty, or has unbalanced braces/`$` or an unescaped `%`. A round whose `.tex` fails to compile is reverted as a whole.
- `skills.ts` v2 — the prompt gets the JD + the full assembled resume; allowed items = the skills fragment's items ∪ the selected blocks' tech-stack items (`tech_stack_line`, else `\emph{...}`). Anything else is still rejected.
- Plugin config `fit: { enabled, minFontPt, fontStepPt, minLinespread, linespreadStep, maxShortenRounds, shortenBullets }` (documented in `config.example.yaml`).
- `packages/plugin-sdk` — `TailorStatus` gains `overflow`; `TailoredResume.fit` (`FitInfo`: fontPt, linespread, shortenedBullets, rounds, compiles, pages).
- `packages/db` — migration `0013`: `resume_status` enum gains `overflow`; `resume_variants.fit jsonb`.
- `packages/core` — the tailor runner stores `fit`, records `overflow` variants (PDF kept) and raises an `attention` review item; autopilot skips them (`tailor_overflow`); the sequencer already only uses `rendered` variants.
- Dashboard — `overflow` status badge; the variant card shows the fit (`fit 9pt × 0.94 · 2 shortened`).
- Tests: fake-compiler fit tests on the real resume blocks (typography-only fit, shortening with an invented-number revert, overflow, compile-failure revert), a real `latexmk` test that takes a 2-page document to 1 page (skipped without LaTeX), guardrail tests, skills v2 tests (tech-stack-only `Groq` accepted, invented `Kubernetes` rejected), runner overflow test.
- Roadmap: the planned "sub-phase 3" LLM bullet rewrites (Phase 5.5 deferred list) are dropped; length-only shortening above replaces them.

## [Phase 16] — ATS score checker + resume library and selector

Design revised with the user before implementation (recorded in `PLAN-phases-15-23.md` §16): resumes are generated up front as project combos; per-job tailoring is only the Technical Skills rewrite.

- `packages/core/src/ats-score/` (deterministic, no LLM):
  - `extractPdfText` — pdf-parse (moved here from the server) with a position-aware page renderer: items on one line separated by a gap get a space (the default renderer glued `\hfill`'d dates to titles), and words hyphenated across a line break are re-joined.
  - Parse checks: extractable text, encoding (control chars / U+FFFD / ligature codepoints / `(cid:N)`), run-together words, standard section headers, contact (email + phone), parseable date ranges, reading order, column run-ins.
  - JD keywords: tech lexicon (~140 terms with aliases; ambiguous ones like Go/C/R/Express matched strictly) ∪ the user's stack + skill facts, tiered hard / normal / soft by JD section and inline "required" / "a plus", plus TF-IDF phrases over a sample of the job corpus. Weighted coverage, missing keywords, missing hard requirements.
  - Per-ATS profiles (greenhouse, lever, ashby, workday, smartrecruiters, successfactors, taleo, generic): keyword-search ATSs weight coverage; parse-and-fill ATSs weight sections, dates and columns. `scoreResume` / `scoreAllAts`.
  - Fixtures: real pdflatex PDFs — clean (CM Type 1) and broken ligatures (T1 bitmap fonts).
- Resume library (`packages/core/src/resume-library.ts`):
  - `generateLibrary` renders every subset of exactly `resumes.projectsPerResume` (3) projects plus `profile/resume/base/*.yaml` (ships `default.yaml` = all blocks). Combos get their skills tailored to their own projects (one LLM call each); base resumes keep the original skills; all go through the Phase 15 fit loop. Existing ones are skipped; `retire` = scrap & regenerate, retiring the old set only once something new rendered (rows and PDFs kept).
  - Benchmarks: categories (default SWE intern, AI/ML engineer; editable), 5 JDs each auto-picked from open jobs by title keywords + match score (pinned JDs are never replaced); every library resume × JD scored under every ATS profile.
  - `selectResumeForJob`: earlier decision → resume already made for the job from the current profile → else score every non-retired library resume against the real JD (`0.4·similarity` rescaled 0.5→0 / 0.9→100 `+ 0.6·ATS` for the job's ATS; benchmark averages break near-ties), then rewrite only the chosen combo's skills for the job and keep it when its ATS score is ≥ the combo's. `selector.threshold` (75) only flags a weak fit. Empty library → Phase 15 per-job generation. `force` re-picks and reruns the skills rewrite.
- Tailor plugin: `listCombos`, `renderFixed` (SDK `TailorPlugin` gains both as optional methods); the skills rewrite can target a job or "no job" (the combo's projects).
- DB migration `0014`: `resume_variants` gains `kind` (generated|combo|base|tailored), `combo_key`, `label`, `parent_variant_id`, `retired_at`, `ats_score`, `resume_text`, `embedding`; `job_id` is nullable. New `job_resume`, `resume_benchmark_categories`, `resume_benchmark_jobs`, `resume_benchmark_scores`. `latestRenderedResumeForJob` resolves through `job_resume`, so apply and outreach attachments use the selector's choice.
- Sequencer and autopilot use the selector instead of `runTailor`.
- Server: `routes-library.ts` — `POST /api/jobs/:id/tailor {force}`, `GET /api/jobs/:id/resume-variants` (+ decision), `/api/resumes/library` (+ `/run`, `/generate {retire}` as a background run that benchmarks when done), categories, pinned JDs, auto-pick, re-scoring.
- CLI: `jf tailor <jobId> [--force]`, `jf resumes generate [--retire] | list [--all] | bench [--pick]`.
- Dashboard: new **Resumes** tab (library with per-category benchmark averages, per-ATS breakdown per JD, Generate missing / Re-run benchmarks / Scrap & regenerate, benchmark categories and JDs with search-to-pin); the job page shows the selector decision, ATS score card (missing hard requirements, keyword hits/misses, parse checks), library ranking, and Pick resume / Generate new.
- Config: `resumes.{projectsPerResume, selector, benchmarks}` (documented in `config.example.yaml`). Tailor deps carry a lazy local embedder (model loads on first use).
- Dependencies: `pdf-parse` moved from `apps/server` to `packages/core` (noted in the plan). No new packages.

### Phase 16 fixes
- The tailor plugin's `manifestPath` defaults to `<repo>/profile/resume/manifest.yaml`, and relative plugin paths in `config.yaml` resolve from the repo root. The server runs from `apps/server`, where the relative default pointed at a non-existent file (library runs and the job-page tailor failed with ENOENT).
- A library run stops at the first resume that fails to compile (e.g. a missing LaTeX package) instead of spending a skills LLM call on every remaining combo; the rest are reported as skipped with the reason.

## [Phase 17] — Contact import + manual LinkedIn referrals

Revised with the user before implementation (recorded in `PLAN-phases-15-23.md` §17): **LinkedIn outreach is manual** (never risk the account), connections come from LinkedIn's Connections export (the official API can't read them), and there is no dashboard LinkedIn login panel.

- **Contact import** (`packages/core/src/contact-import/`): `.xlsx` (exceljs; merged ranges carry the master text, hyperlink cells keep their target) and `.csv`/`.tsv`; `.xls` refused with a Save-As hint. Picks the contact sheet, detects the header row (and a merged group header), classifies columns by header synonyms and by values; an LLM (header + 5 samples) only for columns left unclassified. Fixes "Last, First" and ALL CAPS names, extracts and lowercases the first valid email, canonicalises LinkedIn URLs, merges duplicates (LinkedIn URL → email → name + company), keeps true row numbers. EDA report: sheets, header row, column mapping/fill rates/samples, duplicates, invalid emails, name formats, missing fields, top companies, warnings, problem rows.
- LinkedIn's **Connections export** is recognised exactly; its people are stored as 1st-degree connections (`source = linkedin_export`); other sheets import as `manual_import`. Preview stored in `contact_imports`; commit matches companies by normalised name, then work-email domain, creates the rest. Migration `0015`: `contact_imports`; `contacts.linkedin_degree`, `connected_on`, `phone`, `import_id`.
- **`plugins/actor-linkedin-manual`**: drafts a full referral message for a connection (role, job link, one resume bullet, "resume attached", sign-off with `application.first_name`, how-we-know context from the import) or a ≤300-char connection note for anyone else with a profile. No network permissions; `execute()` refuses.
- **Fan-out**: imported contacts → connections → the rest; LinkedIn message for connections, else email when the address is good, else a LinkedIn note. Never picks the automated LinkedIn actor (that code is dormant behind `LINKEDIN_ENABLED`).
- **Manual tracking** (`core/linkedin-manual.ts`): "I sent it" from pending or approved (cooldown + job cap still enforced) creates the thread and updates the batch like any send; "They replied" marks the thread and batch replied.
- API: `POST /api/contacts/import`, `/api/contacts/imports[/:id][/commit|/discard]`, `GET /api/linkedin/drafts`, `POST /api/linkedin/drafts/:id/sent|replied`. CLI: `jf contacts import <file> [--yes]`, `jf linkedin drafts|sent|replied`.
- Dashboard: **Contacts** tab (upload → EDA preview → Import/Discard, recent imports, all LinkedIn drafts to send); a LinkedIn draft card with Copy / Open profile / Download resume PDF / Save edits / I sent it / They replied / Skip, used in the review queue and the job's Referrals panel.
- The tailor plugin's tests now use a frozen snapshot of the resume blocks (`plugins/tailor-resume-latex/fixtures/resume`), so editing `profile/resume/` never breaks them. The CSV parser moved into core.
- Docs: `docs/linkedin.md` (manual flow first), CLAUDE.md rule + commands.
- Dependency: `exceljs` (named in the plan).

## [Phase 18] — Sweeper, 24 h follow-ups, event triggers, discovery on

Decided with the user (recorded in `PLAN-phases-15-23.md` §18): one follow-up at 24 h; LLM-spending steps only with `autopilot.enabled`; a "They accepted" button for hand-sent LinkedIn notes; nightly discovery on by default.

- **Sweeper** (`packages/core/src/sweeper.ts`): one pass under a lease, on server start (`sweeper.runOnStart`) and hourly (`sweeper.hourly` replaces `autopilot.hourly`). Free steps always: queue boards not fetched (or attempted) for `sweeper.fetchEveryHours` (6 h), job-alert emails, reply tracking, deadline expiry. With `autopilot.enabled`: embed + match (`sweeper.matchLimit`), the sequencer (or the single-email loop), deadline inference, follow-up drafting + auto-approval. Live only: the apply tick. Each step is guarded and reported (`sweeper.ran` event); a board queued by an earlier sweep isn't queued again within the interval. Board fetching was previously manual-only.
- **Event triggers** (`triggers.ts`): a source fetch that creates jobs emits `jobs.new` → match those jobs → `job.matched` → `advancePipelineJob` (admit → resume selection → fan-out → auto-approve) per job; a referral reply and a new deadline emit `job.advance` (→ ready_to_apply / application). The server turns events into a `stage.event` pg-boss queue (autopilot only); the sweep catches anything a lost event missed.
- **Follow-ups**: `outreach.followupDays: [1]`, `maxFollowups: 1`. Email follow-ups are auto-approved under the asks' gate (draft confidence ≥ `confidenceFloor.outreach`, shared daily budget). LinkedIn: a hand-sent *message* gets a follow-up draft after 24 h (the user sends it); a *note* gets none — "They accepted" (`jf linkedin accepted <id>`, dashboard) marks them a connection and drafts the full message with the resume on the same thread, which then gets the single follow-up. Previously a LinkedIn thread due for a follow-up was closed for lack of an email.
- The separate hourly follow-up cron is gone (the sweeper owns it).
- `discovery.nightly` now defaults to true.
- API: `GET/POST /api/sweep`, `POST /api/linkedin/drafts/:id/accepted`; referral batch items expose the LinkedIn kind and whether an after-accept message exists. CLI: `jf sweep [--live]`, `jf linkedin accepted <id>`. Dashboard: sweeper status + "Run sweep now" on Applications; "They accepted" in the job's Referrals panel; follow-up / after-accept labels on LinkedIn cards.
- Tests: "3 days off" catch-up in one pass with no duplicates (email follow-up auto-approved, LinkedIn message follow-up drafted, note skipped, wait elapsed → ready_to_apply, board queued once); autopilot-off runs free steps only; a new job flows source → match → resume → fan-out purely on triggers; the accepted → message → single follow-up chain. The outreach engine test pins the old two-follow-up timing it exercises.

## [Phase 19] — Auto-apply: emailed codes, LLM answers + answer bank, SmartRecruiters

Decided with the user (recorded in `PLAN-phases-15-23.md` §19): the LLM answers free-text and choice questions only, never sensitive ones; approved answers go into an answer bank; auto-approval of a draft with LLM answers needs every one ≥ 0.85; one real SmartRecruiters posting inspected read-only.

- **Verification codes** (`plugin-sdk/otp.ts`; in the SDK rather than core so apply actors can use their scoped Gmail): after submit, an ATS that asks for an emailed code gets it from Gmail (read scope) — mail from the ATS's domains received after the submit; Greenhouse 8-character security codes, numeric verification codes, generic phrasings, or a verification magic link. 5-minute timeout → the item fails and an `attention` item asks you to finish by hand. `submitAndConfirm` (split out of `runApplyFlow`) handles it; Greenhouse now declares Gmail read.
- **LLM answers** (`core/answers.ts`): blank questions are filled from the answer bank first, then one LLM call grounded only in facts.yaml + the JD + your application answers. Never salary/CTC, notice, sponsorship, work authorization, EEO, age… A guardrail rejects an answer that adds a number or a name/technology the sources don't contain, a choice outside the options, an over-long answer, or a made-up fact id (left blank with the reason); an LLM failure leaves them blank. Answers carry `source: llm`, a confidence and a note; the draft's confidence is capped by the weakest LLM answer; auto-approval (if `autoApproveApplications`) needs all LLM answers ≥ 0.85.
- **Answer bank** (migration `0016`, `answer_bank`): approving an application (you, not the autopilot) saves its free-text and choice answers; similar questions (normalised / ≥ 80 % token overlap) reuse them first. Profile → answers tab (edit/delete), `GET/PATCH/DELETE /api/answers`, `jf answers [list] | delete <id>`.
- **SmartRecruiters** (`plugins/actor-apply-smartrecruiters`), recorded from a real public Bosch posting (nothing typed or submitted): prepare = posting → form page (embedded company id) → form config → step-1 questions (no side effects); a dry run fills step 1 and never presses Next; live walks the Next steps, reading fields with the new `BrowserPage.describeForm()` (open shadow roots), and stops with `UnansweredQuestionsError` on required questions the draft lacks — consent checkboxes included, which you set — then submits, entering an emailed code if asked. Forms that require experience/education entries are refused (apply by hand). Step-2 selectors are synthetic until Phase 23.
- New questions after "Next" (any multi-step actor) send the application back to pending with those questions added and answered where possible.
- Dashboard: the application card shows LLM answers with confidence (amber under 0.85), their grounding or rejection reason, and a textarea for long answers.
- Tests: code extraction + Gmail waiting; SmartRecruiters prepare from the recorded fixtures, dry run, and the live "step 2 → submit → emailed code typed → confirmed" flow; unknown questions stop before submit; answers grounded vs. an invented "12 engineers at Google" rejected, salary never sent to the LLM, the bank reused with no LLM call, reopen on new questions, OTP timeout → attention.

## [Phase 20] — Workday apply

- **`plugins/actor-apply-workday`**: prepare = one GET of the public CXS posting (refuses `canApply: false`), then the fields every Workday wizard has (name, city, phone, LinkedIn, the resume) plus the tenant's learned questions → deterministic mapping (bank/LLM fill the rest as in Phase 19). Execute (approved drafts only) opens `{job}/apply/autofillWithResume`, signs in to the tenant — or creates its account and confirms it from the verification email (link read from Gmail via the Phase 19 OTP helper) — uploads the resume so Workday autofills, then walks My Information → My Experience → Application Questions → Voluntary Disclosures → Self Identify → Review (whatever steps the tenant has, read from the progress bar), overwriting autofilled values with the draft's, picking Workday's listbox dropdowns, screenshotting every step. A required question the draft lacks stops the run with `UnansweredQuestionsError` (EEO questions on the disclosure steps are tagged so they answer from `application.eeo`; consent checkboxes are yours to set). **A dry run stops at Review and never presses Submit**; live presses Submit and waits for the confirmation. Captcha / wrong stored password / an account the keychain doesn't know → `SessionBlockedError` (a human applies).
- **Tenant passwords in the OS keychain**: new `permissions.credentials` capability (`ctx.credentials.get/create`), backed by `core/credentials.ts` (macOS `security` / Linux `secret-tool`, account `<pluginId>:<host/tenant>:<email>`); a generated 20-character password is stored *before* the account is created; no keychain → the application fails instead of using a weaker store. Keychain helpers moved from `session-store.ts` to `core/keychain.ts`. The password never reaches the DB, events or logs (asserted in the DB test).
- **Per-tenant overrides** (`plugins.actor-apply-workday.tenants.<tenant>`): selectors tried before the defaults, `autofill: false` (Apply Manually; resume uploaded on My Experience), and known `questions` added to the draft up front. Every failed step is recorded under `data/apply-failures/workday/<tenant>/` (page HTML + screenshot) with a `plugin.actor-apply-workday.step_failed` event — the reproducing fixture Phase 22 learns overrides from.
- Workday postings are now apply targets (`applyTargetForJob`), `APPLY_ACTORS.workday`; no preview at draft time (a fill needs the tenant account, which is only created for an approved draft).
- Tests: two differently-configured tenants from recorded postings + synthetic wizard pages — `workday.wd5` (new account → verification email → autofill → six steps → Review; live submit → confirmation) and Wells Fargo on `myworkdaysite.com` (stored password, its own Next button, Apply Manually, learned questions, no Self Identify → Review); unanswered EEO/consent questions stop before submit; a rejected step and an unknown layout are recorded and fail; wrong/unknown passwords are login blocks; keychain store namespacing and `buildContext` gating; DB: draft → approve → dry-run tick reaches Review, no password in events/actions/review items.

## [Phase 21] — SuccessFactors + Taleo apply (best effort), shared wizard engine

- **Shared account wizard** (`plugin-sdk/wizard.ts`, `runAccountWizard`): Workday's Phase 20 flow generalised so each portal is a `WizardSpec` (selectors + a step reader). Open the apply URL → optional Apply button → the privacy agreement → sign in, or create the tenant account (keychain password; verification by emailed **code or link**) → steps (resume on its step, answers overwrite autofill, listbox dropdowns, required questions the draft lacks stop the run) → Review: dry run stops, live submits (an emailed code after submit is handled too). Single-page forms (`reviewAfterFill`) treat the filled page as the review point. Per-tenant overrides (`wizardTenantSchema`: selectors + known questions) and failure capture (`step_failed`) are shared. Workday now runs on it (all Phase 20 tests unchanged apart from the consent below).
- **Consent is yours**: every account-based draft carries `consent:terms` ("I accept <company>'s <portal> candidate account terms and privacy agreement"), required. The engine ticks an account-terms / data-privacy checkbox or presses a privacy agreement's Accept only when it is Yes; otherwise it stops with `UnansweredQuestionsError` before creating anything. (Phase 20 had ticked Workday's create-account checkbox itself; that is now gated too.)
- **`UnknownLayoutError`**: a page the actor can't place (no recognised step, no Next/Submit, sign-in fields missing) stops the run, records the page, and the core fails the item and raises an `attention` item with the screenshots and the URL (`application.unknown_layout` event) — in dry run too, since a retry won't fix it. The attention card shows the screenshots; the server serves them from `data/apply-failures/` as well as `data/screenshots/`.
- **`plugins/actor-apply-taleo`**: jobdetail.ftl → jobapply.ftl (no network in prepare); recorded login page of a live career section (`aa224`: user name/password/Login/New User ids); registration with the email as user name; the flow pages by title (Resume Upload, General Profile, Job-Specific Questions, …, Review and Submit; tenants can add their own step titles).
- **`plugins/actor-apply-successfactors`**: prepare GETs the job page — recorded RMK page (Cargill) links `/talentcommunity/apply/{id}/`, a recorded filled posting (Agfa) is refused; classic career sites use the job page's Apply button. Candidate account (`fbclc_*` create form, data-privacy checkbox), privacy statement, then the one-page application = review point. Only SAP-hosted sites are reachable (custom-domain RMK sites stay manual).
- SuccessFactors / Taleo postings are apply targets; both actors registered.
- Tests: Taleo new user (register → emailed code → agreement → three flow pages → Review, never submits), existing account on the recorded login page → live submit, no consent → stops before registering, unknown page → `UnknownLayoutError` + capture, a tenant step-title override; SuccessFactors new account (create → activation link → privacy → filled application, never submits), existing account → live Apply, unknown page → `UnknownLayoutError`; DB: Taleo unknown layout → item failed + attention item with screenshots; Workday draft needs consent before approval.

## [Phase 22] — Orchestrator (monitor, experts, ops actions, gated code fixes)

- **`packages/orchestrator`**, one pass every `orchestrator.intervalMinutes` (15) on the server, after a failed apply tick, on `POST /api/orchestrator/run`, `jf orchestrator run` and the `run_orchestrator` MCP tool.
  - **Monitor** (`checks.ts`, deterministic SQL): board error streaks, failed/unrecognised applications per actor (24 h, counted per application), jobs stuck in `referral_pending` / `ready_to_apply`, LLM spend vs `dailyLlmBudgetUsd`, review backlog, 7-day bounce rate, captchas / login walls / OTP timeouts, repeated tailoring/match/discovery failures. A check that throws is itself a finding.
  - **Incidents** (migration `0017`, `incidents`): one unresolved incident per check+subject, with status (open → acting / verifying → resolved, or escalated), expert, diagnosis, LLM cost and an append-only log of plans, actions, code fixes and reverts.
  - **Experts** (`experts.ts`): Sources, Apply, Outreach, Resume, Ops — chosen by the failing check, each with a narrow toolset; an LLM plan (new task `orchestrator`) is filtered to that toolset. Without an LLM, or with LLM steps paused, a deterministic playbook stands in. The Apply expert sees the failure capture HTML so it can propose a per-tenant selector override.
  - **Ops actions** (`actions.ts`, bounded): requeue / pause / resume a board, pause (≤ 7 days) / resume a plugin, per-tenant apply overrides (validated by the actor's own schema), advance / expire stuck jobs, top up a referral batch (drafts only), re-run a stage, pause LLM steps until UTC midnight, raise an attention item. Nothing sends, submits or approves.
  - **Runtime switches** (`core/ops-state.ts`, app_state): paused plugins are skipped by the source runner and the apply tick; the server's LLM client refuses calls while the budget pause is on; stored tenant overrides are merged into the apply actors' config. Apply actors' own events (`step_failed` with the capture path, `account_created`) are now recorded.
  - **Gated code changes** (`codefix.ts`): Claude Code in a git worktree (outside the repo) on `orchestrator/fix-<id>` → refused when nothing changed, a **protected path** changed (`protected.ts`: approval gating and ApprovedDraft minting, dryRun/MODE, rate limiters and caps, cooldowns, LinkedIn gate, session store/secrets, robots.txt, consent gating, migrations, MCP, CLAUDE.md, the guardrails themselves) or no test changed → setup + gates (`pnpm typecheck`, `lint`, full `test`) → commit naming the incident (no AI trailer) → `--no-ff` merge into a clean `main` → watched for `verifyWindowMin`; newer evidence = regression → `git revert` + escalation. Max `maxCodeFixesPerDay`; a second failed fix escalates.
  - **Never automated**: captchas, checkpoints and login walls escalate at once (attention item + ntfy push via `NTFY_URL`).
- **Not enabled on the server (needs your go-ahead)**: the server-side wiring that lets the running server launch Claude Code and auto-merge was blocked by this session's permission check. The server runs the orchestrator with ops actions only; when an expert asks for a code change, the incident escalates to you with the suggested change. The pipeline itself is built and tested in `@jobforge/orchestrator`.
- **Health tab** on the dashboard (LLM spend vs budget, open / escalated incidents, fixes merged / reverted, paused plugins with Resume, incident log, Run checks now); `GET /api/incidents[/:id]`, `POST /api/incidents/:id/resolve`, `GET /api/orchestrator`, `POST /api/orchestrator/run`, `POST /api/ops/plugins/:id/resume`, `POST /api/ops/llm/resume`, `DELETE /api/ops/tenant-overrides/:pluginId/:tenant`; `jf orchestrator run`, `jf incidents [--all]`; MCP `health_status`, `list_incidents`, `run_orchestrator`, `resolve_incident`, `resume_plugin`.
- Tests (injected faults, Postgres + a temporary git repo with a scripted Claude CLI): a board returning 404s → Sources expert pauses it → resolved; a stuck `referral_pending` job → playbook advances it → resolved; a selector change in an apply flow → Apply expert → patch merged (commit names the incident, no trailer) → verified over the window → resolved; a deliberately bad patch → the failure recurs → reverted automatically, escalated and notified; a patch touching CLAUDE.md → refused before any gate; LLM budget exceeded → LLM steps paused without asking an expert, guarded client refuses calls; a captcha → escalated + notified, no plan; with no code-change pipeline a proposed fix escalates with the suggestion. Health API: list/filter/resolve, status, lifting pauses, run.

## [Phase 23] — Live verification (read-only part)

Decided with the user: only read-only live checks while they are away — no logins, account creation, form submits,
emails or LinkedIn actions. Those parts wait for the user (listed below).

- **`pnpm live:sources`** (`apps/cli/src/live-sources.ts`): runs every source plugin once against a real public board
  through the server's scoped HTTP and rate limits, nothing written to the DB; `--save <dir>` keeps sample postings.
  Result: Greenhouse (airbnb), Lever (spotify), Ashby (linear), SmartRecruiters (BoschGroup), Workday (workday.wd5 and
  Wells Fargo on myworkdaysite) all parse with descriptions and locations.
- **Fixed — Taleo**: the source assumed every career section exposes the REST job board (a portal id on the page). The
  live tenant `aa224` is a classic section without one, so fetching failed. It now falls back to the section's own list
  pager (`moresearch.ajax`, `!|!`-delimited), recorded from the real tenant: 25 per page, 753 jobs, ids/titles/contest
  numbers/locations. Live: 40+ postings, 0 invalid. (Descriptions are still not fetched for Taleo.)
- **Fixed — SuccessFactors RMK parser**: real RMK sites now render results as tiles; the parser read 0 rows from Cargill's
  live page. It now reads both layouts (recorded fixture: 25 rows, total 1826).
- **Found, not fixed — SuccessFactors reach**: RMK career sites run on employers' own domains (jobs.cargill.com), but the
  source plugin's manifest only allows SAP hosts, so those boards can't be fetched. Fixing it needs a core change (board
  hosts granted per company source); left for review.
- Checked live and fine: `discover_ats` (linear.app → Ashby, stripe.com → Greenhouse with robots.txt respected,
  razorpay.com → Greenhouse), the YC list (`--dry-run`: 776 candidates, boards detected), job-alert emails from Gmail
  (read-only: 74 postings, 0 parse failures).
- **Still to run with you** (they log in, submit, send or cost money): one real application per ATS, Gmail send / reply
  tracking / OTP, LinkedIn (dedicated account), deadline inference (paid web-search LLM calls), apply-flow selector
  verification for Workday / SuccessFactors / Taleo / SmartRecruiters step 2, and a full unattended day.

## Test scripts — every API, MCP tool and CLI command

- `apps/server/src/api-coverage.db.test.ts`: every route Fastify registers (89 method+path pairs) must have a smoke entry
  and is called once against a seeded DB — never a 500, always an expected code. Found and fixed: rejecting an unknown
  review item and committing / discarding an unknown contact import answered 409 instead of 404.
- `apps/server/src/mcp-contract.db.test.ts`: every MCP tool runs through the real HTTP API with schema-generated arguments;
  each request must match a registered route and method. Found and fixed: `profile_update_fact` sent PUT (the server
  has PATCH, so the tool never worked), `expire_job` on an unknown job crashed with a 500 (now 404).
- `pnpm smoke:api` (34 checks against a running server, incl. the CSRF guard), `pnpm smoke:cli [--network]` (20 read-only
  `jf` commands), `pnpm live:sources`; `docs/testing.md` describes the layers. All pass on this machine (dev mode).

## Chatbot (Claude Code + MCP + web + scripts + gated code changes)

- **Chat tab** on the dashboard and `/api/chat/*` (sessions, messages, stop, delete); tables `chat_sessions`,
  `chat_messages` (migration `0018`). Each message runs the Claude Code CLI (stream-json) in the chat's own worktree,
  resumes the conversation (`--resume`), stores replies and tool calls as they stream, one run per chat, at most
  `chat.maxConcurrent` at once; interrupted runs are marked on server start.
- Access: all JobForge MCP tools except `approve` (drafts only — you approve in Review), WebSearch/WebFetch, file
  edits, and an allowlist of shell commands to run its own scripts; curl/wget and git history commands are blocked.
- **Code changes it makes** go through the orchestrator's gate (`gateAndMerge`, split out of the code-fix pipeline):
  protected paths refused → typecheck, lint, full tests → commit naming the request → merge into a clean main; otherwise
  parked on a branch with the reason (and the failing gate's output) in the chat.
- **`add_job`** (MCP) / `POST /api/jobs`: add any job from a link (the assistant fetches the JD first); deduped like
  fetched postings, so tailoring, referrals and application drafts work on it.
- Tests: scripted Claude stand-in + real git repo — conversation stored in order and resumed, approve never offered,
  a passing change merged (scratch files never land), a CLAUDE.md change refused and parked, a failing gate kept off
  main, one run per chat via the API. Not run against the real Claude CLI here (it spends your usage) — try it from
  the Chat tab. See `docs/chatbot.md`.


## Keyword matcher (no LLM)

- `matcher-default` `mode: keywords`: hard filters, then a deterministic score (`keywordBase` 70 + `keywordPerHit` 6 per `stack` keyword found, capped at 100). No embeddings, no LLM calls. Results use the new `keyword` match method (migration `0019`), ranked alongside `llm` everywhere (dashboard Ranked view, CLI, MCP, autopilot/sequencer, deadlines).
- Preferences `keywords.title_any` / `keywords.description_any`: new hard filters (whole-word, case-insensitive) in both modes.
- Sweeper runs the match step without `autopilot.enabled` when the matcher is in keyword mode (it costs nothing).
- Location filter: a remote job no longer bypasses `locations` when it names another place ("Remote, US"); placeless locations ("Remote", "Worldwide") still pass.

## Full automation

- `sweeper.intervalMinutes` (60, or a divisor of 60): the sweep's cron. `autopilot.confidenceFloor.answers` (0.85): the bar every LLM-written application answer must clear for auto-approval (was a constant).
- Application form mapping: "current or previous employer / job title", "country where you reside" (from `location`), and sponsorship answered per country from `work_authorization` (a country you're authorized in → no sponsorship), falling back to `requires_sponsorship`.
- `quarry profile load` now refreshes the snapshot's preferences when the version is unchanged (applicant details are outside the version hash, so edits to them were silently dropped).
- Test fix: `outreach.db.test.ts` passed the real clock to approvals while the suite pins its own; the weekly company cap test broke 7 days after the pinned date.
- `orchestrator.dailyLlmBudgetUsd: null` turns the LLM budget check off (Claude Code subscription: recorded costs are notional).
- Review tab: Approve on an application with unsaved edits saves them first ("Save & approve"); it is blocked only while a required question is still blank, and says which.

## Apply all + Greenhouse's react forms

- Applications tab: **Apply all** (`POST /api/applications/apply-all`, core `applyAll`): runs the sequencer, approves every pending application with all required questions answered, then submits the approved ones back to back in the background; reports drafts that still need answers and jobs that need a manual apply.
- Form filling (`fillForm`): choice questions work on react-select comboboxes (option clicked by position) and checkbox groups (box whose label matches), not only native `<select>`; free-text answers into a react-select search box (Greenhouse's Google-backed Location) type the value and take the first suggestion, retrying with the part before the comma.
- Greenhouse selectors use `[id="…"]` (`idSelector`): `#question_123[]` was invalid CSS and failed every multi-select. Location also tries `candidate-location`.
- Greenhouse Education block (`education_required` / `education_optional` on the job): School / Degree / Discipline / start year / end month + year added to the draft from the education fact and `application.university` / `degree`, matched against the board's own `/education/*` lists (a school not on the list → "Other").
- React-select choices: type the answer, then click the option whose text matches (option ids keep their unfiltered position, so any option is awaited, not option-0).
- GPA / CPI questions answer from the education fact's `metrics` (they used to match the degree rule via "qualifications").
- **Open prefilled form** (Review tab, `POST /api/review/:id/prefill`, core `openPrefilledForm`): the real application page in a visible browser window on the machine running Quarry, every answer filled (resume included), stopped before Submit. On application drafts, and on hand-off items.
- A captcha (or other block) at submit now raises an attention item with that button (`applicationItemId` on the draft; unknown-page and missing-code hand-offs carry it too). Approving a hand-off ("Done — I applied") moves the job to applied.

## [Phase 24] — Compose + the sent-mail log

- **Compose tab**: Gmail-style editor plus a Generate panel (purpose, what the mail is about, about the receiver, projects from your profile, tone, length). Personalisation comes only from what you write; the body's text is must-include notes. Each generation returns **two drafts side by side** with different angles; pick one or regenerate either. Several recipients make a **batch** (shared form, separate receiver info and body).
- **Send is the approval**: core `composeSend` creates one `compose` review item per recipient, approved by the human, and sends it now via `sendApprovedNow` (same lease as the send tick). Checks: invalid To, inactive contact, cooldown for referral or intro asks, sender daily limit, duplicates (blocking); attachment mentioned but missing, placeholders, empty subject (warnings, "Send anyway"). Compose failures are final, never retried by the tick.
- **Attachments**: uploads kept in `data/compose-attachments/` (gitignored) and referenced by id, never by path; or a rendered resume from the library.
- **Scheduled send on Google's side**: the Gmail API can't schedule, so the actor saves a Gmail draft with `X-Quarry-Send-At` (new `drafts` Gmail permission, `gmail.compose` scope), and a Google Apps Script (`APPS_SCRIPT`, served at `GET /api/compose/apps-script`) sends due drafts every 5 minutes while Quarry is off. `reconcileScheduled` (sweeper step `scheduled`, and when the Sent tab opens) marks them sent or cancelled; `cancelScheduled` deletes the draft.
- **Sent log** (`sent_emails`, migration `0020`, backfilled from past live sends): every send outcome from compose, outreach, referral asks and follow-ups, with recipient, body, attachments (size + sha256 + kept file), Gmail ids, reply state, and for compose the full input (form, receiver info, notes, both drafts, the pick, whether it was edited). **Sent tab** with filters, search, detail view, attachment download, and Cancel for scheduled mails.
- Cooldown: compose mails with purpose `referral` or `intro` count as first contacts; thank-yous, follow-ups and chats don't.
- No new dependencies.

## [Unreleased] — Compose: direct application

- **Direct application** purpose on the Compose tab: a mail that is itself the application for a job seen on a careers page. Takes the role, a link and the posting text (**Read posting**, `POST /api/compose/job-posting`, no LLM; or paste it), and gives the generator the profile's experience, skills, education and achievements on top of the ticked projects.
- Checks: warns on no resume attached and on a repeat application to the same address for the same role. No cooldown.
- Reply tracking for nameless inboxes: a `<Company> Hiring Team` contact (source `compose_application`), left out of fan-out, autopilot and enrichment via `listContacts({ peopleOnly: true })`.
- No new dependencies, no migration.

## [Phase 25] — India only

- **Location classifier** (`packages/shared/src/india-location.ts`): `india` (any Indian city/state/"India"/"IND"), `unclear` (only remote/anywhere-style words, no country), `outside` (everything else, no location, and placeless words like "Hybrid", "In-Office", "Multiple Locations"). Handles "Indiana"/"IN", Pakistani Hyderabad/Punjab, two-letter US state codes. Tested against real strings from the jobs table.
- **Ingest**: board and alert fetches skip postings outside India (counted as `outsideIndia`, shown as NOT INDIA in `quarry fetch`), store remote-only ones as `unclear`, and skip fingerprints the user dropped. A job added by hand is always kept. Alert companies are no longer created for jobs abroad.
- **Unclear bucket**: `jobs.location_scope` + `scope_decided_by`, `dismissed_jobs` (migration `0022`). Unclear jobs are not embedded or matched. Dashboard Jobs → **Unclear location** view with India OK / Drop; `POST /api/jobs/:id/scope`; `quarry jobs unclear`, `quarry jobs scope <id> india|drop`; MCP `list_jobs` view `unclear`.
- **Cleanup** `quarry jobs purge-non-india [--yes]` (run once on 2026-11-16): deleted 17,800 jobs outside India and 51 companies whose jobs were all abroad (and 17 seed CSV rows); kept companies from India lists or tagged India/GCC (TCS, Volkswagen Group, Gateway Software Solutions). Left 2,151 India jobs and 72 unclear.
- **Source fixes** found on the way: Greenhouse now reads `offices` after `location` (Cloudflare's "Hybrid" jobs were really "Remote India"); SuccessFactors classic feeds read labelled filters (SAP: Internal Posting Location, Country, Additional Locations; 37 hidden Bangalore jobs). Recorded fixtures added. A posting seen again now refreshes the job's locations.
- No new dependencies.

## [Unreleased] — Send pacing (deliverability)

- **`packages/core/src/pacing.ts`** — a pure, deterministic slot planner for scheduled sends. `planSendSlots` gives each mail in a batch its own time: inside a hard local-time window, a random gap from the one before, rounded up to a 5-minute grid (the Apps Script trigger's own interval, which adds 0–5 min of jitter for free). Ceilings on mails per rolling hour, per local day, and per recipient domain per day, plus a minimum gap between two mails to the same domain, and a warm-up ramp over the first sending days. A mail with no slot inside `maxDaysAhead` is refused, never crammed in. Timezone handling goes through `Intl` (`tzOffsetMinutes`, `localTimeToUtc`); no new dependency.
- **Config** `outreach.pacing` (user decision 2026-11-17): window 09:30–18:30 Asia/Kolkata, Mon–Fri, 30/day, 5/hour, 8–24 min gaps, 3 per company domain per day at least 45 min apart, warm-up `[15, 18, 21, 24, 27]`, 10 min lead, 7 days ahead. `enabled` defaults to **false** in the schema, like the other product caps, so the shipped behaviour is unchanged (`spacingMinutes`, no window); this machine's `config.yaml` turns it on.
- **Compose** takes `pace: true`: each recipient in a batch gets its own slot instead of one shared `sendAt` (`sendAt` then means "not before"). This is how several roles at one company go out without looking like a blast. `POST /api/compose/schedule-preview` returns the plan, read-only, to show before the user approves. A recipient with no slot is blocked with the reason.
- **Two bugs found on the way.** A scheduled compose batch skipped the `senderDailyLimit` check completely (`!input.sendAt` guard), so it could blow past the Gmail quota on its own; it is now checked against the 24 h around the scheduled time. And `runSendTick` (referral fan-out) had no sending window and no hourly ceiling — only a gap — so a sweep could send at 03:00 on a Sunday; it now parks itself until the window opens and respects `maxPerHour` / `maxPerDay`. When pacing is on it takes the gap from `pacing.gapMinutes`, so there is one source of truth instead of two.
- **Compose tab**: a **Spread over the sending window** tick (shown only when pacing is on) with the live window and ceilings written out, **Preview slots** (`schedule-preview`) listing the time each mail would get, grouped by day, and the reason for any that can't be placed. With it ticked the schedule time means *not before* and may be left empty, so **Schedule** no longer needs one. `/api/compose/context` now carries the pacing settings.
- **Jitter on constrained slots**: a slot the rules pushed lands exactly on the constraint boundary, so three roles at one company came out 45 minutes apart to the minute — a metronome, which is the pattern being avoided. Such slots now move a random few grid steps further where that stays legal; slots the rules didn't move already carry a random gap and are left alone.
- 13 tests in `pacing.test.ts` (seeded RNG): window and grid, gap band, lead time, weekend roll, the rolling-hour invariant, per-domain cap and spacing, existing sends counting against the ceilings, the warm-up ramp, refusing overflow, and that same-company gaps vary instead of sitting on the minimum.
- No new dependencies, no migration.

## [Unreleased] — Several Gmail accounts

- **Accounts in `.env`**: `user1` = `GMAIL_REFRESH_TOKEN` (unchanged), `userN` = `GMAIL_REFRESH_TOKEN_N` (any N, gaps fine), default sender `GMAIL_DEFAULT_ACCOUNT` (alias or address; falls back to user1, then the lowest connected slot). One OAuth client for all. `gmailAccountSlots()` reads them (`packages/shared`).
- **Core `GmailAccounts`** (`packages/core/src/gmail-accounts.ts`): `connectGmailAccounts` connects each slot; one that fails stays listed with its error (token scrubbed). `list / default / resolve / find / byAddress / forAddress / handles / reader`. `reader()` is one read handle over every connected account (non-default message ids prefixed `<slot>~`, thread ids untouched), used for reply/bounce tracking, job-alert emails and emailed verification codes. Code that needs "the" Gmail still gets the default handle.
- **Sending**: compose takes `from` (alias or address; unknown/disconnected → 400) on `POST /api/compose/send` and `/schedule-preview`; `sent_emails.from_address` is recorded when the mail is queued. Scheduled drafts are created in, and reconciled / cancelled / resent through, that account (a row with no sender = the default account; a row whose account is no longer connected is reported, never cancelled). Follow-ups go from the account that sent the thread's first mail; new outreach from the default.
- **Pacing per account**: `planSendSlots` takes `existingOtherSenders` (company-domain rules only) next to `existing`; `splitBySender` splits the books. Hourly / daily / gap ceilings and `senderDailyLimit` are per account; `perDomainPerDay`, `perDomainGapMinutes` and the per-person cooldown stay global. The immediate-send sender limit now counts this account's mail in `sent_emails` (was: all live sends).
- **API**: `GET /api/gmail/accounts`; `/api/compose/context` adds `gmail.accounts` (`alias, slot, address, connected, error, isDefault, sentToday, scheduledToday`); `GET /api/sent-emails?from=`; `POST /api/sent-emails/:id/resend` takes optional `{ from }`. `POST /api/compose/send` also accepts `pace` (the Compose tab sends it; the strict schema rejected it before). MCP: read-only `list_gmail_accounts`.
- **CLI**: `quarry gmail auth [userN|N|email]` (no argument: user1, or the next free slot; an email must match the Google account signed in; refuses an address connected in another slot), `quarry gmail list | status`, `quarry gmail default <account>`, `quarry gmail remove <account> [--force]` (refused while it has scheduled mail). `removeEnvVar` helper.
- **Apps Script**: unchanged code; install it in each account you schedule from (header comment + docs).
- No new dependencies, no migration (`sent_emails.from_address` already existed; existing rows keep working).

## [Unreleased] — Bounce backfill (standby pool)

- **Statuses and columns** (migration `0024_old_scrambler`, additive only): `sent_email_status` gains `bounced` and `standby`; `sent_emails` gains nullable `bounced_at`, `bounce_reason`, `replaced_by`, `replaces`, `standby_for_domain`, `standby_rank` and an index on `bounced_at`. Existing rows are unchanged.
- **Standby pool**: `POST /api/compose/send` with `standby: true` (optional `standbyForDomain`, `standbyRank`) creates the same approved `compose` review item as a Send, but parks the mail as `standby`: no slot, no draft, not counted by pacing or sender limits, never picked up by the send tick (`approvedDueItems` skips standby rows). Same blocking checks as a send, plus "already in the pool"; `sendAt` / `pace` are refused. Cancel (`POST /api/sent-emails/:id/cancel`) removes it and withdraws the approval.
- **Bounce detection for compose mails** (`detectComposeBounces`, sweeper step `bounces` right after `scheduled`, `POST /api/sent-emails/detect-bounces`): compose mails sent in the last 14 days are checked in the account that sent them — the mail's own Gmail thread (last 3 days, `GmailHandle.threadMessages`), then a cursor-bounded `from:mailer-daemon` / `from:postmaster` search matched by thread, by `X-Failed-Recipients` naming exactly one mail, or by the quoted Message-ID. Ambiguous hits and delay notices are never marked. A bounce sets `bounced`, `bounced_at`, `bounce_reason`, appends `compose.bounced`, and marks the contact / thread bounced like the outreach tracker.
- **Classifier shared**: `classifyGmailMessage` / `bounceInfo` moved to `@quarry/plugin-sdk` (`bounce.ts`); `tracker-gmail`'s `classify` re-exports it.
- **Backfill** (`outreach.backfill.enabled`, off by default; `maxPerDay` 10 per account): each bounce from the last 3 days without a replacement promotes one standby mail — the one for the bounced recipient's domain first, then by rank and age, limited to mails pinned to that account or to none. The blocking checks run again (plus: mailed since it joined, attachments still on disk); a mail that fails stays in the pool with a `compose.standby_skipped` event. The slot comes from `planSendSlots` for the bounced mail's account (the bounced mail no longer counts, so the same day when the window allows), then the normal compose send path saves the Gmail draft. `replaced_by` / `replaces` link the two; event `compose.backfilled`. Empty pool: `compose.backfill_empty` once per bounce and one `attention` item a day. Dry run only logs.
- **CLI**: `quarry standby list | add <built.json> [--for-domain] [--rank] [--attach <uploadId>] [--from] [--purpose] [--yes] | remove <id>`, `quarry bounces [--detect] [--live]`. **MCP**: read-only `list_standby`. **Web**: Sent tab shows Bounced (red, with reason and "Replaced by → …") and a separate Standby pool filter; Compose has **Add to standby** next to Schedule.
- Tests: `bounce.test.ts` (DSN classification), `backfill.db.test.ts` (14 DB tests with fake Gmail).
- No new dependencies.

## [Unreleased] — Onboarding

- **Onboarding** (`packages/resume-builder/src/onboarding/`): resumes (`.pdf` `.tex` `.txt` `.md`), GitHub repo/profile links and an "about" text become a staged `resume/` (`data/onboarding/<id>/`) via one `tailor` LLM call; every number must appear in the source its feature cites, names, contact details, skills and URLs must appear in the sources, and what fails is returned in `dropped`. `apply` backs up an existing `resume/` to `data/backups/resume-<timestamp>/` and writes the selected entries. Triggers: `POST /api/onboarding/start|:id/apply`, `GET /api/onboarding/status`; web Set up page (checkboxes, Apply, "Do it in chat") and Home banner; `quarry onboard [apply <id>]`; MCP `onboarding_start|apply|status` + chat rule. See `docs/onboarding.md`.
- `GET /api/resume/content` (templates, variants, entries with plain-text bullets; 404 `no_resume`); `POST /api/resume/render` sends `x-resume-fill` (0-1, from the same compile).
- `POST /api/outreach-import/:id/commit` returns `companies: [{name, id}]`; the web import page no longer looks company ids up through `/api/contacts`.
- Built resumes are named `<First>_<Last>_<Company>` from the heading's name (`Resume_<Company>` without one) instead of a fixed owner name.
- Dependency: `pdf-parse` ^1.1.4 added to `packages/resume-builder` (already used by `packages/core`); the lockfile also gains the missing `packages/resume-builder` importer entry.
