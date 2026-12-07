import { createLazyEmbedder } from '@quarry/embeddings';
import { dirname } from 'node:path';
import { findUp } from '@quarry/shared';
import { findCompanyByName, getBatchForJob, jobTimeline, listApplications, listIncidents, pipelineStateCounts, resolveIdPrefix, type PipelineState } from '@quarry/db';
import {
  advanceJob,
  embedPending,
  listLinkedInDrafts,
  markLinkedInAccepted,
  markLinkedInReplied,
  runAlertSource,
  runMatch,
  runSweep,
  markLinkedInSent,
  approveBatch,
  draftApplication,
  expireJob,
  fanOutReferrals,
  runApplyTick,
  importLinkedInEmployees,
  launchBrowser,
  linkedinBrowserFactory,
  linkedinHealth,
  linkedinPaused,
  linkedinSessionStore,
  pollLinkedInTracker,
  referralPanel,
  resumeLinkedIn,
  runLinkedInSendTick,
  type LinkedInDeps,
  type SequencerDeps,
  budgetGuardedLlm,
} from '@quarry/core';
import { runOrchestratorTick } from '@quarry/orchestrator';
import { DomainRateLimiter, gmailReader } from '@quarry/core';
import { table } from './format.js';
import { createRegistry } from '@quarry/plugins';
import { outreachDeps, tailorDeps } from './runtime.js';
import { CmdError, type CmdCtx } from './outreach-cmds.js';

export interface ReferralValues {
  job?: string | undefined;
  watch?: boolean | undefined;
  count?: string | undefined;
  live?: boolean | undefined;
  company?: string | undefined;
  limit?: string | undefined;
  all?: boolean | undefined;
}

export function repoRoot(): string {
  const ws = findUp('pnpm-workspace.yaml');
  return ws ? dirname(ws) : process.cwd();
}

/** LinkedIn runs only with LINKEDIN_ENABLED=true AND a live run (--live or MODE=live). */
export function linkedinDeps(c: CmdCtx, live: boolean): LinkedInDeps & { closeBrowser: () => Promise<void> } {
  const factory = linkedinBrowserFactory(c.env, repoRoot());
  return {
    db: c.db,
    registry: createRegistry(c.config),
    log: c.log,
    limiter: new DomainRateLimiter(),
    dryRun: !live,
    linkedin: c.config.linkedin,
    enabled: c.env.LINKEDIN_ENABLED && live,
    openBrowser: factory.open,
    saveSession: factory.save,
    closeBrowser: factory.close,
  };
}

