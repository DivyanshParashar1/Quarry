import { cn } from '@/lib/utils';

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}

export function Switch({ checked, onChange, label, disabled }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-7 w-11 shrink-0 cursor-pointer rounded-full border p-0 disabled:opacity-45',
        checked ? 'border-brand bg-brand' : 'border-line bg-soft',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'absolute top-[3px] size-5 rounded-full shadow-[0_1px_3px_rgba(0,0,0,0.3)] transition-[left]',
          checked ? 'left-[19px] bg-on-brand' : 'left-[3px] bg-panel',
        )}
      />
    </button>
  );
}
