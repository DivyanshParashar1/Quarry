import type { ReviewItem } from '@/api/review';
import { resumePdfUrl } from '@/api/review';
import type { Pacing } from '@/api/accounts';
import { dayAndTime, zoneLabel } from '@/lib/sent';
import { Card, Eyebrow, Glass, PdfView, Pill } from '@/ui';

interface ResumeAsideProps {
  item: ReviewItem;
  pacing: Pacing | undefined;
  account: string | null;
}

/** The resume that goes with the selected draft (inline, never a new tab) and the slot it will get. */
export function ResumeAside({ item, pacing, account }: ResumeAsideProps) {
  const pdf = resumePdfUrl(item.draft);
  const attachment = item.draft.attachments.find((a) => a.resumeVariantId);
  const zone = pacing?.timezone ?? 'Asia/Kolkata';
  return (
    <aside
      aria-label="Resume and schedule"
      className="flex max-w-[420px] flex-[1_1_340px] flex-col gap-4"
    >
      <Glass className="flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <Eyebrow>Resume</Eyebrow>
          <Pill>One resume per company</Pill>
        </div>
        <PdfView
          source={pdf ? { url: pdf } : null}
          title={`One-page resume for ${item.companyName ?? 'this company'}`}
        />
        {attachment && <span className="font-mono text-xs">{attachment.filename}</span>}
      </Glass>
      <Card className="flex flex-col gap-1.5 p-4">
        <Eyebrow>Scheduler slot</Eyebrow>
        <div className="font-mono text-lg">
          {item.draft.sendAt
            ? `${dayAndTime(item.draft.sendAt, zone)} ${zoneLabel(zone)}`
            : 'Reserved when you approve'}
        </div>
        {pacing && (
          <p className="m-0 text-xs text-mute">
            Paced {pacing.windowLocal[0]}-{pacing.windowLocal[1]} {zoneLabel(zone)}. At most{' '}
            {pacing.maxPerHour} an hour, {pacing.maxPerDay} a day.
            {account && (
              <>
                {' '}
                Sent from <span className="font-mono">{account}</span>.
              </>
            )}
          </p>
        )}
      </Card>
    </aside>
  );
}
