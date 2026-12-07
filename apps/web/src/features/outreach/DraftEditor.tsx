import { useState } from 'react';
import { Check, MessageCircle, Pencil, X } from 'lucide-react';
import type { DraftResearch, ReviewItem } from '@/api/review';
import {
  draftChecks,
  kindOf,
  wordCount,
  type ContactDrafts,
  type DraftKind,
} from '@/lib/outreachReview';
import { Button, Card, ErrorNote, Eyebrow, Input, Label, Pill, Segmented, Textarea } from '@/ui';
import { statusOf } from './ContactList';

function Research({ research }: { research: DraftResearch }) {
  const cells: Array<[string, string]> = [
    ['What they do', research.whatTheyDo],
    ['Connecting project', research.connectingProject],
    ['Their problem', research.theirProblem],
  ];
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-px overflow-hidden rounded-[14px] border border-line bg-soft">
      {cells.map(([title, text]) => (
        <div key={title} className="flex flex-col gap-1 bg-panel px-4 py-3.5">
          <Eyebrow>{title}</Eyebrow>
          <span>{text}</span>
        </div>
      ))}
    </div>
  );
}

interface DraftEditorProps {
  contact: ContactDrafts;
  checkedCount: number;
  busy: boolean;
  error: unknown;
  onApprove: (item: ReviewItem) => void;
  onSave: (item: ReviewItem, edit: { subject: string; body: string }) => Promise<unknown>;
  onReject: (item: ReviewItem, note: string) => void;
  onAskAssistant: () => void;
}

/** One contact's draft: read it, edit it, approve it (one click) or reject it with a note. */
export function DraftEditor({
  contact,
  checkedCount,
  busy,
  error,
  onApprove,
  onSave,
  onReject,
  onAskAssistant,
}: DraftEditorProps) {
  const kinds = (['simple', 'researched'] as const).filter((k) => contact.drafts[k]);
  const [kind, setKind] = useState<DraftKind>(kinds[0] ?? 'simple');
  const item = contact.drafts[kind] ?? contact.drafts[kinds[0] ?? 'simple'];
  const [edit, setEdit] = useState<{ subject: string; body: string } | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');

  if (!item) return null;
  const subject = edit?.subject ?? item.draft.subject;
  const body = edit?.body ?? item.draft.body;
  const checks = draftChecks(body);
  const status = statusOf({ ...contact, drafts: { [kindOf(item)]: item } });
  const pending = item.status === 'pending';
  const mark = (ok: boolean) => (ok ? 'ok' : 'error');

  return (
    <Card
      className="flex min-w-0 flex-[999_1_460px] flex-col gap-5 p-6"
      role="region"
      aria-label="Draft"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="m-0 text-2xl font-semibold tracking-[-0.02em]">{contact.companyName}</h2>
          <div className="text-mute">
            {contact.contactName} · <span className="font-mono">{contact.contactEmail}</span>
          </div>
        </div>
        <Pill tone={status.tone}>{status.label}</Pill>
      </div>

      {kinds.length > 1 && (
        <Segmented
          label="Draft type"
          options={[
            { value: 'simple', label: 'Simple' },
            { value: 'researched', label: 'Researched' },
          ]}
          value={kind}
          onChange={(k) => {
            setKind(k);
            setEdit(null);
          }}
          className="self-start"
        />
      )}
      {kind === 'researched' && item.draft.research && <Research research={item.draft.research} />}

      {item.draft.gate && !item.draft.gate.passed && (
        <div role="alert" className="rounded-xl border border-line bg-soft p-3 text-[13px]">
          <b className="font-medium text-danger">This draft did not pass the review gate.</b>
          <ul className="m-0 mt-1 pl-5">
            {item.draft.gate.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <Label htmlFor="draft-subject">Subject</Label>
        <Input
          id="draft-subject"
          value={subject}
          readOnly={!edit}
          onChange={(e) => edit && setEdit({ ...edit, subject: e.target.value })}
        />
      </div>
      <div>
        <Label htmlFor="draft-body">Body</Label>
        <Textarea
          id="draft-body"
          rows={13}
          className="w-full"
          value={body}
          readOnly={!edit}
          onChange={(e) => edit && setEdit({ ...edit, body: e.target.value })}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-2 font-mono text-[13px] tabular-nums">{wordCount(body)} words</span>
        <Pill tone={mark(checks.length)}>Length 110-170</Pill>
        <Pill tone={mark(checks.oneAsk)}>One clear ask</Pill>
        <Pill tone={mark(checks.polite)}>Polite</Pill>
      </div>

      {rejecting && (
        <div>
          <Label htmlFor="reject-note">Why reject? This note is used to rewrite the draft.</Label>
          <Input
            id="reject-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. problem statement too generic"
          />
        </div>
      )}
      <ErrorNote error={error} />

      <div className="flex flex-wrap items-center gap-2.5">
        {edit ? (
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => void onSave(item, edit).then(() => setEdit(null))}
          >
            <Check aria-hidden className="size-[18px]" strokeWidth={1.6} /> Save edit
          </Button>
        ) : (
          <Button variant="primary" disabled={!pending || busy} onClick={() => onApprove(item)}>
            <Check aria-hidden className="size-[18px]" strokeWidth={1.6} /> Approve
          </Button>
        )}
        <Button
          disabled={!pending}
          onClick={() => {
            setRejecting(false);
            setEdit(edit ? null : { subject: item.draft.subject, body: item.draft.body });
          }}
        >
          <Pencil aria-hidden className="size-[18px]" strokeWidth={1.6} />{' '}
          {edit ? 'Cancel edit' : 'Edit'}
        </Button>
        <Button
          variant="danger"
          disabled={!pending || busy}
          onClick={() => {
            if (!rejecting) return setRejecting(true);
            onReject(item, note.trim());
            setRejecting(false);
            setNote('');
          }}
        >
          <X aria-hidden className="size-[18px]" strokeWidth={1.6} />{' '}
          {rejecting ? 'Reject with note' : 'Reject'}
        </Button>
        <Button variant="ghost" className="ml-auto" onClick={onAskAssistant}>
          <MessageCircle aria-hidden className="size-[18px]" strokeWidth={1.6} /> Ask Assistant to
          change selected <span className="font-mono">({checkedCount})</span>
        </Button>
      </div>
      <p className="m-0 text-xs text-mute">
        All rejected drafts are rewritten from their notes. Approval is per email.
      </p>
    </Card>
  );
}