export async function referralsCommand(sub: string | undefined, arg: string | undefined, v: ReferralValues, c: CmdCtx): Promise<number> {
  const live = !!v.live || c.env.MODE === 'live';
  if (sub === 'fanout') {
    if (!arg) throw new CmdError('usage: quarry referrals fanout <jobId> [--count <n>] [--live]');
    const jobId = await resolveIdPrefix(c.db, 'jobs', arg);
    const deps = await outreachDeps({ env: c.env, config: c.config, db: c.db, log: c.log, live, llm: true });
    const li = linkedinDeps(c, live);
    try {
      const r = await fanOutReferrals(
        {
          ...deps,
          findMoreContacts: async (companyId, _jobId, wanted) => {
            const imp = await importLinkedInEmployees(li, companyId, { maxProfiles: Math.max(wanted * 2, c.config.linkedin.profilesPerCompany) });
            if (imp.skipped) c.out(`LinkedIn search skipped: ${imp.skipped}`);
            if (imp.error) c.out(`LinkedIn search failed: ${imp.error}`);
            return imp.contactsCreated;
          },
        },
        jobId,
        v.count ? { count: Number(v.count) } : {},
      );
      c.out(
        `batch ${r.batch.id.slice(0, 8)} · ${r.batch.draftedCount}/${r.batch.requestedCount} asks drafted ` +
          `(${r.drafted.filter((d) => d.channel === 'email').length} email, ${r.drafted.filter((d) => d.kind === 'message').length} LinkedIn message, ` +
          `${r.drafted.filter((d) => d.kind === 'note').length} LinkedIn note new this run)` +
          (r.foundContacts ? ` · ${r.foundContacts} new contacts from LinkedIn` : '') +
          (r.shortBy ? ` · short by ${r.shortBy}` : ''),
      );
      for (const s of r.skipped.slice(0, 15)) c.out(`  - skipped ${s.name}: ${s.reason}`);
      if (r.drafted.length) c.out('Review them in the dashboard or `quarry referrals approve <jobId>`. LinkedIn drafts are sent by you: copy them from the dashboard (or `quarry linkedin drafts`), then `quarry linkedin sent <id>`.');
      return 0;
    } finally {
      await li.closeBrowser();
    }
  }

  if (sub === 'show') {
    if (!arg) throw new CmdError('usage: quarry referrals show <jobId>');
    const p = await referralPanel(c.db, await resolveIdPrefix(c.db, 'jobs', arg));
    if (!p.batch) {
      c.out('No referral batch for this job yet. `quarry referrals fanout <jobId>` creates one.');
      return 0;
    }
    const b = p.batch;
    c.out(`batch ${b.id.slice(0, 8)} · ${b.status} · requested ${b.requestedCount} · drafted ${b.draftedCount} · sent ${b.sentCount} · replied ${b.repliedCount}`);
    c.out(
      table(p.items, [
        { header: 'ID', value: (r) => r.id.slice(0, 8) },
        { header: 'CHANNEL', value: (r) => r.channel },
        { header: 'CONTACT', value: (r) => r.contactName ?? '', max: 24 },
        { header: 'ROLE', value: (r) => r.contactRole ?? '', max: 30 },
        { header: 'STATUS', value: (r) => r.status },
        { header: 'THREAD', value: (r) => r.threadState ?? '' },
        { header: 'NOTE', value: (r) => r.error ?? '', max: 40 },
      ]),
    );
    return 0;
  }

  if (sub === 'approve') {
    if (!arg) throw new CmdError('usage: quarry referrals approve <jobId>');
    const jobId = await resolveIdPrefix(c.db, 'jobs', arg);
    const batch = await getBatchForJob(c.db, jobId);
    if (!batch) throw new CmdError('no referral batch for this job');
    const r = await approveBatch(c.db, c.config.outreach, batch.id);
    c.out(`approved ${r.approved.length} ask(s)${r.failed.length ? `; ${r.failed.length} refused:` : ''}`);
    for (const f of r.failed) c.out(`  - ${f.reviewItemId.slice(0, 8)}: ${f.error}`);
    c.out('Emails go out via `quarry outreach send --live` (or the server loop); LinkedIn notes via `quarry linkedin send --live`.');
    return r.failed.length && !r.approved.length ? 1 : 0;
  }
  throw new CmdError('usage: quarry referrals fanout|show|approve <jobId>');
}

