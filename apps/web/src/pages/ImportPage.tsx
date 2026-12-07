import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { getGmailAccounts, getSendingContext } from '@/api/accounts';
import {
  commitRows,
  companyIdsFor,
  getRows,
  saveMapping,
  startSession,
  uploadSheet,
  type RowStatus,
  type SessionConflict,
  type SingleField,
  type UploadResult,
} from '@/api/importer';
import { isUnavailable } from '@/api/http';
import { FoundCard } from '@/features/outreach/FoundCard';
import { MappingForm } from '@/features/outreach/MappingForm';
import { CompanyPicker, SessionStart } from '@/features/outreach/SessionPicker';
import { SheetPreview } from '@/features/outreach/SheetPreview';
import { UploadDrop } from '@/features/outreach/UploadDrop';
import {
  assignField,
  fromSuggestion,
  isComplete,
  rowNosFor,
  selectableCompanies,
  toRequest,
  type MappingState,
} from '@/lib/importMapping';
import { Label, NotAvailable, PageHeader, Select } from '@/ui';

interface Loaded {
  filename: string;
  upload: UploadResult;
}

/** The mapping screen for one uploaded file. Keyed by import id by the parent, so state resets per file. */
function Mapper({ filename, upload }: Loaded) {
  const [sheetName, setSheetName] = useState(upload.sheets[0]?.name ?? '');
  const sheet = upload.sheets.find((s) => s.name === sheetName) ?? upload.sheets[0];
  const [mapping, setMapping] = useState<MappingState>(() =>
    fromSuggestion(sheet?.suggestedMapping ?? null),
  );
  const [active, setActive] = useState<SingleField>('companyName');
  const [includeContacted, setIncludeContacted] = useState(false);
  const [stage, setStage] = useState<'map' | 'select'>('map');
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set());
  const [account, setAccount] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<SessionConflict[]>([]);

  const request = toRequest(mapping);
  const rows = useQuery({
    queryKey: ['import-rows', upload.importId, sheetName, request],
    queryFn: async () => {
      if (!request) throw new Error('mapping incomplete');
      await saveMapping(upload.importId, sheetName, request);
      return getRows(upload.importId);
    },
    enabled: !!request,
    staleTime: Infinity,
    retry: false,
  });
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

  const groups = rows.data?.companies ?? [];
  const companies = selectableCompanies(groups, includeContacted);
  const chosen = new Set(companies.filter((c) => !unchecked.has(c.name)).map((c) => c.name));
  const connected = (accounts.data ?? []).filter((a) => a.connected && a.address);
  const picked =
    account ?? connected.find((a) => a.isDefault)?.address ?? connected[0]?.address ?? null;
  const statuses = useMemo(
    () =>
      new Map<number, RowStatus>(
        groups.flatMap((g) => g.rows.map((r) => [r.rowNo, r.status] as const)),
      ),
    [groups],
  );

  const start = useMutation({
    mutationFn: async () => {
      const names = [...chosen];
      const commit = await commitRows(
        upload.importId,
        rowNosFor(groups, chosen, includeContacted),
        includeContacted,
      );
      const companyIds = companyIdsFor(names, commit);
      if (!picked) throw new Error('Pick a sending account');
      return startSession({ importId: upload.importId, companyIds, sendingAccount: picked });
    },
    onSuccess: (result) => setConflicts(result.ok ? [] : result.conflicts),
  });

  if (!sheet) return <NotAvailable what="This file" />;
  const toggle = (name: string) =>
    setUnchecked((prev) =>
      prev.has(name) ? new Set([...prev].filter((n) => n !== name)) : new Set([...prev, name]),
    );
  const toggleAll = () =>
    setUnchecked(
      chosen.size === companies.length ? new Set(companies.map((c) => c.name)) : new Set(),
    );

  return (
    <div className="flex flex-wrap items-start gap-6">
      <div className="flex min-w-0 flex-[1_1_520px] flex-col gap-6">
        {upload.sheets.length > 1 && (
          <div>
            <Label htmlFor="sheet-select">Sheet</Label>
            <Select
              id="sheet-select"
              value={sheetName}
              onChange={(e) => {
                const next = upload.sheets.find((s) => s.name === e.target.value);
                setSheetName(e.target.value);
                setMapping(fromSuggestion(next?.suggestedMapping ?? null));
              }}
            >
              {upload.sheets.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        <MappingForm
          columns={sheet.columns}
          mapping={mapping}
          active={active}
          onActive={setActive}
          onChange={setMapping}
        />
        <FoundCard
          rowCount={sheet.rowCount}
          counts={rows.data?.counts ?? null}
          includeContacted={includeContacted}
          onIncludeContacted={setIncludeContacted}
          canContinue={isComplete(mapping) && !!rows.data}
          onContinue={() => setStage('select')}
        />
        {rows.error && (
          <p role="alert" className="m-0 text-[13px] text-danger">
            {rows.error.message}
          </p>
        )}
        {stage === 'select' && rows.data && (
          <>
            <CompanyPicker
              companies={companies}
              unchecked={unchecked}
              onToggle={toggle}
              onToggleAll={toggleAll}
            />
            <SessionStart
              companyCount={chosen.size}
              accounts={connected}
              dailyLimit={context.data?.pacing.maxPerDay ?? null}
              account={picked}
              onAccount={setAccount}
              onBack={() => setStage('map')}
              onStart={() => start.mutate()}
              starting={start.isPending}
              session={start.data?.ok ? start.data.session : null}
              error={start.error}
              conflicts={conflicts}
            />
          </>
        )}
      </div>
      <SheetPreview
        filename={filename}
        sheet={sheet}
        mapping={mapping}
        active={active}
        statuses={statuses}
        onAssign={(column) => setMapping(assignField(mapping, active, column))}
      />
    </div>
  );
}

export function ImportPage() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const upload = useMutation({
    mutationFn: async (file: File) => ({ filename: file.name, upload: await uploadSheet(file) }),
    onSuccess: setLoaded,
  });

  return (
    <div className="flex flex-col gap-6 px-8 pt-7 pb-10">
      <PageHeader
        title="Import a list"
        subtitle="Match your sheet's columns to Quarry's fields. Nothing is sent until you review each draft."
      />
      {isUnavailable(upload.error) && <NotAvailable what="Importing a list" />}
      {!loaded && (
        <UploadDrop
          onFile={upload.mutate}
          busy={upload.isPending}
          error={isUnavailable(upload.error) ? null : upload.error}
        />
      )}
      {loaded && <Mapper key={loaded.upload.importId} {...loaded} />}
    </div>
  );
}
