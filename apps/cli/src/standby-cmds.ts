import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { listSentEmails, type DB } from '@quarry/db';
import {
  COMPOSE_PURPOSES,
  cancelScheduled,
  composeSend,
  detectComposeBounces,
  type ComposeDeps,
} from '@quarry/core';
import { fmtDate, table } from './format.js';
import { CmdError, type CmdCtx } from './outreach-cmds.js';
import { outreachDeps } from './runtime.js';

// Bounce backfill from the CLI:
//   quarry standby list | add <built.json> [--for-domain d] [--rank n] [--attach <uploadId>] [--from <account>] [--purpose apply] [--yes] | remove <id>
//   quarry bounces [--detect] [--live]
// `add` puts each mail through the same compose send path (one approved review
// item per mail) with standby: true, so nothing is sent until a mail bounces.

export const STANDBY_SUBCOMMANDS = ['list', 'add', 'remove'] as const;

export interface StandbyValues {
  'for-domain'?: string | undefined;
  rank?: string | undefined;
  attach?: string | undefined;
  from?: string | undefined;
  purpose?: string | undefined;
  yes?: boolean | undefined;
  detect?: boolean | undefined;
  live?: boolean | undefined;
  limit?: string | undefined;
}

/** One mail of a `data/batch_*.built.json` file. */
const builtMailSchema = z.object({
  to: z.string().trim().min(3),
  company: z.string().trim().default(''),
  role: z.string().trim().default(''),
  subject: z.string(),
  body: z.string(),
  toName: z.string().trim().optional(),
});

/** An upload from the Compose tab (data/compose-attachments/<id>/), resolved like the server does. */
async function resolveUpload(dir: string, uploadId: string) {
  if (!z.string().uuid().safeParse(uploadId).success)
    throw new CmdError(`--attach expects an upload id (uuid), got "${uploadId}"`);
  const d = join(dir, uploadId);
  const meta = await readFile(join(d, '.meta.json'), 'utf8')
    .then((s) => JSON.parse(s) as { filename: string; contentType: string })
    .catch(() => null);
  const files: string[] = await readdir(d).catch(() => []);
  if (!meta || !files.includes(meta.filename))
    throw new CmdError(
      `upload ${uploadId} is not in ${dir}; attach the file on the Compose tab first`,
    );
  return {
    filename: meta.filename,
    contentType: meta.contentType,
    path: resolve(d, meta.filename),
    resumeVariantId: null,
  };
}

export async function standbyCommand(
  sub: string | undefined,
  arg: string | undefined,
  values: StandbyValues,
  c: CmdCtx,
  opts: { attachmentsDir?: string; deps?: ComposeDeps } = {},
): Promise<number> {
  const { db, out } = c;
  if (!sub || sub === 'list') {
    const rows = await listSentEmails(db, {
      status: ['standby'],
      limit: Number(values.limit ?? 200),
    });
    if (!rows.length) {
      out('The standby pool is empty. Add mails with `quarry standby add <built.json>`.');
      return 0;
    }
    const ordered = [...rows].sort(
      (a, b) =>
        (a.standbyRank ?? Infinity) - (b.standbyRank ?? Infinity) ||
        a.createdAt.getTime() - b.createdAt.getTime(),
    );
    out(
      table(ordered, [
        { header: 'id', value: (r) => r.id.slice(0, 8) },
        { header: 'to', value: (r) => r.toAddress },
        { header: 'for domain', value: (r) => r.standbyForDomain ?? '' },
        { header: 'rank', value: (r) => (r.standbyRank === null ? '' : String(r.standbyRank)) },
        { header: 'from', value: (r) => r.fromAddress ?? 'any account' },
        { header: 'subject', value: (r) => r.subject, max: 60 },
        { header: 'added', value: (r) => fmtDate(r.createdAt) },
      ]),
    );
    out(
      `${rows.length} standby mail(s). One is scheduled from the bounced mail's account when a compose mail bounces (outreach.backfill.enabled).`,
    );
    return 0;
  }

  if (sub === 'remove') {
    if (!arg) throw new CmdError('usage: quarry standby remove <id>');
    const id = await resolveSentEmailId(db, arg, 'standby');
    const deps = opts.deps ?? ({ ...(await outreachDeps({ ...c })) } as ComposeDeps);
    const row = await cancelScheduled(deps, id);
    out(`removed ${row.toAddress} from the standby pool`);
    return 0;
  }

  if (sub === 'add') {
    if (!arg)
      throw new CmdError(
        'usage: quarry standby add <built.json> [--for-domain d] [--rank n] [--attach <uploadId>] [--from <account>] [--purpose apply] [--yes]',
      );
    const purpose = values.purpose ?? 'apply';
    if (!(COMPOSE_PURPOSES as readonly string[]).includes(purpose))
      throw new CmdError(`--purpose must be one of ${COMPOSE_PURPOSES.join(', ')}`);
    const parsed = z
      .array(builtMailSchema)
      .min(1)
      .safeParse(JSON.parse(await readFile(resolve(arg), 'utf8')));
    if (!parsed.success)
      throw new CmdError(
        `${arg}: expected an array of {to, company, role, subject, body}: ${parsed.error.issues[0]?.message ?? 'invalid'}`,
      );
    const rank = values.rank !== undefined ? Number(values.rank) : null;
    if (rank !== null && !Number.isInteger(rank)) throw new CmdError('--rank must be an integer');
    const attachments = values.attach
      ? [
          await resolveUpload(
            opts.attachmentsDir ?? resolve('data/compose-attachments'),
            values.attach,
          ),
        ]
      : [];
    // Gmail is connected only to resolve --from; nothing is sent here.
    const base = opts.deps ?? ((await outreachDeps({ ...c, gmail: !!values.from })) as ComposeDeps);
    const signature =
      (c.config.plugins['actor-gmail-outreach'] as { signature?: string } | undefined)?.signature ??
      '';
    const deps: ComposeDeps = { ...base, ...(base.signature === undefined ? { signature } : {}) };
    let added = 0;
    let problems = 0;
    for (const [i, m] of parsed.data.entries()) {
      const r = await composeSend(deps, {
        form: {
          purpose,
          about: m.role,
          role: purpose === 'apply' ? m.role.slice(0, 200) : '',
          length: 'full',
        },
        recipients: [
          {
            to: m.to,
            toName: m.toName ?? '',
            company: m.company,
            subject: m.subject,
            body: m.body,
            attachments,
          },
        ],
        standby: true,
        standbyForDomain: values['for-domain']?.trim().toLowerCase() || null,
        standbyRank: rank === null ? null : rank + i,
        ignoreWarnings: !!values.yes,
        from: values.from ?? null,
      });
      const res = r.results[0]!;
      if (res.status === 'standby') {
        added++;
        out(
          `+ ${m.to}  (${res.sentEmailId!.slice(0, 8)})${res.warnings.length ? `  warnings: ${res.warnings.join('; ')}` : ''}`,
        );
      } else {
        problems++;
        const why =
          res.status === 'warnings'
            ? `${res.warnings.join('; ')} (pass --yes to add anyway)`
            : res.blocking.join('; ');
        out(`- ${m.to}: ${res.status}: ${why}`);
      }
    }
    out(`${added} added to the standby pool${problems ? `, ${problems} not added` : ''}.`);
    return problems && !added ? 1 : 0;
  }
  throw new CmdError('usage: quarry standby list | add <built.json> | remove <id>');
}

