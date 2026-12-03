import { LayoutGrid } from "lucide-react";
import type { PlayerFormation } from "../api";

const SHOWN = 3;
// Klein veld (zelfde verhouding als het grote), de ploeg valt naar boven aan.
const W = 68;
const H = 92;
const LINE = "var(--chart-line-soft)";

// Meest gespeelde formaties als mini-veldjes: grijs = ploegmaats, groen = waar
// de speler zelf stond (voller = vaker).
export default function FormationCards({
  formations,
  scope,
}: {
  formations: PlayerFormation[];
  scope: "season" | "all";
}) {
  const count = (f: { starts: number; season_starts?: number }) =>
    scope === "season" ? (f.season_starts ?? f.starts) : f.starts;
  const played = formations.filter((f) => count(f) > 0).sort((a, b) => count(b) - count(a));
  if (played.length === 0) return null;
  const total = played.reduce((sum, f) => sum + count(f), 0);
  const others = played.slice(SHOWN);

  return (
    <section className="card formations">
      <div className="formations-head">
        <h3>
          <LayoutGrid size={17} />
          Meest gespeelde formaties
        </h3>
        {played.some((f) => f.dots?.length) && (
          <span className="muted formations-legend">
            <i /> plek van de speler (voller = vaker)
          </span>
        )}
      </div>
      <div className="formation-grid">
        {played.slice(0, SHOWN).map((f, i) => {
          const n = count(f);
          const pct = Math.round((n / total) * 100);
          const dots = f.dots ?? [];
          const max = Math.max(1, ...dots.map(count));
          return (
            <div key={f.formation} className={`formation-card${i === 0 ? " top" : ""}`}>
              {dots.length > 0 && (
                <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Opstelling ${f.formation}`}>
                  <g fill="none" stroke={LINE} strokeWidth={0.7}>
                    <rect x={0.5} y={0.5} width={W - 1} height={H - 1} rx={3} fill="var(--surface-sunken)" />
                    <line x1={0.5} y1={H / 2} x2={W - 0.5} y2={H / 2} />
                    <circle cx={W / 2} cy={H / 2} r={8} />
                    <rect x={16} y={0.5} width={36} height={12} />
                    <rect x={16} y={H - 12.5} width={36} height={12} />
                  </g>
                  {dots.map((d) => {
                    const times = count(d);
                    return (
                      <g key={`${d.x}-${d.y}`}>
                        {times > 0 && <title>{`${times}x op deze plek`}</title>}
                        <circle
                          cx={(d.x / 100) * W}
                          cy={(d.y / 100) * H}
                          r={times > 0 ? 4.4 : 2.9}
                          className={times > 0 ? "formation-dot own" : "formation-dot"}
                          fillOpacity={times > 0 ? 0.3 + 0.7 * (times / max) : undefined}
                        />
                      </g>
                    );
                  })}
                </svg>
              )}
              <div className="formation-info">
                <strong className="formation-name">{f.formation}</strong>
                <span className="muted">
                  {n}x · {pct}%
                </span>
                <div className="position-bar">
                  <div style={{ width: `${(n / total) * 100}%` }} />
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {others.length > 0 && (
        <p className="muted formations-others">
          Ook gespeeld: {others.map((f) => `${f.formation} (${count(f)}x)`).join(", ")}
        </p>
      )}
    </section>
  );
}
