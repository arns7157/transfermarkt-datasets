// ScoutAI-logo: vergrootglas (scouten) met een voetbal in de lens.
// Zelfde tekening als public/favicon.svg.
export default function Logo({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-label="ScoutAI-logo">
      <defs>
        <linearGradient id="scoutai-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#22c55e" />
          <stop offset="1" stopColor="#15803d" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="url(#scoutai-bg)" />
      <circle cx="14" cy="14" r="7.6" fill="#ffffff" fillOpacity="0.14" stroke="#fff" strokeWidth="2.4" />
      <line x1="19.6" y1="19.6" x2="25" y2="25" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" />
      <polygon points="14,11.2 16.66,13.13 15.65,16.27 12.35,16.27 11.34,13.13" fill="#fff" />
      <g stroke="#fff" strokeWidth="1.3" strokeLinecap="round">
        <line x1="14" y1="11.2" x2="14" y2="8.2" />
        <line x1="16.66" y1="13.13" x2="19.5" y2="12.2" />
        <line x1="15.65" y1="16.27" x2="17.4" y2="18.7" />
        <line x1="12.35" y1="16.27" x2="10.6" y2="18.7" />
        <line x1="11.34" y1="13.13" x2="8.5" y2="12.2" />
      </g>
    </svg>
  );
}
