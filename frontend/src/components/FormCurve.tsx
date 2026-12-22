import { ChevronDown } from "lucide-react";
import { Fragment, useState, type ReactElement } from "react";
import PlayerMatchPanel from "./PlayerMatchPanel";
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, usePlotArea } from "recharts";
import type { MatchLog, MatchLogEntry, MatchStatus } from "../api";
import { dateKey, formatDate, sharpImage } from "../format";
import { useNavigate } from "react-router-dom";
import { ClubLink, CompetitionLink, MatchLink, matchPath } from "./EntityLinks";
import { useSortable, type SortKeys } from "./SortHeader";

const RECENT_COUNT = 15;

/* Selectie per wedstrijd: speelde hij (basis/invaller) of waarom niet. */
const STATUS_LABEL: Record<MatchStatus, string> = {
  basis: "Basis",
  invaller: "Invaller",
  gespeeld: "Gespeeld",
  bank: "Bank",
  niet_in_selectie: "Niet in selectie",
  geblesseerd: "Geblesseerd",
  geschorst: "Geschorst",
  interland: "Interland",
  onbekend: "Geen opstelling",
};
const STATUS_ORDER: MatchStatus[] = [
  "basis", "invaller", "gespeeld", "bank", "niet_in_selectie", "geblesseerd", "geschorst", "interland", "onbekend",
];
const statusOf = (m: MatchLogEntry): MatchStatus => m.status ?? (m.minutes > 0 ? "gespeeld" : "onbekend");
export const playedIn = (m: MatchLogEntry) => ["basis", "invaller", "gespeeld"].includes(statusOf(m));

/** Symbool per status (SVG, 12x12 vanaf x,y): vorm + kleur, nooit enkel kleur. */
function StatusMark({ status, x, y }: { status: MatchStatus; x: number; y: number }) {
  const c = { cx: x + 6, cy: y + 6 };
  switch (status) {
    case "basis":
    case "gespeeld":
      return <circle {...c} r={5} fill="var(--chart-navy)" />;
    case "invaller":
      return (
        <g>
          <circle {...c} r={4.5} fill="none" stroke="var(--chart-navy)" strokeWidth={1.5} />
          <path d={`M${x + 6} ${y + 1.5} A4.5 4.5 0 0 1 ${x + 6} ${y + 10.5} Z`} fill="var(--chart-navy)" />
        </g>
      );
    case "bank":
      return <circle {...c} r={4.5} fill="none" stroke="var(--text-faint)" strokeWidth={1.5} />;
    case "niet_in_selectie":
      return <path d={`M${x + 2.5} ${y + 6} h7`} stroke="var(--text-faint)" strokeWidth={2} strokeLinecap="round" />;
    case "geblesseerd":
      return (
        <g>
          <rect x={x + 1} y={y + 1} width={10} height={10} rx={2} fill="#dc2626" />
          <path d={`M${x + 6} ${y + 3.2} v5.6 M${x + 3.2} ${y + 6} h5.6`} stroke="#fff" strokeWidth={1.8} />
        </g>
      );
    case "geschorst":
      return <rect x={x + 3} y={y + 0.5} width={6.5} height={11} rx={1.2} fill="#dc2626" stroke="#991b1b" strokeWidth={0.6} />;
    case "interland":
      return (
        <g>
          <circle {...c} r={4.8} fill="none" stroke="#2f5fb3" strokeWidth={1.3} />
          <path d={`M${x + 1.2} ${y + 6} h9.6 M${x + 6} ${y + 1.2} c-2.6 2.6 -2.6 7 0 9.6 c2.6 -2.6 2.6 -7 0 -9.6`} fill="none" stroke="#2f5fb3" strokeWidth={1} />
        </g>
      );
    default:
      return (
        <text x={x + 6} y={y + 10} textAnchor="middle" fontSize={10} fontWeight={700} fill="var(--text-faint)">
          ?
        </text>
      );
  }
}

function StatusBadge({ m }: { m: MatchLogEntry }) {
  const st = statusOf(m);
  return (
    <span className={`match-status st-${st}`} title={m.expected_return ? `Verwachte terugkeer: ${m.expected_return}` : undefined}>
      <svg width={12} height={12} aria-hidden="true">
        <StatusMark status={st} x={0} y={0} />
      </svg>
      {STATUS_LABEL[st]}
    </span>
  );
}

