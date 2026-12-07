import { useRef, useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import { Button, ErrorNote } from '@/ui';
import { cn } from '@/lib/utils';

interface UploadDropProps {
  onFile: (file: File) => void;
  busy: boolean;
  error: unknown;
}

/** Drop a spreadsheet here, or pick one. Any column names, any order. */
export function UploadDrop({ onFile, busy, error }: UploadDropProps) {
  const picker = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const take = (file: File | undefined) => {
    if (file) onFile(file);
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          take(e.dataTransfer.files[0]);
        }}
        className={cn(
          'flex flex-col items-center gap-2 rounded-2xl border-[1.5px] border-dashed border-mute bg-soft p-10 text-center',
          over && 'border-brand bg-brand-soft',
        )}
      >
        <FileSpreadsheet aria-hidden className="size-6 text-mute" strokeWidth={1.6} />
        <b className="font-medium">Drop your list here</b>
        <span className="text-[13px] text-mute">
          Excel or CSV, up to 10 MB. Any column names, any order.
        </span>
        <input
          ref={picker}
          type="file"
          accept=".xlsx,.xlsm,.xls,.csv,.tsv,.txt"
          className="sr-only"
          aria-label="Choose a spreadsheet"
          onChange={(e) => take(e.target.files?.[0])}
        />
        <Button variant="primary" disabled={busy} onClick={() => picker.current?.click()}>
          {busy ? 'Reading...' : 'Choose a file'}
        </Button>
      </div>
      <ErrorNote error={error} />
    </div>
  );
}
