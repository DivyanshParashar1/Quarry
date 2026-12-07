import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FileText, Link as LinkIcon, MessageSquare, Upload, X } from 'lucide-react';
import { applyOnboarding, startOnboarding, type OnboardingResult } from '@/api/onboarding';
import { isUnavailable } from '@/api/http';
import {
  experienceId,
  projectId,
  selectionOf,
  toggle,
  type Skipped,
} from '@/lib/onboarding';
import { buildHash } from '@/lib/route';
import { useAssistant } from '@/shell/assistant';
import {
  Button,
  Card,
  CheckRow,
  ErrorNote,
  Eyebrow,
  Field,
  Glass,
  IconButton,
  Input,
  Label,
  LinkButton,
  NotAvailable,
  Pill,
} from '@/ui';
import { cn } from '@/lib/utils';

const STEPS = 4;

function Steps({ step }: { step: number }) {
  return (
    <div aria-hidden className="flex gap-1.5">
      {Array.from({ length: STEPS }, (_, i) => (
        <i key={i} className={cn('h-1 flex-1 rounded-sm bg-line', i < step && 'bg-brand')} />
      ))}
    </div>
  );
}

function FileList({ files, onRemove }: { files: File[]; onRemove: (i: number) => void }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {files.map((f, i) => (
        <li key={`${f.name}-${i}`}>
          <Card className="flex min-h-14 items-center gap-3 px-4 shadow-none">
            <FileText aria-hidden className="size-[18px] text-mute" strokeWidth={1.6} />
            <span className="flex-1 truncate font-mono">{f.name}</span>
            <IconButton
              icon={X}
              label={`Remove ${f.name}`}
              size="sm"
              variant="ghost"
              onClick={() => onRemove(i)}
            />
          </Card>
        </li>
      ))}
    </ul>
  );
}

interface FoundProps {
  result: OnboardingResult | null;
  skipped: Skipped;
  onToggle: (id: string) => void;
  /** Entries can only be ticked until they are applied. */
  locked: boolean;
}