// Zelfde datum, `years` jaar vroeger (JJJJ-MM-DD).
const yearsBefore = (day: string, years: number) => `${Number(day.slice(0, 4)) - years}${day.slice(4)}`;

// Zelfde kleurschaal als FotMob: blauw 9+, groen 7+, oranje 6+, rood daaronder.
export function ratingColor(rating: number): string {
  if (rating >= 9) return "#2563eb";
  if (rating >= 7) return "#16a34a";
  if (rating >= 6) return "#f59e0b";
  return "#dc2626";
}

function Rating({ value }: { value: number | null }) {
  if (value == null) return <span className="muted">-</span>;
  return (
    <span className="rating-badge" style={{ background: ratingColor(value) }}>
      {value.toFixed(1)}
    </span>
  );
}

function SourceBadge({ source, short = false }: { source: MatchLogEntry["source"]; short?: boolean }) {
  return source === "fotmob" ? (
    <span className="source-badge fm" title="Bron: FotMob">
      {short ? "FM" : "FotMob"}
    </span>
  ) : (
    <span className="source-badge tm" title="Bron: Transfermarkt (niet in de FotMob-data)">
      TM
    </span>
  );
}

function Score({ m }: { m: MatchLogEntry }) {
  if (m.goals_for == null || m.goals_against == null) return <span className="muted">-</span>;
  return (
    <MatchLink
      leagueKey={m.league_key}
      matchId={m.match_id}
      externalUrl={m.match_url}
      className={`result-badge result-${m.result ?? "D"}`}
    >
      {m.goals_for}-{m.goals_against}
    </MatchLink>
  );
}

function Competition({ m }: { m: MatchLogEntry }) {
  return (
    <CompetitionLink
      competitionId={m.competition_id}
      leagueKey={m.league_key}
      teamId={m.team_id}
      className="match-comp"
    >
      {m.competition_logo ? (
        <img className="crest" src={sharpImage(m.competition_logo) ?? m.competition_logo} alt="" loading="lazy" />
      ) : (
        m.competition_flag && <img className="crest" src={sharpImage(m.competition_flag) ?? m.competition_flag} alt="" loading="lazy" />
      )}
      {m.competition_name}
    </CompetitionLink>
  );
}

interface ChartPoint {
  label: string;
  minuten: number;
  rating: number | null;
  match: MatchLogEntry;
  cleanSheet: boolean;
}

// Clean sheet: geen tegendoelpunt en minstens 60 minuten gespeeld (zoals bij
// fantasy football); enkel getoond voor keepers en verdedigers.
const CLEAN_SHEET_MINUTES = 60;

function isCleanSheet(m: MatchLogEntry): boolean {
  return m.goals_against === 0 && m.minutes >= CLEAN_SHEET_MINUTES;
}

const ICON = 12;

/* Kleine icoontjes boven de balk (SVG, ICON x ICON, linksboven = x,y). */
const BALL_PANELS = (() => {
  // Witte vlakken rond een zwarte vijfhoek; de zwarte naden zijn de achtergrond.
  const pt = (r: number, deg: number) => {
    const a = (deg * Math.PI) / 180;
    return `${256 + Math.cos(a) * r},${256 + Math.sin(a) * r}`;
  };
  return Array.from({ length: 5 }, (_, i) => {
    const a0 = -90 + i * 72;
    const a1 = a0 + 72;
    const mid = a0 + 36;
    return [pt(112, a0 + 6), pt(112, a1 - 6), pt(176, a1 - 4), pt(236, mid + 17), pt(236, mid - 17), pt(176, a0 + 4)].join(" ");
  });
})();
const BALL_CENTER = Array.from({ length: 5 }, (_, i) => {
  const a = ((-90 + i * 72) * Math.PI) / 180;
  return `${256 + Math.cos(a) * 96},${256 + Math.sin(a) * 96}`;
}).join(" ");

