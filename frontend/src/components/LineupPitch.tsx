import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { FotmobLineupPlayer, FotmobLineupTeam } from "../api";
import { LOCALE } from "../i18n";
import { BallIcon } from "./MomentumChart";
import { AssistIcon } from "./MatchIcons";

/* De opstelling op een veld: thuisploeg links (valt naar rechts aan), uitploeg
   rechts. FotMob geeft per basisspeler een plaats in de formatie (x = eigen
   doel -> middenlijn, y = breedte, 0-1). De linies worden gelijkmatig over de
   eigen helft verdeeld, zodat spelers niet op elkaar of op de middenlijn
   staan. Hover over een speler toont zijn cijfers uit deze wedstrijd. */

export function ratingColor(r: number): string {
  if (r >= 9) return "#2563eb";
  if (r >= 7) return "#16a34a";
  if (r >= 6) return "#f59e0b";
  return "#dc2626";
}

function lastName(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? parts.slice(1).join(" ") : name;
}

/** Wit of donker cijfer op de ploegkleur. */
function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#fff";
  const n = parseInt(m[1], 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.68 ? "#111827" : "#fff";
}

export function fmtValue(v: number): string {
  if (v >= 1e6) return `€${(v / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 1 })}M`;
  if (v >= 1e3) return `€${Math.round(v / 1e3)}k`;
  return `€${v}`;
}

function fmtStat(s: { value: number | string; total?: number | null }): string {
  const v = typeof s.value === "number" ? s.value.toLocaleString(LOCALE, { maximumFractionDigits: 2 }) : s.value;
  if (s.total != null && typeof s.value === "number") {
    const pct = s.total > 0 ? ` (${Math.round((s.value / s.total) * 100)}%)` : "";
    return `${v}/${s.total}${pct}`;
  }
  return String(v);
}

/* Linies: x-waarden die dicht bij elkaar liggen horen bij dezelfde linie.
   Linie 0 (doelman) dicht bij het doel, de andere gelijk verdeeld tot net
   voor de middenlijn. Resultaat: afstand vanaf de eigen doellijn (0-0.5). */
function lineDepth(starters: FotmobLineupPlayer[]): Map<number, number> {
  const xs = [...new Set(starters.map((p) => p.x).filter((x): x is number => x != null))].sort((a, b) => a - b);
  const clusters: number[][] = [];
  for (const x of xs) {
    const last = clusters[clusters.length - 1];
    if (last && x - last[last.length - 1] <= 0.06) last.push(x);
    else clusters.push([x]);
  }
  const depth = new Map<number, number>();
  const n = clusters.length;
  clusters.forEach((c, i) => {
    let d: number;
    if (i === 0) d = 0.055;
    else if (n <= 2) d = 0.3;
    else d = 0.17 + ((i - 1) / (n - 2)) * (0.425 - 0.17);
    c.forEach((x) => depth.set(x, d));
  });
  return depth;
}

interface Placed {
  key: string;
  p: FotmobLineupPlayer;
  left: number; // % van de breedte
  top: number; // % van de hoogte
  home: boolean;
  color: string;
}

function place(team: FotmobLineupTeam, color: string, home: boolean): Placed[] {
  const depth = lineDepth(team.starters);
  return team.starters.flatMap((p, i) => {
    if (p.x == null || p.y == null) return [];
    const d = depth.get(p.x) ?? 0.3;
    const y = home ? p.y : 1 - p.y;
    return [
      {
        key: `${home ? "h" : "a"}-${i}-${p.name}`,
        p,
        left: (home ? d : 1 - d) * 100,
        top: 7 + y * 86,
        home,
        color,
      },
    ];
  });
}