export async function linkedinCommand(sub: string | undefined, v: ReferralValues, c: CmdCtx, arg?: string): Promise<number> {
  // Phase 17: LinkedIn referral messages are sent by hand.
  if (sub === 'drafts') {
    const drafts = await listLinkedInDrafts(c.db, v.job ? { jobId: await resolveIdPrefix(c.db, 'jobs', v.job) } : {});
    if (!drafts.length) c.out('no LinkedIn drafts waiting (fan out a job with `quarry referrals fanout <jobId>`)');
    for (const d of drafts) {
      c.out(`── ${d.id.slice(0, 8)} · ${d.status} · ${d.linkedin.kind} to ${d.linkedin.toName} (${d.companyName ?? ''})${d.linkedin.jobTitle ? ` · ${d.linkedin.jobTitle}` : ''}`);
      c.out(`   profile: ${d.linkedin.profileUrl}`);
      if (d.linkedin.kind === 'message' && d.linkedin.resumeVariantId) c.out(`   attach: resume variant ${d.linkedin.resumeVariantId.slice(0, 8)} (dashboard → Download PDF)`);
      c.out('');
      c.out(d.linkedin.text);
      c.out('');
    }
    if (drafts.length) c.out('After sending one on LinkedIn: `quarry linkedin sent <id>`; when they answer: `quarry linkedin replied <id>`.');
    return 0;
  }
  if (sub === 'accepted') {
    if (!arg) throw new CmdError('usage: quarry linkedin accepted <reviewItemId of the sent connection note>');
    const id = await resolveIdPrefix(c.db, 'review_items', arg);
    const out = await outreachDeps({ env: c.env, config: c.config, db: c.db, log: c.log, live: false, llm: true });
    const item = await markLinkedInAccepted(out, id);
    c.out(`drafted the full referral message (${item.id.slice(0, 8)}): see \`quarry linkedin drafts\`, send it with the resume attached, then \`quarry linkedin sent ${item.id.slice(0, 8)}\`.`);
    return 0;
  }
  if (sub === 'sent' || sub === 'replied') {
    if (!arg) throw new CmdError(`usage: quarry linkedin ${sub} <reviewItemId>`);
    const id = await resolveIdPrefix(c.db, 'review_items', arg);
    if (sub === 'sent') {
      const r = await markLinkedInSent(c.db, c.config.outreach, id);
      c.out(`recorded as sent (thread ${r.thread.id.slice(0, 8)}); the 30-day cooldown and the job's batch are updated.`);
    } else {
      await markLinkedInReplied(c.db, id);
      c.out('recorded the reply; the job\'s referral batch is marked replied.');
    }
    return 0;
  }
  if (sub === 'login') {
    const store = await linkedinSessionStore(c.env, repoRoot());
    c.out(`Opening a browser. Log in to your dedicated LinkedIn account; the session is saved encrypted to ${store.path} (key: ${store.keySource}).`);
    const browser = await launchBrowser({ headless: false, ...(store.exists() ? { storageState: (await store.load()) ?? undefined } : {}) });
    try {
      const page = await browser.newPage();
      await page.goto('https://www.linkedin.com/login');
      const deadline = Date.now() + 10 * 60_000;
      while (Date.now() < deadline) {
        if (/linkedin\.com\/(feed|mynetwork|in\/)/.test(page.url())) break;
        await page.waitForTimeout(2000);
      }
      if (!/linkedin\.com\/(feed|mynetwork|in\/)/.test(page.url())) throw new CmdError('timed out waiting for the LinkedIn feed (10 minutes)');
      await store.save(await browser.storageState!());
      await resumeLinkedIn(c.db, c.config.linkedin, 'logged in');
      c.out('Saved. Subsequent runs are headless.');
      return 0;
    } finally {
      await browser.close?.();
    }
  }
  if (sub === 'status') {
    const store = await linkedinSessionStore(c.env, repoRoot());
    const h = await linkedinHealth(c.db, c.config.linkedin);
    const paused = await linkedinPaused(c.db, c.config.linkedin);
    c.out(
      [
        `enabled: ${c.env.LINKEDIN_ENABLED ? 'yes' : 'no (set LINKEDIN_ENABLED=true)'} · mode ${c.env.MODE}`,
        `session: ${store.exists() ? `saved (${store.path}, key from ${store.keySource})` : 'none — run `quarry linkedin login`'}`,
        `health: ${paused ?? 'ok'}${h.reason ? ` (last: ${h.reason} at ${h.url})` : ''}`,
      ].join('\n'),
    );
    return 0;
  }
  if (sub === 'resume') {
    await resumeLinkedIn(c.db, c.config.linkedin, 'resumed from CLI');
    c.out('LinkedIn loops resumed.');
    return 0;
  }
  if (sub === 'employees') {
    if (!v.company) throw new CmdError('usage: quarry linkedin employees --company <name> [--limit <n>] [--live]');
    const company = await findCompanyByName(c.db, v.company);
    if (!company) throw new CmdError(`unknown company ${v.company}`);
    const live = !!v.live || c.env.MODE === 'live';
    const li = linkedinDeps(c, live);
    try {
      const r = await importLinkedInEmployees(li, company.id, v.limit ? { maxProfiles: Number(v.limit) } : {});
      if (r.skipped) c.out(`skipped: ${r.skipped}`);
      else c.out(`${r.ok ? 'ok' : `FAILED: ${r.error}`} · ${r.profiles} profiles · ${r.contactsCreated} new contacts · ${r.emailsInferred} emails inferred`);
      return r.ok || r.skipped ? 0 : 1;
    } finally {
      await li.closeBrowser();
    }
  }
  if (sub === 'send') {
    const live = !!v.live || c.env.MODE === 'live';
    const li = linkedinDeps(c, live);
    try {
      for (;;) {
        const r = await runLinkedInSendTick({ ...li, policy: c.config.outreach });
        for (const o of r.outcomes) c.out(`${r.mode === 'dry_run' ? 'DRY RUN would send' : o.ok ? 'SENT' : 'FAILED'} → ${o.profileUrl}${o.outcome && o.outcome !== 'sent' && o.outcome !== 'dry_run' ? ` (${o.outcome})` : ''}${o.error ? ` · ${o.error}` : ''}`);
        for (const h of r.held) c.out(`held ${h.reviewItemId.slice(0, 8)}: ${h.reason}`);
        if (r.skipped) c.out(`skipped: ${r.skipped}`);
        if (r.waitingUntil) c.out(`next request not before ${r.waitingUntil.toISOString()}`);
        if (!r.outcomes.length && !r.skipped && !r.waitingUntil && r.mode === 'live') c.out('nothing approved to send on LinkedIn');
        if (!v.watch || r.mode === 'dry_run' || r.skipped) return 0;
        await new Promise((res) => setTimeout(res, 30_000));
      }
    } finally {
      await li.closeBrowser();
    }
  }
  if (sub === 'track') {
    const li = linkedinDeps(c, !!v.live || c.env.MODE === 'live');
    try {
      const r = await pollLinkedInTracker(li);
      c.out(r.skipped ? `skipped: ${r.skipped}` : `${r.events} events · ${r.accepted} accepted · ${r.replies} replies${r.error ? ` · error: ${r.error}` : ''}`);
      return r.error ? 1 : 0;
    } finally {
      await li.closeBrowser();
    }
  }
  throw new CmdError('usage: quarry linkedin drafts [--job <id>] | sent <id> | accepted <id> | replied <id>  (automation, off by default: login|status|resume|employees|send|track)');
}

