import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DB } from '@quarry/db';
import {
  commitStoredImport,
  defaultSenderAddress,
  mappingSchema,
  previewImportRows,
  rewriteSessionDrafts,
  saveMapping,
  saveUpload,
  sessionProgress,
  startDrafting,
  startOutreachSession,
  type OutreachDeps,
} from '@quarry/core';

// Outreach import: upload any spreadsheet, map its columns by hand, preview the
// rows with their status, commit them, then open a drafting session over some
// of the companies, then draft emails for them in the background (docs/outreach-drafting.md).
// Nothing here sends: approving a draft (the review routes) is what schedules it.

export interface OutreachImportRouteOptions {
  db: DB;
  /** Where uploads are kept (`data/imports/<id>/`). */
  importsDir: string;
  /** Gmail accounts, for "already contacted from which account" and the sessions' sending account. */
  outreachDeps?: () => Promise<OutreachDeps>;
  /** Queue the drafting job of a session (the server's pg-boss); absent in tests that don't need it. */
  enqueueDrafting?: (sessionId: string) => Promise<unknown>;
}

const MAX_UPLOAD = 10 * 1024 * 1024;
const idParams = z.object({ id: z.string().uuid() });

export function registerOutreachImportRoutes(app: FastifyInstance, o: OutreachImportRouteOptions): void {
  const { db } = o;

  /** The default account's address: whose mail a log row without a sender is. Null when Gmail isn't configured. */
  const defaultFrom = async (): Promise<string | null> => {
    const deps = o.outreachDeps ? await o.outreachDeps().catch(() => null) : null;
    return deps ? defaultSenderAddress(deps) : null;
  };

  app.post('/api/outreach-import/upload', async (req, reply) => {
    const file = await (req as unknown as { file: () => Promise<{ toBuffer: () => Promise<Buffer>; filename: string } | undefined> }).file();
    if (!file) return reply.status(400).send({ error: 'no_file' });
    const data = await file.toBuffer();
    if (data.length > MAX_UPLOAD) return reply.status(413).send({ error: 'too_large', message: 'max 10MB' });
    return reply.status(201).send(await saveUpload(o.importsDir, { data, filename: file.filename }));
  });

  app.put('/api/outreach-import/:id/mapping', async (req) => {
    const { id } = idParams.parse(req.params);
    const body = z.object({ sheet: z.string().min(1).max(200), mapping: mappingSchema }).strict().parse(req.body ?? {});
    return saveMapping(o.importsDir, id, body);
  });

  app.get('/api/outreach-import/:id/rows', async (req) => {
    const { id } = idParams.parse(req.params);
    return previewImportRows(db, o.importsDir, id, await defaultFrom());
  });

  app.post('/api/outreach-import/:id/commit', async (req) => {
    const { id } = idParams.parse(req.params);
    const body = z
      .object({ rowNos: z.array(z.number().int().positive()).max(20000).optional(), includeAlreadyContacted: z.boolean().optional() })
      .strict()
      .parse(req.body ?? {});
    return commitStoredImport(db, o.importsDir, id, await defaultFrom(), body);
  });

  app.post('/api/outreach-sessions', async (req, reply) => {
    const body = z
      .object({ importId: z.string().uuid(), companyIds: z.array(z.string().uuid()).min(1).max(500), sendingAccount: z.string().trim().min(1).max(320) })
      .strict()
      .parse(req.body ?? {});
    if (!o.outreachDeps) throw Object.assign(new Error('Gmail is not configured on this server'), { statusCode: 503 });
    const { session, conflicts } = await startOutreachSession(await o.outreachDeps(), body);
    if (!session) {
      return reply.status(409).send({
        error: 'account_conflict',
        message: `${conflicts.length} contact(s) were first emailed from another account; mail them from that account or drop them`,
        conflicts,
      });
    }
    return reply.status(201).send(session);
  });

  /** The session with each company's progress: status, research done, resume, drafts written, error. */
  app.get('/api/outreach-sessions/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    return sessionProgress(db, id);
  });

  /** Start drafting (`draft` → `drafting`, 409 otherwise) and queue the job; poll the session for progress. */
  app.post('/api/outreach-sessions/:id/draft', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    if (!o.enqueueDrafting) throw Object.assign(new Error('background jobs are not available on this server'), { statusCode: 503 });
    await startDrafting(db, id);
    await o.enqueueDrafting(id);
    return reply.status(202).send(await sessionProgress(db, id));
  });

  /** Apply one instruction to pending drafts of the session (the LLM rewrites, the gate re-checks); never approves. */
  app.post('/api/outreach-sessions/:id/rewrite', async (req) => {
    const { id } = idParams.parse(req.params);
    const body = z.object({ itemIds: z.array(z.string().uuid()).min(1).max(50), instruction: z.string().trim().min(1).max(1000) }).strict().parse(req.body ?? {});
    if (!o.outreachDeps) throw Object.assign(new Error('the LLM is not configured on this server'), { statusCode: 503 });
    const deps = await o.outreachDeps();
    return { results: await rewriteSessionDrafts({ db, llm: deps.llm }, id, body.itemIds, body.instruction) };
  });
}
