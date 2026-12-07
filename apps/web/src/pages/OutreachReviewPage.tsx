import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Inbox } from 'lucide-react';
import { accountsOf, getSendingContext } from '@/api/accounts';
import {
  approveItem,
  editDraft,
  listOutreachDrafts,
  rejectItem,
  type ReviewItem,
} from '@/api/review';
import { listSent } from '@/api/sent';
import { ContactList } from '@/features/outreach/ContactList';
import { DraftEditor } from '@/features/outreach/DraftEditor';
import { ResumeAside } from '@/features/outreach/ResumeAside';
import { useAssistant } from '@/shell/assistant';
import {
  alreadyContacted,
  checkedSummary,
  groupByCompany,
  groupByContact,
  matchesFilter,
  primary,
  progress,
  type ReviewFilter,
} from '@/lib/outreachReview';
import { buildHash, useRoute } from '@/lib/route';
import { EmptyState, LinkButton, Meter, SkeletonRows, useToast } from '@/ui';

export function OutreachReviewPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const assistant = useAssistant();
  const sessionId = useRoute().query.get('session') ?? undefined;
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());

  const drafts = useQuery({
    queryKey: ['outreach-drafts', sessionId],
    queryFn: () => listOutreachDrafts(sessionId),
  });
  const sent = useQuery({ queryKey: ['sent', ''], queryFn: () => listSent(''), retry: false });
  const context = useQuery({
    queryKey: ['sending-context'],
    queryFn: getSendingContext,
    retry: false,
  });

  const contacts = useMemo(() => groupByContact(drafts.data ?? []), [drafts.data]);
  const contacted = useMemo(
    () => alreadyContacted(sent.data?.items ?? [], contacts),
    [sent.data, contacts],
  );
  const shown = contacts.filter((c) => matchesFilter(c, filter, contacted));
  const groups = groupByCompany(shown);
  const selected = shown.find((c) => c.key === selectedKey) ?? shown[0];
  const { done, total } = progress(contacts);
  const account = accountsOf(context.data?.gmail).find((a) => a.isDefault)?.address ?? null;

  const refresh = () => qc.invalidateQueries({ queryKey: ['outreach-drafts'] });
  const approve = useMutation({
    mutationFn: (item: ReviewItem) => approveItem(item.id),
    onSuccess: async (_d, item) => {
      await refresh();
      toast({
        message: `Approved ${item.companyName ?? 'draft'}. It goes to the paced scheduler.`,
      });
      void qc.invalidateQueries({ queryKey: ['sent'] });
    },
  });
  const reject = useMutation({
    mutationFn: ({ item, note }: { item: ReviewItem; note: string }) => rejectItem(item.id, note),
    onSuccess: refresh,
  });
  const save = useMutation({
    mutationFn: ({ item, edit }: { item: ReviewItem; edit: { subject: string; body: string } }) =>
      editDraft(item.id, edit),
    onSuccess: refresh,
  });

  const toggle = (key: string) =>
    setChecked(
      (prev) => new Set(prev.has(key) ? [...prev].filter((k) => k !== key) : [...prev, key]),
    );
  const toggleAll = () =>
    setChecked(
      shown.every((c) => checked.has(c.key)) ? new Set() : new Set(shown.map((c) => c.key)),
    );
  const askAssistant = () => {
    const names = checkedSummary(contacts, checked);
    assistant.show(names.length ? `Change these drafts: ${names.join(', ')}. ` : '');
  };
  const selectedItem = selected ? primary(selected) : undefined;

  return (
    <>
      <div className="flex flex-wrap items-center gap-4 px-8 pt-5">
        <div className="mr-auto">
          <h2 className="m-0 text-[28px] font-semibold tracking-[-0.02em]">Review drafts</h2>
          <p className="mt-0.5 mb-0 text-mute">
            {total} {total === 1 ? 'contact' : 'contacts'}
            {account && (
              <>
                , sending from <span className="font-mono">{account}</span>
              </>
            )}
            . One account per session.
            {sessionId && (
              <>
                {' '}
                Showing one import session.{' '}
                <a className="text-brand underline" href={buildHash('/outreach')}>
                  Show all drafts
                </a>
              </>
            )}
          </p>
        </div>
        <LinkButton href={buildHash('/outreach/import')}>Import a list</LinkButton>
        <div className="flex items-center gap-3">
          <div className="font-mono text-[13px] tabular-nums">
            {done} of {total} reviewed
          </div>
          <div className="w-40">
            <Meter value={done} max={total} label="Reviewed" />
          </div>
        </div>
      </div>

      {drafts.isPending ? (
        <SkeletonRows />
      ) : contacts.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title="No drafts yet"
          className="mt-8"
          action={
            <LinkButton variant="primary" href={buildHash('/outreach/import')}>
              Import a list
            </LinkButton>
          }
        >
          Import a list and start a session; drafts show up here as they finish.
        </EmptyState>
      ) : (
        <div className="flex flex-wrap items-start gap-5 px-8 pt-5 pb-8">
          <ContactList
            groups={groups}
            filter={filter}
            onFilter={setFilter}
            selected={selected?.key ?? null}
            onSelect={setSelectedKey}
            checked={checked}
            onCheck={toggle}
            onCheckAll={toggleAll}
            shownCount={shown.length}
          />
          {selected && (
            <DraftEditor
              key={selected.key}
              contact={selected}
              checkedCount={checked.size}
              busy={approve.isPending || reject.isPending || save.isPending}
              error={approve.error ?? reject.error ?? save.error ?? drafts.error}
              onApprove={(item) => approve.mutate(item)}
              onSave={(item, edit) => save.mutateAsync({ item, edit })}
              onReject={(item, note) => reject.mutate({ item, note })}
              onAskAssistant={askAssistant}
            />
          )}
          {selectedItem && (
            <ResumeAside item={selectedItem} pacing={context.data?.pacing} account={account} />
          )}
        </div>
      )}
    </>
  );
}
