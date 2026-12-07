#!/usr/bin/env tsx
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createLogger, findUp, loadAppConfig, loadEnv, type AppConfig, type Env } from '@quarry/shared';
import {
  countJobs,
  createDb,
  decideJobScope,
  listJobs,
  deleteBankAnswer,
  listAnswerBank,
  listBenchmarkJobs,
  listLibraryResumes,
  listCompaniesForAtsCheck,
  getActiveProfile,
  listRankedJobs,
  listSourceTargets,
  llmUsageSummary,
  matchStats,
  resolveIdPrefix,
  type AtsType,
} from '@quarry/db';
import {
  checkLatex,
  COMPANY_LISTS,
  createPageFetcher,
  discoverAndSave,
  discoverAts,
  DomainRateLimiter,
  normalizeDomain,
  runAtsRecheck,
  runDiscoverCompanies,
  runNightlyDiscovery,
  type DiscoverAtsResult,
  embedPending,
  enqueueSourceFetches,
  loadProfile,
  QUEUES,
  registerSourceWorker,
  ALERT_SOURCE_ID,
  runAlertSource,
  runAutopilot,
  runDeadlines,
  runSequencer,
  runMatch,
  autoPickBenchmarks,
  categoryAverages,
  ensureCategories,
  generateLibrary,
  runBenchmarks,
  selectResumeForJob,
  SOURCE_PLUGIN_FOR_ATS,
  startBoss,
  enqueueDrafting,
  waitForJobs,
  type SourceRunSummary,
  purgeNonIndia,
  removeCompaniesFromCsv,
} from '@quarry/core';
import { checkAntigravityCli, checkClaudeCli, checkCodexCli } from '@quarry/llm';
import { importCompanies, parseCompaniesCsv } from './companies.js';
import { fmtDate, table } from './format.js';
import { createRegistry } from '@quarry/plugins';
import { createEmbedder, createGmailReader, createLLM, outreachDeps, tailorDeps } from './runtime.js';
import { CmdError, contactsCommand, outreachCommand, reviewCommand } from './outreach-cmds.js';
import { onboardCommand } from './onboard-cmd.js';
import { outreachImportCommand } from './outreach-import-cmd.js';
import { outreachSessionCommand } from './outreach-session-cmd.js';
import { GMAIL_SUBCOMMANDS, gmailCommand } from './gmail-cmds.js';
import { resumeBuildCommand, resumeContentCommand } from './resume-build-cmd.js';
import { bouncesCommand, standbyCommand } from './standby-cmds.js';
import { UNIVERSE_HELP, universeCommand } from './universe-cmds.js';
import { applyCommand, sweepCommand, linkedinCommand, orchestratorCommand, pipelineCommand, referralsCommand, sequencerDeps } from './referral-cmds.js';

