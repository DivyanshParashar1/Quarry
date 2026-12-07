import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, ExternalLink, X } from 'lucide-react';
import { answerFields, prefillForm, screenshotUrl, type ApplicationItem } from '@/api/applications';
import { approveItem, rejectItem } from '@/api/review';
import { Button, Card, ErrorNote, Field, Input, Pill, useToast } from '@/ui';

/** One drafted application form: every answer visible, missing required ones fillable, nothing sent until approved. */
export function ApplicationDraftCard({ item }: { item: ApplicationItem }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { draft } = item;
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const missing = draft.fields.filter((f) => f.required && !f.value);
  const done = () => qc.invalidateQueries({ queryKey: ['application-drafts'] });

  const save = useMutation({
    mutationFn: () => answerFields(item.id, answers),
    onSuccess: () => {
      setAnswers({});
      return done();
    },
  });
  const approve = useMutation({
    mutationFn: () => approveItem(item.id),
    onSuccess: () => {
      toast({ message: `Approved the application to ${draft.company}.` });
      return done();
    },
  });
  const reject = useMutation({ mutationFn: () => rejectItem(item.id), onSuccess: done });
  const prefill = useMutation({ mutationFn: () => prefillForm(item.id) });

  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="m-0 text-base font-semibold">{draft.title}</h3>
          <p className="m-0 text-[13px] text-mute">{draft.company}</p>
        </div>
        <div className="flex gap-2">
          <Pill>{draft.ats}</Pill>
          {missing.length > 0 && <Pill tone="error">{missing.length} to answer</Pill>}
        </div>
      </div>

      {missing.length > 0 && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          {missing.map((f) => (
            <Field key={f.key} label={f.label}>
              {(id) => (
                <Input
                  id={id}
                  value={answers[f.key] ?? ''}
                  onChange={(e) => setAnswers({ ...answers, [f.key]: e.target.value })}
                />
              )}
            </Field>
          ))}
          <div>
            <Button
              type="submit"
              size="sm"
              disabled={save.isPending || Object.values(answers).every((v) => !v.trim())}
            >
              Save answers
            </Button>
          </div>
        </form>
      )}

      <details>
        <summary className="cursor-pointer text-[13px] text-mute">
          All {draft.fields.length} answers
        </summary>
        <dl className="m-0 mt-2 grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-4 gap-y-1.5 text-[13px]">
          {draft.fields.map((f) => (
            <div key={f.key} className="contents">
              <dt className="text-mute">{f.label}</dt>
              <dd className="m-0">{f.value ?? <span className="text-danger">blank</span>}</dd>
            </div>
          ))}
        </dl>
      </details>

      {draft.previewScreenshots.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {draft.previewScreenshots.map((_, n) => (
            <img
              key={n}
              src={screenshotUrl(item.id, n)}
              alt={`Filled form preview ${n + 1}`}
              className="max-h-48 rounded-lg border border-line"
            />
          ))}
        </div>
      )}

      <ErrorNote error={save.error ?? approve.error ?? reject.error ?? prefill.error} />
      {prefill.data && (
        <p className="m-0 text-xs text-mute">
          {prefill.data.notFound.length
            ? `Opened in a browser window on this computer; fill these yourself: ${prefill.data.notFound.join(' · ')}`
            : 'Opened in a browser window on this computer: check it, solve any captcha, then submit.'}
        </p>
      )}
      <div className="flex flex-wrap gap-2.5">
        <Button
          variant="primary"
          disabled={missing.length > 0 || approve.isPending}
          onClick={() => approve.mutate()}
        >
          <Check aria-hidden className="size-[18px]" strokeWidth={1.6} /> Approve
        </Button>
        <Button disabled={prefill.isPending} onClick={() => prefill.mutate()}>
          <ExternalLink aria-hidden className="size-[18px]" strokeWidth={1.6} />{' '}
          {prefill.isPending ? 'Opening...' : 'Open prefilled form'}
        </Button>
        <Button variant="danger" disabled={reject.isPending} onClick={() => reject.mutate()}>
          <X aria-hidden className="size-[18px]" strokeWidth={1.6} /> Reject
        </Button>
      </div>
    </Card>
  );
}