function Found({ result, skipped, onToggle, locked }: FoundProps) {
  return (
    <Glass aria-label="What I found" className="flex w-full flex-col gap-5 p-6">
      <Eyebrow>What I found</Eyebrow>
      {!result ? (
        <p className="m-0 text-[13px] text-mute">
          Projects, experience and skills appear here once your resumes and links have been read.
        </p>
      ) : (
        <>
          <div>
            <span className="mb-1.5 block text-xs font-medium text-mute">
              Projects ({result.projects.length})
            </span>
            {result.projects.map((p) => (
              <CheckRow
                key={p.key}
                checked={!skipped.has(projectId(p.key))}
                onToggle={() => onToggle(projectId(p.key))}
                disabled={locked}
                aside={`From ${p.source}`}
              >
                {p.name}
              </CheckRow>
            ))}
          </div>
          <hr className="m-0 border-0 border-t border-line" />
          <div>
            <span className="mb-1.5 block text-xs font-medium text-mute">Experience</span>
            {result.experience.map((x) => (
              <CheckRow
                key={x.key}
                checked={!skipped.has(experienceId(x.key))}
                onToggle={() => onToggle(experienceId(x.key))}
                disabled={locked}
                aside={x.period}
              >
                {x.title}
              </CheckRow>
            ))}
          </div>
          <hr className="m-0 border-0 border-t border-line" />
          <div>
            <span className="mb-1.5 block text-xs font-medium text-mute">Skills</span>
            <div className="flex flex-wrap gap-1.5">
              {result.skills.map((s) => (
                <Pill key={s}>{s}</Pill>
              ))}
            </div>
          </div>
          {result.dropped.length > 0 && (
            <>
              <hr className="m-0 border-0 border-t border-line" />
              <div>
                <span className="mb-1.5 block text-xs font-medium text-mute">
                  Left out, not backed by your sources ({result.dropped.length})
                </span>
                <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs text-mute">
                  {result.dropped.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </>
      )}
    </Glass>
  );
}

export function OnboardingPage() {
  const [step, setStep] = useState(1);
  const [about, setAbout] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [links, setLinks] = useState<string[]>([]);
  const [link, setLink] = useState('');
  const [skipped, setSkipped] = useState<Skipped>(new Set());
  const picker = useRef<HTMLInputElement>(null);
  const assistant = useAssistant();
  const queryClient = useQueryClient();

  const start = useMutation({ mutationFn: startOnboarding, onSuccess: () => setStep(4) });
  const apply = useMutation({
    mutationFn: (result: OnboardingResult) =>
      applyOnboarding(result.id, selectionOf(result, skipped)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['onboarding-status'] });
      void queryClient.invalidateQueries({ queryKey: ['resume-catalog'] });
    },
  });
  const restart = () => {
    start.reset();
    apply.reset();
    setSkipped(new Set());
    setStep(1);
  };
  const addLink = () => {
    const value = link.trim();
    if (value && !links.includes(value)) setLinks([...links, value]);
    setLink('');
  };

  return (
    <div className="flex flex-1 flex-wrap items-stretch">
      <section
        aria-label="Setup conversation"
        className="mx-auto flex min-w-0 max-w-[760px] flex-[1_1_560px] flex-col gap-5 px-8 py-10"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="m-0 text-[28px] font-semibold tracking-[-0.02em]">
              Let&apos;s set up Quarry
            </h2>
            <p className="m-0 text-mute">One question at a time. You can change everything later.</p>
          </div>
          <Button variant="ghost" onClick={() => assistant.show('Start onboarding')}>
            <MessageSquare aria-hidden className="size-[18px]" strokeWidth={1.6} /> Do it in chat
          </Button>
        </div>
        <Steps step={step} />

        {step === 1 && (
          <div className="flex flex-col gap-2">
            <Field label="About you">
              {(id) => (
                <Input
                  id={id}
                  placeholder="Name, target roles, cities"
                  value={about}
                  onChange={(e) => setAbout(e.target.value)}
                />
              )}
            </Field>
            <div>
              <Button variant="primary" disabled={!about.trim()} onClick={() => setStep(2)}>
                Continue
              </Button>
            </div>
          </div>
        )}

        {step === 2 && (
          <>
            <div className="flex flex-col items-center gap-2 rounded-2xl border-[1.5px] border-dashed border-mute bg-soft p-6 text-center">
              <Upload aria-hidden className="size-5 text-mute" strokeWidth={1.6} />
              <b className="font-medium">Add resumes</b>
              <span className="text-[13px] text-mute">
                PDF, LaTeX, text or Markdown, as many as you like
              </span>
              <input
                ref={picker}
                type="file"
                multiple
                accept=".pdf,.tex,.txt,.md"
                className="sr-only"
                aria-label="Choose resume files"
                onChange={(e) => {
                  setFiles([...files, ...Array.from(e.target.files ?? [])]);
                  e.target.value = '';
                }}
              />
              <Button onClick={() => picker.current?.click()}>Choose files</Button>
            </div>
            <FileList files={files} onRemove={(i) => setFiles(files.filter((_, j) => j !== i))} />
            <div>
              <Button variant="primary" onClick={() => setStep(3)}>
                Continue
              </Button>
            </div>
          </>
        )}

        {step === 3 && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="onboarding-link">GitHub profile or repo links</Label>
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                addLink();
              }}
            >
              <Input
                id="onboarding-link"
                className="min-w-60 flex-1"
                placeholder="github.com/your-handle"
                value={link}
                onChange={(e) => setLink(e.target.value)}
              />
              <Button type="submit" disabled={!link.trim()}>
                <LinkIcon aria-hidden className="size-[18px]" strokeWidth={1.6} /> Add link
              </Button>
            </form>
            <div className="flex flex-wrap gap-2">
              {links.map((l) => (
                <span
                  key={l}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-line bg-panel pr-1 pl-3.5"
                >
                  <span className="font-mono text-xs">{l}</span>
                  <IconButton
                    icon={X}
                    label={`Remove ${l}`}
                    size="sm"
                    variant="ghost"
                    onClick={() => setLinks(links.filter((x) => x !== l))}
                  />
                </span>
              ))}
            </div>
            <ErrorNote error={start.error && !isUnavailable(start.error) ? start.error : null} />
            {isUnavailable(start.error) && <NotAvailable what="Reading your resumes and links" />}
            <div>
              <Button
                variant="primary"
                disabled={start.isPending}
                onClick={() => start.mutate({ about, files, links })}
              >
                {start.isPending ? 'Reading...' : 'Continue'}
              </Button>
            </div>
          </div>
        )}

        {step === 4 && start.data && (
          <div className="flex flex-col gap-2">
            {apply.data ? (
              <>
                <p className="m-0 text-[13px]">
                  Your resume is set up.
                  {apply.data.backup && ' The previous one was copied to data/backups first.'}
                </p>
                <div className="flex flex-wrap gap-2">
                  <LinkButton variant="primary" href={buildHash('/resume')}>
                    Open my resume
                  </LinkButton>
                  <Button variant="ghost" onClick={restart}>
                    Start over
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p className="m-0 text-[13px] text-mute">
                  Untick anything you do not want. Nothing is written until you apply; an existing
                  resume is backed up first.
                </p>
                <ErrorNote error={apply.error} />
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    disabled={apply.isPending}
                    onClick={() => apply.mutate(start.data)}
                  >
                    {apply.isPending ? 'Applying...' : 'Apply to my resume'}
                  </Button>
                  <Button variant="ghost" onClick={restart}>
                    Start over
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </section>
      <div className="flex min-w-[300px] flex-[0_1_440px] items-start p-8 pt-0 md:pt-8 md:pl-0">
        <Found
          result={start.data ?? null}
          skipped={skipped}
          onToggle={(id) => setSkipped(toggle(skipped, id))}
          locked={apply.isPending || !!apply.data}
        />
      </div>
    </div>
  );
}