function BallIcon({ x, y }: { x: number; y: number }) {
  return (
    <svg x={x} y={y} width={ICON} height={ICON} viewBox="0 0 512 512" overflow="visible">
      <circle cx={256} cy={256} r={244} fill="#111" />
      {BALL_PANELS.map((pts, i) => (
        <polygon key={i} points={pts} fill="#fff" stroke="#fff" strokeWidth={6} strokeLinejoin="round" />
      ))}
      <polygon points={BALL_CENTER} fill="#111" />
      <circle cx={256} cy={256} r={232} fill="none" stroke="#111" strokeWidth={26} />
    </svg>
  );
}

function BootIcon({ x, y }: { x: number; y: number }) {
  // Breder dan hoog: in de hoogte van een icoon, iets breder dan het vak.
  return (
    <svg x={x - ICON * 0.3} y={y} width={ICON * 1.6} height={ICON} viewBox="0 120 512 270" overflow="visible">
      <path
        d="M22 158 Q40 168 56 186 Q100 208 176 190 L156 170 L184 128 Q236 160 312 200 Q430 232 478 262 Q506 284 496 318 Q486 346 446 348 L64 348 Q24 346 18 306 Z"
        fill="#111"
      />
      <path d="M130 306 L252 198 L292 198 L172 306 Z M206 306 L328 198 L368 198 L248 306 Z" fill="#fff" />
      <rect x={70} y={344} width={34} height={38} rx={6} fill="#111" />
      <rect x={130} y={344} width={34} height={38} rx={6} fill="#111" />
      <rect x={328} y={344} width={34} height={38} rx={6} fill="#111" />
      <rect x={392} y={344} width={34} height={38} rx={6} fill="#111" />
    </svg>
  );
}

function CleanSheetIcon({ x, y }: { x: number; y: number }) {
  return (
    <svg x={x} y={y} width={ICON} height={ICON} viewBox="0 0 24 24" overflow="visible">
      <path
        d="M12 3a12 12 0 0 0 8.5 3a12 12 0 0 1 -8.5 15a12 12 0 0 1 -8.5 -15a12 12 0 0 0 8.5 -3"
        fill="#16a34a"
        stroke="#15803d"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text x={12} y={15.4} textAnchor="middle" fontSize={10} fontWeight={800} fill="#fff">
        0
      </text>
    </svg>
  );
}

const ROW_H = 20; // hoogte van 1 rij in de strook onder de grafiek
const STRIP_GAP = 8; // ruimte tussen de balkjes en de strook

type IconKind = "goal" | "assist" | "cs" | "status";
const ROW_ICON: Record<IconKind, (p: { x: number; y: number }) => ReactElement> = {
  goal: BallIcon,
  assist: BootIcon,
  cs: CleanSheetIcon,
  status: ({ x, y }) => <StatusMark status="basis" x={x} y={y} />,
};

/** Strook onder de grafiek: per soort (goals, assists, clean sheets) een
 * rij, per wedstrijd het icoon onder zijn balkje, met het aantal bij 2+. */
