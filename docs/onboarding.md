# Onboarding

Onboarding turns a new user's own material into their `resume/` folder (the content the one-page
resume builder reads; see `resume.example/` for the shape). Quarry is cloned from GitHub, so nothing
about you is in the repo: you give it your resumes, GitHub links and a few lines about yourself.

## What goes in

- **about**: free text — name, target roles, cities. Your name must appear here or in a resume; it is
  never guessed.
- **links**: a GitHub repo URL (metadata + README), or a GitHub profile URL (that user's public,
  non-fork repos, the 8 pushed most recently). Any other URL is only recorded.
- **files**: resumes as `.pdf` (its text layer), `.tex`, `.txt` or `.md`. Other types are refused with a
  message naming the supported ones. Scanned PDFs without text are refused too.

`GITHUB_TOKEN` in `.env` is optional; it only raises GitHub's rate limit (60 requests/hour without it,
roughly 10 per profile link).

## What comes out

One LLM call (task `tailor`) reads all sources and drafts the heading (name, email, phone, links),
education, summary, skills, experience and projects. Each experience and project entry gets a jake-format
`<key>.tex` (the same macros as `resume.example/`) and a `<key>.notes.yaml` whose features each carry a
`source` (the file name or repo URL). The result is **staged**, not applied:

```
data/onboarding/<id>/resume/{templates,sections}/...
data/onboarding/<id>/result.json   # { id, projects, experience, skills, dropped, links }
```

## Never invented

The draft is only a reading of your sources; code checks it afterwards (`onboarding/verify.ts`):

- every number in a feature must appear in the source the feature cites (the same check the importer uses);
- names, emails, phone numbers, links, skills, keywords and project URLs must appear in the sources' text;
- an entry whose name is not in the sources, or whose dates contain a number they lack, is dropped;
- a feature citing a source that was not given is dropped; an entry left with no feature is dropped;
- a summary with an unsupported number is dropped.

Everything left out is returned in `dropped`, one line each, so you can see what was refused and why.
If your name is not found, onboarding stops instead of guessing.

## Apply, backup

`apply` writes the staged template, fixed sections (summary, skills, education) and the **selected**
projects and experience entries (all by default) into `resume/`:

1. An existing `resume/` is copied first to `data/backups/resume-<timestamp>/` (its generated `builds/`
   folder is skipped).
2. Staged files are written over the same names; entries already in `resume/` under other keys stay.
3. `rules.yaml` is kept if there is one; a new `resume/` starts with empty rules (no banned projects, no
   required summary ending). Edit it, and each `notes.yaml` (`honesty`, `bannedPhrases`, `status`), by hand.

## The four ways to run it

| Where | How |
| --- | --- |
| Web | Settings → Run onboarding (`#/onboarding`), or the "Set up your resume to start" banner on Home while `resume/` does not load. Tick the entries, then "Apply to my resume". "Do it in chat" opens the Assistant with "Start onboarding". |
| CLI | `pnpm quarry onboard --resume cv.pdf --github https://github.com/you --about "Name, roles, cities"` prints what it found and the staging id; add `--apply`, or run `quarry onboard apply <id> [--projects a,b] [--experience a,b]`. |
| HTTP | `POST /api/onboarding/start` (multipart `about`, `links[]`, `files[]`) → `{id, projects, experience, skills, dropped, links}`; `POST /api/onboarding/:id/apply` `{projects?, experience?}`; `GET /api/onboarding/status` → `{resumeReady}`. 503 without an LLM; 400 with a message for unusable input; 404 for an unknown id. |
| Chat / MCP | Tools `onboarding_start` (about, links, local file paths), `onboarding_apply`, `onboarding_status`. Say "start onboarding"; the assistant asks for your files and links, shows what was found, and applies only the entries you keep. |

After applying, open Resume (`#/resume`) to pick sections and entries; `GET /api/resume/content` lists
what can go on a resume.