export async function applyCommand(sub: string | undefined, arg: string | undefined, v: ReferralValues & { 'no-preview'?: boolean | undefined }, c: CmdCtx): Promise<number> {
  const live = !!v.live || c.env.MODE === 'live';
  const holder: { browser: Awaited<ReturnType<typeof launchBrowser>> | null } = { browser: null };
  const base = await outreachDeps({ env: c.env, config: c.config, db: c.db, log: c.log, live });
  const deps = {
    ...base,
    openBrowser: async () => (holder.browser ??= await launchBrowser({ headless: c.env.BROWSER_HEADLESS })),
  };
  try {
    if (sub === 'draft') {
      if (!arg) throw new CmdError('usage: quarry apply draft <jobId> [--no-preview]');
      const item = await draftApplication(deps, await resolveIdPrefix(c.db, 'jobs', arg), { preview: !v['no-preview'] });
      const d = item.draft as { fields: { label: string; value: string | null; required: boolean }[]; missingRequired: string[]; previewScreenshots: string[] };
      c.out(`application ${item.id.slice(0, 8)} drafted (${item.pluginId}) · ${d.fields.filter((f) => f.value).length}/${d.fields.length} answered`);
      for (const m of d.missingRequired) c.out(`  ! required, unanswered: ${m}`);
      for (const s of d.previewScreenshots) c.out(`  preview: ${s}`);
      if (d.missingRequired.length) c.out('Answer them in the dashboard review queue before approving.');
      return 0;
    }
    if (sub === 'send') {
      for (;;) {
        const r = await runApplyTick(deps);
        if (r.skipped) c.out(`skipped: ${r.skipped}`);
        for (const o of r.outcomes) {
          c.out(`${r.mode === 'dry_run' ? 'DRY RUN filled' : o.ok ? 'SUBMITTED' : 'FAILED'} ${o.reviewItemId.slice(0, 8)}${o.error ? ` · ${o.error}` : ''}${o.screenshots?.length ? ` · ${o.screenshots.join(', ')}` : ''}`);
        }
        if (!r.outcomes.length) c.out('no approved applications');
        if (!v.watch || r.mode === 'dry_run' || !r.outcomes.length) return 0;
      }
    }
    throw new CmdError('usage: quarry apply draft <jobId> | send [--live] [--watch]');
  } finally {
    await holder.browser?.close?.();
  }
}