function Field() {
  // 105 x 68 m, lijnen in wit op gestreept gras
  const stroke = { stroke: "rgba(255,255,255,0.78)", strokeWidth: 0.35, fill: "none" } as const;
  return (
    <svg className="lp-field" viewBox="0 0 105 68" preserveAspectRatio="none" aria-hidden>
      {Array.from({ length: 12 }, (_, i) => (
        <rect key={i} x={(i * 105) / 12} y={0} width={105 / 12 + 0.05} height={68} fill={i % 2 ? "#2f8a4c" : "#339552"} />
      ))}
      <rect x={1.5} y={1.5} width={102} height={65} {...stroke} />
      <line x1={52.5} y1={1.5} x2={52.5} y2={66.5} {...stroke} />
      <circle cx={52.5} cy={34} r={9.15} {...stroke} />
      <circle cx={52.5} cy={34} r={0.5} fill="rgba(255,255,255,0.85)" />
      {[0, 1].map((s) => {
        const x0 = s ? 103.5 : 1.5;
        const dir = s ? -1 : 1;
        return (
          <g key={s}>
            <rect x={s ? x0 - 16.5 : x0} y={34 - 20.16} width={16.5} height={40.32} {...stroke} />
            <rect x={s ? x0 - 5.5 : x0} y={34 - 9.16} width={5.5} height={18.32} {...stroke} />
            <circle cx={x0 + dir * 11} cy={34} r={0.45} fill="rgba(255,255,255,0.85)" />
            <path
              d={`M ${x0 + dir * 16.5} ${34 - 7.3} A 9.15 9.15 0 0 ${s ? 0 : 1} ${x0 + dir * 16.5} ${34 + 7.3}`}
              {...stroke}
            />
            <rect x={s ? x0 : x0 - 1.4} y={34 - 3.66} width={1.4} height={7.32} fill="rgba(255,255,255,0.5)" />
          </g>
        );
      })}
    </svg>
  );
}

