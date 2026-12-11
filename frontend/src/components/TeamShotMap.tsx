import { useState } from "react";
import type { FotmobMatchShot } from "../api";
import { LOCALE } from "../i18n";

/* Shotmap van een wedstrijd: per ploeg de aanvallende helft (doel boven),
   naast elkaar, met in het midden de vergelijking (doelpunten, xG, schoten
   ...). Bolgrootte = xG; vorm = resultaat (doelpunt, op doel, paal, naast).
   FotMob-coördinaten zijn in meter: x 0-105 richting het doel (doel op
   x=105), y 0-68 over de breedte (y=0 = rechterkant van de aanvaller). */

const L = 105;
const W = 68;
const DEPTH = 40; // getoonde diepte vanaf de doellijn (m); verdere schoten op de rand
const LINE = "var(--chart-line-soft)";

type Filter = "all" | "goal" | "target" | "off";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "Alle schoten" },
  { key: "goal", label: "Doelpunten" },
  { key: "target", label: "Op doel" },
  { key: "off", label: "Naast of paal" },
];

const EVENT_NL: Record<string, string> = { Goal: "Doelpunt", AttemptSaved: "Gered", Miss: "Naast", Post: "Paal" };
const SITUATION_NL: Record<string, string> = {
  RegularPlay: "Open spel", FastBreak: "Counter", SetPiece: "Standaardsituatie", FromCorner: "Na hoekschop",
  FreeKick: "Rechtstreekse vrije trap", Penalty: "Strafschop", ThrowInSetPiece: "Na inworp",
};
const SHOT_TYPE_NL: Record<string, string> = {
  RightFoot: "Rechtervoet", LeftFoot: "Linkervoet", Header: "Kopbal", OtherBodyParts: "Ander lichaamsdeel",
};

const isGoal = (s: FotmobMatchShot) => s.event_type === "Goal" && !s.is_own_goal;
const onTarget = (s: FotmobMatchShot) => isGoal(s) || s.event_type === "AttemptSaved";

function keep(s: FotmobMatchShot, f: Filter) {
  if (f === "goal") return isGoal(s);
  if (f === "target") return onTarget(s);
  if (f === "off") return s.event_type === "Miss" || s.event_type === "Post";
  return true;
}

function summary(shots: FotmobMatchShot[]) {
  const own = shots.filter((s) => !s.is_own_goal);
  return {
    goals: own.filter(isGoal).length,
    xg: own.reduce((t, s) => t + (s.expected_goals ?? 0), 0),
    xgot: own.reduce((t, s) => t + (onTarget(s) ? s.expected_goals_on_target ?? 0 : 0), 0),
    shots: own.length,
    onTarget: own.filter(onTarget).length,
    inBox: own.filter((s) => s.x != null && s.x >= L - 16.5 && Math.abs(s.y - W / 2) <= 20.16).length,
  };
}

const fmt = (v: number, d = 0) => v.toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d });

/** Aanvallende helft, verticaal (doel boven). */
function HalfPitch() {
  const sw = 0.3;
  return (
    <g>
      <rect x={0} y={0} width={W} height={DEPTH} fill="var(--surface-sunken)" />
      <path d={`M0 ${DEPTH} V0 H${W} V${DEPTH}`} fill="none" stroke={LINE} strokeWidth={sw} />
      <rect x={W / 2 - 20.16} y={0} width={40.32} height={16.5} fill="none" stroke={LINE} strokeWidth={sw} />
      <rect x={W / 2 - 9.16} y={0} width={18.32} height={5.5} fill="none" stroke={LINE} strokeWidth={sw} />
      <circle cx={W / 2} cy={11} r={0.35} fill={LINE} />
      <path
        d={`M ${W / 2 - 7.31} 16.5 A 9.15 9.15 0 0 0 ${W / 2 + 7.31} 16.5`}
        fill="none"
        stroke={LINE}
        strokeWidth={sw}
      />
      <rect x={W / 2 - 3.66} y={-1.4} width={7.32} height={1.4} rx={0.3} fill="var(--chart-line)" />
    </g>
  );
}