/** Phase 12 sequencer deps for the CLI (LinkedIn search only when enabled and live). */
export async function sequencerDeps(c: CmdCtx, live: boolean): Promise<SequencerDeps & { close: () => Promise<void> }> {
  const out = await outreachDeps({ env: c.env, config: c.config, db: c.db, log: c.log, live, gmail: true, llm: true });
  const li = linkedinDeps(c, live);
  const holder: { browser: Awaited<ReturnType<typeof launchBrowser>> | null } = { browser: null };
  return {
    db: c.db,
    log: c.log,
    policy: c.config.autopilot,
    outreachPolicy: c.config.outreach,
    fanOutDeps: {
      ...out,
      ...(li.enabled
        ? { findMoreContacts: async (companyId: string, _j: string, wanted: number) => (await importLinkedInEmployees(li, companyId, { maxProfiles: Math.max(wanted * 2, c.config.linkedin.profilesPerCompany) })).contactsCreated }
        : {}),
    },
    tailorDeps: tailorDeps({ env: c.env, config: c.config, db: c.db, log: c.log, live }),
    // Emailed verification codes may land in any connected account.
    applyDeps: { ...out, ...(gmailReader(out) ? { gmail: gmailReader(out)! } : {}), openBrowser: async () => (holder.browser ??= await launchBrowser({ headless: c.env.BROWSER_HEADLESS })) },
    async close() {
      await li.closeBrowser();
      await holder.browser?.close?.();
    },
  };
}

/** Phase 18: one sweep now (what the server does on start and hourly). Board fetches need the server's queue. */
export async function sweepCommand(v: ReferralValues, c: CmdCtx): Promise<number> {
  const live = !!v.live || c.env.MODE === 'live';
  const seq = await sequencerDeps(c, live);
  const out = seq.fanOutDeps;
  try {
    const embedder = createLazyEmbedder({ model: c.config.embeddings.model, ...(c.config.embeddings.cacheDir ? { cacheDir: c.config.embeddings.cacheDir } : {}) });
    const r = await runSweep(
      {
        db: c.db,
        log: c.log,
        config: c.config,
        live,
        gmailConnected: !!out.gmail,
        ...(out.gmail ? { alerts: () => runAlertSource({ db: c.db, registry: out.registry, log: c.log, limiter: out.limiter, dryRun: !live, gmail: gmailReader(out) ?? out.gmail! }) } : {}),
        outreach: async () => out,
        match: async (jobIds?: string[]) => {
          const e = await embedPending({ db: c.db, embedder, log: c.log });
          const m = await runMatch({ db: c.db, registry: out.registry, log: c.log, limiter: out.limiter, dryRun: !live, ...(out.llm ? { llm: out.llm } : {}), embed: embedder }, { limit: c.config.sweeper.matchLimit, ...(jobIds ? { jobIds } : {}) });
          return { embedded: e.jobs, llm: m.llm, keyword: m.keyword, prefilter: m.prefilter, filtered: m.filtered, unscored: m.unscored };
        },
        sequencer: async () => seq,
        deadlines: async () => ({ db: c.db, registry: out.registry, log: c.log, limiter: out.limiter, dryRun: !live, ...(out.llm ? { llm: out.llm } : {}), policy: c.config.deadlines }),
        apply: async () => seq.applyDeps,
      },
      { reason: 'cli' },
    );
    if (r.skipped) c.out(`skipped: ${r.skipped}`);
    for (const s of r.steps) {
      c.out(`  ${s.name.padEnd(10)} ${s.skipped ? `skipped (${s.skipped})` : s.ok ? `ok ${JSON.stringify(s.result ?? {})}` : `FAILED: ${s.error}`}${s.ms ? ` · ${s.ms} ms` : ''}`);
    }
    if (r.steps.find((s) => s.name === 'fetch')?.skipped) c.out('Board fetches are queued by the server (`pnpm server`); use `quarry fetch` to fetch now.');
    return r.steps.some((s) => !s.ok) ? 1 : 0;
  } finally {
    await seq.close();
  }
}

