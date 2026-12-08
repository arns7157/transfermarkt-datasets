import { Grid3x3 } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import type { FotmobShot } from "../api";
import { formatDate } from "../format";
import { matchPath } from "./EntityLinks";
import { LOCALE } from "../i18n";

/* Twee weergaves van dezelfde schotenset, te wisselen met de schakelaar
   rechtsboven (zelfde idee als FotMob's eigen schotenkaart):
   - "pitch": halve-veld-bovenaanzicht met het doel onderaan, schot getekend
     op de plek vanwaar geschoten werd.
   - "goal": alle schoten geprojecteerd op de doelmond zelf, dus je ziet
     WAAR op doel er werd gemikt. */
const LINE = "var(--chart-line)";
const PITCH_LINE = "var(--chart-line-soft)";
const SAVE_FILL = "rgba(47,95,179,.82)"; // --chart-blue

type Variant = "player" | "keeper";
type HoverFn = (shot: FotmobShot | null, e?: MouseEvent) => void;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function Ball({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  const angles = Array.from({ length: 5 }, (_, i) => -Math.PI / 2 + (i * 2 * Math.PI) / 5);
  const inner = angles.map((a) => [cx + Math.cos(a) * r * 0.42, cy + Math.sin(a) * r * 0.42]);
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill="#fff" stroke="#111" strokeWidth={r * 0.12} />
      <polygon points={inner.map((p) => p.join(",")).join(" ")} fill="#111" />
      {angles.map((a, i) => (
        <line
          key={i}
          x1={inner[i][0]}
          y1={inner[i][1]}
          x2={cx + Math.cos(a) * r}
          y2={cy + Math.sin(a) * r}
          stroke="#111"
          strokeWidth={r * 0.1}
        />
      ))}
    </g>
  );
}

function ShotMarker({
  cx,
  cy,
  r,
  s,
  active,
  onHover,
}: {
  cx: number;
  cy: number;
  r: number;
  s: FotmobShot;
  active: boolean;
  onHover: HoverFn;
}) {
  const isGoal = s.event_type === "Goal";
  const navigate = useNavigate();
  const to = s.league_key && s.match_id != null ? matchPath(s.league_key, s.match_id) : null;
  return (
    <g
      style={{ cursor: "pointer" }}
      onClick={to ? () => navigate(to) : undefined}
      onMouseEnter={(e) => onHover(s, e)}
      onMouseMove={(e) => onHover(s, e)}
      onMouseLeave={() => onHover(null)}
    >
      {active && <circle cx={cx} cy={cy} r={r * 2.1} fill="rgba(15,23,42,.08)" stroke="var(--text)" strokeWidth={r * 0.15} />}
      {isGoal ? (
        <>
          <circle cx={cx} cy={cy} r={r * 1.45} fill="none" stroke="var(--accent)" strokeWidth={r * 0.22} />
          <Ball cx={cx} cy={cy} r={r * 1.1} />
        </>
      ) : (
        <circle cx={cx} cy={cy} r={r} fill={SAVE_FILL} stroke="#fff" strokeWidth={r * 0.18} />
      )}
    </g>
  );
}

// Doelpunten bovenaan tekenen, zodat ze niet onder reddingen verdwijnen.
function goalsLast(shots: FotmobShot[]): FotmobShot[] {
  return [...shots].sort((a, b) => Number(a.event_type === "Goal") - Number(b.event_type === "Goal"));
}

// FotMob's veldcoördinaten zijn in METER: x 0-105 (aanvalsrichting naar
// x=105, strafschopstip op x=94), y 0-68 (midden op y=34). We tonen enkel
// de laatste DEPTH meter, met het doel onderaan.
const PITCH_W = 68;
const DEPTH = 40;
const MID = PITCH_W / 2;

