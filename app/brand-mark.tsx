// The Homestead mark — house sheltering three figures — as an inline vector
// so it re-tints with the active theme (tile = --logo-tile, glyph = --logo-glyph).
// The favicon and PWA icons stay the fixed PNG colorway; this covers in-app chrome.
export function BrandMark({ size, className = "" }: { size?: number; className?: string }) {
  return <span className={`brand-mark img brand-tile ${className}`} style={size ? { width: size, height: size, borderRadius: Math.round(size * 0.27) } : undefined} aria-hidden>
    <svg viewBox="0 0 48 48">
      <path d="M8 21.5 24 7l16 14.5V37a3.5 3.5 0 0 1-3.5 3.5h-25A3.5 3.5 0 0 1 8 37Z" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      <g fill="currentColor">
        <circle cx="15.5" cy="24.5" r="2.6" />
        <rect x="13.4" y="28.6" width="4.2" height="11.9" rx="2.1" />
        <circle cx="24" cy="19.5" r="2.9" />
        <rect x="21.8" y="24" width="4.4" height="16.5" rx="2.2" />
        <circle cx="32.5" cy="24.5" r="2.6" />
        <rect x="30.4" y="28.6" width="4.2" height="11.9" rx="2.1" />
      </g>
    </svg>
  </span>;
}