export async function pipelineCommand(sub: string | undefined, arg: string | undefined, v: ReferralValues & { reason?: string | undefined; state?: string | undefined }, c: CmdCtx): Promise<number> {
  const live = !!v.live || c.env.MODE === 'live';
  if (!sub || sub === 'list') {
    const states = v.state ? (v.state.split(',') as PipelineState[]) : undefined;
    const r = await listApplications(c.db, { ...(states ? { states } : {}), ...(v.company ? { company: v.company } : {}), limit: v.limit ? Number(v.limit) : 100 });
    const counts = await pipelineStateCounts(c.db);
    c.out(Object.entries(counts).map(([k, n]) => `${k}: ${n}`).join(' · '));
    c.out(
      table(r.rows, [
        { header: 'JOB', value: (x) => x.jobId.slice(0, 8) },
        { header: 'COMPANY', value: (x) => x.company, max: 20 },
        { header: 'TITLE', value: (x) => x.title, max: 40 },
        { header: 'STATE', value: (x) => x.state },
        { header: 'SINCE', value: (x) => x.enteredStateAt.toISOString().slice(0, 16).replace('T', ' ') },
        { header: 'ASKS', value: (x) => (x.batch ? `${x.batch.sent}/${x.batch.requested} sent, ${x.batch.replied} replied` : '') },
        { header: 'APPLY', value: (x) => x.applicationStatus ?? ((x.metadata as { manualApply?: boolean }).manualApply ? 'manual' : '') },
        { header: 'WHY', value: (x) => String((x.metadata as { reason?: string }).reason ?? ''), max: 28 },
      ]),
    );
    return 0;
  }
  if (sub === 'show') {
    if (!arg) throw new CmdError('usage: quarry pipeline show <jobId>');
    for (const e of await jobTimeline(c.db, await resolveIdPrefix(c.db, 'jobs', arg))) c.out(`${e.at.toISOString().slice(0, 16).replace('T', ' ')}  ${e.summary}`);
    return 0;
  }
  if (sub === 'advance') {
    if (!arg) throw new CmdError('usage: quarry pipeline advance <jobId> [--live]');
    const d = await sequencerDeps(c, live);
    try {
      const r = await advanceJob(d, await resolveIdPrefix(c.db, 'jobs', arg));
      c.out(`job ${r.jobId.slice(0, 8)} is now ${r.state}`);
      return 0;
    } finally {
      await d.close();
    }
  }
  if (sub === 'expire') {
    if (!arg) throw new CmdError('usage: quarry pipeline expire <jobId> --reason <text>');
    const r = await expireJob(c.db, await resolveIdPrefix(c.db, 'jobs', arg), v.reason ?? 'expired by hand');
    c.out(`job ${r.jobId.slice(0, 8)} expired`);
    return 0;
  }
  throw new CmdError('usage: quarry pipeline list [--state s1,s2] [--company] | show <jobId> | advance <jobId> | expire <jobId> --reason <text>');
}

/** Phase 22: one orchestrator pass from the CLI (ops actions only), or the incident list. */
export async function orchestratorCommand(sub: string | undefined, v: ReferralValues, c: CmdCtx): Promise<number> {
  if (sub === 'run') {
    const seq = await sequencerDeps(c, false);
    try {
      const r = await runOrchestratorTick({
        db: c.db,
        log: c.log,
        config: c.config.orchestrator,
        registry: seq.fanOutDeps.registry,
        llm: async () => (seq.fanOutDeps.llm ? budgetGuardedLlm(seq.fanOutDeps.llm, c.db) : undefined),
        advanceJob: (jobId) => advanceJob(seq, jobId),
        expireJob: (jobId, reason) => expireJob(c.db, jobId, reason),
        topUpReferrals: (jobId) => fanOutReferrals(seq.fanOutDeps, jobId),
      });
      if (r.skipped) c.out(`skipped: ${r.skipped}`);
      c.out(`${r.findings} finding(s) · opened ${r.opened.length} · acted ${r.acted.length} · resolved ${r.resolved.length} · escalated ${r.escalated.length}`);
      for (const a of r.acted) c.out(`  ${a.incidentId.slice(0, 8)}  ${a.actions.map((x) => `${x.type}:${x.ok ? 'ok' : `FAIL (${x.detail})`}`).join(', ') || '(no ops actions)'}${a.codeFix ? `  code fix: ${a.codeFix.status}${a.codeFix.reason ? ` (${a.codeFix.reason})` : ''}` : ''}`);
      return 0;
    } finally {
      await seq.close();
    }
  }
  const rows = await listIncidents(c.db, v.all ? {} : { status: ['open', 'acting', 'verifying', 'escalated'] });
  if (!rows.length) c.out(v.all ? 'No incidents yet.' : 'No open incidents: all checks pass.');
  for (const i of rows) c.out(`${i.id.slice(0, 8)}  ${i.status.padEnd(9)} ${i.checkId.padEnd(15)} ${i.summary}${i.diagnosis ? `\n          ${i.diagnosis}` : ''}`);
  return 0;
}