function MatchEventStrip({ points, rows }: { points: ChartPoint[]; rows: IconKind[] }) {
  const plot = usePlotArea();
  if (!plot || !rows.length || !points.length) return null;
  const col = plot.width / points.length;
  const top = plot.y + plot.height + STRIP_GAP;
  return (
    <g pointerEvents="none">
      {rows.map((kind, r) => {
        const y = top + r * ROW_H;
        const Icon = ROW_ICON[kind];
        return (
          <g key={kind}>
            <rect x={plot.x} y={y} width={plot.width} height={ROW_H - 2} rx={4} fill="var(--surface-sunken, #f1f3f6)" />
            <Icon x={plot.x - ICON - 10} y={y + (ROW_H - 2 - ICON) / 2} />
            {points.map((pt, i) => {
              if (kind === "status") {
                const cx = plot.x + col * (i + 0.5);
                return <StatusMark key={i} status={statusOf(pt.match)} x={cx - ICON / 2} y={y + (ROW_H - 2 - ICON) / 2} />;
              }
              const n = kind === "goal" ? pt.match.goals : kind === "assist" ? pt.match.assists : pt.cleanSheet ? 1 : 0;
              if (!n) return null;
              const cx = plot.x + col * (i + 0.5);
              const iy = y + (ROW_H - 2 - ICON) / 2;
              return (
                <g key={i}>
                  <Icon x={cx - ICON / 2} y={iy} />
                  {n > 1 && (
                    <g>
                      <circle cx={cx + ICON / 2 + 2} cy={iy + 1} r={5.2} fill="var(--text)" />
                      <text
                        x={cx + ICON / 2 + 2}
                        y={iy + 3.6}
                        textAnchor="middle"
                        fontSize={7.5}
                        fontWeight={700}
                        fill="var(--surface)"
                      >
                        {n}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>
        );
      })}
    </g>
  );
}

function ChartTooltip({ active, payload }: { active?: boolean; payload?: { payload: ChartPoint }[] }) {
  if (!active || !payload?.length) return null;
  const m = payload[0].payload.match;
  return (
    <div className="chart-tip">
      <div className="chart-tip-title">
        {formatDate(m.date)} · {m.competition_name}
      </div>
      {m.opponent_name && (
        <div>
          {m.home == null ? "vs" : m.home ? "Thuis vs" : "Uit bij"} {m.opponent_name}
          {m.goals_for != null && ` (${m.goals_for}-${m.goals_against})`}
        </div>
      )}
      {!playedIn(m) ? (
        <div>
          <strong>{STATUS_LABEL[statusOf(m)]}</strong>
          {m.expected_return && ` · terug: ${m.expected_return}`}
        </div>
      ) : (
      <div>
        {m.minutes}' gespeeld{m.started === false ? " (invaller)" : ""}
        {m.goals > 0 && ` · ${m.goals} goal${m.goals > 1 ? "s" : ""}`}
        {m.assists > 0 && ` · ${m.assists} assist${m.assists > 1 ? "s" : ""}`}
      </div>
      )}
      {payload[0].payload.cleanSheet && <div>Clean sheet (geen tegendoelpunt)</div>}
      {(m.rating != null || m.xg != null) && (
        <div>
          {m.rating != null && `Cijfer ${m.rating.toFixed(1)}`}
          {m.xg != null && ` · xG ${m.xg.toFixed(2)}`}
          {m.xa != null && ` · xA ${m.xa.toFixed(2)}`}
        </div>
      )}
      <div className="muted" style={{ marginTop: 2 }}>
        Bron: {m.source === "fotmob" ? "FotMob" : "Transfermarkt"}
      </div>
    </div>
  );
}

interface Summary {
  name: string;
  match: MatchLogEntry;
  logo: string | null;
  matches: number;
  minutes: number;
  goals: number;
  assists: number;
  yellow: number;
  red: number;
  ratingSum: number;
  ratingCount: number;
  xg: number;
  xgCount: number;
}

const SUMMARY_KEYS: SortKeys<Summary> = {
  name: (r) => r.name,
  matches: (r) => r.matches,
  minutes: (r) => r.minutes,
  goals: (r) => r.goals,
  assists: (r) => r.assists,
  rating: (r) => (r.ratingCount ? r.ratingSum / r.ratingCount : null),
  xg: (r) => (r.xgCount ? r.xg : null),
  yellow: (r) => r.yellow,
  red: (r) => r.red,
};

const MATCH_KEYS: SortKeys<MatchLogEntry> = {
  date: (m) => dateKey(m.date),
  competition: (m) => m.competition_name,
  opponent: (m) => m.opponent_name,
  // Uitslag: winst > gelijk > verlies, daarna het doelsaldo.
  result: (m) =>
    m.goals_for == null || m.goals_against == null
      ? null
      : ({ W: 2000, D: 1000, L: 0 }[m.result ?? "D"] ?? 1000) + (m.goals_for - m.goals_against),
  minutes: (m) => m.minutes,
  goals: (m) => m.goals,
  assists: (m) => m.assists,
  rating: (m) => m.rating,
  xg: (m) => m.xg,
  xa: (m) => m.xa,
  cards: (m) => m.red_cards * 10 + m.yellow_cards,
  source: (m) => m.source,
};
const TEXT_SORTS = ["name", "competition", "opponent", "source"];

export default function FormCurve({
  log,
  position,
  playerId,
}: {
  log: MatchLog;
  position?: string | null;
  playerId?: number;
}) {
  if (log.matches.length === 0) {
    return <div className="empty-state">Geen wedstrijdgegevens beschikbaar voor deze speler.</div>;
  }
  return (
    <FormCurveBody log={log} playerId={playerId} showCleanSheets={position === "Goalkeeper" || position === "Defender"} />
  );
}

function FormCurveBody({
  log,
  showCleanSheets,
  playerId,
}: {
  log: MatchLog;
  showCleanSheets: boolean;
  playerId?: number;
}) {
  // Opengeklapte wedstrijd: al zijn cijfers uit die wedstrijd (PlayerMatchPanel).
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const navigate = useNavigate();
  const all = log.matches;

  // Het seizoen van zijn competitie (bv. Zweden per kalenderjaar). Speelde hij
  // dit seizoen nog niet, dan het laatste seizoen waarin hij wel speelde.
  const latest = all[all.length - 1].date.slice(0, 10);
  const currentStart =
    log.season_start ?? `${Number(latest.slice(0, 4)) - (latest.slice(5, 7) < "07" ? 1 : 0)}-07-01`;
  let seasonsBack = 0;
  while (seasonsBack < 30 && yearsBefore(currentStart, seasonsBack) > latest) seasonsBack += 1;
  const seasonStart = yearsBefore(currentStart, seasonsBack);
  const season = all.filter((m) => m.date.slice(0, 10) >= seasonStart);
  // Per status hoe vaak dit seizoen (gespeeld, bank, geblesseerd, ...).
  const statusCounts = new Map<MatchStatus, number>();
  for (const m of season) statusCounts.set(statusOf(m), (statusCounts.get(statusOf(m)) ?? 0) + 1);
  const hasMissed = season.some((m) => !playedIn(m));
  const [onlyPlayed, setOnlyPlayed] = useState(false);

  const summary = new Map<string, Summary>();
  for (const m of season.filter(playedIn)) {
    const row =
      summary.get(m.competition_key) ??
      ({
        name: m.competition_name,
        match: m,
        logo: m.competition_logo ?? m.competition_flag,
        matches: 0,
        minutes: 0,
        goals: 0,
        assists: 0,
        yellow: 0,
        red: 0,
        ratingSum: 0,
        ratingCount: 0,
        xg: 0,
        xgCount: 0,
      } satisfies Summary);
    row.matches += 1;
    row.minutes += m.minutes;
    row.goals += m.goals;
    row.assists += m.assists;
    row.yellow += m.yellow_cards;
    row.red += m.red_cards;
    if (m.rating != null) {
      row.ratingSum += m.rating;
      row.ratingCount += 1;
    }
    if (m.xg != null) {
      row.xg += m.xg;
      row.xgCount += 1;
    }
    summary.set(m.competition_key, row);
  }
  const summarySort = useSortable(
    [...summary.values()].sort((a, b) => b.minutes - a.minutes),
    SUMMARY_KEYS,
    { textFields: TEXT_SORTS, defaults: [{ field: "minutes", order: "desc" }] },
  );
  const summaryRows = summarySort.sorted;

  const chartData: ChartPoint[] = season.map((m) => ({
    label: formatDate(m.date),
    minuten: m.minutes,
    rating: m.rating,
    match: m,
    cleanSheet: showCleanSheets && isCleanSheet(m),
  }));
  const hasGoals = season.some((m) => m.goals > 0);
  const hasAssists = season.some((m) => m.assists > 0);
  const hasCleanSheets = chartData.some((p) => p.cleanSheet);
  // Enkel de rijen die dit seizoen iets bevatten, altijd in dezelfde volgorde.
  const iconRows: IconKind[] = [
    ...(hasGoals ? (["goal"] as const) : []),
    ...(hasAssists ? (["assist"] as const) : []),
    ...(hasCleanSheets ? (["cs"] as const) : []),
    ...(hasMissed ? (["status"] as const) : []),
  ];
  const hasRatings = season.some((m) => m.rating != null);

  const newestFirst = [...all].filter((m) => !onlyPlayed || playedIn(m)).reverse();
  const matchSort = useSortable(showAll ? newestFirst : newestFirst.slice(0, RECENT_COUNT), MATCH_KEYS, {
    textFields: TEXT_SORTS,
    defaults: [{ field: "date", order: "desc" }],
  });
  const recent = matchSort.sorted;

  return (
    <>
      <p className="muted match-sources">
        {log.fotmob_linked ? (
          <>
            {log.fotmob_count} wedstrijden uit <SourceBadge source="fotmob" /> (FM)
            {log.transfermarkt_count > 0 && (
              <>
                {" "}
                + {log.transfermarkt_count} aangevuld uit Transfermarkt <SourceBadge source="transfermarkt" /> (bekers,
                oudere seizoenen en competities die FotMob niet heeft)
              </>
            )}
          </>
        ) : (
          <>
            Geen FotMob-koppeling voor deze speler: alle wedstrijden komen uit <SourceBadge source="transfermarkt" />{" "}
            (zonder rapportcijfer of xG).
          </>
        )}
      </p>

      {season.length > 0 && (
        <>
          <h3 style={{ marginBottom: 10 }} title={`Wedstrijden vanaf ${formatDate(seasonStart)}`}>
            {seasonsBack === 0 ? "Dit seizoen" : "Laatste seizoen met wedstrijden"}
          </h3>
          {hasMissed && (
            <div className="match-status-summary">
              {STATUS_ORDER.filter((st) => statusCounts.get(st)).map((st) => (
                <span key={st} className={`match-status st-${st}`}>
                  <svg width={12} height={12} aria-hidden="true">
                    <StatusMark status={st} x={0} y={0} />
                  </svg>
                  {STATUS_LABEL[st]} <strong>{statusCounts.get(st)}</strong>
                </span>
              ))}
              <span className="muted">{`van ${season.length} wedstrijden`}</span>
            </div>
          )}
          {summarySort.chips()}
          <div className="table-wrap" style={{ marginBottom: 16 }}>
            <table className="data">
              <thead>
                <tr>
                  <th></th>
                  {summarySort.header("Competitie", "name")}
                  {summarySort.header("Wedstr.", "matches", true)}
                  {summarySort.header("Minuten", "minutes", true)}
                  {summarySort.header("Goals", "goals", true)}
                  {summarySort.header("Assists", "assists", true)}
                  {summarySort.header("Gem. cijfer", "rating", true)}
                  {summarySort.header("xG", "xg", true)}
                  {summarySort.header("Geel", "yellow", true)}
                  {summarySort.header("Rood", "red", true)}
                </tr>
              </thead>
              <tbody>
                {summaryRows.map((row) => (
                  <tr key={row.name}>
                    <td>{row.logo && <img className="crest" src={sharpImage(row.logo) ?? row.logo} alt="" />}</td>
                    <td>
                      <CompetitionLink
                        competitionId={row.match.competition_id}
                        leagueKey={row.match.league_key}
                        teamId={row.match.team_id}
                      >
                        {row.name}
                      </CompetitionLink>
                    </td>
                    <td className="num">{row.matches}</td>
                    <td className="num">{row.minutes}</td>
                    <td className="num">{row.goals}</td>
                    <td className="num">{row.assists}</td>
                    <td className="num">
                      <Rating value={row.ratingCount ? row.ratingSum / row.ratingCount : null} />
                    </td>
                    <td className="num">{row.xgCount ? row.xg.toFixed(2) : "-"}</td>
                    <td className="num">{row.yellow}</td>
                    <td className="num">{row.red}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card" style={{ marginBottom: 16 }}>
            <div className="chart-legend muted">
              <span>
                <i style={{ background: "var(--chart-navy)" }} /> Minuten
              </span>
              {hasRatings && (
                <span>
                  <i style={{ background: "var(--accent)" }} /> Rapportcijfer (FotMob)
                </span>
              )}
              {hasGoals && (
                <span className="chart-legend-icon">
                  <svg width={ICON} height={ICON} aria-hidden="true">
                    <BallIcon x={0} y={0} />
                  </svg>{" "}
                  Goal
                </span>
              )}
              {hasAssists && (
                <span className="chart-legend-icon">
                  <svg width={ICON * 1.6} height={ICON} aria-hidden="true">
                    <BootIcon x={ICON * 0.3} y={0} />
                  </svg>{" "}
                  Assist
                </span>
              )}
              {hasCleanSheets && (
                <span className="chart-legend-icon" title={`Geen tegendoelpunt, minstens ${CLEAN_SHEET_MINUTES} minuten gespeeld`}>
                  <svg width={ICON} height={ICON} aria-hidden="true">
                    <CleanSheetIcon x={0} y={0} />
                  </svg>{" "}
                  Clean sheet
                </span>
              )}
            </div>
            <ResponsiveContainer width="100%" height={230 + (iconRows.length ? iconRows.length * ROW_H + STRIP_GAP : 0)}>
              <ComposedChart data={chartData} margin={{ top: 10, right: 4, left: iconRows.length ? 10 : 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "var(--text-faint)", fontSize: 10 }}
                  interval="preserveStartEnd"
                  tickLine={false}
                  axisLine={{ stroke: "var(--border)" }}
                  // datums onder de strook met goals/assists/clean sheets
                  tickMargin={iconRows.length ? iconRows.length * ROW_H + STRIP_GAP + 4 : 2}
                  height={iconRows.length ? iconRows.length * ROW_H + STRIP_GAP + 22 : 30}
                />
                <YAxis
                  yAxisId="min"
                  domain={[0, 120]}
                  ticks={[0, 30, 60, 90, 120]}
                  tick={{ fill: "var(--text-faint)", fontSize: 10.5 }}
                  axisLine={false}
                  tickLine={false}
                  width={32}
                />
                {hasRatings && (
                  <YAxis
                    yAxisId="rating"
                    orientation="right"
                    domain={[4, 10]}
                    ticks={[4, 6, 8, 10]}
                    tick={{ fill: "var(--text-faint)", fontSize: 10.5 }}
                    axisLine={false}
                    tickLine={false}
                    width={28}
                  />
                )}
                <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--surface-sunken)" }} />
                <Bar
                  yAxisId="min"
                  dataKey="minuten"
                  fill="var(--chart-navy)"
                  radius={[2, 2, 0, 0]}
                  isAnimationActive={false}
                  cursor="pointer"
                  onClick={(_, index) => {
                    const m = chartData[index]?.match;
                    if (m?.league_key && m.match_id != null) navigate(matchPath(m.league_key, m.match_id));
                  }}
                />
                {hasRatings && (
                  <Line
                    yAxisId="rating"
                    type="monotone"
                    dataKey="rating"
                    stroke="var(--accent)"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    connectNulls
                    isAnimationActive={false}
                  />
                )}
                <MatchEventStrip points={chartData} rows={iconRows} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </>
      )}

      <div className="match-log-head">
        <h3 style={{ marginBottom: 10 }}>Recente wedstrijden</h3>
        {hasMissed && (
          <label className="amateur-check">
            <input type="checkbox" checked={onlyPlayed} onChange={(e) => setOnlyPlayed(e.target.checked)} />
            Enkel gespeelde wedstrijden
          </label>
        )}
      </div>
      {matchSort.chips()}
      <div className="table-wrap">
        <table className="data compact match-table">
          <thead>
            <tr>
              {matchSort.header("Datum", "date")}
              {matchSort.header("Competitie", "competition")}
              <th>Ploeg</th>
              {matchSort.header("Tegenstander", "opponent")}
              {matchSort.header("Uitslag", "result", true)}
              {matchSort.header("Min.", "minutes", true)}
              {matchSort.header("Goals", "goals", true)}
              {matchSort.header("Assists", "assists", true)}
              {matchSort.header("Cijfer", "rating", true)}
              {matchSort.header("xG", "xg", true)}
              {matchSort.header("xA", "xa", true)}
              {matchSort.header("Kaarten", "cards", true)}
              {matchSort.header("Bron", "source")}
              <th aria-label="Details"></th>
            </tr>
          </thead>
          <tbody>
            {recent.map((m) => {
              const canOpen = playedIn(m) && m.source === "fotmob" && !!m.league_key && m.match_id != null && playerId != null;
              const open = openKey === m.key;
              return (
              <Fragment key={m.key}>
              <tr
                className={canOpen ? (open ? "pm-row open" : "pm-row") : undefined}
                onClick={canOpen ? (e) => {
                  if ((e.target as HTMLElement).closest("a")) return; // links (wedstrijd, club) gewoon volgen
                  setOpenKey(open ? null : m.key);
                } : undefined}
              >
                <td className="muted">
                  <MatchLink leagueKey={m.league_key} matchId={m.match_id} externalUrl={m.match_url}>
                    {formatDate(m.date)}
                  </MatchLink>
                </td>
                <td>
                  <Competition m={m} />
                </td>
                <td className="match-own-team">
                  {m.team_logo ? (
                    <ClubLink clubId={m.team_club_id} crestUrl={m.team_logo} teamId={m.team_id} className="match-comp">
                      <img
                        className="crest"
                        src={sharpImage(m.team_logo) ?? m.team_logo}
                        alt={m.team_name ?? ""}
                        title={m.team_name ?? undefined}
                        loading="lazy"
                      />
                    </ClubLink>
                  ) : (
                    <span className="muted">-</span>
                  )}
                </td>
                <td>
                  {m.opponent_name ? (
                    <span className="match-comp">
                      <ClubLink
                        clubId={m.opponent_club_id}
                        crestUrl={m.opponent_logo}
                        teamId={m.opponent_team_id}
                        className="match-comp"
                      >
                        {m.opponent_logo && (
                          <img className="crest" src={sharpImage(m.opponent_logo) ?? m.opponent_logo} alt="" loading="lazy" />
                        )}
                        {m.opponent_name}
                      </ClubLink>
                      {m.home != null && <span className="muted match-venue">{m.home ? "(T)" : "(U)"}</span>}
                    </span>
                  ) : (
                    <span className="muted">-</span>
                  )}
                </td>
                <td className="num">
                  <Score m={m} />
                </td>
                <td className="num">
                  {playedIn(m) ? (
                    <>
                      {m.minutes}
                      {m.started === false && <span className="muted" title="Invaller"> ↑</span>}
                    </>
                  ) : (
                    <StatusBadge m={m} />
                  )}
                </td>
                <td className="num">{!playedIn(m) ? <span className="muted">-</span> : m.goals || <span className="muted">0</span>}</td>
                <td className="num">{!playedIn(m) ? <span className="muted">-</span> : m.assists || <span className="muted">0</span>}</td>
                <td className="num">
                  <Rating value={m.rating} />
                </td>
                <td className="num">{m.xg != null ? m.xg.toFixed(2) : <span className="muted">-</span>}</td>
                <td className="num">{m.xa != null ? m.xa.toFixed(2) : <span className="muted">-</span>}</td>
                <td className="num">
                  {m.yellow_cards > 0 && <span className="card-icon yellow" title="Gele kaart" />}
                  {m.red_cards > 0 && <span className="card-icon red" title="Rode kaart" />}
                  {!m.yellow_cards && !m.red_cards && <span className="muted">-</span>}
                </td>
                <td>
                  <SourceBadge source={m.source} short />
                </td>
                <td>
                  {canOpen && (
                    <button
                      type="button"
                      className={open ? "pm-toggle open" : "pm-toggle"}
                      aria-expanded={open}
                      title="Al zijn cijfers uit deze wedstrijd"
                    >
                      <ChevronDown size={16} style={{ transform: open ? "rotate(180deg)" : undefined }} />
                    </button>
                  )}
                </td>
              </tr>
              {open && canOpen && (
                <tr className="pm-detail-row">
                  <td colSpan={14}>
                    <PlayerMatchPanel leagueKey={m.league_key!} matchId={m.match_id!} playerId={playerId!} />
                  </td>
                </tr>
              )}
              </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {all.length > RECENT_COUNT && (
        <div className="load-more">
          <button className="filter-reset" onClick={() => setShowAll((s) => !s)}>
            {showAll ? "Toon enkel de laatste wedstrijden" : `Toon alle ${all.length} wedstrijden`}
          </button>
        </div>
      )}
    </>
  );
}
