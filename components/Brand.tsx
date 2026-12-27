/** WSNAP wordmark: hand-drawn monoline letterforms, so it never depends on a font. */
export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 118 20" className={className} fill="none" stroke="currentColor" strokeWidth="2.9" strokeLinejoin="round" aria-hidden>
      <path d="M2 2l5 16 6-13 6 13 5-16" />
      <path d="M46 2H37a4 4 0 0 0 0 8h5a4 4 0 0 1 0 8H32" />
      <path d="M55 19V2l14 16V1" />
      <path d="M78 19V9a7 7 0 0 1 14 0v10M78 13h14" />
      <path d="M101 19V2h8a5.5 5.5 0 0 1 0 11h-8" />
    </svg>
  );
}