function PitchView({ shots, hovered, onHover }: { shots: FotmobShot[]; hovered: FotmobShot | null; onHover: HoverFn }) {
  const toScreen = (x: number, y: number): [number, number] => [y, clamp(x - (105 - DEPTH), -1, DEPTH)];
  const boxTop = DEPTH - 16.5;
  const sixTop = DEPTH - 5.5;
  const spotY = DEPTH - 11;
  const arcHalf = Math.sqrt(9.15 ** 2 - 5.5 ** 2);

  return (
    <svg viewBox={`-3 -3 ${PITCH_W + 6} ${DEPTH + 7}`} width="100%" height="100%" style={{ display: "block" }}>
      <rect x={0} y={0} width={PITCH_W} height={DEPTH} fill="none" stroke={PITCH_LINE} strokeWidth={0.35} />
      <rect x={MID - 20.16} y={boxTop} width={40.32} height={16.5} fill="none" stroke={PITCH_LINE} strokeWidth={0.35} />
      <rect x={MID - 9.16} y={sixTop} width={18.32} height={5.5} fill="none" stroke={PITCH_LINE} strokeWidth={0.35} />
      <path
        d={`M ${MID - arcHalf} ${boxTop} A 9.15 9.15 0 0 1 ${MID + arcHalf} ${boxTop}`}
        fill="none"
        stroke={PITCH_LINE}
        strokeWidth={0.35}
      />
      <circle cx={MID} cy={spotY} r={0.3} fill={PITCH_LINE} />
      {/* doel van bovenaf: net achter de lijn, palen op de doellijn */}
      <path
        d={`M ${MID - 3.66} ${DEPTH} L ${MID - 3.1} ${DEPTH + 2} L ${MID + 3.1} ${DEPTH + 2} L ${MID + 3.66} ${DEPTH}`}
        fill={LINE}
        fillOpacity={0.08}
        stroke={LINE}
        strokeOpacity={0.55}
        strokeWidth={0.2}
      />
      {Array.from({ length: 11 }, (_, i) => {
        const x = MID - 3.3 + (i * 6.6) / 10;
        return <line key={i} x1={x} y1={DEPTH} x2={x} y2={DEPTH + 2} stroke={LINE} strokeOpacity={0.22} strokeWidth={0.1} />;
      })}
      <line x1={MID - 3.4} y1={DEPTH + 1} x2={MID + 3.4} y2={DEPTH + 1} stroke={LINE} strokeOpacity={0.22} strokeWidth={0.1} />
      <line x1={MID - 3.66} y1={DEPTH} x2={MID + 3.66} y2={DEPTH} stroke={LINE} strokeWidth={0.45} />
      <circle cx={MID - 3.72} cy={DEPTH} r={0.42} fill="#fff" stroke={LINE} strokeWidth={0.18} />
      <circle cx={MID + 3.72} cy={DEPTH} r={0.42} fill="#fff" stroke={LINE} strokeWidth={0.18} />

      {goalsLast(shots).map((s, i) => {
        if (s.x == null || s.y == null) return null;
        const [sx, sy] = toScreen(s.x, s.y);
        return <ShotMarker key={i} cx={sx} cy={sy} r={1.1} s={s} active={s === hovered} onHover={onHover} />;
      })}
    </svg>
  );
}

// FotMob's on_goal_x/on_goal_y: x loopt van 0 (linkerpaal) tot 2
// (rechterpaal), y van 0 (grond) tot ~0.667 (lat) - een echt doel is 7.32m
// breed en 2.44m hoog (2 * 2.44/7.32 ≈ 0.667 in dezelfde eenheden). Schoten
// nét naast/over staan door FotMob zelf al geklemd op die grens.
const GOAL_RATIO = 2.44 / 7.32;
const GOAL_Y_MAX = 2 * GOAL_RATIO;
const FRAME_W = 100;
const FRAME_H = FRAME_W * GOAL_RATIO;

// Doel gezien vanaf de strafschopstip, plat (2D): witte palen en lat (12 cm
// dik), een ruitjesnet over de doelmond en gras met de doellijn eronder.
const POST = 1.6; // 0.12 m op 7.32 m = 1.6 eenheden
const GRASS = 7;