export async function bouncesCommand(
  values: StandbyValues,
  c: CmdCtx,
  opts: { deps?: ComposeDeps } = {},
): Promise<number> {
  const { db, out } = c;
  if (values.detect) {
    const deps =
      opts.deps ??
      ((await outreachDeps({
        ...c,
        gmail: true,
        ...(values.live ? { live: true } : {}),
      })) as ComposeDeps);
    const r = await detectComposeBounces(deps);
    if (r.skipped) out(`skipped: ${r.skipped}`);
    out(
      `checked ${r.checked} sent compose mail(s) · ${r.bounced.length} new bounce(s)${r.ambiguous.length ? ` · ${r.ambiguous.length} ambiguous (not marked)` : ''}`,
    );
    for (const e of r.errors) out(`  ! ${e}`);
    if (r.backfill.skipped) out(`backfill: ${r.backfill.skipped}`);
    for (const o of r.backfill.outcomes) {
      out(
        `  ${o.bouncedTo} → ${o.status}${o.standbyTo ? ` ${o.standbyTo}` : ''}${o.at ? ` at ${o.at}` : ''}${o.reason ? ` (${o.reason})` : ''}`,
      );
    }
  }
  const rows = await listSentEmails(db, {
    status: ['bounced'],
    limit: Number(values.limit ?? 100),
  });
  if (!rows.length) {
    out('No bounced compose mails.');
    return 0;
  }
  out(
    table(rows, [
      { header: 'id', value: (r) => r.id.slice(0, 8) },
      { header: 'to', value: (r) => r.toAddress },
      { header: 'from', value: (r) => r.fromAddress ?? '' },
      { header: 'bounced', value: (r) => (r.bouncedAt ? fmtDate(r.bouncedAt) : '') },
      { header: 'reason', value: (r) => r.bounceReason ?? '', max: 40 },
      { header: 'replaced by', value: (r) => r.replacedByTo ?? '—' },
    ]),
  );
  return 0;
}

async function resolveSentEmailId(db: DB, idOrPrefix: string, status: 'standby'): Promise<string> {
  if (z.string().uuid().safeParse(idOrPrefix).success) return idOrPrefix;
  const rows = await listSentEmails(db, { status: [status], limit: 1000 });
  const hits = rows.filter((r) => r.id.startsWith(idOrPrefix.toLowerCase()));
  if (hits.length !== 1)
    throw new CmdError(
      hits.length
        ? `"${idOrPrefix}" matches ${hits.length} ${status} mails; use more characters`
        : `no ${status} mail ${idOrPrefix}`,
    );
  return hits[0]!.id;
}
