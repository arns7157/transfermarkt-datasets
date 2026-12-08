import { useNavigate } from "react-router-dom";
import type { FotmobLineupTeam } from "../api";
import { Pitch } from "./TeamShotMap";

/* De echte opstelling op een veld, zoals FotMob ze toont: thuisploeg links
   (valt naar rechts aan), uitploeg rechts. FotMob geeft per basisspeler een
   plaats in de formatie (x = eigen doel -> middenlijn, y = breedte, 0-1).
   Per speler: rugnummer in een bol in de ploegkleur, naam en rapportcijfer. */

const L = 105;
const W = 68;

function ratingColor(r: number): string {
  if (r >= 9) return "#2563eb";
  if (r >= 7) return "#16a34a";
  if (r >= 6) return "#f59e0b";
  return "#dc2626";
}

function lastName(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? parts.slice(1).join(" ") : name;
}

function Side({ team, color, home }: { team: FotmobLineupTeam; color: string; home: boolean }) {
  const navigate = useNavigate();
  return (
    <g>
      {team.starters.map((p, i) => {
        if (p.x == null || p.y == null) return null;
        // eigen helft: thuis 0 -> L/2, uit L -> L/2 (gespiegeld)
        const cx = home ? p.x * (L / 2) : L - p.x * (L / 2);
        const cy = home ? p.y * W : W - p.y * W;
        const to = p.player_id ? `/spelers/${p.player_id}` : null;
        return (
          <g
            key={`${p.name}-${i}`}
            onClick={to ? () => navigate(to) : undefined}
            style={to ? { cursor: "pointer" } : undefined}
          >
            <title>{`${p.shirt_number ?? ""} ${p.name}${p.rating != null ? ` · cijfer ${Number(p.rating).toFixed(1)}` : ""}`}</title>
            <circle cx={cx} cy={cy} r={2.9} fill={color} stroke="#fff" strokeWidth={0.45} />
            <text x={cx} y={cy + 1.05} textAnchor="middle" fontSize={2.6} fontWeight={700} fill="#fff">
              {p.shirt_number ?? ""}
            </text>
            <text x={cx} y={cy + 5.6} textAnchor="middle" fontSize={2.05} fontWeight={600} fill="var(--text)">
              {lastName(p.name).slice(0, 16)}
            </text>
            {p.rating != null && (
              <g>
                <rect x={cx + 1.6} y={cy - 4.4} width={4.6} height={2.6} rx={0.6} fill={ratingColor(Number(p.rating))} />
                <text x={cx + 3.9} y={cy - 2.5} textAnchor="middle" fontSize={1.75} fontWeight={700} fill="#fff">
                  {Number(p.rating).toFixed(1)}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </g>
  );
}

export default function LineupPitch({
  home,
  away,
  homeColor,
  awayColor,
}: {
  home: FotmobLineupTeam;
  away: FotmobLineupTeam;
  homeColor: string;
  awayColor: string;
}) {
  const has = [...home.starters, ...away.starters].some((p) => p.x != null && p.y != null);
  if (!has) return null;
  return (
    <div className="lineup-pitch">
      <div className="lineup-pitch-head">
        <span>
          <i style={{ background: homeColor }} /> {home.name} <span className="muted">{home.formation}</span>
        </span>
        <span>
          <span className="muted">{away.formation}</span> {away.name} <i style={{ background: awayColor }} />
        </span>
      </div>
      <svg viewBox={`-3 -2 ${L + 6} ${W + 4}`} width="100%" style={{ display: "block" }}>
        <Pitch />
        <Side team={home} color={homeColor} home />
        <Side team={away} color={awayColor} home={false} />
      </svg>
    </div>
  );
}