const HELP = `quarry — Quarry CLI

Usage:
  quarry companies import <file.csv> [--skip-invalid]
      CSV header: name,ats_type,board_token[,domain,tags,location,notes]
      tags are ';'-separated. Re-importing is idempotent.
  quarry companies list
  quarry fetch [--plugin <id>] [--company <name>] [--concurrency <n>] [--no-alerts] [--verbose]
      Fetch every active board (or a subset) through the job queue. When Gmail is
      connected, job-alert emails (LinkedIn, Naukri, Wellfound, YC, Instahyre,
      Internshala, Unstop) are read too, unless --no-alerts or --plugin/--company narrow it.
  quarry gmail alerts [--since <ISO date>] [--dump <messageId>]
      Read job-alert emails only. --dump prints one message's HTML (to build a fixture).
  quarry gmail subscribe-template
      Print the job-alert searches to set up on each portal (from preferences.yaml).
  quarry discover_ats <domain|company name> [--name <company>] [--save] [--no-probe]
      Detect a company's ATS from its careers pages (robots.txt respected), falling
      back to ATS API probes by name. --save writes the company + detected boards.
  quarry discover_ats --missing [--limit <n>]
      Run detection for companies that have no board yet (e.g. seeded with a domain only).
  quarry discover_companies --list <yc|gcc-journal|wellfound|internshala|hirect> [--max-new <n>] [--dry-run] [--concurrency <n>]
      Crawl a public company list, detect each new company's ATS, save company + boards.
  quarry discover_companies --all
      Every enabled list (what the server's nightly discovery runs).
  quarry discover_ats --recheck [--limit <n>]
      Re-detect ATSs for companies not checked in discovery.recheckDays; adds new boards and
      marks a board stale when the company moved to another ATS and the old board stopped working.
  quarry jobs list [--company <name>] [--q <title text>] [--limit <n>] [--all]
      Sorted by match score once \`quarry match\` has run. --all includes closed jobs.
  quarry jobs unclear [--limit <n>]
      Jobs whose only location is "Remote"/"Anywhere" with no country. Not matched until you decide.
  quarry jobs scope <jobId> india|drop
      india: keep it (it is then matched like any India job). drop: delete it; it never comes back.
  quarry jobs purge-non-india [--yes]
      One-time cleanup: delete jobs outside India, move remote-only ones to unclear, delete companies whose jobs
      were all outside India (and their rows in data/companies.seed.csv). Without --yes: counts only.
  quarry profile load [--dir <profile dir>]
      Validate profile/facts.yaml + preferences.yaml and make them the active profile.
  quarry profile show
  quarry embed
      Embed new/changed jobs, facts, and the profile (local model; downloads once).
  quarry match [--rescore] [--limit <n>] [--no-embed]
      Score open jobs against the active profile: hard filters, similarity
      prefilter, then the LLM rubric. Already-scored jobs are skipped unless --rescore.
  quarry tailor <jobId> [--force]
      Pick the best resume from the library for this job (ATS + similarity vs the JD),
      then rewrite only its Technical Skills for the job, kept if the ATS score holds.
      An earlier decision is reused unless --force. Empty library → full per-job tailor.
      Requires \`latexmk\` (TeX Live) on PATH.
  quarry resume-build --spec <file.json> [--out <dir>]
  quarry resume-build --company "<what it builds, optional JD>" [--out <dir>]
      One tailored one-page resume from Quarry's own resume/ folder: the LLM drafts bullets from each entry's
      feature notes (--company), code lints, assembles and fits one full page, then an LLM reviewer must approve
      it (otherwise the whole cycle repeats, up to 3 times). Output defaults to resume/builds/<slug>/.
      Requires \`latexmk\`.
  quarry resume-content import --from <resume-pile dir> [--out <dir>] [--rules <file>] [--force]
      Copy resume-pile into Quarry's resume/ folder (templates, section .tex files, per-entry feature notes
      drafted by the LLM, rules.yaml). Never overwrites an existing folder without --force.
  quarry onboard [--resume <file>]... [--github <url>]... [--about <text>] [--apply]
  quarry onboard apply <id> [--projects a,b] [--experience a,b]
      Turn your resumes (.pdf .tex .txt .md), GitHub repo/profile links and a few lines about you into your
      resume/ folder. The LLM drafts the heading, education, jobs and projects (one .tex and one feature
      notes file each); every number must appear in the source it cites, anything it cannot back is left
      out and listed. Output is staged in data/onboarding/<id>/; nothing touches resume/ until --apply or
      \`onboard apply <id>\`, which first copies an existing resume/ to data/backups/resume-<timestamp>/.
      GITHUB_TOKEN (optional) raises GitHub's rate limit. See docs/onboarding.md.
  quarry resumes generate [--retire] | list [--all] | bench [--pick]
      Resume library (Phase 16): render every project combo (resumes.projectsPerResume)
      + profile/resume/base/*.yaml once; --retire = scrap & regenerate. list = library
      with benchmark averages; bench = ATS-score the library against the benchmark JDs
      (--pick re-picks each category's auto JDs first).
  quarry autopilot [--limit <n>] [--live]
      autopilot.strategy = referrals (default, Phase 12): one sequencer tick —
      admit top matches that pass the match + tailor gates, fan out referral asks
      (confident ones auto-approved), wait for a reply / referralWaitDays / a near
      deadline, then queue the application; expire closed jobs.
      strategy = single_email: the Phase 4.5 one-email-per-job loop.
  quarry pipeline list [--state s1,s2] [--company <name>] | show <jobId>
      Every job the sequencer took on, its state, asks and application; show = timeline.
  quarry pipeline advance <jobId> [--live] | expire <jobId> --reason <text>
      Manual override: push a job one step (ready_to_apply → applied = applied by hand), or give up on it.
  quarry deadlines [--job <id>] [--limit <n>] [--rescore]
      Estimate application close dates (LLM + web search, cited) for well-matched
      open jobs; re-runs estimates older than deadlines.staleDays; closes jobs whose
      confident deadline has passed.
  quarry llm check
      Show the provider/model per task and check the provider is reachable (no model call).

Outreach (nothing is sent without an approved review item; dry run unless --live or MODE=live):
  quarry gmail auth [user2|email]    Connect a Gmail account (OAuth, local). No argument: user1, or the next
                                     free slot (another account). userN / an email re-authorises that account.
  quarry gmail list | status         The connected accounts (* = default sending account); tokens never shown.
  quarry gmail default <user2|email> Set the default sending account (GMAIL_DEFAULT_ACCOUNT).
  quarry gmail remove <user2|email> [--force]
                                     Delete that account's token from .env (refused while it has scheduled mail).
  quarry contacts add --company <name> --name <full name> [--role] [--email] [--linkedin] [--domain]
  quarry contacts import <file.xlsx|file.csv> [--yes]
      Any contact sheet, or LinkedIn's Connections.csv export (Settings → Data privacy →
      Get a copy of your data): EDA report + column mapping first; --yes writes it.
      Imported people are asked first; LinkedIn connections get a direct message.
  quarry contacts list [--company <name>]
  quarry contacts enrich [--company <name>]    Infer emails from the company pattern (MX-checked).
  quarry outreach draft --contact <id> [--job <id>] [--force]
      LLM-draft an email into the review queue.
  quarry review list [--all] | show <id> | edit <id> [--subject] [--to] [--body-file <path>]
  quarry review approve <id> [--override-company-cap] | reject <id> [--reason <text>]
  quarry outreach import <file.xlsx|file.csv> --map companyName=<col>,contactEmail=<col>[,contactName=<col>,role=<col>,website=<col>,notes=<col>+<col>] [--sheet <name>] [--dry-run]
      Import your own outreach list (any columns): per-row status incl. already contacted; see docs/outreach-import.md.
  quarry outreach-session draft <id> | show <id>
      Queue the drafting job of an outreach session (research, one resume and two drafts per contact; the server's
      worker runs it) / show each company's progress; see docs/outreach-drafting.md.
  quarry outreach send [--live] [--watch]
      Send approved emails (one per run; --watch keeps going, respecting caps and spacing).
  quarry outreach followups           Draft due follow-ups for review.
  quarry outreach track               Check Gmail for replies and bounces.
  quarry outreach threads
  quarry standby list | remove <id>
  quarry standby add <built.json> [--for-domain <d>] [--rank <n>] [--attach <uploadId>] [--from <account>] [--purpose apply] [--yes]
      Bounce backfill: pre-approved compose mails ([{to, company, role, subject, body}]) parked without a slot.
      When a compose mail bounces, one is scheduled from the same account under the same pacing
      (outreach.backfill.enabled). --for-domain: preferred when that domain's mail bounces.
  quarry bounces [--detect] [--live]
      Bounced compose mails and what replaced them; --detect checks Gmail now (and backfills).

Applications (Greenhouse, Lever, Ashby, SmartRecruiters, Workday, SuccessFactors, Taleo):
  quarry apply draft <jobId> [--no-preview]
      Map the form's questions from preferences.yaml \`application\` + the tailored
      resume; opens the form once to screenshot it filled (never submits).
  quarry apply send [--live] [--watch]
      Submit approved applications (dry run fills + screenshots only).

Referrals (Phase 8; no global send cap — a person is asked at most once per cooldown, a job at most N times):
  quarry referrals fanout <jobId> [--count <n>] [--live]
      Draft N referral asks to distinct people at the company (email, or LinkedIn
      when there's no usable address). With --live + LINKEDIN_ENABLED=true, finds
      more engineers on LinkedIn first when the company has too few contacts.
  quarry referrals show <jobId>        Batch status: each ask, its channel, send/reply state.
  quarry referrals approve <jobId>     Approve every pending ask in the job's batch.
  quarry linkedin drafts [--job <id>]  LinkedIn messages/notes to send BY HAND (copy, attach the PDF).
  quarry linkedin sent <id> | accepted <id> | replied <id>
      Record that you sent one (cooldown + batch updated) / that they accepted your connection
      note (drafts the full message with the resume) / that they answered.
  quarry answers [list] | delete <id>
      Application answers you approved (reused first for similar questions; edit them on the
      dashboard's Profile → answers tab).
  quarry orchestrator run              One orchestrator pass now: health checks → incidents → expert plan →
                                   ops actions (no code changes from the CLI). The server runs it every 15 min.
  quarry incidents [--all]             Open incidents (with --all: resolved ones too); see the dashboard's Health tab.
  quarry sweep [--live]
      One sweeper pass now (the server runs it on start and hourly): alerts, reply tracking,
      deadline expiry; with autopilot.enabled also match, resume, fan-out, the single 24 h
      follow-up (email auto-approved by confidence; LinkedIn drafted for you).
  Automated LinkedIn (off by default; LINKEDIN_ENABLED=true + --live; fan-out never uses it):
  quarry linkedin login | status | resume
      Save the dedicated account's session (headed browser, encrypted at rest) /
      show health / clear a pause after fixing a checkpoint.
  quarry linkedin employees --company <name> [--limit <n>] [--live]
  quarry linkedin send [--live] [--watch]
      Send approved LinkedIn referral asks: one per run (random 45–120 s gaps with
      --watch), at most linkedin.dailyConnectionCap per day. Any checkpoint pauses.
  quarry linkedin track [--live]      Accepted connections and replies → batch replied.
Ids can be shortened to their first 8 characters.
`;

/** Load the nearest .env above cwd into process.env (existing vars win). */
function loadDotEnv(): void {
  for (let dir = process.cwd(); ; dir = dirname(dir)) {
    const f = join(dir, '.env');
    if (existsSync(f)) {
      process.loadEnvFile(f);
      return;
    }
    if (dirname(dir) === dir) return;
  }
}

