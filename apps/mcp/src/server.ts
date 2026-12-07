import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { ApiError, type ApiClient } from './api-client.js';

// MCP tools (PLAN.md §6). The agent can look, prepare, and recommend; only the
// user approves. `approve` is the single path to an external side effect.

const SOURCE_ATS: Record<string, string> = {
  'source-greenhouse': 'greenhouse',
  'source-lever': 'lever',
  'source-ashby': 'ashby',
  'source-workday': 'workday',
  'source-smartrecruiters': 'smartrecruiters',
  'source-successfactors': 'successfactors',
  'source-taleo': 'taleo',
};

const ok = (data: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
const fail = (msg: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text: msg }] });

async function run(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return ok(await fn());
  } catch (err) {
    return fail(err instanceof ApiError ? `Quarry API ${err.status}: ${err.message}` : err instanceof Error ? err.message : String(err));
  }
}

interface DraftLike {
  id: string;
  status: string;
  kind: string;
  draft: { to: string; toName: string; subject: string; body: string; channel?: string; profileUrl?: string; note?: string; title?: string; message?: string; jobUrl?: string };
  contactEmailConfidence?: number | null;
}

export function createQuarryMcp(api: ApiClient, opts: { version?: string } = {}): McpServer {
  const server = new McpServer({ name: 'quarry', version: opts.version ?? '0.3.0' });
  const readOnly = { readOnlyHint: true, openWorldHint: false } as const;

  server.registerTool(
    'pipeline_status',
    { title: 'Pipeline status', description: 'Counts per stage (jobs, matches, review queue, outreach threads), jobs per sequencer state (candidate, referral_pending, ready_to_apply, applied, expired, failed), the last run of each plugin, and failing boards.', annotations: readOnly },
    () => run(async () => ({ ...(await api.get<object>('/api/pipeline')), stats: await api.get('/api/stats') })),
  );

  server.registerTool(
    'list_jobs',
    {
      title: 'List jobs',
      description:
        'Search canonical jobs (India only), ranked by match score for the active profile. view: ranked (LLM-scored), all, unscored, excluded, unclear (remote with no country; waiting for the user to keep or drop).',
      inputSchema: {
        q: z.string().optional().describe('Title contains'),
        company: z.string().optional(),
        location: z.string().optional(),
        remote: z.array(z.enum(['remote', 'hybrid', 'onsite'])).optional(),
        view: z.enum(['ranked', 'all', 'unscored', 'excluded', 'unclear']).default('ranked'),
        minScore: z.number().int().min(0).max(100).optional(),
        limit: z.number().int().min(1).max(100).default(20),
      },
      annotations: readOnly,
    },
    (a) =>
      run(() =>
        api.get('/api/jobs', {
          q: a.q,
          company: a.company,
          location: a.location,
          remote: a.remote?.join(','),
          method: { ranked: 'llm,keyword', all: undefined, unscored: 'unscored', excluded: 'filtered,prefilter', unclear: undefined }[a.view],
          scope: a.view === 'unclear' ? 'unclear' : undefined,
          minScore: a.minScore,
          limit: a.limit,
        }),
      ),
  );

  server.registerTool(
    'get_job',
    { title: 'Get job', description: 'Full job: description, match reasoning, contacts at the company, drafts, and outreach threads.', inputSchema: { id: z.string().uuid() }, annotations: readOnly },
    ({ id }) => run(async () => ({ ...(await api.get<object>(`/api/jobs/${id}`)), outreach: await api.get(`/api/jobs/${id}/outreach`) })),
  );

  server.registerTool(
    'run_source',
    {
      title: 'Run source',
      description: 'Queue a fetch of job boards. pluginId: source-greenhouse | source-lever | source-ashby | source-workday | source-smartrecruiters | source-successfactors | source-taleo (omit for all); company narrows to one company.',
      inputSchema: { pluginId: z.enum(['source-greenhouse', 'source-lever', 'source-ashby', 'source-workday', 'source-smartrecruiters', 'source-successfactors', 'source-taleo']).optional(), company: z.string().optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    (a) => run(() => api.send('POST', '/api/sources/run', { ...(a.pluginId ? { atsType: SOURCE_ATS[a.pluginId] } : {}), ...(a.company ? { company: a.company } : {}) })),
  );

  server.registerTool(
    'review_queue',
    {
      title: 'Review queue',
      description: 'Drafts waiting for the user: pending (needs a decision) and approved (queued to send). Each has the full email text.',
      inputSchema: { limit: z.number().int().min(1).max(200).default(50), status: z.array(z.enum(['pending', 'approved', 'failed', 'executed', 'rejected', 'cancelled'])).optional() },
      annotations: readOnly,
    },
    (a) => run(() => api.get('/api/review', { limit: a.limit, status: a.status?.join(',') })),
  );

  server.registerTool(
    'edit_draft',
    {
      title: 'Edit draft',
      description: 'Change a pending draft before the user reviews it (subject, body, recipient). Never invent experience: keep claims to the profile facts.',
      inputSchema: { id: z.string().uuid(), subject: z.string().min(1).optional(), body: z.string().min(1).optional(), to: z.string().email().optional(), toName: z.string().optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ id, ...patch }) => run(() => api.send('PATCH', `/api/review/${id}`, patch)),
  );

  server.registerTool(
    'outreach_drafts_list',
    {
      title: 'List outreach session drafts',
      description:
        "The drafts of one outreach import session (cold emails per contact: `cold_simple` and `cold_research`, the researched one has `draft.research`). Each has the full text, `draft.gate` ({ passed, problems } from the review gate: 110-170 words, polite, one ask) and its status. Filter by company or status (default pending). Drafts are written by the drafting job; to change them use outreach_draft_update. You can never approve.",
      inputSchema: {
        sessionId: z.string().uuid(),
        companyId: z.string().uuid().optional(),
        status: z.array(z.enum(['pending', 'approved', 'failed', 'executed', 'rejected', 'cancelled'])).default(['pending']),
        limit: z.number().int().min(1).max(500).default(100),
      },
      annotations: readOnly,
    },
    (a) => run(() => api.get('/api/review', { kind: 'outreach', session: a.sessionId, company: a.companyId, status: a.status.join(','), limit: a.limit })),
  );

  server.registerTool(
    'outreach_draft_update',
    {
      title: 'Change outreach session drafts',
      description:
        "Change pending drafts of an outreach session. Either give new `subject`/`body` (applied to every id, then re-checked by the gate), or an `instruction` such as 'shorter, ask for a call': the LLM rewrites each draft keeping its facts and the gate checks it again. Each draft's result is reported separately. This never approves or sends anything: the user approves in the Review tab.",
      inputSchema: {
        itemIds: z.array(z.string().uuid()).min(1).max(50),
        sessionId: z.string().uuid(),
        subject: z.string().min(1).optional(),
        body: z.string().min(1).optional(),
        instruction: z.string().min(1).max(1000).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ itemIds, sessionId, subject, body, instruction }) => {
      if (subject === undefined && body === undefined) {
        // The server answers 400 without an instruction, so a call with nothing to change is an error, not a no-op.
        return run(() => api.send('POST', `/api/outreach-sessions/${sessionId}/rewrite`, { itemIds, ...(instruction ? { instruction } : {}) }));
      }
      if (instruction) return fail('Give either subject/body or an instruction, not both.');
      const results = [];
      for (const id of itemIds) {
        try {
          // Only drafts of the named session: a plain PATCH would edit any pending review item.
          const item = await api.get<{ outreachSessionId: string | null }>(`/api/review/${id}`);
          if (item.outreachSessionId !== sessionId) throw new Error(`review item ${id} is not a draft of session ${sessionId}`);
          results.push({ id, ok: true, gate: (await api.send<{ draft: { gate: unknown } }>('PATCH', `/api/review/${id}`, { ...(subject ? { subject } : {}), ...(body ? { body } : {}) })).draft.gate });
        } catch (err) {
          results.push({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      }
      return ok({ results });
    },
  );

  server.registerTool(
    'approve',
    {
      title: 'Approve (sends email)',
      description:
        'Approve a pending draft so it will be SENT from the user\'s Gmail. This is the only action with an external side effect. ' +
        'Only call it when the user has explicitly told you to approve this specific draft in this conversation; never on your own initiative. ' +
        'The user is asked to confirm. overrideCompanyCap bypasses the 2-people-per-company-per-week limit and needs the user\'s explicit request.',
      inputSchema: { id: z.string().uuid(), overrideCompanyCap: z.boolean().default(false) },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    async ({ id, overrideCompanyCap }) => {
      let item: DraftLike;
      try {
        item = await api.get<DraftLike>(`/api/review/${id}`);
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
      if (item.status !== 'pending') return fail(`This draft is ${item.status}, not pending.`);
      // Ask the human directly when the client supports it; the tool-call
      // permission prompt is the confirmation otherwise.
      if (server.server.getClientCapabilities()?.elicitation) {
        const d = item.draft;
        const message =
          d.channel === 'linkedin'
            ? `Send a LinkedIn connection request from your dedicated account?\n\nTo: ${d.toName} <${d.profileUrl}>\n\n${d.note}`
            : item.kind === 'attention'
              ? `Mark this as fixed and resume?\n\n${d.title}\n${d.message}`
              : item.kind === 'application'
                ? `Submit this job application?\n\n${d.title ?? ''}\n${d.jobUrl ?? ''}`
                : `Send this email from your Gmail?\n\nTo: ${d.toName} <${d.to}>${item.contactEmailConfidence != null && item.contactEmailConfidence < 1 ? ` (address ${Math.round(item.contactEmailConfidence * 100)}% sure)` : ''}\n` +
                  `Subject: ${d.subject}\n\n${d.body}${overrideCompanyCap ? '\n\n(Overrides the per-company weekly limit.)' : ''}`;
        const res = await server.server.elicitInput({
          message,
          requestedSchema: {
            type: 'object',
            properties: { confirm: { type: 'boolean', title: 'Approve and queue for sending' } },
            required: ['confirm'],
          },
        });
        if (res.action !== 'accept' || res.content?.confirm !== true) return ok({ approved: false, reason: `user ${res.action === 'accept' ? 'did not confirm' : res.action}` });
      }
      return run(() => api.send('POST', `/api/review/${id}/approve`, { overrideCompanyCap }));
    },
  );

  server.registerTool(
    'reject',
    {
      title: 'Reject draft',
      description: 'Reject a pending draft, or cancel an approved one before it is sent.',
      inputSchema: { id: z.string().uuid(), reason: z.string().max(500).optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ id, reason }) => run(() => api.send('POST', `/api/review/${id}/reject`, reason ? { reason } : {})),
  );

  server.registerTool(
    'add_company',
    {
      title: 'Add company',
      description: 'Add a company and (optionally) its job board. atsType + boardToken, e.g. greenhouse/airbnb, lever/netflix, ashby/linear, workday/walmart.wd5/WalmartExternal, smartrecruiters/Visa.',
      inputSchema: {
        name: z.string().min(1),
        atsType: z.enum(['greenhouse', 'lever', 'ashby', 'workday', 'smartrecruiters', 'successfactors', 'taleo', 'careers_page', 'other']).optional(),
        boardToken: z.string().min(1).optional(),
        domain: z.string().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (a) => run(() => api.send('POST', '/api/companies', a)),
  );

  server.registerTool(
    'fan_out_referrals',
    {
      title: 'Fan out referral asks',
      description:
        'Draft N short referral asks (default 10) to distinct people at the job\'s company — email, or LinkedIn when there is no usable address. Respects the per-contact cooldown. Drafts only: nothing is sent until the user approves.',
      inputSchema: { jobId: z.string().uuid(), count: z.number().int().min(1).max(50).optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    ({ jobId, count }) => run(() => api.send('POST', `/api/jobs/${jobId}/referrals/fanout`, count ? { count } : {})),
  );

  server.registerTool(
    'referral_status',
    {
      title: 'Referral batch status',
      description: "A job's referral batch: each ask, its channel (email/LinkedIn), and whether it was approved, sent, or replied.",
      inputSchema: { jobId: z.string().uuid() },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ jobId }) => run(() => api.get(`/api/jobs/${jobId}/referrals`)),
  );

  server.registerTool(
    'infer_deadline',
    {
      title: 'Infer application deadline',
      description: "Estimate when applications for a job close, using an LLM with web search; stores the date, confidence, rationale and cited sources on the job (one LLM call).",
      inputSchema: { jobId: z.string().uuid() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    ({ jobId }) => run(() => api.send('POST', `/api/jobs/${jobId}/deadline`, {})),
  );

  server.registerTool(
    'draft_application',
    {
      title: 'Draft a job application',
      description:
        'Prepare an application for a Greenhouse/Lever/Ashby job: maps the form from the profile and the tailored resume, screenshots the filled form (never submits). The user approves it in the review queue; unanswered required questions must be filled there first.',
      inputSchema: { jobId: z.string().uuid() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    ({ jobId }) => run(() => api.send('POST', `/api/jobs/${jobId}/apply`, {})),
  );

  server.registerTool(
    'advance_job',
    {
      title: 'Advance a job in the pipeline',
      description:
        'Manual override for the referral-first sequencer: push a job one step (not in pipeline → candidate → fan out referral asks → ready_to_apply → applied, the last meaning the user applied by hand). Drafts only; nothing is sent without approval.',
      inputSchema: { jobId: z.string().uuid() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    ({ jobId }) => run(() => api.send('POST', `/api/jobs/${jobId}/advance`, {})),
  );

  server.registerTool(
    'expire_job',
    {
      title: 'Give up on a job',
      description: 'Mark a job expired in the pipeline with a reason (e.g. "role filled", "not interested"). The sequencer stops working on it.',
      inputSchema: { jobId: z.string().uuid(), reason: z.string().min(1).max(300) },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ jobId, reason }) => run(() => api.send('POST', `/api/jobs/${jobId}/expire`, { reason })),
  );

  server.registerTool(
    'discover_ats',
    {
      title: 'Discover ATS',
      description:
        "Detect which ATS (Greenhouse, Lever, Ashby, Workday, SmartRecruiters, SuccessFactors, Taleo) a company uses, from its careers pages (robots.txt respected) and public ATS APIs. Pass a domain when known. save=true adds the company and its detected boards.",
      inputSchema: {
        companyName: z.string().min(1).optional(),
        domain: z.string().min(3).optional(),
        save: z.boolean().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    ({ companyName, domain, save }) =>
      run(() =>
        api.send('POST', '/api/companies/discover-ats', {
          ...(companyName ? { name: companyName } : {}),
          ...(domain ? { domain } : {}),
          ...(save ? { save } : {}),
        }),
      ),
  );

  server.registerTool(
    'discover_companies',
    {
      title: 'Discover companies',
      description:
        'Crawl a public company list (yc, gcc-journal, wellfound, internshala, hirect), detect each new company\'s ATS and add it. Runs in the background; check recent_companies for results.',
      inputSchema: {
        list: z.enum(['yc', 'gcc-journal', 'wellfound', 'internshala', 'hirect']),
        maxNew: z.number().int().positive().max(1000).optional(),
        dryRun: z.boolean().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    (a) => run(() => api.send('POST', '/api/discovery/run', a)),
  );

  server.registerTool(
    'recent_companies',
    {
      title: 'Recently discovered companies',
      description: 'Companies added by discovery in the last N days (default 7), with their detected boards.',
      inputSchema: { days: z.number().int().min(1).max(90).optional() },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ days }) => run(() => api.get(`/api/companies/discovered${days ? `?days=${days}` : ''}`)),
  );

  server.registerTool(
    'find_companies',
    {
      title: 'Find companies (company universe)',
      description:
        'Query every company with an office in India that may employ engineers (GLEIF register + YC, Wikipedia unicorns/IT companies, VC portfolios, GCC directory, and companies Quarry already tracks), whether or not it is hiring. ' +
        'tech: likely (IT industry code, a tech list, or a job board in Quarry) | possible (foreign-owned, R&D/electronics/telecom code, or a non-tech list entry) | unknown. ' +
        'segments: gcc, mnc (Indian entity of a foreign company), big-tech, startup, funded, unicorn, listed, it-services. ' +
        'lists: gleif, yc, wikipedia:unicorns, wikipedia:it, gcc-journal, vc:<name> ("vc:" matches every VC list). hqCountry: IN | foreign | ISO-2. ' +
        'Returns total and a page of rows (id, name, domain, segments, cities, founded year, industry, investors, open jobs, contacts, priority).',
      inputSchema: {
        q: z.string().optional().describe('Name, domain or registered legal name contains'),
        tech: z.array(z.enum(['likely', 'possible', 'unknown'])).optional().describe('Default: any'),
        segments: z.array(z.string()).optional(),
        segmentsAll: z.boolean().optional().describe('Require every segment (default: any of them)'),
        cities: z.array(z.string()).optional().describe('Indian cities, e.g. Bengaluru, Pune, Gurugram'),
        states: z.array(z.string()).optional(),
        lists: z.array(z.string()).optional(),
        investors: z.array(z.string()).optional().describe('e.g. "Peak XV", "Y Combinator"'),
        industry: z.array(z.string()).optional(),
        hqCountry: z.string().optional(),
        listed: z.boolean().optional(),
        foundedFrom: z.number().int().optional(),
        foundedTo: z.number().int().optional(),
        sizeBands: z.array(z.enum(['1-50', '51-200', '201-1000', '1001-5000', '5000+'])).optional(),
        priority: z.array(z.enum(['high', 'normal', 'low', 'none'])).optional(),
        hasJobs: z.boolean().optional().describe('Has open India jobs in Quarry'),
        hasContacts: z.boolean().optional(),
        sort: z.enum(['name', 'founded', 'jobs', 'recent']).default('name'),
        limit: z.number().int().min(1).max(200).default(50),
        offset: z.number().int().min(0).default(0),
      },
      annotations: readOnly,
    },
    (a) =>
      run(() =>
        api.get(
          '/api/universe/companies',
          Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : typeof v === 'boolean' ? String(v) : v])) as Record<string, string | number>,
        ),
      ),
  );

  server.registerTool(
    'get_company',
    {
      title: 'Get company',
      description: 'One company from the universe: metadata, why it counts as tech, registered legal entities (CIN, parent), the lists that name it, job boards, open jobs and contact counts.',
      inputSchema: { id: z.string().uuid() },
      annotations: readOnly,
    },
    ({ id }) => run(() => api.get(`/api/companies/${id}`)),
  );

  server.registerTool(
    'tag_company',
    {
      title: 'Tag or exclude a company',
      description: 'Add/remove tags on a company (e.g. gcc, fintech). The tag "excluded" stops fetching its boards and re-checking its ATS.',
      inputSchema: { companyId: z.string().uuid(), add: z.array(z.string().min(1)).optional(), remove: z.array(z.string().min(1)).optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ companyId, add, remove }) => run(() => api.send('POST', `/api/companies/${companyId}/tags`, { add: add ?? [], remove: remove ?? [] })),
  );

  server.registerTool(
    'add_contact',
    {
      title: 'Add contact',
      description: 'Add a person at a company (e.g. the hiring manager). Email optional; it can be inferred with find_emails.',
      inputSchema: { company: z.string().min(1), name: z.string().min(1), role: z.string().optional(), email: z.string().email().optional(), domain: z.string().optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (a) => run(() => api.send('POST', '/api/contacts', a)),
  );

  server.registerTool(
    'find_emails',
    {
      title: 'Find emails',
      description: "Infer contacts' emails from the company's address pattern (MX-checked, no SMTP probing). Returns confidence per address.",
      inputSchema: { companyId: z.string().uuid().optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    (a) => run(() => api.send('POST', '/api/contacts/enrich', a)),
  );

  server.registerTool(
    'draft_outreach',
    {
      title: 'Draft outreach email',
      description: 'Draft a job-specific email to a contact into the review queue. Sends nothing; the user reviews and approves.',
      inputSchema: { contactId: z.string().uuid(), jobId: z.string().uuid().optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (a) => run(() => api.send('POST', '/api/outreach/draft', a)),
  );

  server.registerTool(
    'profile_get',
    { title: 'Get profile', description: 'The active profile: preferences and the fact bank (ids, kinds, content).', annotations: readOnly },
    () => run(() => api.get('/api/profile')),
  );

  server.registerTool(
    'run_autopilot',
    {
      title: 'Run autopilot',
      description:
        'LLM-in-the-loop: walk top-ranked jobs, tailor + draft, auto-approve high-confidence ones. Low-confidence items are left pending in the review queue for the human. Honors the server\'s dryRun mode: only MODE=live actually sends.',
      inputSchema: { limit: z.number().int().min(1).max(100).optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (a) => run(() => api.send('POST', '/api/autopilot/run', { ...(a.limit ? { limit: a.limit } : {}) })),
  );

  server.registerTool(
    'tailor_resume',
    {
      title: 'Tailor resume for a job',
      description:
        'Produce a grounded, one-page resume PDF for a job: LLM selects + rephrases facts; validator drops any bullet that invents experience. Returns the variant row (with validation report).',
      inputSchema: { jobId: z.string().uuid() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ jobId }) => run(() => api.send('POST', `/api/jobs/${jobId}/tailor`)),
  );

  server.registerTool(
    'list_resume_variants',
    {
      title: 'List resume variants for a job',
      description: 'All tailored resume variants for the job, newest first (with validation report and PDF availability).',
      inputSchema: { jobId: z.string().uuid() },
      annotations: readOnly,
    },
    ({ jobId }) => run(() => api.get(`/api/jobs/${jobId}/resume-variants`)),
  );

  server.registerTool(
    'profile_update_fact',
    {
      title: 'Update profile fact',
      description:
        'Create or edit one fact in profile/facts.yaml (comments are kept) and reload the profile. Only record facts the user has stated; never embellish.',
      inputSchema: {
        id: z.string().regex(/^[a-z0-9][a-z0-9-_.]*$/),
        kind: z.enum(['project', 'experience', 'education', 'skill', 'achievement']).optional(),
        content: z.string().min(1).optional(),
        metrics: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
        tags: z.array(z.string()).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ id, ...patch }) => run(() => api.send('PATCH', `/api/profile/facts/${encodeURIComponent(id)}`, patch)),
  );

  // Phase 22: the orchestrator.
  server.registerTool(
    'health_status',
    { title: 'Health status', description: "The orchestrator's view: LLM spend today vs budget (and whether LLM steps are paused), incident counts, code fixes in 7 days, paused plugins, tenant overrides.", annotations: readOnly },
    () => run(() => api.get('/api/orchestrator')),
  );

  server.registerTool(
    'list_incidents',
    {
      title: 'List incidents',
      description: 'Problems the monitor found (board errors, failing applications, stuck jobs, LLM budget, bounces, captchas/login walls), with the expert diagnosis and the action log.',
      inputSchema: { status: z.array(z.enum(['open', 'acting', 'verifying', 'resolved', 'escalated'])).optional(), limit: z.number().int().min(1).max(200).default(50) },
      annotations: readOnly,
    },
    ({ status, limit }) => run(() => api.get('/api/incidents', { ...(status?.length ? { status: status.join(',') } : {}), limit })),
  );

  server.registerTool(
    'run_orchestrator',
    {
      title: 'Run the orchestrator',
      description: 'One orchestrator pass now: health checks → incidents → expert plan → ops actions (pause/resume a board or plugin, requeue, advance/expire stuck jobs, budget pause, attention items). Never sends or submits.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    () => run(() => api.send('POST', '/api/orchestrator/run')),
  );

  server.registerTool(
    'list_gmail_accounts',
    {
      title: 'List Gmail accounts',
      description:
        "The user's connected Gmail accounts (alias user1/user2/…, address, connected or the error, which one is the default sender) with today's sent and scheduled counts per account. Read-only; tokens are never exposed. Accounts are added with `quarry gmail auth` by the user.",
      annotations: readOnly,
    },
    () => run(() => api.get('/api/gmail/accounts')),
  );

  server.registerTool(
    'list_standby',
    {
      title: 'List standby and bounced mails',
      description:
        'Bounce backfill: the standby pool (pre-approved compose mails that are scheduled only when another mail bounces; standbyForDomain / standbyRank give the order) or, with status "bounced", compose mails that bounced (bounceReason, bouncedAt, replacedByTo). Read-only.',
      inputSchema: { status: z.enum(['standby', 'bounced']).default('standby'), limit: z.number().int().min(1).max(200).default(50) },
      annotations: readOnly,
    },
    (a) => run(() => api.get('/api/sent-emails', { status: a.status, limit: a.limit })),
  );

  server.registerTool(
    'resolve_incident',
    {
      title: 'Resolve an incident',
      description: 'Mark an incident resolved (after you or the user fixed it by hand).',
      inputSchema: { id: z.string().uuid(), note: z.string().max(500).optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ id, note }) => run(() => api.send('POST', `/api/incidents/${id}/resolve`, note ? { note } : {})),
  );

  server.registerTool(
    'resume_plugin',
    {
      title: 'Resume a paused plugin',
      description: 'Clear the pause the orchestrator put on a plugin (e.g. actor-apply-workday, actor-gmail-outreach).',
      inputSchema: { pluginId: z.string().min(1) },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ pluginId }) => run(() => api.send('POST', `/api/ops/plugins/${encodeURIComponent(pluginId)}/resume`)),
  );

  server.registerTool(
    'add_job',
    {
      title: 'Add a job from a link',
      description:
        'Add a job the user found (any site): fetch the posting first (WebFetch), then pass the company, title, the URL and the full job description text. It becomes a normal job (deduped), so tailor_resume, fan_out_referrals and draft_application work on the returned jobId.',
      inputSchema: {
        company: z.string().min(1),
        title: z.string().min(1),
        url: z.string().url(),
        description: z.string().min(1).describe('The job description as plain text/markdown, as complete as the page gives it'),
        locations: z.array(z.string()).optional(),
        remotePolicy: z.enum(['remote', 'hybrid', 'onsite']).optional(),
        applyUrl: z.string().url().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => run(() => api.send('POST', '/api/jobs', args)),
  );

  server.registerTool(
    'onboarding_start',
    {
      title: 'Start onboarding',
      description:
        "Turn the user's resumes, GitHub links and a few lines about them into their resume/ content (the Set up flow). The LLM drafts the heading, education, jobs and projects from the sources; anything the sources do not back is left out and listed in `dropped`. The result is only staged (data/onboarding/<id>/): show the user the projects, experience and dropped items, ask which to keep, and only then call onboarding_apply. Never invent or fill in facts yourself.",
      inputSchema: {
        about: z.string().default('').describe('Name, target roles, cities, in the user\'s words'),
        links: z.array(z.string()).default([]).describe('GitHub repo URLs, a GitHub profile URL (its 8 newest non-fork repos), or other links (only recorded)'),
        files: z.array(z.string()).default([]).describe('Local paths of resumes: .pdf, .tex, .txt or .md'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    (a) =>
      run(async () => {
        const form = new FormData();
        form.append('about', a.about);
        for (const link of a.links) form.append('links[]', link);
        for (const file of a.files) form.append('files', new Blob([await readFile(file)]), basename(file));
        return api.sendForm('/api/onboarding/start', form);
      }),
  );

  server.registerTool(
    'onboarding_apply',
    {
      title: 'Apply onboarding to resume/',
      description:
        "Write a staged onboarding (the id from onboarding_start) into the user's resume/ folder. An existing resume/ is copied to data/backups/ first. Call it only after the user has seen what was found and said which projects/experience to keep (omit a list for all of them, [] for none).",
      inputSchema: {
        id: z.string().uuid(),
        projects: z.array(z.string()).optional().describe('Project keys to write; all when omitted'),
        experience: z.array(z.string()).optional().describe('Experience keys to write; all when omitted'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ id, ...selection }) => run(() => api.send('POST', `/api/onboarding/${id}/apply`, selection)),
  );

  server.registerTool(
    'onboarding_status',
    {
      title: 'Onboarding status',
      description: 'Whether resume/ is set up and loads (resumeReady). false means onboarding has not been done yet.',
      annotations: readOnly,
    },
    () => run(() => api.get('/api/onboarding/status')),
  );

  return server;
}