function GoalView({ shots, hovered, onHover }: { shots: FotmobShot[]; hovered: FotmobShot | null; onHover: HoverFn }) {
  const MARGIN = 13;
  const SIDE = 8; // zijmarge: schoten net naast blijven zichtbaar
  const id = useId().replace(/:/g, "");

  return (
    <svg
      viewBox={`${-SIDE} ${-MARGIN} ${FRAME_W + SIDE * 2} ${FRAME_H + MARGIN * 2}`}
      width="100%"
      height="100%"
      style={{ display: "block" }}
    >
      <defs>
        <linearGradient id={`fade-${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity={0} />
          <stop offset="0.12" stopColor="#fff" />
          <stop offset="0.88" stopColor="#fff" />
          <stop offset="1" stopColor="#fff" stopOpacity={0} />
        </linearGradient>
        <mask id={`edge-${id}`} maskContentUnits="userSpaceOnUse">
          <rect x={-SIDE} y={FRAME_H - 1} width={FRAME_W + SIDE * 2} height={GRASS + 2} fill={`url(#fade-${id})`} />
        </mask>
        {/* ruitjesnet */}
        <pattern id={`net-${id}`} width={2.6} height={2.6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <path d="M 0 0 H 2.6 M 0 0 V 2.6" stroke={LINE} strokeOpacity={0.32} strokeWidth={0.18} fill="none" />
        </pattern>
        <linearGradient id={`grass-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3f9d4f" />
          <stop offset="1" stopColor="#2f7d3d" stopOpacity={0.15} />
        </linearGradient>
        <linearGradient id={`post-${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.6" stopColor="#f1f3f5" />
          <stop offset="1" stopColor="#c9cfd6" />
        </linearGradient>
        <linearGradient id={`bar-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.6" stopColor="#f1f3f5" />
          <stop offset="1" stopColor="#c9cfd6" />
        </linearGradient>
        <filter id={`shadow-${id}`} x="-10%" y="-10%" width="120%" height="140%">
          <feDropShadow dx={0.3} dy={0.5} stdDeviation={0.45} floodColor="#000" floodOpacity={0.35} />
        </filter>
      </defs>

      {/* gras met maaistroken en de doellijn, uitvloeiend aan de zijkanten */}
      <g mask={`url(#edge-${id})`}>
        <rect x={-SIDE} y={FRAME_H} width={FRAME_W + SIDE * 2} height={GRASS} fill={`url(#grass-${id})`} />
        {Array.from({ length: 8 }, (_, i) => (
          <rect
            key={i}
            x={-SIDE + (i * (FRAME_W + SIDE * 2)) / 8}
            y={FRAME_H}
            width={(FRAME_W + SIDE * 2) / 16}
            height={GRASS}
            fill="#fff"
            opacity={0.06}
          />
        ))}
        <line x1={-SIDE} y1={FRAME_H + 0.35} x2={FRAME_W + SIDE} y2={FRAME_H + 0.35} stroke="#fff" strokeWidth={0.7} />
      </g>

      {/* net: plat, over de hele doelmond */}
      <rect x={0} y={0} width={FRAME_W} height={FRAME_H} fill={`url(#net-${id})`} />

      {/* palen en lat; de palen staan op de doellijn, met een schaduw aan hun voet */}
      <ellipse cx={-POST / 2} cy={FRAME_H + 1.1} rx={POST * 1.4} ry={0.45} fill="#000" opacity={0.25} />
      <ellipse cx={FRAME_W + POST / 2} cy={FRAME_H + 1.1} rx={POST * 1.4} ry={0.45} fill="#000" opacity={0.25} />
      <g filter={`url(#shadow-${id})`}>
        <rect x={-POST} y={-POST} width={POST} height={FRAME_H + POST + 1.1} fill={`url(#post-${id})`} stroke="#9aa3ad" strokeWidth={0.12} />
        <rect x={FRAME_W} y={-POST} width={POST} height={FRAME_H + POST + 1.1} fill={`url(#post-${id})`} stroke="#9aa3ad" strokeWidth={0.12} />
        <rect x={-POST} y={-POST} width={FRAME_W + POST * 2} height={POST} fill={`url(#bar-${id})`} stroke="#9aa3ad" strokeWidth={0.12} />
      </g>

      {goalsLast(shots).map((s, i) => {
        if (s.on_goal_x == null || s.on_goal_y == null) return null;
        const gx = clamp(s.on_goal_x, -0.08, 2.08);
        const gy = clamp(s.on_goal_y, -0.02, GOAL_Y_MAX + 0.08);
        const cx = (gx / 2) * FRAME_W;
        const cy = FRAME_H - (gy / GOAL_Y_MAX) * FRAME_H;
        return <ShotMarker key={i} cx={cx} cy={cy} r={2.2} s={s} active={s === hovered} onHover={onHover} />;
      })}
    </svg>
  );
}

const SITUATION_NL: Record<string, string> = {
  RegularPlay: "Open spel",
  FastBreak: "Counter",
  SetPiece: "Standaardsituatie",
  FromCorner: "Na hoekschop",
  FreeKick: "Rechtstreekse vrije trap",
  Penalty: "Strafschop",
  ThrowInSetPiece: "Na inworp",
};

const SHOT_TYPE_NL: Record<string, string> = {
  RightFoot: "Rechtervoet",
  LeftFoot: "Linkervoet",
  Header: "Kopbal",
  OtherBodyParts: "Ander lichaamsdeel",
};

function resultLabel(s: FotmobShot, variant: Variant): string {
  if (s.event_type === "Goal") {
    if (s.is_own_goal) return "Eigen doelpunt";
    return variant === "keeper" ? "Doelpunt tegen" : "Doelpunt";
  }
  if (s.event_type === "AttemptSaved") return variant === "keeper" ? "Gered" : "Gered door de keeper";
  if (s.event_type === "Post") return "Paal/lat";
  return s.event_type;
}

// "Maakte de 2-1 · eindstand 3-1 (winst)" - altijd vanuit het eigen team:
// bij een speler het team van de schutter, bij een keeper zijn eigen team
// (dat het doelpunt tegenkrijgt).
function goalContext(s: FotmobShot, variant: Variant): string | null {
  if (s.event_type !== "Goal" || s.is_own_goal || s.goal_home_score == null || s.goal_away_score == null) return null;
  if (s.team_id == null || s.home_id == null) return null;
  const shooterIsHome = s.team_id === s.home_id;
  const ownIsHome = variant === "keeper" ? !shooterIsHome : shooterIsHome;
  const order = (home: number, away: number) => (ownIsHome ? `${home}-${away}` : `${away}-${home}`);
  const now = order(s.goal_home_score, s.goal_away_score);

  const [fh, fa] = (s.score ?? "").split(" - ").map(Number);
  let final = "";
  if (Number.isFinite(fh) && Number.isFinite(fa)) {
    const own = ownIsHome ? fh : fa;
    const opp = ownIsHome ? fa : fh;
    const result = own > opp ? "winst" : own < opp ? "nederlaag" : "gelijkspel";
    final = ` · eindstand ${order(fh, fa)} (${result})`;
  }
  return variant === "keeper" ? `Tegendoelpunt maakte het ${now}${final}` : `Maakte de ${now}${final}`;
}

function formatXg(v: number | null | undefined): string {
  return v == null ? "-" : v.toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function ShotTooltip({ s, variant }: { s: FotmobShot; variant: Variant }) {
  const isGoal = s.event_type === "Goal";
  const rows: [string, string][] = [
    ["xG (kans)", formatXg(s.expected_goals)],
    ["xGOT (op doel)", formatXg(s.expected_goals_on_target)],
    ["Situatie", SITUATION_NL[s.situation ?? ""] ?? s.situation ?? "-"],
    ["Schot", SHOT_TYPE_NL[s.shot_type ?? ""] ?? s.shot_type ?? "-"],
  ];
  if (variant === "keeper" && s.player_name) rows.unshift(["Schutter", s.player_name]);
  const context = goalContext(s, variant);
  return (
    <>
      <div className="shot-tip-head">
        <span className={isGoal ? "shot-tip-result goal" : "shot-tip-result"}>{resultLabel(s, variant)}</span>
        <span className="muted">{s.minute}'</span>
      </div>
      {s.home_name && (
        <div className="shot-tip-match">
          {s.home_name} <strong>{s.score ?? "-"}</strong> {s.away_name}
        </div>
      )}
      {context && <div className="shot-tip-context">{context}</div>}
      <div className="muted shot-tip-meta">
        {[s.match_date ? formatDate(s.match_date) : null, s.competition, s.round ? `speeldag ${s.round}` : null]
          .filter(Boolean)
          .join(" · ")}
      </div>
      <dl className="shot-tip-rows">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function LegendItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <svg viewBox="-4 -4 8 8" width={14} height={14}>
        {children}
      </svg>
      {label}
    </span>
  );
}

function Legend({ variant }: { variant: Variant }) {
  return (
    <div className="muted" style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 16, marginTop: 10, fontSize: "0.78rem" }}>
      <LegendItem label={variant === "keeper" ? "Doelpunt tegen" : "Doelpunt"}>
        <circle r={3.6} fill="none" stroke="var(--accent)" strokeWidth={0.55} />
        <Ball cx={0} cy={0} r={2.7} />
      </LegendItem>
      <LegendItem label={variant === "keeper" ? "Gered" : "Op doel (gered)"}>
        <circle r={2.6} fill={SAVE_FILL} stroke="#fff" strokeWidth={0.45} />
      </LegendItem>
      <span>&middot; Beweeg over een schot voor details, klik voor de wedstrijd</span>
    </div>
  );
}

const TIP_WIDTH = 250;

export default function ShotMap({
  shots,
  subtitle,
  stats,
  variant = "player",
  toolbar,
  title = "Schotenkaart seizoen",
}: {
  title?: string;
  shots: FotmobShot[];
  subtitle?: string;
  stats?: [string, string | number][];
  variant?: Variant;
  toolbar?: ReactNode;
}) {
  const [view, setView] = useState<"pitch" | "goal">("pitch");
  const [hover, setHover] = useState<{ shot: FotmobShot; x: number; y: number; width: number; height: number } | null>(
    null,
  );
  const stageRef = useRef<HTMLDivElement>(null);

  const onHover: HoverFn = (shot, e) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!shot || !e || !rect) {
      setHover(null);
      return;
    }
    setHover({ shot, x: e.clientX - rect.left, y: e.clientY - rect.top, width: rect.width, height: rect.height });
  };

  // Tooltip aan de kant met de meeste ruimte (links/rechts en boven/onder de
  // cursor), zodat ze binnen de kaart blijft.
  const tipStyle = hover
    ? {
        width: TIP_WIDTH,
        left: hover.x > hover.width / 2 ? hover.x - TIP_WIDTH - 14 : hover.x + 14,
        ...(hover.y > hover.height / 2 ? { bottom: hover.height - hover.y - 10 } : { top: hover.y - 10 }),
      }
    : undefined;

  return (
    <div>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 10 }}>
        <div>
          <h3 style={{ marginBottom: 2 }}>{title}</h3>
          {subtitle && <p className="muted" style={{ margin: 0, fontSize: "0.8rem" }}>{subtitle}</p>}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button
            onClick={() => {
              setHover(null);
              setView((v) => (v === "pitch" ? "goal" : "pitch"));
            }}
            role="switch"
            aria-checked={view === "goal"}
            aria-label="Wissel tussen veld- en doelweergave"
            style={{
              position: "relative",
              width: 38,
              height: 21,
              borderRadius: 11,
              border: "none",
              padding: 0,
              cursor: "pointer",
              background: view === "goal" ? "var(--accent)" : "var(--border-strong)",
              transition: "background .15s",
            }}
          >
            <span
              style={{
                position: "absolute",
                top: 2,
                left: view === "goal" ? 19 : 2,
                width: 17,
                height: 17,
                borderRadius: "50%",
                background: "white",
                transition: "left .15s",
              }}
            />
          </button>
          <Grid3x3 size={16} style={{ color: view === "goal" ? "var(--accent)" : "var(--text-faint)" }} />
        </div>
      </div>

      {toolbar}

      <div className="shotmap-stage" ref={stageRef} onMouseLeave={() => setHover(null)}>
        {view === "pitch" ? (
          <PitchView shots={shots} hovered={hover?.shot ?? null} onHover={onHover} />
        ) : (
          <GoalView shots={shots} hovered={hover?.shot ?? null} onHover={onHover} />
        )}
        {hover && (
          <div className="shot-tip" style={tipStyle}>
            <ShotTooltip s={hover.shot} variant={variant} />
          </div>
        )}
      </div>
      <Legend variant={variant} />

      {stats && (
        <div className="stat-grid" style={{ marginTop: 14 }}>
          {stats.map(([label, value]) => (
            <div key={label} className="stat-tile">
              <div className="stat-label">{label}</div>
              <div className="stat-value">{value}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
