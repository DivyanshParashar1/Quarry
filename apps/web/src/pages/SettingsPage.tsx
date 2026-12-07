import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import {
  accountsOf,
  getGmailAccounts,
  getSendingContext,
  type GmailAccount,
  type Pacing,
} from '@/api/accounts';
import { getCatalog } from '@/api/resume';
import { getJson } from '@/api/http';
import { setThemePreference, useThemePreference, type ThemePreference } from '@/lib/theme';
import { zoneLabel } from '@/lib/sent';
import { buildHash } from '@/lib/route';
import {
  Card,
  ErrorNote,
  Eyebrow,
  LinkButton,
  PageHeader,
  Pill,
  Segmented,
  SkeletonRows,
} from '@/ui';

const THEME_OPTIONS = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const satisfies ReadonlyArray<{ value: ThemePreference; label: string }>;

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="p-6">
      <div className="mb-2 flex items-center justify-between gap-3">
        <Eyebrow>{title}</Eyebrow>
        {aside}
      </div>
      {children}
    </Card>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex min-h-16 items-center gap-4 border-t border-line">{children}</div>;
}

function AccountRow({ account }: { account: GmailAccount }) {
  return (
    <Row>
      <div className="min-w-0 flex-1">
        <div className="font-mono text-[13px]">{account.address ?? account.alias}</div>
        <div className="text-xs text-mute">
          {account.connected
            ? `Sent ${account.sentToday} today, ${account.scheduledToday} scheduled.`
            : (account.error ?? 'Not connected.')}
        </div>
      </div>
      <Pill tone={account.isDefault ? 'ok' : 'neutral'}>
        {account.isDefault ? 'Primary' : account.alias}
      </Pill>
    </Row>
  );
}

const dayRange = (days: number[]): string => {
  const names = days.map((d) => WEEKDAYS[d - 1]).filter(Boolean);
  return names.length > 1 ? `${names[0]}-${names[names.length - 1]}` : (names[0] ?? '');
};

function PacingRows({ pacing }: { pacing: Pacing }) {
  const rows: Array<[string, string]> = [
    [
      'Sending window',
      `${pacing.windowLocal[0]}-${pacing.windowLocal[1]} ${zoneLabel(pacing.timezone)}, ${dayRange(pacing.days)}`,
    ],
    ['Per hour, at most', String(pacing.maxPerHour)],
    ['Per day, at most', String(pacing.maxPerDay)],
    ['Per domain per day, at most', String(pacing.perDomainPerDay)],
  ];
  return (
    <>
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3 border-t border-line py-4">
          <span className="text-mute">{label}</span>
          <span className="font-mono">{value}</span>
        </div>
      ))}
    </>
  );
}

interface LlmStats {
  llm24h: { calls: number; failed: number; costUsd: number };
}

export function SettingsPage() {
  const theme = useThemePreference();
  const accounts = useQuery({
    queryKey: ['gmail-accounts'],
    queryFn: getGmailAccounts,
    retry: false,
  });
  const context = useQuery({
    queryKey: ['sending-context'],
    queryFn: getSendingContext,
    retry: false,
  });
  const stats = useQuery({
    queryKey: ['stats'],
    queryFn: () => getJson<LlmStats>('/api/stats'),
    retry: false,
  });
  const catalog = useQuery({ queryKey: ['resume-catalog'], queryFn: getCatalog, retry: false });

  const list = accounts.data ?? accountsOf(context.data?.gmail);
  const llm = stats.data?.llm24h;

  return (
    <div className="flex w-full max-w-[1280px] flex-col gap-6 px-8 pt-7 pb-12">
      <PageHeader
        title="Settings"
        subtitle="Everything stays on this machine unless you connect a provider."
      />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(460px,100%),1fr))] items-start gap-6">
        <Section title="Sending accounts">
          {accounts.isPending && !context.data ? (
            <SkeletonRows rows={2} />
          ) : (
            list.map((a) => <AccountRow key={a.alias} account={a} />)
          )}
          {list.length === 0 && !accounts.isPending && (
            <p className="m-0 border-t border-line pt-4 text-[13px] text-mute">
              No Gmail account is connected.
            </p>
          )}
          <p className="mt-3 mb-0 text-xs text-mute">
            Connect another with <code className="font-mono">quarry gmail auth</code>. Contacts are
            always emailed from the account that first reached them.
          </p>
          <ErrorNote error={accounts.error && !list.length ? accounts.error : null} />
        </Section>

        <Section
          title="Pacing"
          aside={
            <Pill>
              <Lock aria-hidden className="size-3" /> Fixed
            </Pill>
          }
        >
          {context.data ? <PacingRows pacing={context.data.pacing} /> : <SkeletonRows rows={3} />}
          <p className="mt-3 mb-0 text-xs text-mute">
            These limits protect your sender reputation and cannot be changed here.
          </p>
        </Section>

        <Section title="Appearance">
          <div className="flex flex-col gap-3 border-t border-line pt-4">
            <Segmented
              label="Theme"
              options={THEME_OPTIONS}
              value={theme}
              onChange={setThemePreference}
              className="self-start"
            />
            <p className="m-0 text-xs text-mute">
              System follows your operating system. Your choice is kept on this device.
            </p>
          </div>
        </Section>

        <Section title="LLM use, last 24 hours">
          {llm ? (
            <div className="grid grid-cols-3 gap-4 border-t border-line pt-4">
              <div>
                <div className="font-mono text-2xl tabular-nums">{llm.calls}</div>
                <div className="text-xs text-mute">calls</div>
              </div>
              <div>
                <div className="font-mono text-2xl tabular-nums">{llm.failed}</div>
                <div className="text-xs text-mute">failed</div>
              </div>
              <div>
                <div className="font-mono text-2xl tabular-nums">${llm.costUsd.toFixed(2)}</div>
                <div className="text-xs text-mute">cost</div>
              </div>
            </div>
          ) : (
            <p className="m-0 border-t border-line pt-4 text-[13px] text-mute">
              No usage numbers yet.
            </p>
          )}
          <p className="mt-3 mb-0 text-xs text-mute">
            Used for drafting, research, resume tailoring and the Assistant. The provider is set in
            the server config.
          </p>
        </Section>

        <Section title="Resume templates">
          {(catalog.data?.templates ?? []).map((t, i) => (
            <Row key={t}>
              <div className="flex-1">{t}</div>
              <Pill tone={i === 0 ? 'ok' : 'neutral'}>{i === 0 ? 'Default' : 'Available'}</Pill>
            </Row>
          ))}
          {!catalog.data && (
            <p className="m-0 border-t border-line pt-4 text-[13px] text-mute">
              {catalog.isPending ? 'Loading templates.' : 'Templates are not available yet.'}
            </p>
          )}
        </Section>

        <Section title="Setup">
          <Row>
            <div className="flex-1">
              <div>Run onboarding</div>
              <div className="text-xs text-mute">
                Tell Quarry about you and your projects, from resumes and GitHub links.
              </div>
            </div>
            <LinkButton size="sm" href={buildHash('/onboarding')}>
              Run onboarding
            </LinkButton>
          </Row>
        </Section>
      </div>
    </div>
  );
}