/** Spelersfoto (Transfermarkt of FotMob) met het rugnummer als badge; zonder foto het rugnummer. */
export function PlayerPhoto({ p, color, size = 36 }: { p: FotmobLineupPlayer; color: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const num = p.shirt_number ?? "";
  if (!p.photo_url || failed)
    return (
      <span className="lp-photo empty" style={{ width: size, height: size, background: color, color: inkOn(color) }}>
        {num}
      </span>
    );
  return (
    <span className="lp-photo" style={{ width: size, height: size, borderColor: color }}>
      <img src={p.photo_url} alt="" loading="lazy" onError={() => setFailed(true)} />
      {num !== "" && (
        <span className="lp-photo-num" style={{ background: color, color: inkOn(color) }}>
          {num}
        </span>
      )}
    </span>
  );
}

/** Trainer boven de opstelling, met link naar zijn trainerspagina. */
function CoachName({ name, id }: { name: string; id?: number | null }) {
  return (
    <span className="muted lp-coach">
      <span>Trainer</span>{" "}
      {id ? (
        <Link to={`/trainers/${id}`} className="entity-link">
          {name}
        </Link>
      ) : (
        name
      )}
    </span>
  );
}

/** Kleine pictogrammen bij een speler: doelpunten, assists, kaarten, wissel. */
export function EventIcons({ p, showSub = true }: { p: FotmobLineupPlayer; showSub?: boolean }) {
  const items: ReactNode[] = [];
  for (let i = 0; i < (p.goals ?? 0); i++) items.push(<span key={`g${i}`} className="lp-ev goal" title="Doelpunt"><BallIcon size={12} /></span>);
  for (let i = 0; i < (p.own_goals ?? 0); i++)
    items.push(<span key={`o${i}`} className="lp-ev goal own" title="Eigen doelpunt"><BallIcon size={12} own /></span>);
  for (let i = 0; i < (p.assists ?? 0); i++) items.push(<span key={`a${i}`} className="lp-ev assist" title="Assist"><AssistIcon size={12} /></span>);
  if (p.yellow) items.push(<span key="y" className="lp-ev lp-yc" title="Gele kaart" />);
  if (p.red) items.push(<span key="r" className="lp-ev lp-rc" title="Rode kaart" />);
  if (showSub && p.sub_out != null)
    items.push(<span key="so" className="lp-ev sub out" title={`Gewisseld in minuut ${p.sub_out}`}>▼{p.sub_out}'</span>);
  if (showSub && p.sub_in != null)
    items.push(<span key="si" className="lp-ev sub in" title={`Ingevallen in minuut ${p.sub_in}`}>▲{p.sub_in}'</span>);
  if (!items.length) return null;
  return <span className="lp-events">{items}</span>;
}

function HoverCard({ pl }: { pl: Placed }) {
  const { p } = pl;
  const facts = [p.role, p.age != null ? `${p.age} jaar` : null, p.country].filter(Boolean).join(" · ");
  // links op het veld: kaart rechts van de speler, anders links ervan
  const right = pl.left < 55;
  // verticaal gecentreerd op de speler, maar altijd binnen het veld
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const H = el?.parentElement?.clientHeight ?? 0;
    if (!el || !H) return;
    const h = el.offsetHeight;
    setTop(Math.max(6, Math.min(H - h - 6, (pl.top / 100) * H - h / 2)));
  }, [pl.key, pl.top]);
  const style: CSSProperties = {
    top: top ?? 0,
    visibility: top == null ? "hidden" : undefined,
    ...(right ? { left: `calc(${pl.left}% + 34px)` } : { right: `calc(${100 - pl.left}% + 34px)` }),
  };
  return (
    <div className="lp-card" style={style} ref={ref}>
      <div className="lp-card-head" style={{ borderColor: pl.color }}>
        <PlayerPhoto p={p} color={pl.color} size={52} />
        <div className="lp-card-title">
          <strong>{p.name}</strong>
          {facts && <span className="muted">{facts}</span>}
        </div>
        {p.rating != null && (
          <span className="lp-card-rating" style={{ background: ratingColor(Number(p.rating)) }}>
            {Number(p.rating).toFixed(1)}
          </span>
        )}
      </div>
      {(p.potm || (p.goals ?? 0) + (p.assists ?? 0) + (p.yellow ?? 0) + (p.red ?? 0) + (p.own_goals ?? 0) > 0 || p.sub_out != null) && (
        <div className="lp-card-events">
          {p.potm && <span className="lp-potm">★ <span>Speler van de wedstrijd</span></span>}
          {(p.goals ?? 0) > 0 && <span><BallIcon size={14} /> <span>{p.goals === 1 ? "1 doelpunt" : `${p.goals} doelpunten`}</span></span>}
          {(p.assists ?? 0) > 0 && <span><AssistIcon size={14} /> <span>{p.assists === 1 ? "1 assist" : `${p.assists} assists`}</span></span>}
          {(p.own_goals ?? 0) > 0 && <span><BallIcon size={14} own /> <span>Eigen doelpunt</span></span>}
          {(p.yellow ?? 0) > 0 && <span><i className="lp-ev lp-yc" /> Gele kaart</span>}
          {(p.red ?? 0) > 0 && <span><i className="lp-ev lp-rc" /> Rode kaart</span>}
          {p.sub_out != null && <span>▼ <span>{`Gewisseld in minuut ${p.sub_out}`}</span></span>}
        </div>
      )}
      {p.stats && p.stats.length > 0 && (
        <dl className="lp-card-stats">
          {p.stats.map((s) => (
            <div key={s.label}>
              <dt>{s.label}</dt>
              <dd>{fmtStat(s)}</dd>
            </div>
          ))}
        </dl>
      )}
      {p.market_value != null && p.market_value > 0 && (
        <div className="lp-card-foot muted">{`Marktwaarde ${fmtValue(p.market_value)}`}</div>
      )}
      {p.player_id != null && <div className="lp-card-foot muted">Klik voor de spelerspagina</div>}
    </div>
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
  const navigate = useNavigate();
  const [hover, setHover] = useState<string | null>(null);
  const placed = [...place(home, homeColor, true), ...place(away, awayColor, false)];
  if (!placed.length) return null;
  const hovered = placed.find((pl) => pl.key === hover) ?? null;
  return (
    <div className="lineup-pitch">
      <div className="lineup-pitch-head">
        <div>
          <span className="lp-team">
            <i style={{ background: homeColor }} /> {home.name} <span className="lp-formation">{home.formation}</span>
          </span>
          {home.coach && <CoachName name={home.coach} id={home.coach_id} />}
        </div>
        <div className="right">
          <span className="lp-team">
            <span className="lp-formation">{away.formation}</span> {away.name} <i style={{ background: awayColor }} />
          </span>
          {away.coach && <CoachName name={away.coach} id={away.coach_id} />}
        </div>
      </div>
      <div className={hover ? "lp-pitch has-hover" : "lp-pitch"} onMouseLeave={() => setHover(null)}>
        <Field />
        {placed.map((pl) => {
          const { p } = pl;
          const to = p.player_id ? `/spelers/${p.player_id}` : null;
          return (
            <div
              key={pl.key}
              className={`lp-player${hover === pl.key ? " active" : ""}${to ? " link" : ""}`}
              style={{ left: `${pl.left}%`, top: `${pl.top}%` }}
              onMouseEnter={() => setHover(pl.key)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(pl.key)}
              onBlur={() => setHover(null)}
              onClick={to ? () => navigate(to) : undefined}
              tabIndex={0}
            >
              <div className="lp-dot" style={{ background: pl.color, color: inkOn(pl.color) }}>
                {p.shirt_number ?? ""}
                {p.rating != null && (
                  <span className="lp-rating" style={{ background: ratingColor(Number(p.rating)) }}>
                    {p.potm && "★ "}
                    {Number(p.rating).toFixed(1)}
                  </span>
                )}
                <EventIcons p={p} />
              </div>
              <div className="lp-name" translate="no">
                {lastName(p.name)}
              </div>
            </div>
          );
        })}
        {hovered && <HoverCard pl={hovered} />}
      </div>
    </div>
  );
}
