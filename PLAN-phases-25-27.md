# Quarry: Phases 25–27 — India only, the company universe, on-demand enrichment

Quarry is a personal tool for one user, scoped to **jobs in India only**. Remote roles that can be held from India
for employers abroad are a later, separate feature. Same working rules as before: one phase at a time, stop at the end
of each phase for review.

## Decisions taken with the user (2026-11-16)

- India only. Jobs outside India are not stored.
- Existing non-India jobs are **deleted**, with no backup (cascades to their match results, drafts and resume variants).
- Companies whose jobs were all outside India are **deleted** by an automatic rule, with no confirmation list
  (preview on 2026-11-16: 60 companies, none with contacts, sent mail or review items).
- Postings whose location is only "Remote" (no country) are **held for the user's review** and not matched until
  the user decides.
- Company list: every company in India that employs software engineers, any industry (tech employers only,
  IT services firms included). Built from any source that can be found: government registries and startup lists, curated
  lists, spreadsheets shared on Reddit/GitHub, and so on. Listed whether or not they are hiring.
- No web searching while building the list. Collect as much metadata and as many filters as possible, so the user and an
  LLM can query the list.
- Website, careers page and contacts are fetched **on demand only**: a button per company, results saved permanently.
- Contacts: public search results only, giving name, headline and LinkedIn profile URL for HR and engineers, 20+ per
  company. Never logs into LinkedIn. The user finds emails themselves with SignalHire.

## Phase 25 — India-only filter

### Scope
- `packages/shared/src/india-location.ts`: India place dictionary (states, union territories, cities with their
  variants: Bengaluru/Bangalore, Gurugram/Gurgaon, NCR, …) and `classifyLocationScope(locations, remotePolicy)` →
  `india | outside | unclear`:
  - any location in India (including "Remote - India", "India (Remote)") → `india`
  - only "Remote"/"Anywhere" with no country → `unclear`
  - no location at all → `outside`
  - anything else (a place that isn't in India) → `outside`
- Ingest: `source-runner` and `alert-runner` classify before `recordPosting`. `outside` postings are skipped and
  counted on the plugin run. Their raw postings are not stored. A manual `add_job` is always stored, whatever the
  location (the user's explicit choice); an outside-India manual job is stored as `india` scope so it flows normally.
- `jobs.location_scope` (`india | unclear`). Unclear jobs are not embedded, matched, or picked up by autopilot or the
  sweeper.
- Review of unclear jobs: Jobs tab filter "Unclear location" with **India OK** / **Drop**; CLI `quarry jobs unclear`,
  `quarry jobs scope <id> india|drop`. Dropping deletes the job and remembers its fingerprint so it never comes back.
- One-time cleanup, `quarry jobs purge-non-india [--yes]`: delete `outside` jobs, then delete companies whose jobs were
  all outside India, and remove those rows from `data/companies.seed.csv`. Dry run (counts only) without `--yes`.
  This company rule runs **once**. Afterwards, fetches just skip non-India jobs and keep the company.
- Added during the phase (user decisions, 2026-11-16):
  - Placeless non-remote words ("Hybrid", "In-Office", "Multiple Locations", "Distributed") count as outside India.
  - Companies from an India list (GCC journal, Internshala, Hirect) or tagged India/GCC are never deleted, only their
    jobs abroad.
  - Before the cleanup, fix the sources that lost locations: Greenhouse `offices` (Cloudflare's real cities) and
    SuccessFactors labelled filters (SAP), then re-fetch those boards.

### Done when
- Fetching every board stores no job located outside India. Remote-only jobs land in the unclear bucket. The cleanup leaves
  zero `outside` jobs and removes the non-India companies. Tests cover the classifier against real location strings
  taken from the current DB.

## Phase 26 — The company universe

### Scope
- Research and inspect every usable source first (fixtures saved). Candidates: MCA company master data
  (data.gov.in, plus the list of foreign companies with an Indian place of business), DPIIT-recognised startups
  (Startup India), SEZ/STPI unit lists, NASSCOM GCC/member lists, YC India, unicorn and funded-startup lists,
  community spreadsheets (Reddit, GitHub lists of Indian product companies), plus companies already in Quarry and in
  the user's LinkedIn connections. Each source is an importer with its provenance kept.
- A model for raw legal entities vs brand-level companies (one brand ↔ one or more legal entities), with entity
  resolution by name.
- Metadata and filters per company: segment (GCC, MNC product/R&D, Indian big tech, funded startup,
  early startup, IT services, …), industry, size signals, incorporation year, funding stage, HQ country, India
  cities/states, source list memberships, and the user's priority tag.
- Filtering and querying: dashboard Companies tab with filters, CLI, and an MCP tool so an LLM can query the list
  with the same filters.

- Added during the phase (user decisions, 2026-11-16): all ~190k GLEIF companies + LLPs are stored, with a
  `tech` filter (likely / possible / unknown) doing the narrowing; entities group by leading brand word or a
  parent that confirms it; VC portfolio and GCC pages are read with the configured LLM (Claude Code); MCA
  data.gov.in skipped for now (needs an API key). robots.txt is honoured for every source (so no Wikidata).

### Done when
- The list holds every tech-employing company that the sources yield, each with provenance and filterable metadata, and can be
  queried from the dashboard, CLI and MCP.

## Phase 27 — On-demand company enrichment

### Scope
- Per-company **Fetch details** button (dashboard, CLI, MCP): website, careers page URL, ATS detection (adds a job
  source when supported), and 20+ public LinkedIn profile URLs (HR/recruiters + engineers) with name and headline,
  saved as contacts. Results saved permanently, and re-fetched only when asked.
- The search provider is chosen with the user at the start of this phase.

### Done when
- Pressing the button for a company yields its website, careers page and 20+ profile URLs, saved and shown on the
  company page.

## Later (not planned yet)
- Tasks assistant: short-lived task threads with in-thread approval cards.
- ATS sources common in India (Darwinbox, Keka, Zoho Recruit, iCIMS, Oracle Recruiting Cloud, …) and more
  job-board alert emails (Naukri, Instahyre, Cutshort, Wellfound, …).
- People graph (warm-path score) and hiring signals for cold outreach.
- Remote roles held from India for employers abroad.
