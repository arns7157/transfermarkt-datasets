// 2 voetafdrukken naast elkaar (zelfde vormen als lucide's Footprints-icoon,
// hier als 2 losse paden zodat elke voet apart gekleurd kan worden) - de
// voorkeursvoet van de speler licht groen op, de andere blijft dof.
// filled: de voorkeursvoet ook ingekleurd (compact, bv. in de lijsten).
export default function FootPair({
  foot,
  size = 26,
  filled = false,
}: {
  foot: string | null | undefined;
  size?: number;
  filled?: boolean;
}) {
  const f = (foot ?? "").toLowerCase();
  const isLeft = f.includes("left") || f.includes("links");
  const isRight = f.includes("right") || f.includes("rechts");
  const isBoth = f.includes("both") || f.includes("beide") || (isLeft && isRight);

  const leftColor = isBoth || isLeft ? "var(--accent)" : "var(--text-faint)";
  const rightColor = isBoth || isRight ? "var(--accent)" : "var(--text-faint)";
  const leftOpacity = isBoth || isLeft ? 1 : 0.35;
  const rightOpacity = isBoth || isRight ? 1 : 0.35;

  const leftFill = filled && (isBoth || isLeft) ? leftColor : "none";
  const rightFill = filled && (isBoth || isRight) ? rightColor : "none";
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <g stroke={leftColor} opacity={leftOpacity}>
        <path
          fill={leftFill}
          d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z"
        />
        {!filled && <path d="M4 13h4" />}
      </g>
      <g stroke={rightColor} opacity={rightOpacity}>
        <path
          fill={rightFill}
          d="M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z"
        />
        {!filled && <path d="M16 17h4" />}
      </g>
    </svg>
  );
}
