import { useId } from "react";

/* Pictogrammen voor wedstrijdgebeurtenissen (SVG: emoji's tonen op Windows
   slecht). Voetbal met het klassieke vijfhoekpatroon en een voetbalschoen
   voor assists. */

const C = 10; // middelpunt (viewBox 0 0 20 20)
const R = 9; // straal van de bal

function pentagon(cx: number, cy: number, r: number, rot: number): string {
  return (
    Array.from({ length: 5 }, (_, i) => {
      const a = ((rot + i * 72) * Math.PI) / 180;
      return `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
    }).join(" ")
  );
}

// middelste vijfhoek met de punt naar boven, vijf halve vijfhoeken aan de rand
const CENTER = pentagon(C, C, 3.5, -90);
const SPOKES = Array.from({ length: 5 }, (_, i) => (-90 + i * 72) * (Math.PI / 180));
const OUTER = SPOKES.map((a) => pentagon(C + 9.4 * Math.cos(a), C + 9.4 * Math.sin(a), 3.6, (a * 180) / Math.PI + 180));
const LINES = SPOKES.map((a) => {
  const x1 = C + 3.5 * Math.cos(a);
  const y1 = C + 3.5 * Math.sin(a);
  const x2 = C + 6.6 * Math.cos(a);
  const y2 = C + 6.6 * Math.sin(a);
  return `M${x1.toFixed(2)} ${y1.toFixed(2)}L${x2.toFixed(2)} ${y2.toFixed(2)}`;
}).join("");

/** Voetbal; `own` = eigen doelpunt (rood). */
export function SoccerBall({ size = 14, own = false, title }: { size?: number; own?: boolean; title?: string }) {
  const clip = useId();
  const ink = own ? "#dc2626" : "#111827";
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" role={title ? "img" : undefined} aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      <defs>
        <clipPath id={clip}>
          <circle cx={C} cy={C} r={R} />
        </clipPath>
      </defs>
      <circle cx={C} cy={C} r={R} fill="#fff" />
      <g clipPath={`url(#${clip})`} fill={ink}>
        <polygon points={CENTER} />
        {OUTER.map((p, i) => (
          <polygon key={i} points={p} />
        ))}
        <path d={LINES} stroke={ink} strokeWidth={1.1} fill="none" />
      </g>
      <circle cx={C} cy={C} r={R} fill="none" stroke={ink} strokeWidth={1.3} />
    </svg>
  );
}

/** Voetbalschoen (met noppen en veters) voor een assist. */
export function AssistIcon({ size = 14, title }: { size?: number; title?: string }) {
  return (
    <svg width={Math.round(size * 1.25)} height={size} viewBox="2 3.5 20 16" role={title ? "img" : undefined} aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      <path
        d="M3.4 5.2C5.4 6 7.3 6 9.1 5.3L10.4 10C13.7 10.6 17.3 11.5 19.7 12.8C21.1 13.6 21.6 14.9 21.4 16.4H3.1C2.5 12.8 2.6 8.6 3.4 5.2Z"
        fill="#111827"
      />
      <path d="M11.1 11.6l1-1.2M13.2 12.1l1-1.2M15.3 12.6l1-1.1" stroke="#fff" strokeWidth={1.1} strokeLinecap="round" />
      <path d="M3.1 15h18.3" stroke="#fff" strokeWidth={0.8} />
      <g fill="#111827">
        <rect x={4.2} y={16} width={2} height={2.6} rx={0.6} />
        <rect x={7.8} y={16} width={2} height={2.6} rx={0.6} />
        <rect x={13.6} y={16} width={2} height={2.6} rx={0.6} />
        <rect x={17.6} y={16} width={2} height={2.6} rx={0.6} />
      </g>
    </svg>
  );
}