function ShotMark({ s, color, active }: { s: FotmobMatchShot; color: string; active: boolean }) {
  const cx = W - s.y;
  const cy = Math.min(L - s.x, DEPTH - 0.8);
  const r = 0.75 + Math.sqrt(Math.max(s.expected_goals ?? 0, 0)) * 3.4;
  const ring = active ? <circle cx={cx} cy={cy} r={r + 1.1} fill="none" stroke="var(--text)" strokeWidth={0.35} /> : null;
  if (isGoal(s))
    return (
      <g>
        {ring}
        <circle cx={cx} cy={cy} r={r + 0.25} fill={color} stroke="#fff" strokeWidth={0.45} />
        <circle cx={cx} cy={cy} r={Math.max(0.35, r * 0.28)} fill="#fff" />
      </g>
    );
  if (s.event_type === "AttemptSaved")
    return (
      <g>
        {ring}
        <circle cx={cx} cy={cy} r={r} fill={color} fillOpacity={0.55} stroke={color} strokeWidth={0.3} />
      </g>
    );
  if (s.event_type === "Post")
    return (
      <g>
        {ring}
        <circle cx={cx} cy={cy} r={r} fill="var(--surface-raised)" stroke={color} strokeWidth={0.45} strokeDasharray="0.9 0.5" />
      </g>
    );
  return (
    <g>
      {ring}
      <circle cx={cx} cy={cy} r={r} fill="var(--surface-raised)" fillOpacity={0.6} stroke={color} strokeWidth={0.4} />
    </g>
  );
}

interface Hover {
  shot: FotmobMatchShot;
  gi: number;
}

function TeamHalf({
  shots,
  color,
  label,
  gi,
  filter,
  hover,
  setHover,
}: {
  shots: FotmobMatchShot[];
  color: string;
  label: string;
  gi: number;
  filter: Filter;
  hover: Hover | null;
  setHover: (h: Hover | null) => void;
}) {
  const shown = shots
    .filter((s) => !s.is_own_goal && s.x != null && s.y != null && keep(s, filter))
    // grote kansen en doelpunten bovenop
    .sort((a, b) => Number(isGoal(a)) - Number(isGoal(b)) || (b.expected_goals ?? 0) - (a.expected_goals ?? 0));
  const h = hover && hover.gi === gi ? hover.shot : null;
  return (
    <div className="tsm-half">
      <div className="tsm-half-head">
        <span className="tsm-dot" style={{ background: color }} />
        <strong>{label}</strong>
        <span className="muted">{`${shown.length} schoten`}</span>
      </div>
      <div className="tsm-pitch">
        <svg viewBox={`-1.5 -2.5 ${W + 3} ${DEPTH + 3}`} width="100%" style={{ display: "block" }}>
          <HalfPitch />
          {shown.map((s, i) => (
            <g
              key={i}
              onMouseEnter={() => setHover({ shot: s, gi })}
              onMouseLeave={() => setHover(null)}
              style={{ cursor: "pointer" }}
            >
              <ShotMark s={s} color={color} active={h === s} />
            </g>
          ))}
        </svg>
        {h && (
          <div
            className="chart-tip tsm-tip"
            style={{
              left: `${Math.min(Math.max(((W - h.y + 1.5) / (W + 3)) * 100, 22), 78)}%`,
              top: `${((Math.min(L - h.x, DEPTH) + 2.5) / (DEPTH + 3)) * 100}%`,
            }}
          >
            <div className="shot-tip-head" style={{ gap: 12 }}>
              <strong>{h.player_name}</strong>
              <span className="muted">{h.minute}'</span>
            </div>
            <dl className="shot-tip-rows">
              <div>
                <dt>Resultaat</dt>
                <dd style={{ fontWeight: 700 }}>{EVENT_NL[h.event_type] ?? h.event_type}</dd>
              </div>
              <div>
                <dt>xG</dt>
                <dd>{(h.expected_goals ?? 0).toFixed(2)}</dd>
              </div>
              {onTarget(h) && h.expected_goals_on_target != null && (
                <div>
                  <dt>xGOT</dt>
                  <dd>{h.expected_goals_on_target.toFixed(2)}</dd>
                </div>
              )}
              <div>
                <dt>Afstand</dt>
                <dd>{`${Math.round(Math.hypot(L - h.x, h.y - W / 2))} m`}</dd>
              </div>
              {h.situation && (
                <div>
                  <dt>Situatie</dt>
                  <dd>{SITUATION_NL[h.situation] ?? h.situation}</dd>
                </div>
              )}
              {h.shot_type && (
                <div>
                  <dt>Schot</dt>
                  <dd>{SHOT_TYPE_NL[h.shot_type] ?? h.shot_type}</dd>
                </div>
              )}
            </dl>
          </div>
        )}
      </div>
    </div>
  );
}

