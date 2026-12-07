# Resume builder comparison: resume-pile (agent) vs new Quarry builder

Run 2026-12-06 on three real JDs from `resume-pile/resumes/*/jd.txt`: Harmony (ML eng intern, healthcare agents),
LSEG (AI/ML intern), Ensemble (AI innovation intern, healthcare RCM). Old = the PDF already in resume-pile (built by
an agent from a brief). New = `quarry resume-build --company "<jd.txt>"` (one Sonnet call for the spec, code for the rest).
All six PDFs are exactly one page and full.

## Verdict
**The old resume-pile resumes are still better and more appealing.** The new builder wins on consistency, honesty and
cost, and its project choice is about as good. It loses on how the page reads. Most of the gap comes from its *source
content*, not its code, and can be fixed.

## Where old wins
1. **Stronger experience bullets.** Old Screenify: "Primary engineer on a live platform reaching 40,000+ screens…
   290 automated tests", "orchestrator over 7 specialist agents". New Screenify uses `experience/screenify.tex`,
   which has none of that. "40,000+" appears in 203 files under `resumes/` and in **none** of the source files
   (`experience/`, `projects/`, the kit). The source files are stale; each agent was pulling better wording from
   recent resumes.
2. **Tight, tailored bullets.** Old bullets are mostly 1–2 lines, rewritten per company, with key numbers in bold.
   New copies source bullets verbatim, many 3 lines, so the page reads as a wall of text and fits less.
   The LLM almost never uses rewrites, because the prompt says "only when a bullet must change".
3. **Better summaries.** Old: concrete and personal ("ships LLM systems rather than demos", "an agent loop that
   refuses to answer past what its tools returned"), plus logistics ("open to relocating to Hyderabad", "onsite in
   Bengaluru for Jan–June 2027"). New: generic ("Proven ability to scope experiments… communicate results"). The
   fixed ending sentence also costs a line.
4. **Richer skills.** Old uses 5–6 lines grouped around the JD's own words (Evaluation, Retrieval & Extraction).
   New is fixed at 4 lines and sometimes lists unbacked items ("Anthropic SDK", "Hugging Face Transformers" only
   raised warnings).

## Where new wins
1. **Honesty is enforced.** The old resumes drift: Quarry's test count appears as 95, 97, 100 and 110 Vitest files
   across resumes. New can only use numbers that exist in the sources.
2. **Consistency.** Same template, same structure, page fill measured instead of eyeballed.
3. **Cost and speed.** About 1 minute and one LLM call per resume, instead of a long agent loop.
4. **Project choice is comparable, sometimes better.** For Harmony (voice + documents), new picked Drishti (STT/TTS,
   ~1.5 s latency), which the old resume missed. Elsewhere the picks were close to the old ones.

## Fixes that should make new beat old (in order of impact)
1. **Refresh the source content.** Pull the best current bullets (Screenify 40,000+ screens / 290 tests / 7 agents,
   the shorter project wordings) out of recent approved resumes into `experience/*.tex` and `projects/*.tex`, and
   fix the test-count drift to one true number. Needs the user's review: these become the only facts the builder
   can use. Onboarding (item 6) should own this later.
2. **Compress, don't copy.** Let the LLM rewrite each selected bullet to at most ~2 lines, using the JD's words.
   Lint still blocks new numbers and banned phrases. Allow `**bold**` in rewrites (rendered as `\textbf`) for key
   numbers.
3. **Better summary rules.** Ask for concrete claims taken from the selected bullets, allow one logistics clause
   (location, availability), and make the fixed ending optional.
4. **Skills: 4–6 lines**, grouped by the JD's vocabulary; make unbacked skills an error instead of a warning.

## Bugs found and fixed during this run
- A "≤" written by the LLM crashed LaTeX: Unicode math symbols are now converted, and lint rejects other
  characters pdfLaTeX can't print.
- The summary was rejected for "deployed" because Ripple bans it, although Screenify's own bullet says "Deployed":
  a banned phrase is now allowed in the summary when a selected source bullet uses it.
- The LLM put project titles where keys belong: the prompt now shows `key:` explicitly, and the lint error lists
  the valid keys so the repair call can fix it.
