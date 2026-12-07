import { OutreachImportError, sessionProgress, startDrafting, type SessionProgress } from '@quarry/core';
import { CmdError, type CmdCtx } from './outreach-cmds.js';

const USAGE = 'usage: quarry outreach-session draft <id> | show <id>';

function printSession(s: SessionProgress, out: (line: string) => void): void {
  const counts = (status: string) => s.companies.filter((c) => c.status === status).length;
  out(`session ${s.id} · ${s.status} · sending from ${s.sendingAccount} · ${s.companies.length} companies (${counts('done')} done, ${counts('failed')} failed)`);
  for (const c of s.companies) {
    const parts = [c.status.padEnd(7), `research ${c.researched ? 'yes' : 'no'}`, `resume ${c.resumeVariantId ? c.resumeVariantId.slice(0, 8) : 'no'}`, `${c.drafts} drafts`];
    out(`  ${c.name.padEnd(28)} ${parts.join(' · ')}${c.error ? ` · ${c.error.split('\n')[0]}` : ''}`);
  }
}

/**
 * `quarry outreach-session draft|show <id>`. `draft` only starts the session and queues the job:
 * the server's worker does the research, resumes and drafts (nothing runs in this process).
 */
export async function outreachSessionCommand(sub: string | undefined, id: string | undefined, c: CmdCtx, enqueue: (sessionId: string) => Promise<unknown>): Promise<number> {
  if ((sub !== 'draft' && sub !== 'show') || !id) throw new CmdError(USAGE);
  try {
    if (sub === 'draft') {
      await startDrafting(c.db, id);
      await enqueue(id);
      c.out(`queued drafting for session ${id}. The server's worker runs it (\`pnpm server\` must be running); nothing is sent or scheduled until you approve a draft.`);
      c.out(`watch: quarry outreach-session show ${id}  (or the Import page in the dashboard); review the drafts at #/outreach.`);
    } else {
      printSession(await sessionProgress(c.db, id), c.out);
    }
    return 0;
  } catch (err) {
    throw err instanceof OutreachImportError ? new CmdError(err.message) : err;
  }
}
