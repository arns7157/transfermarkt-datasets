import { footNL, POSITION_COLORS, subPositionNL } from "../format";
import FootPair from "./FootPair";
import { ExpandMatchesButton } from "./TeamBreakdown";

// Aantal wedstrijden van het eerste elftal, met daaronder een uitklapknop
// ("+n" = wedstrijden bij B-ploeg, jeugd of nationale ploeg).
export function MatchesCell({
  matches,
  other,
  open,
  onToggle,
}: {
  matches: number | null | undefined;
  other?: number | null;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      {matches ? matches : <span className="muted">0</span>}
      {(!!matches || !!other) && (
        <div className="cell-sub">
          <ExpandMatchesButton other={other ?? 0} open={open} onToggle={onToggle} />
        </div>
      )}
    </>
  );
}

const POSITION_GROUP_NL: Record<string, string> = {
  Goalkeeper: "Doelman",
  Defender: "Verdediger",
  Midfield: "Middenvelder",
  Attack: "Aanvaller",
};

// Tabelcel op 1 regel: badge met de detailpositie ("Spits", in de kleur van
// de linie) en een klein voetlabel ernaast (R / L / 2 = beide).
export function PositionCell({
  position,
  subPosition,
  foot,
}: {
  position: string | null | undefined;
  subPosition?: string | null;
  foot?: string | null;
}) {
  if (!position && !subPosition) return null;
  const label = subPositionNL(subPosition, true) ?? POSITION_GROUP_NL[position ?? ""] ?? position;
  const full = subPositionNL(subPosition) ?? POSITION_GROUP_NL[position ?? ""] ?? position;
  const color = POSITION_COLORS[position ?? ""] ?? "var(--text-faint)";
  const group = POSITION_GROUP_NL[position ?? ""];
  return (
    <span className="position-cell" title={[full, group && group !== full && `(${group})`, foot && `voet: ${footNL(foot)}`].filter(Boolean).join(" ")}>
      <span className="badge position-badge-detail" style={{ background: color }}>
        {label}
      </span>
      {foot && (
        <span className="foot-icon" aria-label={`Voet: ${footNL(foot)}`}>
          <FootPair foot={foot} size={20} filled />
        </span>
      )}
    </span>
  );
}

export default function PositionBadge({ position }: { position: string | null | undefined }) {
  if (!position) return null;
  const color = POSITION_COLORS[position] ?? "var(--text-faint)";
  return (
    <span className="badge" style={{ background: color }}>
      {position}
    </span>
  );
}
