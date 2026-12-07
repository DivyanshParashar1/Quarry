/** The pick-plane mark. Colours come from the theme tokens so it follows light/dark. */
export function Logo({ className = 'size-6' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <path
        d="M14 50 L37 27"
        stroke="currentColor"
        strokeWidth="8"
        strokeLinecap="round"
        fill="none"
      />
      <path d="M6 24 L60 4 L42 36 L33 26 Z" fill="var(--brand)" />
      <path d="M33 26 L60 4 L37 31 Z" fill="var(--ink)" opacity="0.35" />
    </svg>
  );
}
