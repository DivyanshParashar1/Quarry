# Next Quarry update: notes for the LinkedIn post

Working notes, started 2026-12-06. Fill in as each item lands.

## 1. New resume builder
- Uses the resume-pile method inside Quarry: a different resume for every company, mostly by changing the projects
  section, with bullets rewritten only when needed.
- The LLM makes the decisions (one spec per company, citing feature ids); code does the assembly, honesty checks
  and one-page fit; a final LLM reviewer rejects any negativity or unbacked claim and the resume is regenerated.
  Measured: ~140k tokens in / ~35k out per cycle through the Claude Code CLI; Harmony took 2 cycles.
- Hard requirements always enforced by code, not by prompt: exactly one full page at normal font size, no banned
  projects, no claims beyond the honesty notes.
- Always 3 or 4 projects; the LLM decides whether a fourth is worth it (enforced in lint, 2026-12-06).
- Template choice in the UI: Jake's resume (the current template) or an LLM-decided template. To be defined.
- Status (2026-12-07): v2 built, reviewed and pushed on branch `next-update`: `resume/` folder of .tex sections +
  feature notes, importer from resume-pile, final reviewer loop, live render endpoint.

## 2. New UI
- Completely different UI: very simple, very intuitive.
- Resume page = a live resume generator. Right: the rendered PDF, re-rendered on every change (one preview file,
  overwritten). Left: pick everything: template, which sections (summary on/off, etc.), which experience entries,
  and any number of projects (e.g. 3 of 12); ticking a project makes it appear on the right.
- Backend behind it: a `resume/` folder in Quarry laid out like resume-pile: templates, and every section/entry as
  its own .tex, plus per-entry feature notes the LLM drafts from. Built resumes are .tex + .pdf per company.
- Old resume data removed 2026-12-06: 231 generated resumes, the fact bank, the old block profile (backup in
  `data/backups/2026-12-06-resume-purge/`). The fact bank feature itself goes in the "fewer features" cleanup.
- Status (2026-12-07): built and pushed on `next-update`: new design system and logo, Jobs, Sources,
  Applications, Auto-apply, Outreach review, Import, Resume studio, Sent, Settings, Onboarding, Assistant drawer.
  Not yet run against the real server.

## 3. Everything working again
- Fix broken flows; make the automated mode actually run end to end.
- Status: not started (to be discussed).

## 4. Fewer features
- Remove features that are not useful.
- Status: not started (to be discussed).

## 5. Flagship: cold emailing from Quarry's UI
- The user brings the list (any Excel file, any column names/order). Quarry maps the columns to its own fields and
  ingests every row.
- The user selects companies; Quarry drafts in the background for each one: tailored resume + email, through the
  review gate.
- Human in the loop (production): nothing is scheduled until a person approves the draft. Approved drafts go into
  Quarry's own paced scheduler.
- The review screen shows the resume PDF inline (side panel), never a new tab or a download.
- Out of scope for this update (next one): finding companies and finding email addresses inside Quarry.

Decisions (2026-12-06):
- Import: the Excel file opens as a preview in a sidebar. The user maps columns to Quarry's fields with a
  dropdown form or by clicking a column in the sheet. No LLM-written import scripts.
- Fields: company name + contact email are required. Optional: contact name, role, website, and "notes", which
  can take several columns.
- Several contacts per company: one email to each. One resume per company; the UI shows which resume went to
  which company and contact.
- Research: the company's website plus Claude's web search.
- Two draft types per contact:
  1. Simple cold email: who I am and what I've built.
  2. Researched email: what the company does, which of my projects or experience connects to it, and a real
     problem, bug or well-known feature of theirs my work speaks to. Shows homework, not "I love what you're
     building" (inspired by a founder's note asking applicants to use the product and say what's broken).
- Approval: strictly one click per draft. The user can edit anything directly or through the chatbot (one
  draft or several selected). Reject with a note; every rejected draft is rewritten from its note.
- Sending account: primary and secondary accounts in Settings. One account per drafting session for all its
  companies; the next session can pick another.
- Already contacted: skipped automatically. An "Already contacted" filter lets the user pick them on purpose
  (e.g. a follow-up reply). A contact is always emailed from the account that first emailed them.
- Status (2026-12-07): Excel import + column mapping + sessions built and pushed; drafting not built yet.

## 6. One-time onboarding (so anyone can clone and use Quarry)
- Quarry is on-prem: anyone can clone it from GitHub. A chat-style onboarding agent asks about the user and
  their projects, and takes whatever they have (GitHub links, one or more resumes), then sets Quarry up for them:
  their projects, experience, honesty rules and resume template.
- The resume builder then reads that user's own content instead of a hard-coded resume-pile folder.
- Status (2026-12-07): built and pushed: Settings button, Home banner, `quarry onboard`, Assistant tools; staged
  review then apply with backup. Not yet run with a real LLM.
