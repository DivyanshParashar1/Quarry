import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  getJson,
  send,
  type UniverseCompany,
  type UniverseCompanyDetail,
  type UniverseFacets,
  type UniversePage as Page,
} from '@/lib/api';
import {
  DEFAULT_FILTER,
  PAGE_SIZE,
  SEGMENT_LABELS,
  toggle,
  universeParams,
  type UniverseFilter,
} from '@/lib/universe';
import { cn } from '@/lib/utils';

/** Phase 26: every company in India that may employ engineers, hiring or not, with filters. */
export function UniversePage() {
  const [f, setF] = useState<UniverseFilter>(DEFAULT_FILTER);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setF((x) => (x.q === q ? x : { ...x, q, offset: 0 })), 300);
    return () => clearTimeout(t);
  }, [q]);
  const set = (patch: Partial<UniverseFilter>) =>
    setF((x) => ({ ...x, ...patch, offset: 'offset' in patch ? patch.offset! : 0 }));

  const rows = useQuery({
    queryKey: ['universe', universeParams(f)],
    queryFn: () => getJson<Page>(`/api/universe/companies?${universeParams(f)}`),
    placeholderData: keepPreviousData,
  });
  const facets = useQuery({
    queryKey: ['universe-facets', universeParams(f, { paging: false })],
    queryFn: () =>
      getJson<UniverseFacets>(`/api/universe/facets?${universeParams(f, { paging: false })}`),
    placeholderData: keepPreviousData,
  });
  const fc = facets.data;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="h-8 w-64"
          placeholder="Name, domain or legal name"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          className="h-8 rounded-md border bg-background px-2 text-xs"
          value={f.sort}
          onChange={(e) => set({ sort: e.target.value as UniverseFilter['sort'] })}
        >
          <option value="name">A–Z</option>
          <option value="jobs">Most open jobs</option>
          <option value="founded">Newest founded</option>
          <option value="recent">Recently added</option>
        </select>
        <label className="flex items-center gap-1 text-xs">
          <input
            type="checkbox"
            checked={f.hasJobs}
            onChange={(e) => set({ hasJobs: e.target.checked })}
          />{' '}
          hiring in Quarry
        </label>
        <label className="flex items-center gap-1 text-xs">
          <input
            type="checkbox"
            checked={f.hasContacts}
            onChange={(e) => set({ hasContacts: e.target.checked })}
          />{' '}
          has contacts
        </label>
        <Button size="sm" variant="ghost" onClick={() => (setQ(''), setF(DEFAULT_FILTER))}>
          Reset
        </Button>
        <span className="ml-auto text-xs text-muted-foreground">
          {rows.data ? `${rows.data.total.toLocaleString()} companies` : 'loading…'}
        </span>
      </div>

      <ChipRow
        label="Tech"
        options={['likely', 'possible', 'unknown']}
        counts={fc?.tech}
        selected={f.tech}
        onToggle={(v) => set({ tech: toggle(f.tech, v) })}
      />
      <ChipRow
        label="Segment"
        options={Object.keys(SEGMENT_LABELS)}
        labels={SEGMENT_LABELS}
        counts={fc?.segments}
        selected={f.segments}
        onToggle={(v) => set({ segments: toggle(f.segments, v) })}
      />
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <FacetSelect
          label="City"
          counts={fc?.cities}
          selected={f.cities}
          onChange={(cities) => set({ cities })}
        />
        <FacetSelect
          label="State"
          counts={fc?.states}
          selected={f.states}
          onChange={(states) => set({ states })}
        />
        <FacetSelect
          label="List"
          counts={fc?.lists}
          selected={f.lists}
          onChange={(lists) => set({ lists })}
        />
        <FacetSelect
          label="Investor"
          counts={fc?.investors}
          selected={f.investors}
          onChange={(investors) => set({ investors })}
        />
        <FacetSelect
          label="Industry"
          counts={fc?.industries}
          selected={f.industry}
          onChange={(industry) => set({ industry })}
        />
        <select
          className="h-7 rounded-md border bg-background px-1"
          value={f.hqCountry}
          onChange={(e) => set({ hqCountry: e.target.value })}
        >
          <option value="">HQ anywhere</option>
          <option value="IN">HQ in India</option>
          <option value="foreign">HQ abroad</option>
        </select>
        <span>founded</span>
        <Input
          className="h-7 w-16 text-xs"
          placeholder="from"
          value={f.foundedFrom}
          onChange={(e) => set({ foundedFrom: e.target.value })}
        />
        <Input
          className="h-7 w-16 text-xs"
          placeholder="to"
          value={f.foundedTo}
          onChange={(e) => set({ foundedTo: e.target.value })}
        />
        <select
          className="h-7 rounded-md border bg-background px-1"
          value={f.priority.join(',')}
          onChange={(e) => set({ priority: e.target.value ? e.target.value.split(',') : [] })}
        >
          <option value="">any priority</option>
          <option value="high">high</option>
          <option value="high,normal">high + normal</option>
          <option value="none">not set</option>
          <option value="low">low</option>
        </select>
      </div>

      {rows.error && <p className="text-sm text-red-600">Could not load: {rows.error.message}</p>}
      {rows.data && rows.data.total === 0 && (
        <p className="text-sm text-muted-foreground">
          No companies match. If the list is empty, run `pnpm quarry universe import gleif` and
          `pnpm quarry universe import lists`.
        </p>
      )}

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="p-2">Company</th>
              <th className="p-2">Segments</th>
              <th className="p-2">Cities</th>
              <th className="p-2">Founded</th>
              <th className="p-2">Industry</th>
              <th className="p-2 text-right">Jobs</th>
            </tr>
          </thead>
          <tbody>
            {rows.data?.rows.map((c) => (
              <Row
                key={c.id}
                c={c}
                active={open === c.id}
                onClick={() => setOpen(open === c.id ? null : c.id)}
              />
            ))}
          </tbody>
        </table>
      </div>
      {open && <CompanyDetail id={open} onClose={() => setOpen(null)} />}

      {rows.data && rows.data.total > PAGE_SIZE && (
        <div className="flex items-center gap-2 text-xs">
          <Button
            size="sm"
            variant="outline"
            disabled={f.offset === 0}
            onClick={() => set({ offset: Math.max(0, f.offset - PAGE_SIZE) })}
          >
            Previous
          </Button>
          <span>
            {f.offset + 1}–{Math.min(f.offset + PAGE_SIZE, rows.data.total)} of{' '}
            {rows.data.total.toLocaleString()}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={f.offset + PAGE_SIZE >= rows.data.total}
            onClick={() => set({ offset: f.offset + PAGE_SIZE })}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}

function ChipRow(p: {
  label: string;
  options: string[];
  labels?: Record<string, string>;
  counts?: Record<string, number> | undefined;
  selected: string[];
  onToggle: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="w-16 text-muted-foreground">{p.label}</span>
      {p.options.map((o) => (
        <button
          key={o}
          onClick={() => p.onToggle(o)}
          className={cn(
            'rounded-full border px-2 py-0.5',
            p.selected.includes(o)
              ? 'border-foreground bg-foreground text-background'
              : 'border-border text-muted-foreground',
          )}
        >
          {p.labels?.[o] ?? o}
          {p.counts?.[o] !== undefined ? ` · ${p.counts[o]!.toLocaleString()}` : ''}
        </button>
      ))}
    </div>
  );
}

/** A dropdown of the top values (with counts) that adds to a multi-select; chosen values show as removable badges. */
function FacetSelect(p: {
  label: string;
  counts?: Record<string, number> | undefined;
  selected: string[];
  onChange: (v: string[]) => void;
}) {
  const opts = Object.entries(p.counts ?? {}).filter(([k]) => !p.selected.includes(k));
  return (
    <span className="flex items-center gap-1">
      <select
        className="h-7 max-w-40 rounded-md border bg-background px-1"
        value=""
        onChange={(e) => e.target.value && p.onChange([...p.selected, e.target.value])}
      >
        <option value="">{p.label}…</option>
        {opts.map(([k, n]) => (
          <option key={k} value={k}>
            {k} ({n.toLocaleString()})
          </option>
        ))}
      </select>
      {p.selected.map((s) => (
        <Badge key={s} variant="outline" className="gap-1">
          {s}
          <button
            aria-label={`remove ${s}`}
            onClick={() => p.onChange(p.selected.filter((x) => x !== s))}
          >
            ×
          </button>
        </Badge>
      ))}
    </span>
  );
}

function Row({ c, active, onClick }: { c: UniverseCompany; active: boolean; onClick: () => void }) {
  return (
    <tr
      className={cn('cursor-pointer border-t hover:bg-muted/40', active && 'bg-muted/60')}
      onClick={onClick}
    >
      <td className="p-2">
        <div className="flex items-center gap-1.5">
          {c.priority === 'high' && <span title="high priority">★</span>}
          <span className="font-medium">{c.name}</span>
          {c.domain && <span className="text-xs text-muted-foreground">{c.domain}</span>}
        </div>
        <div className="text-xs text-muted-foreground">
          tech {c.tech}
          {c.parentName ? ` · ${c.parentName}` : ''}
          {c.investors.length ? ` · ${c.investors.slice(0, 2).join(', ')}` : ''}
        </div>
      </td>
      <td className="p-2">
        <div className="flex flex-wrap gap-1">
          {c.segments.map((s) => (
            <Badge key={s} variant="outline">
              {SEGMENT_LABELS[s] ?? s}
            </Badge>
          ))}
        </div>
      </td>
      <td className="p-2 text-xs">{c.indiaCities.slice(0, 3).join(', ')}</td>
      <td className="p-2 text-xs">{c.foundedYear ?? ''}</td>
      <td className="p-2 text-xs">{c.industry ?? ''}</td>
      <td className="p-2 text-right text-xs">{c.openJobs || ''}</td>
    </tr>
  );
}

function CompanyDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const d = useQuery({
    queryKey: ['company', id],
    queryFn: () => getJson<UniverseCompanyDetail>(`/api/companies/${id}`),
  });
  const priority = useMutation({
    mutationFn: (p: string | null) =>
      send(`/api/companies/${id}/priority`, 'POST', { priority: p }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['company', id] });
      void qc.invalidateQueries({ queryKey: ['universe'] });
    },
  });
  const c = d.data;
  if (!c) return <Card className="p-3 text-sm">{d.error ? d.error.message : 'Loading…'}</Card>;
  return (
    <Card className="flex flex-col gap-2 p-3 text-sm">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-base font-semibold">{c.name}</span>
        {c.domain && (
          <a
            className="text-xs underline"
            href={`https://${c.domain}`}
            target="_blank"
            rel="noreferrer"
          >
            {c.domain}
          </a>
        )}
        {c.linkedinSlug && (
          <a
            className="text-xs underline"
            href={`https://www.linkedin.com/company/${c.linkedinSlug}`}
            target="_blank"
            rel="noreferrer"
          >
            LinkedIn
          </a>
        )}
        <span className="ml-auto flex items-center gap-1 text-xs">
          priority
          {(['high', 'normal', 'low'] as const).map((p) => (
            <button
              key={p}
              disabled={priority.isPending}
              onClick={() => priority.mutate(c.priority === p ? null : p)}
              className={cn(
                'rounded border px-1.5',
                c.priority === p
                  ? 'border-foreground font-medium'
                  : 'border-border text-muted-foreground',
              )}
            >
              {p}
            </button>
          ))}
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </span>
      </div>
      {c.description && <p>{c.description}</p>}
      <p className="text-xs text-muted-foreground">
        {[
          `tech ${c.tech}${c.techReasons.length ? ` (${c.techReasons.join(', ')})` : ''}`,
          c.industry,
          c.foundedYear && `founded ${c.foundedYear}`,
          c.hqCountry && `HQ ${c.hqCountry}`,
          c.parentName && `parent ${c.parentName}`,
          c.sizeBand && `${c.sizeBand} people`,
          c.fundingStage,
          c.investors.length && `investors: ${c.investors.join(', ')}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <p className="text-xs">
        Cities: {c.indiaCities.join(', ') || '—'} · Open jobs: {c.openJobs} · Contacts: {c.contacts}{' '}
        · Boards:{' '}
        {c.sources.map((s) => `${s.atsType}${s.boardToken ? `:${s.boardToken}` : ''}`).join(', ') ||
          'none'}
      </p>
      {c.legalEntities.length > 0 && (
        <div>
          <div className="text-xs font-medium">Registered entities</div>
          <ul className="text-xs text-muted-foreground">
            {c.legalEntities.map((e) => (
              <li key={e.id}>
                {e.name} · {e.registrationId ?? e.lei} ·{' '}
                {[e.cinClass, e.industry, e.incorporationYear, e.state].filter(Boolean).join(' · ')}
                {e.ultimateParentName && e.ultimateParentCountry !== 'IN'
                  ? ` · parent ${e.ultimateParentName} (${e.ultimateParentCountry})`
                  : ''}
                {e.linkedBy === 'user' ? ' · linked by you' : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      {c.memberships.length > 0 && (
        <div>
          <div className="text-xs font-medium">On lists</div>
          <ul className="text-xs text-muted-foreground">
            {c.memberships.map((m) => (
              <li key={`${m.list}:${m.name}`}>
                {m.list}: {m.name}
                {m.url && (
                  <>
                    {' · '}
                    <a className="underline" href={m.url} target="_blank" rel="noreferrer">
                      source
                    </a>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
