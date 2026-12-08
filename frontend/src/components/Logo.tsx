// MyScout-logo: zwart vergrootglas met een gouden voetballer (pictogram) die de bal trapt.
// Zelfde tekening als public/favicon.svg.
const GOLD = "#d4a23a";

export default function Logo({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="MyScout-logo">
      {/* handvat en rand van het vergrootglas */}
      <line x1="42" y1="42" x2="57" y2="57" stroke="#0b0d12" strokeWidth="8.5" strokeLinecap="round" />
      <circle cx="27" cy="27" r="20" fill="#fff" stroke="#0b0d12" strokeWidth="6" />
      {/* speler die de bal trapt */}
      <g transform="translate(26.5 27.5) scale(0.84) translate(-27 -25.5)">
        <g fill="none" stroke={GOLD} strokeLinecap="round" strokeLinejoin="round">
          <path d="M28.6 19.6 24.6 28" strokeWidth="7.4" />
          <path d="M27.4 20.4 20.6 23.2 17.6 27.6" strokeWidth="4.2" />
          <path d="M29.4 20.8 34.6 24.8" strokeWidth="4.2" />
          <path d="M24.6 28 20.6 33.6 15.4 35.6" strokeWidth="4.8" />
          <path d="M24.6 28 30.6 31.4 32.4 37.2" strokeWidth="4.8" />
        </g>
        <circle cx="31.2" cy="13.2" r="4.3" fill={GOLD} />
        <circle cx="38.2" cy="36.4" r="3.4" fill={GOLD} />
      </g>
    </svg>
  );
}
