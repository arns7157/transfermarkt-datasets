import { Shirt } from "lucide-react";
import { useState } from "react";
import type { PitchRole, PlayerPositions } from "../api";
import FormationCards from "./FormationCards";

// Veld in meters (68 x 105), de ploeg valt naar boven aan.
const W = 68;
const H = 105;
const LINE = "var(--chart-line-soft)";
const R = 5.4;

function Pitch() {
  const box = (top: boolean) => {
    const y = top ? 0 : H;
    const dir = top ? 1 : -1;
    return (
      <g>
        <rect x={(W - 40.32) / 2} y={top ? 0 : H - 16.5} width={40.32} height={16.5} fill="none" stroke={LINE} strokeWidth={0.35} />
        <rect x={(W - 18.32) / 2} y={top ? 0 : H - 5.5} width={18.32} height={5.5} fill="none" stroke={LINE} strokeWidth={0.35} />
        <circle cx={W / 2} cy={y + dir * 11} r={0.35} fill={LINE} />
        <path
          d={`M ${W / 2 - 7.3} ${y + dir * 16.5} A 9.15 9.15 0 0 ${top ? 0 : 1} ${W / 2 + 7.3} ${y + dir * 16.5}`}
          fill="none"
          stroke={LINE}
          strokeWidth={0.35}
        />
      </g>
    );
  };
  return (
    <g>
      <rect x={0} y={0} width={W} height={H} rx={1} fill="var(--surface-sunken)" stroke={LINE} strokeWidth={0.4} />
      <line x1={0} y1={H / 2} x2={W} y2={H / 2} stroke={LINE} strokeWidth={0.35} />
      <circle cx={W / 2} cy={H / 2} r={9.15} fill="none" stroke={LINE} strokeWidth={0.35} />
      <circle cx={W / 2} cy={H / 2} r={0.35} fill={LINE} />
      {box(true)}
      {box(false)}
    </g>
  );
}

// Posities waar de speler in de basis stond (FotMob-opstellingen) op het
// veld, plus zijn hoofdpositie volgens Transfermarkt.
export default function PositionPitch({ positions }: { positions: PlayerPositions }) {
  const hasSeason = positions.season_starts > 0;
  const differs = positions.season_starts !== positions.total_starts;
  const [scope, setScope] = useState<"season" | "all">(hasSeason ? "season" : "all");
  const count = (r: PitchRole) => (scope === "season" ? r.season_starts : r.starts);
  const total = scope === "season" ? positions.season_starts : positions.total_starts;
  const max = Math.max(1, ...positions.roles.map(count));
  const played = positions.roles.filter((r) => count(r) > 0).sort((a, b) => count(b) - count(a));
  const [hover, setHover] = useState<string | null>(null);

  return (
    <>
    <div className="card position-card">
      <h3 style={{ marginBottom: 2, display: "flex", alignItems: "center", gap: 8 }}>
        <Shirt size={17} />
        Posities
      </h3>
      <p className="muted position-sub">
        {total > 0
          ? `Basisplaatsen volgens de FotMob-opstellingen (${total} wedstrijden)`
          : positions.fotmob_linked
            ? "Nog geen basisplaatsen in de FotMob-opstellingen"
            : "Geen FotMob-koppeling: enkel de hoofdpositie volgens Transfermarkt"}
      </p>
      {differs && hasSeason && (
        <div className="segmented" role="group" aria-label="Periode">
          <button className={scope === "season" ? "active" : ""} onClick={() => setScope("season")}>
            Dit seizoen ({positions.season_starts})
          </button>
          <button className={scope === "all" ? "active" : ""} onClick={() => setScope("all")}>
            Alles ({positions.total_starts})
          </button>
        </div>
      )}

      <div className="position-layout">
        <svg viewBox={`-1 -1 ${W + 2} ${H + 2}`} className="position-pitch" role="img" aria-label="Posities op het veld">
          <Pitch />
          {positions.roles.map((r) => {
            const n = count(r);
            const share = total ? n / total : 0;
            const cx = (r.x / 100) * W;
            const cy = (r.y / 100) * H;
            const active = hover === r.code;
            return (
              <g
                key={r.code}
                onMouseEnter={() => setHover(r.code)}
                onMouseLeave={() => setHover(null)}
                style={{ cursor: "default" }}
              >
                <title>
                  {r.label}
                  {n > 0 ? ` - ${n}x in de basis (${Math.round(share * 100)}%)` : " - niet gespeeld"}
                  {r.main ? " - hoofdpositie volgens Transfermarkt" : ""}
                </title>
                {r.main && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={R + 1.5}
                    fill="none"
                    stroke="var(--text)"
                    strokeWidth={0.55}
                    strokeDasharray="1.4 1"
                  />
                )}
                <circle
                  cx={cx}
                  cy={cy}
                  r={R}
                  fill={n > 0 ? "var(--accent)" : "var(--surface)"}
                  fillOpacity={n > 0 ? 0.28 + 0.72 * (n / max) : 1}
                  stroke={n > 0 ? "var(--accent)" : LINE}
                  strokeWidth={active ? 0.9 : 0.45}
                />
                <text
                  x={cx}
                  y={cy + (n > 0 ? -0.4 : 1.1)}
                  textAnchor="middle"
                  className={`position-code${n > 0 && n / max > 0.55 ? " on-fill" : ""}${n > 0 ? "" : " idle"}`}
                >
                  {r.code}
                </text>
                {n > 0 && (
                  <text
                    x={cx}
                    y={cy + 3.1}
                    textAnchor="middle"
                    className={`position-pct${n / max > 0.55 ? " on-fill" : ""}`}
                  >
                    {Math.round(share * 100)}%
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        <div className="position-list">
          {positions.main_label && (
            <div className="position-main">
              <span className="position-main-ring" />
              <span>
                <span className="muted">Hoofdpositie (Transfermarkt): </span>
                <strong>{positions.main_label}</strong>
              </span>
            </div>
          )}
          {played.length > 0 && (
            <ul>
              {played.map((r) => {
                const n = count(r);
                return (
                  <li
                    key={r.code}
                    className={hover === r.code ? "hover" : undefined}
                    onMouseEnter={() => setHover(r.code)}
                    onMouseLeave={() => setHover(null)}
                  >
                    <div className="position-row">
                      <span>
                        <strong>{r.code}</strong> {r.label}
                      </span>
                      <span className="muted">
                        {n}x · {Math.round((n / total) * 100)}%
                      </span>
                    </div>
                    <div className="position-bar">
                      <div style={{ width: `${(n / total) * 100}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
    {/* Eigen kaart onder de rij: anders rekt de biografie ernaast mee uit. */}
    <FormationCards formations={positions.formations} scope={scope} />
    </>
  );
}