/** Queue a drafting job on pg-boss without starting a worker; the server's worker picks it up. */
async function enqueueSessionDrafting(databaseUrl: string, sessionId: string): Promise<void> {
  const boss = await startBoss(databaseUrl);
  try {
    await enqueueDrafting(boss, sessionId);
  } finally {
    await boss.stop({ graceful: true, timeout: 10_000 });
  }
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      plugin: { type: 'string' },
      company: { type: 'string' },
      spec: { type: 'string' },
      out: { type: 'string' },
      rules: { type: 'string' },
      resume: { type: 'string', multiple: true },
      github: { type: 'string', multiple: true },
      about: { type: 'string' },
      apply: { type: 'boolean' },
      projects: { type: 'string' },
      experience: { type: 'string' },
      concurrency: { type: 'string' },
      q: { type: 'string' },
      limit: { type: 'string' },
      all: { type: 'boolean' },
      'skip-invalid': { type: 'boolean' },
      dir: { type: 'string' },
      rescore: { type: 'boolean' },
      'no-embed': { type: 'boolean' },
      name: { type: 'string' },
      role: { type: 'string' },
      email: { type: 'string' },
      linkedin: { type: 'string' },
      domain: { type: 'string' },
      contact: { type: 'string' },
      job: { type: 'string' },
      subject: { type: 'string' },
      'body-file': { type: 'string' },
      to: { type: 'string' },
      reason: { type: 'string' },
      'override-company-cap': { type: 'boolean' },
      live: { type: 'boolean' },
      watch: { type: 'boolean' },
      force: { type: 'boolean' },
      yes: { type: 'boolean', short: 'y' },
      retire: { type: 'boolean' },
      pick: { type: 'boolean' },
      list: { type: 'string' },
      'max-new': { type: 'string' },
      'dry-run': { type: 'boolean' },
      save: { type: 'boolean' },
      missing: { type: 'boolean' },
      'no-probe': { type: 'boolean' },
      'no-alerts': { type: 'boolean' },
      count: { type: 'string' },
      'no-preview': { type: 'boolean' },
      state: { type: 'string' },
      recheck: { type: 'boolean' },
      since: { type: 'string' },
      dump: { type: 'string' },
      // Phase 26: company universe
      tech: { type: 'string' },
      segment: { type: 'string' },
      city: { type: 'string' },
      investor: { type: 'string' },
      industry: { type: 'string' },
      hq: { type: 'string' },
      priority: { type: 'string' },
      'founded-from': { type: 'string' },
      'founded-to': { type: 'string' },
      'has-jobs': { type: 'boolean' },
      sort: { type: 'string' },
      json: { type: 'boolean' },
      lei2: { type: 'string' },
      rr: { type: 'string' },
      url: { type: 'string' },
      // Bounce backfill
      'for-domain': { type: 'string' },
      rank: { type: 'string' },
      attach: { type: 'string' },
      from: { type: 'string' },
      purpose: { type: 'string' },
      detect: { type: 'boolean' },
      map: { type: 'string' },
      sheet: { type: 'string' },
      verbose: { type: 'boolean', short: 'v' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [cmd, sub, arg] = positionals;
  if (!cmd || values.help || cmd === 'help') {
    process.stdout.write(HELP + UNIVERSE_HELP);
    return 0;
  }

  loadDotEnv();
  const env = loadEnv();
  const config = loadAppConfig();
  const log = createLogger({ level: values.verbose ? 'debug' : 'warn' });
  const { db, close } = createDb(env.DATABASE_URL, 8);

  try {
    if (cmd === 'companies' && sub === 'import') {
      if (!arg) throw new UsageError('missing <file.csv>');
      const { rows, errors } = parseCompaniesCsv(readFileSync(resolve(arg), 'utf8'));
      if (errors.length) {
        process.stderr.write(`${errors.length} invalid row(s):\n  ${errors.join('\n  ')}\n`);
        if (!values['skip-invalid']) {
          process.stderr.write('Nothing imported. Fix the rows or pass --skip-invalid.\n');
          return 1;
        }
      }
      const r = await importCompanies(db, rows);
      console.log(
        `companies: ${r.companiesCreated} created, ${r.companiesUpdated} updated; ` +
          `sources: ${r.sourcesCreated} created, ${r.sourcesExisting} already present`,
      );
      return 0;
    }

    if (cmd === 'universe' || (cmd === 'companies' && ['find', 'show', 'priority', 'link'].includes(sub ?? ''))) {
      return await universeCommand(cmd, sub, positionals.slice(2), values, { db, env, config, log });
    }

    if (cmd === 'companies' && sub === 'list') {
      const rows = await listSourceTargets(db, { includePaused: true });
      console.log(
        table(rows, [
          { header: 'COMPANY', value: (r) => r.companyName },
          { header: 'ATS', value: (r) => r.atsType },
          { header: 'BOARD', value: (r) => r.boardToken },
          { header: 'STATUS', value: (r) => r.status },
        ]),
      );
      return 0;
    }

    if (cmd === 'discover_ats' || (cmd === 'discover' && sub === 'ats')) {
      const target = cmd === 'discover' ? arg : sub;
      return await discoverAtsCommand(target, values, db, log, config);
    }
    if (cmd === 'discover_companies' || (cmd === 'discover' && sub === 'companies')) {
      return await discoverCompaniesCommand(values, env, config, db, log);
    }

    if (cmd === 'fetch') {
      const code = await fetchCommand(values, db, env.DATABASE_URL, env.MODE, log, config);
      if (values['no-alerts'] || values.company || (values.plugin && values.plugin !== ALERT_SOURCE_ID)) return code;
      // Job alerts may land in any connected account.
      const gmail = await createGmailReader(env, new DomainRateLimiter()).catch(() => undefined);
      if (!gmail) {
        if (values.plugin === ALERT_SOURCE_ID) throw new CmdError('Gmail is not connected; run `quarry gmail auth`');
        return code;
      }
      const alerts = await alertsCommand(gmail, values, db, log, config);
      return code === 0 || alerts === 0 ? 0 : 1;
    }
    if (cmd === 'gmail' && sub === 'alerts') {
      const gmail = await createGmailReader(env, new DomainRateLimiter());
      if (!gmail) throw new CmdError('Gmail is not connected; run `quarry gmail auth`');
      if (values.dump) {
        const body = await gmail.getMessageBody!(values.dump);
        process.stdout.write(body.html ?? body.text ?? '');
        return 0;
      }
      return await alertsCommand(gmail, values, db, log, config);
    }
    if (cmd === 'gmail' && sub === 'subscribe-template') {
      const p = await getActiveProfile(db);
      console.log(subscribeTemplate(p?.preferences.roles ?? [], p?.preferences.locations ?? []));
      return 0;
    }

    if (cmd === 'profile' && sub === 'load') {
      const dir = resolve(values.dir ?? profileDir());
      const r = await loadProfile(db, dir);
      console.log(
        `profile ${r.version} ${r.snapshotCreated ? 'loaded (new version)' : 'unchanged'} · facts: ` +
          `${r.factsCreated} new, ${r.factsUpdated} updated, ${r.factsUnchanged} unchanged, ${r.factsRetired} retired`,
      );
      const p = await getActiveProfile(db);
      if (p && !p.facts.length && !p.preferences.roles.length) {
        console.log('Warning: profile has no facts and no roles; fill in profile/*.yaml before matching.');
      } else if (r.snapshotCreated) console.log('Next: `quarry match` scores jobs against this version.');
      return 0;
    }

    if (cmd === 'profile' && sub === 'show') {
      const p = await getActiveProfile(db);
      if (!p) {
        console.log('No profile loaded. Fill in profile/*.yaml and run `quarry profile load`.');
        return 1;
      }
      console.log(`version ${p.version} · ${p.facts.length} facts · embedded: ${p.embedding ? 'yes' : 'no'}\n`);
      console.log(p.summary);
      return 0;
    }

    if (cmd === 'embed') {
      const s = await runEmbed(db, config, log);
      console.log(`embedded ${s.jobs} jobs, ${s.facts} facts${s.profile ? ', and the profile' : ''}`);
      return 0;
    }

    if (cmd === 'match') {
      const keywordMode = config.plugins['matcher-default']?.mode === 'keywords';
      if (!values['no-embed'] && !keywordMode) {
        const s = await runEmbed(db, config, log);
        if (s.jobs || s.facts || s.profile) console.log(`embedded ${s.jobs} jobs, ${s.facts} facts${s.profile ? ', profile' : ''}`);
      }
      const llm = createLLM(env, config, db, log);
      const route = llm.route('match');
      console.log(keywordMode ? 'matching by keywords (no LLM) …' : `matching with ${route.provider.name}/${route.model} …`);
      const before = await llmUsageSummary(db);
      const started = Date.now();
      const s = await runMatch(
        { db, registry: createRegistry(config), log, llm, limiter: new DomainRateLimiter(), dryRun: env.MODE !== 'live' },
        { ...(values.rescore ? { rescore: true } : {}), ...(values.limit ? { limit: Number(values.limit) } : {}) },
      );
      const after = await llmUsageSummary(db);
      console.log(
        `${s.candidates} candidates · ${s.keyword ? `${s.keyword} keyword-scored · ` : ''}${s.llm} LLM-scored · ${s.prefilter} below prefilter · ${s.filtered} filtered · ` +
          `${s.unscored} left for next run · ${after.calls - before.calls} LLM calls ` +
          `(${after.failed - before.failed} failed, $${(after.costUsd - before.costUsd).toFixed(4)}) · ${((Date.now() - started) / 1000).toFixed(1)}s`,
      );
      return s.candidates && !s.llm && !s.keyword && !s.prefilter && !s.filtered ? 1 : 0;
    }

    if (cmd === 'tailor') {
      if (!sub) throw new UsageError('missing <jobId>');
      return await tailorCommand(sub, !!values.force, env, config, db, log);
    }

    if (cmd === 'resume-build') return await resumeBuildCommand(values, { env, config, db, log });
    if (cmd === 'onboard') return await onboardCommand(sub, arg, values, { env, config, db, log });
    if (cmd === 'resume-content') return await resumeContentCommand(sub, values, { env, config, db, log });

    if (cmd === 'resumes') {
      return await resumesCommand(sub, { retire: !!values.retire, all: !!values.all, pick: !!values.pick }, env, config, db, log);
    }

    if (cmd === 'autopilot' && config.autopilot.strategy === 'referrals') {
      const d = await sequencerDeps({ env, config, db, log, out: (x) => console.log(x) }, !!values.live || env.MODE === 'live');
      try {
        const s = await runSequencer(d, values.limit ? { limit: Number(values.limit) } : {});
        if (s.skipped) console.log(`skipped: ${s.skipped}`);
        console.log(`sequencer: ${s.admitted} admitted · ${s.steps.length} steps · ${Object.entries(s.counts).map(([k, n]) => `${k} ${n}`).join(', ')}`);
        for (const x of s.steps) console.log(`  ${x.jobId.slice(0, 8)} ${x.from ?? '∅'} → ${x.to ?? '∅'} (${x.reason})${x.note ? `: ${x.note}` : ''}`);
        return 0;
      } finally {
        await d.close();
      }
    }
    if (cmd === 'autopilot') return await autopilotCommand(values, env, config, db, log);
    if (cmd === 'pipeline') return await pipelineCommand(sub, arg, values, { env, config, db, log, out: (x) => console.log(x) });

    if (cmd === 'llm' && sub === 'check') return await llmCheck(env, config, db, log);

    if (cmd === 'deadlines') {
      const llm = createLLM(env, config, db, log);
      const s = await runDeadlines(
        { db, registry: createRegistry(config), log, llm, limiter: new DomainRateLimiter(), dryRun: env.MODE !== 'live', policy: config.deadlines },
        {
          ...(values.job ? { jobIds: [await resolveIdPrefix(db, 'jobs', values.job)], force: true } : {}),
          ...(values.limit ? { limit: Number(values.limit) } : {}),
          ...(values.rescore ? { force: true } : {}),
        },
      );
      console.log(
        `deadlines: ${s.considered} considered · ${s.estimated} estimated (${s.withDate} with a date) · ${s.failed.length} failed · ${s.expired.length} job(s) closed as expired`,
      );
      for (const f of s.failed.slice(0, 5)) console.log(`  - ${f.jobId.slice(0, 8)}: ${f.error}`);
      return s.failed.length && !s.estimated ? 1 : 0;
    }

    const cmdCtx = { env, config, db, log, out: (s: string) => console.log(s) };
    if (cmd === 'contacts') return await contactsCommand(sub, values, cmdCtx, arg);
    if (cmd === 'referrals') return await referralsCommand(sub, arg, values, cmdCtx);
    if (cmd === 'apply') return await applyCommand(sub, arg, values, cmdCtx);
    if (cmd === 'linkedin') return await linkedinCommand(sub, values, cmdCtx, arg);
    if (cmd === 'sweep') return await sweepCommand(values, cmdCtx);
    if (cmd === 'orchestrator') return await orchestratorCommand(sub, values, cmdCtx);
    if (cmd === 'incidents') return await orchestratorCommand('list', values, cmdCtx);
    if (cmd === 'answers') {
      // Phase 19: application answers you approved, reused for similar questions.
      if (sub === 'delete') {
        if (!arg) throw new UsageError('missing <id>');
        const all = await listAnswerBank(db);
        const hit = all.find((a) => a.id.startsWith(arg));
        if (!hit) throw new UsageError(`no saved answer ${arg}`);
        await deleteBankAnswer(db, hit.id);
        console.log(`deleted: ${hit.question}`);
        return 0;
      }
      const all = await listAnswerBank(db);
      if (!all.length) console.log('No saved answers yet; approving an application saves its answers.');
      for (const a of all) console.log(`${a.id.slice(0, 8)}  ${a.kind.padEnd(6)} used ${String(a.uses).padStart(2)}×  ${a.question}\n          → ${a.answer.replace(/\s+/g, ' ').slice(0, 140)}`);
      return 0;
    }
    if (cmd === 'review') return await reviewCommand(sub, arg, values, cmdCtx);
    if (cmd === 'outreach-session') return await outreachSessionCommand(sub, arg, cmdCtx, (id) => enqueueSessionDrafting(env.DATABASE_URL, id));
    if (cmd === 'outreach' && sub === 'import') return await outreachImportCommand(arg, values, cmdCtx);
    if (cmd === 'outreach') return await outreachCommand(sub, values, cmdCtx);
    if (cmd === 'standby') return await standbyCommand(sub, arg, values, cmdCtx);
    if (cmd === 'bounces') return await bouncesCommand(values, cmdCtx);
    if (cmd === 'gmail' && (GMAIL_SUBCOMMANDS as readonly string[]).includes(sub ?? '')) {
      return await gmailCommand(sub, arg, values, { env, db });
    }

    if (cmd === 'jobs' && sub === 'list') {
      const profile = await getActiveProfile(db);
      const { rows } = await listRankedJobs(db, {
        profileVersion: profile?.version ?? null,
        ...(values.company ? { company: values.company } : {}),
        ...(values.q ? { q: values.q } : {}),
        includeClosed: !!values.all,
        sort: profile ? 'score' : 'posted',
        limit: values.limit ? Number(values.limit) : 50,
      });
      console.log(
        table(rows, [
          ...(profile ? [{ header: 'SCORE', value: (r: (typeof rows)[number]) => scoreCell(r) }] : []),
          { header: 'COMPANY', value: (r) => r.company, max: 20 },
          { header: 'TITLE', value: (r) => r.title, max: 55 },
          { header: 'LOCATION', value: (r) => r.locations.join('; '), max: 30 },
          { header: 'REMOTE', value: (r) => r.remotePolicy ?? '' },
          { header: 'LEVEL', value: (r) => r.seniority ?? '' },
          { header: 'POSTED', value: (r) => fmtDate(r.postedAt) },
          { header: 'DEADLINE', value: (r) => (r.inferredDeadline ? `${r.inferredDeadline}${(r.deadlineConfidence ?? 0) < 0.5 ? '?' : ''}` : '') },
          ...(values.all ? [{ header: 'CLOSED', value: (r: (typeof rows)[number]) => fmtDate(r.closedAt) }] : []),
          { header: 'ID', value: (r) => r.id.slice(0, 8) },
        ]),
      );
      const c = await countJobs(db);
      console.log(`\n${rows.length} shown · ${c.open} open · ${c.closed} closed · ${c.rawPostings} raw postings`);
      return 0;
    }

    if (cmd === 'jobs' && sub === 'unclear') {
      const rows = await listJobs(db, { scope: 'unclear', limit: values.limit ? Number(values.limit) : 100 });
      console.log(
        table(rows, [
          { header: 'COMPANY', value: (r) => r.company, max: 24 },
          { header: 'TITLE', value: (r) => r.title, max: 55 },
          { header: 'LOCATION', value: (r) => r.locations.join('; '), max: 40 },
          { header: 'POSTED', value: (r) => fmtDate(r.postedAt) },
          { header: 'ID', value: (r) => r.id.slice(0, 8) },
        ]),
      );
      const c = await countJobs(db);
      console.log(`\n${rows.length} shown · ${c.unclear} unclear in total. Decide with: quarry jobs scope <id> india|drop`);
      return 0;
    }

    if (cmd === 'jobs' && sub === 'scope') {
      const [, , idArg, decision] = positionals;
      if (!idArg || (decision !== 'india' && decision !== 'drop')) throw new UsageError('usage: quarry jobs scope <jobId> india|drop');
      const id = await resolveIdPrefix(db, 'jobs', idArg);
      const r = await decideJobScope(db, id, decision);
      if (!r) throw new UsageError(`no job ${idArg}`);
      console.log(r === 'kept' ? `Kept ${id.slice(0, 8)} as an India job.` : `Dropped ${id.slice(0, 8)}; it won't be fetched again.`);
      return 0;
    }

    if (cmd === 'jobs' && sub === 'purge-non-india') {
      const r = await purgeNonIndia(db, { apply: !!values.yes });
      const j = r.jobs;
      console.log(
        `jobs: ${j.india} in India · ${j.unclear} unclear (remote, no country) · ${j.outside} outside India` +
          ` · ${j.manual} added by hand (kept) · ${j.userDecided} already decided by you`,
      );
      console.log(`companies whose jobs were all outside India, to delete: ${r.companies.length}`);
      for (const c of r.companies) console.log(`  ${c.name}`);
      console.log(`kept as India companies (from an India list or tagged India/GCC; only their jobs abroad go): ${r.keptIndiaCompanies.length}`);
      for (const c of r.keptIndiaCompanies) console.log(`  ${c.name}`);
      if (!r.applied) {
        console.log('\nDry run. Re-run with --yes to delete.');
        return 0;
      }
      const seed = findUp(join('data', 'companies.seed.csv'));
      if (seed && r.companies.length) {
        const out = removeCompaniesFromCsv(readFileSync(seed, 'utf8'), r.companies.map((c) => c.name));
        writeFileSync(seed, out.text);
        console.log(`removed ${out.removed} rows from ${seed}`);
      }
      console.log(`Deleted ${j.outside} jobs and ${r.companies.length} companies.`);
      return 0;
    }

    throw new UsageError(`unknown command: ${positionals.join(' ')}`);
  } finally {
    await close();
  }
}

type Db = ReturnType<typeof createDb>['db'];
type Log = ReturnType<typeof createLogger>;

function profileDir(): string {
  const facts = findUp(join('profile', 'facts.yaml'));
  return facts ? dirname(facts) : 'profile';
}

function scoreCell(r: { score: number | null; method: string | null }): string {
  if (r.method === null) return '-';
  if (r.method === 'llm' || r.method === 'keyword') return String(r.score);
  return r.method === 'filtered' ? 'filt' : 'low';
}

async function runEmbed(db: Db, config: AppConfig, log: Log) {
  const tty = process.stderr.isTTY;
  if (tty) process.stderr.write('loading embedding model…');
  const embedder = await createEmbedder(config);
  const s = await embedPending(
    { db, embedder, log },
    { onProgress: (n) => tty && process.stderr.write(`\rembedding jobs: ${n}            `) },
  );
  if (tty) process.stderr.write('\r\x1b[K');
  return s;
}

async function llmCheck(env: Env, config: AppConfig, db: Db, log: Log): Promise<number> {
  const llm = createLLM(env, config, db, log);
  const tasks = ['match', 'tailor', 'outreach', 'extract', 'research'] as const;
  console.log(
    table(
      tasks.map((t) => ({ t, ...llm.route(t) })),
      [
        { header: 'TASK', value: (r) => r.t },
        { header: 'PROVIDER', value: (r) => r.provider.name },
        { header: 'MODEL', value: (r) => r.model },
      ],
    ),
  );
  const used = new Set(tasks.map((t) => llm.route(t).provider.name));
  let ok = true;
  if (used.has('claude-code')) {
    const s = await checkClaudeCli(env.CLAUDE_CLI_PATH);
    console.log(`\nclaude-code: ${s.ok ? `ok (${s.version}${s.loggedIn ? ', logged in' : ''})` : `PROBLEM: ${s.problem}`}`);
    ok &&= s.ok;
  }
  if (used.has('codex')) {
    const s = await checkCodexCli(env.CODEX_CLI_PATH);
    console.log(`\ncodex: ${s.ok ? `ok (${s.version}${s.loggedIn ? ', logged in' : ''})` : `PROBLEM: ${s.problem}`}`);
    ok &&= s.ok;
  }
  if (used.has('antigravity')) {
    const s = await checkAntigravityCli(env.ANTIGRAVITY_CLI_PATH);
    console.log(`\nantigravity: ${s.ok ? `ok (${s.version}; login is checked on the first call)` : `PROBLEM: ${s.problem}`}`);
    ok &&= s.ok;
  }
  if (used.has('openrouter')) console.log(`\nopenrouter: API key ${env.OPENROUTER_API_KEY ? 'set' : 'MISSING'}`);
  const u = await llmUsageSummary(db, new Date(Date.now() - 24 * 3600_000));
  console.log(`\nlast 24h: ${u.calls} calls (${u.failed} failed), ${u.promptTokens}+${u.completionTokens} tokens, $${u.costUsd.toFixed(4)}`);
  if (ok) {
    const stats = await matchStats(db, (await getActiveProfile(db))?.version ?? null);
    console.log(`jobs: ${stats.openJobs} open, ${stats.embedded} embedded, ${stats.scored.llm} LLM-scored`);
  }
  return ok ? 0 : 1;
}

async function fetchCommand(
  values: { plugin?: string | undefined; company?: string | undefined; concurrency?: string | undefined },
  db: Db,
  databaseUrl: string,
  mode: 'dev' | 'live',
  log: Log,
  config: AppConfig,
): Promise<number> {
  const registry = createRegistry(config);
  let atsTypes: AtsType[] | undefined;
  if (values.plugin) {
    registry.source(values.plugin); // throws on unknown id
    atsTypes = (Object.entries(SOURCE_PLUGIN_FOR_ATS) as [AtsType, string][])
      .filter(([, id]) => id === values.plugin)
      .map(([ats]) => ats);
  }
  const targets = (
    await listSourceTargets(db, { ...(atsTypes ? { atsTypes } : {}), ...(values.company ? { companyName: values.company } : {}) })
  ).filter((t) => SOURCE_PLUGIN_FOR_ATS[t.atsType]);
  if (!targets.length) {
    console.log('No matching boards. Import some with `quarry companies import <csv>`.');
    return 0;
  }

  const boss = await startBoss(databaseUrl);
  try {
    await registerSourceWorker(
      boss,
      { db, registry, log, limiter: new DomainRateLimiter(), dryRun: mode !== 'live' },
      { concurrency: values.concurrency ? Number(values.concurrency) : 4 },
    );
    const ids = await enqueueSourceFetches(
      boss,
      targets.map((t) => t.companySourceId),
    );
    const tty = process.stderr.isTTY;
    const results = await waitForJobs(boss, QUEUES.sourceFetch, ids, {
      onProgress: (done, total) => tty && process.stderr.write(`\rfetching boards: ${done}/${total}`),
    });
    if (tty) process.stderr.write('\n');

    const rows = ids.map((id, i) => {
      const r = results.get(id)!;
      const t = targets[i]!;
      if (r.state === 'completed') return r.output as SourceRunSummary;
      const out = r.output as { message?: string } | null;
      return {
        ok: false,
        companyName: t.companyName,
        boardToken: t.boardToken,
        pluginId: SOURCE_PLUGIN_FOR_ATS[t.atsType]!,
        postings: 0,
        invalid: 0,
        jobsCreated: 0,
        jobsUpdated: 0,
        jobsClosed: 0,
        outsideIndia: 0,
        dismissed: 0,
        error: out?.message ?? r.state,
      } satisfies SourceRunSummary;
    });
    console.log(
      table(rows, [
        { header: 'COMPANY', value: (r) => r.companyName, max: 24 },
        { header: 'PLUGIN', value: (r) => r.pluginId },
        { header: 'RESULT', value: (r) => (r.ok ? 'ok' : 'FAILED') },
        { header: 'POSTINGS', value: (r) => String(r.postings) },
        { header: 'NEW', value: (r) => String(r.jobsCreated) },
        { header: 'SEEN', value: (r) => String(r.jobsUpdated) },
        { header: 'CLOSED', value: (r) => String(r.jobsClosed) },
        { header: 'NOT INDIA', value: (r) => String(r.outsideIndia) },
        { header: 'ERROR', value: (r) => r.error ?? '', max: 50 },
      ]),
    );
    const ok = rows.filter((r) => r.ok).length;
    const sum = (k: 'postings' | 'jobsCreated' | 'jobsClosed' | 'outsideIndia') => rows.reduce((a, r) => a + r[k], 0);
    const c = await countJobs(db);
    console.log(
      `\n${ok}/${rows.length} boards ok · ${sum('postings')} postings (${sum('outsideIndia')} outside India, skipped) · ` +
        `${sum('jobsCreated')} new jobs · ${sum('jobsClosed')} closed · ${c.open} open jobs total · ${c.unclear} unclear location`,
    );
    return ok === 0 ? 1 : 0;
  } finally {
    await boss.stop({ graceful: true, timeout: 10_000 });
  }
}

async function tailorCommand(jobArg: string, force: boolean, env: Env, config: AppConfig, db: Db, log: Log): Promise<number> {
  const jobId = await resolveIdPrefix(db, 'jobs', jobArg);
  await warnIfNoLatex();
  console.log(`selecting a resume for job ${jobId.slice(0, 8)}${force ? ' (forced)' : ''} …`);
  const r = await selectResumeForJob(tailorDeps({ env, config, db, log }), jobId, { force });
  const d = r.decision;
  if (r.cached) console.log('(earlier decision reused; --force to redo)');
  if (d) {
    for (const c of d.candidates.slice(0, 5)) {
      const sim = c.similarity === null ? '  -' : String(c.similarity).padStart(3);
      console.log(`  ${c.variantId === d.comboVariantId ? '*' : ' '} ${String(c.score).padStart(3)}  ats ${String(c.ats).padStart(3)}  sim ${sim}  ${c.label ?? c.variantId.slice(0, 8)}`);
    }
    const ats = d.kept === 'combo' ? d.comboAts : d.tailoredAts ?? d.comboAts;
    console.log(`kept: ${d.kept}${d.weakFit ? ' (weak fit)' : ''} · ATS (${d.atsType}) ${ats?.score ?? 'n/a'}${d.note ? ` · ${d.note}` : ''}`);
    if (ats?.keywords.hardMissing.length) console.log(`missing hard requirements: ${ats.keywords.hardMissing.join(', ')}`);
  }
  console.log(`variant ${r.variant.id.slice(0, 8)} · ${r.variant.kind} · ${r.variant.status}`);
  if (r.variant.status === 'rendered' && r.variant.pdfPath) console.log(`\nPDF: ${r.variant.pdfPath} (${r.variant.pdfBytes} bytes)`);
  else if (r.variant.error) console.log(`\nnote: ${r.variant.error}`);
  return r.variant.status === 'rendered' ? 0 : 1;
}

async function warnIfNoLatex(): Promise<void> {
  const check = await checkLatex();
  if (!check.ok) {
    process.stderr.write(`warning: ${check.error}. Install TeX Live (which provides latexmk + pdflatex) or set LATEX_BIN.\n`);
  } else if (check.version) {
    process.stdout.write(`using ${check.version}\n`);
  }
}

async function resumesCommand(
  sub: string | undefined,
  flags: { retire: boolean; all: boolean; pick: boolean },
  env: Env,
  config: AppConfig,
  db: Db,
  log: Log,
): Promise<number> {
  const deps = tailorDeps({ env, config, db, log });
  if (sub === 'generate') {
    await warnIfNoLatex();
    console.log(flags.retire ? 'scrap & regenerate: rendering a fresh library …' : 'rendering missing library resumes …');
    const r = await generateLibrary(deps, {
      retire: flags.retire,
      onItem: (i, done, total) =>
        console.log(`  [${done}/${total}] ${i.status.padEnd(7)} ${i.kind.padEnd(5)} ${i.label}${i.resumeStatus ? ` · ${i.resumeStatus}` : ''}${i.error ? ` · ${i.error.split('\n')[0]}` : ''}`),
    });
    if (flags.retire) console.log(`retired ${r.retired} earlier resume(s)`);
    if (!(await listBenchmarkJobs(db)).length) await autoPickBenchmarks(deps);
    const b = await runBenchmarks(deps);
    console.log(`benchmarks: ${b.resumes} resumes × ${b.jobs} JDs → ${b.scored} scored`);
    return r.items.some((i) => i.status === 'failed') ? 1 : 0;
  }
  if (sub === 'bench') {
    if (flags.pick) {
      const picked = await autoPickBenchmarks(deps);
      for (const [cat, ids] of Object.entries(picked)) console.log(`  ${cat}: ${ids.length} JD(s)`);
    }
    const b = await runBenchmarks(deps);
    console.log(`benchmarks: ${b.resumes} resumes × ${b.jobs} JDs → ${b.scored} scored`);
    return 0;
  }
  if (sub === 'list' || !sub) {
    const resumes = await listLibraryResumes(db, { includeRetired: flags.all });
    const categories = await ensureCategories(deps);
    const avgs = new Map<string, Map<string, number>>();
    for (const c of categories) avgs.set(c.id, await categoryAverages(db, c.id, resumes.map((r) => r.id)));
    console.log(`${'id'.padEnd(8)}  ${'kind'.padEnd(5)}  ${'status'.padEnd(10)}  ${categories.map((c) => c.id.slice(0, 11).padEnd(11)).join('  ')}  label`);
    for (const r of resumes) {
      const cells = categories.map((c) => {
        const v = avgs.get(c.id)?.get(r.id);
        return (v === undefined ? '-' : String(Math.round(v))).padEnd(11);
      });
      console.log(`${r.id.slice(0, 8)}  ${r.kind.padEnd(5)}  ${(r.retiredAt ? 'retired' : r.status).padEnd(10)}  ${cells.join('  ')}  ${r.label ?? ''}`);
    }
    if (!resumes.length) console.log('(empty — run `quarry resumes generate`)');
    return 0;
  }
  throw new UsageError(`unknown resumes subcommand "${sub}"`);
}

async function autopilotCommand(
  values: { limit?: string | undefined; live?: boolean | undefined },
  env: Env,
  config: AppConfig,
  db: Db,
  log: Log,
): Promise<number> {
  const live = !!values.live || env.MODE === 'live';
  const outDeps = await outreachDeps({ env, config, db, log, live, gmail: true, llm: true });
  const t = tailorDeps({ env, config, db, log, live });
  const summary = await runAutopilot(
    { db, log, policy: config.autopilot, outreachPolicy: config.outreach, outreachDeps: outDeps, tailorDeps: t },
    { ...(values.limit ? { limit: Number(values.limit) } : {}) },
  );
  console.log(
    `autopilot: ${summary.considered} considered · ${summary.approved} auto-approved · ${summary.escalated} escalated to review · ${summary.skipped} skipped`,
  );
  for (const d of summary.decisions) {
    const confidence = d.overall !== null ? ` conf=${d.overall.toFixed(2)}` : '';
    const marker = d.stage === 'approved' ? '✓' : d.stage === 'skipped' ? '-' : '!';
    console.log(
      `  ${marker} ${d.jobId.slice(0, 8)} ${d.company.slice(0, 20).padEnd(20)} ${d.jobTitle.slice(0, 40).padEnd(40)} ${d.reason}${d.note ? `: ${d.note}` : ''}${confidence}`,
    );
  }
  return summary.escalated || summary.approved ? 0 : 1;
}

function pageFetcher() {
  return createPageFetcher({ limiter: new DomainRateLimiter() });
}

async function discoverAtsCommand(
  target: string | undefined,
  values: { name?: string | undefined; save?: boolean | undefined; missing?: boolean | undefined; recheck?: boolean | undefined; limit?: string | undefined; 'no-probe'?: boolean | undefined },
  db: Db,
  log: Log,
  config: AppConfig,
): Promise<number> {
  const pages = pageFetcher();
  const probe = !values['no-probe'];
  if (values.recheck) {
    const s = await runAtsRecheck({ db, pages, log }, config.discovery, values.limit ? { limit: Number(values.limit) } : {});
    for (const r of s.results) {
      for (const a of r.added) console.log(`+ ${r.name}: ${a.atsType} ${a.boardToken}`);
      for (const x of r.stale) console.log(`- ${r.name}: ${x.atsType} ${x.boardToken ?? ''} marked stale (${x.reason})`);
      if (r.error) console.log(`! ${r.name}: ${r.error}`);
    }
    console.log(`${s.checked} checked · ${s.newSources} new boards · ${s.staleSources} stale`);
    return 0;
  }
  if (values.missing) {
    const due = await listCompaniesForAtsCheck(db, {
      checkedBefore: new Date(),
      onlyWithoutSources: true,
      limit: values.limit ? Number(values.limit) : 50,
    });
    if (!due.length) {
      console.log('Every company already has a board (or was checked just now).');
      return 0;
    }
    const rows = [];
    for (const c of due) {
      const r = await discoverAndSave(
        { db, pages, log },
        { name: c.name, domain: c.domain ?? undefined, discoveredVia: 'discover_ats' },
        { probe, minConfidence: config.discovery.minConfidence },
      );
      rows.push({ name: c.name, domain: r.domain ?? '', best: r.best, saved: r.saved?.sourcesCreated ?? 0 });
      if (process.stderr.isTTY) process.stderr.write(`\rchecked ${rows.length}/${due.length}`);
    }
    if (process.stderr.isTTY) process.stderr.write('\n');
    console.log(
      table(rows, [
        { header: 'COMPANY', value: (r) => r.name, max: 28 },
        { header: 'DOMAIN', value: (r) => r.domain, max: 28 },
        { header: 'ATS', value: (r) => r.best?.atsType ?? '-' },
        { header: 'BOARD', value: (r) => r.best?.boardToken ?? '', max: 40 },
        { header: 'CONF', value: (r) => (r.best ? r.best.confidence.toFixed(2) : '') },
        { header: 'NEW BOARDS', value: (r) => String(r.saved) },
      ]),
    );
    console.log(`\n${rows.filter((r) => r.best).length}/${rows.length} detected`);
    return 0;
  }
  if (!target) throw new UsageError('missing <domain|company name> (or --missing)');
  const looksLikeDomain = normalizeDomain(target) !== null && target.includes('.');
  const input = looksLikeDomain ? { domain: target, name: values.name } : { name: values.name ?? target };
  if (values.save) {
    const name = values.name ?? (looksLikeDomain ? undefined : target);
    if (!name) throw new UsageError('--save with a domain needs --name <company>');
    const r = await discoverAndSave({ db, pages, log }, { ...input, name, discoveredVia: 'discover_ats' }, { probe, minConfidence: config.discovery.minConfidence });
    printDetections(r);
    if (r.saved) {
      console.log(
        `\nsaved: company ${r.saved.companyCreated ? 'created' : `matched by ${r.saved.matchedBy}`} · ${r.saved.sourcesCreated} new board(s)`,
      );
    }
    return r.best ? 0 : 1;
  }
  const r = await discoverAts({ pages, log }, input, { probe });
  printDetections(r);
  return r.best ? 0 : 1;
}

function printDetections(r: DiscoverAtsResult): void {
  if (!r.detections.length) console.log('No ATS detected.');
  else
    console.log(
      table(r.detections, [
        { header: 'ATS', value: (d) => d.atsType },
        { header: 'BOARD', value: (d) => d.boardToken, max: 45 },
        { header: 'CONF', value: (d) => d.confidence.toFixed(2) },
        { header: 'EVIDENCE', value: (d) => d.evidence, max: 70 },
      ]),
    );
  if (r.robotsBlocked.length) console.log(`\nrobots.txt blocked: ${r.robotsBlocked.join(', ')}`);
  if (r.errors.length) console.log(`errors: ${r.errors.slice(0, 5).join('; ')}`);
}

async function discoverCompaniesCommand(
  values: { list?: string | undefined; all?: boolean | undefined; 'max-new'?: string | undefined; 'dry-run'?: boolean | undefined; concurrency?: string | undefined },
  env: Env,
  config: AppConfig,
  db: Db,
  log: Log,
): Promise<number> {
  if (values.all) {
    const s = await runNightlyDiscovery({ db, pages: pageFetcher(), llm: createLLM(env, config, db, log), log }, config.discovery);
    for (const l of s.lists) console.log(`${l.list}: ${l.candidates} candidates · ${l.existing} known · ${l.added} added (${l.withAts} with a board) · ${l.errors} errors`);
    console.log(`\n${s.added} companies added · ${s.newSources} new boards (run \`quarry fetch\` to ingest them)`);
    return 0;
  }
  if (!values.list) throw new UsageError(`--list is required (${Object.keys(COMPANY_LISTS).join(', ')}), or --all`);
  const source = COMPANY_LISTS[values.list];
  if (!source) throw new UsageError(`unknown list ${values.list} (${Object.keys(COMPANY_LISTS).join(', ')})`);
  const settings: AppConfig['discovery']['lists'][string] = config.discovery.lists[values.list] ?? { enabled: true };
  if (settings.enabled === false) {
    console.log(`list ${values.list} is disabled in config.yaml`);
    return 0;
  }
  const s = await runDiscoverCompanies(
    { db, pages: pageFetcher(), log, ...(source.needsLlm ? { llm: createLLM(env, config, db, log) } : {}) },
    {
      list: values.list,
      settings: { urls: settings.urls, regions: settings.regions },
      maxNew: values['max-new'] ? Number(values['max-new']) : (settings.maxNew ?? 100),
      minConfidence: config.discovery.minConfidence,
      dryRun: !!values['dry-run'],
      ...(values.concurrency ? { concurrency: Number(values.concurrency) } : {}),
    },
  );
  if (s.companies.length) {
    console.log(
      table(s.companies, [
        { header: 'COMPANY', value: (r) => r.name, max: 30 },
        { header: 'DOMAIN', value: (r) => r.domain ?? '', max: 28 },
        { header: 'ATS', value: (r) => r.best?.atsType ?? '-' },
        { header: 'BOARD', value: (r) => r.best?.boardToken ?? '', max: 40 },
        { header: 'NOTE', value: (r) => r.error ?? (r.created ? 'new' : ''), max: 40 },
      ]),
    );
  }
  console.log(
    `\n${values['dry-run'] ? '[dry run] ' : ''}list ${s.list}: ${s.candidates} candidates · ${s.unique} unique · ${s.existing} already known · ` +
      `${s.added} added (${s.withAts} with a board, ${s.withoutAts} without) · ${s.errors.length} errors`,
  );
  if (s.errors.length && !s.companies.length) console.log(`errors: ${s.errors.slice(0, 5).join('; ')}`);
  return s.errors.length && !s.added ? 1 : 0;
}

async function alertsCommand(
  gmail: NonNullable<Awaited<ReturnType<typeof createGmailReader>>>,
  values: { since?: string | undefined },
  db: Db,
  log: Log,
  config: AppConfig,
): Promise<number> {
  if (values.since && Number.isNaN(Date.parse(values.since))) throw new UsageError('--since must be an ISO date');
  const s = await runAlertSource(
    { db, registry: createRegistry(config), log, limiter: new DomainRateLimiter(), dryRun: true, gmail },
    values.since ? { since: new Date(values.since) } : {},
  );
  console.log(
    `job alerts (${gmail.address}, since ${s.since}): ${s.ok ? 'ok' : `FAILED: ${s.error}`} · ${s.postings} postings · ` +
      `${s.jobsCreated} new jobs · ${s.jobsUpdated} seen · ${s.companiesCreated} new companies · ${s.parseFailures} parse failures`,
  );
  return s.ok ? 0 : 1;
}

/** Portal-side alert setup, so the inbox gets a steady flow (PLAN Phase 7). */
export function subscribeTemplate(roles: string[], locations: string[]): string {
  const r = roles.length ? roles : ['Software Engineer', 'Software Engineer Intern', 'SDE'];
  const l = locations.length ? locations : ['India', 'Bengaluru', 'Hyderabad', 'Pune'];
  const q = (s: string) => encodeURIComponent(s);
  const lines = [
    'Set up these job alerts so new postings land in the Gmail account Quarry reads.',
    'Use daily frequency where offered. Run `quarry fetch` (or let the server poll) afterwards.',
    '',
    'LinkedIn (Jobs → search → "Set alert" toggle, Daily, email):',
    ...r.flatMap((role) => l.slice(0, 2).map((loc) => `  https://www.linkedin.com/jobs/search/?keywords=${q(role)}&location=${q(loc)}&f_TPR=r86400`)),
    '',
    'Naukri (search → "Create Job Alert"; name it after the role):',
    ...r.map((role) => `  https://www.naukri.com/${role.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-jobs-in-${l[0]!.toLowerCase().replace(/[^a-z0-9]+/g, '-')}?experience=0`),
    '',
    'Wellfound: Profile → Job preferences → turn on "Weekly job digest"; set roles + locations below.',
    'YC Work at a Startup: workatastartup.com → Profile → "Email me new matching jobs".',
    'Instahyre: Settings → Notifications → enable "Job opportunities" emails.',
    'Internshala: Preferences → choose categories (Software Development, Web Development) and cities, enable email alerts.',
    'Unstop: Profile → Preferences → enable job & internship recommendations by email.',
    '',
    `Roles: ${r.join(', ')}`,
    `Locations: ${l.join(', ')}`,
    '',
    'Gmail tip: create a filter (from:(linkedin.com OR naukri.com OR wellfound.com OR workatastartup.com OR instahyre.com',
    'OR internshala.com OR unstop.com) → Skip Inbox, apply label "job-alerts") to keep your inbox clean; Quarry searches all mail.',
  ];
  return lines.join('\n');
}

class UsageError extends Error {}

main(process.argv.slice(2))
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    if (err instanceof CmdError) {
      process.stderr.write(`${err.message}\n`);
      process.exit(2);
    }
    if (err instanceof UsageError) {
      process.stderr.write(`${err.message}\n\n${HELP}`);
      process.exit(2);
    }
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