export default function TeamShotMap({
  groups,
}: {
  groups: { shots: FotmobMatchShot[]; color: string; label: string }[];
}) {
  const [hover, setHover] = useState<Hover | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  if (!groups.some((g) => g.shots.length > 0)) {
    return <div className="empty-state">Geen shotmap beschikbaar voor deze wedstrijd.</div>;
  }
  const [a, b] = groups;
  const sa = summary(a.shots);
  const sb = summary(b.shots);
  const rows: { label: string; a: number; b: number; d?: number }[] = [
    { label: "Doelpunten", a: sa.goals, b: sb.goals },
    { label: "xG", a: sa.xg, b: sb.xg, d: 2 },
    { label: "xGOT", a: sa.xgot, b: sb.xgot, d: 2 },
    { label: "Schoten", a: sa.shots, b: sb.shots },
    { label: "Op doel", a: sa.onTarget, b: sb.onTarget },
    { label: "In de zestien", a: sa.inBox, b: sb.inBox },
    { label: "xG per schot", a: sa.shots ? sa.xg / sa.shots : 0, b: sb.shots ? sb.xg / sb.shots : 0, d: 2 },
  ];

  return (
    <div className="tsm">
      <div className="tsm-filters">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            className={filter === f.key ? "tsm-chip on" : "tsm-chip"}
            onClick={() => setFilter(f.key)}
          >
            {f.label}
          </button>
        ))}
      </div>
      <div className="tsm-grid">
        <TeamHalf {...a} gi={0} filter={filter} hover={hover} setHover={setHover} />
        <div className="tsm-compare">
          {rows.map((r) => {
            const tot = r.a + r.b;
            const pa = tot > 0 ? (r.a / tot) * 100 : 50;
            return (
              <div key={r.label} className="tsm-row">
                <div className="tsm-row-vals">
                  <strong className={r.a > r.b ? "lead" : undefined}>{fmt(r.a, r.d)}</strong>
                  <span>{r.label}</span>
                  <strong className={r.b > r.a ? "lead" : undefined}>{fmt(r.b, r.d)}</strong>
                </div>
                <div className="tsm-bar">
                  <i style={{ width: `${pa}%`, background: a.color }} />
                  <i style={{ width: `${100 - pa}%`, background: b.color }} />
                </div>
              </div>
            );
          })}
        </div>
        <TeamHalf {...b} gi={1} filter={filter} hover={hover} setHover={setHover} />
      </div>
      <div className="tsm-legend muted">
        <span>
          <svg width="14" height="14" viewBox="-7 -7 14 14">
            <circle r={5.5} fill="var(--text-muted)" stroke="#fff" strokeWidth={1} />
            <circle r={1.6} fill="#fff" />
          </svg>
          Doelpunt
        </span>
        <span>
          <svg width="14" height="14" viewBox="-7 -7 14 14">
            <circle r={5.5} fill="var(--text-muted)" fillOpacity={0.55} />
          </svg>
          Gered
        </span>
        <span>
          <svg width="14" height="14" viewBox="-7 -7 14 14">
            <circle r={5.5} fill="none" stroke="var(--text-muted)" strokeWidth={1.2} strokeDasharray="2 1.2" />
          </svg>
          Paal
        </span>
        <span>
          <svg width="14" height="14" viewBox="-7 -7 14 14">
            <circle r={5.5} fill="none" stroke="var(--text-muted)" strokeWidth={1.2} />
          </svg>
          Naast
        </span>
        <span>Grootte = xG van het schot</span>
      </div>
    </div>
  );
}
