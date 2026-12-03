import { useState } from "react";
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { MatchLog, MatchLogEntry } from "../api";
import { dateKey, formatDate, sharpImage } from "../format";
import { useNavigate } from "react-router-dom";
import { ClubLink, CompetitionLink, MatchLink, matchPath } from "./EntityLinks";
import { useSortable, type SortKeys } from "./SortHeader";

const RECENT_COUNT = 15;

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
      <div>
        {m.minutes}' gespeeld{m.started === false ? " (invaller)" : ""}
        {m.goals > 0 && ` · ${m.goals} goal${m.goals > 1 ? "s" : ""}`}
        {m.assists > 0 && ` · ${m.assists} assist${m.assists > 1 ? "s" : ""}`}
      </div>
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

export default function FormCurve({ log }: { log: MatchLog }) {
  if (log.matches.length === 0) {
    return <div className="empty-state">Geen wedstrijdgegevens beschikbaar voor deze speler.</div>;
  }
  return <FormCurveBody log={log} />;
}

function FormCurveBody({ log }: { log: MatchLog }) {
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

  const summary = new Map<string, Summary>();
  for (const m of season) {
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
  }));
  const hasRatings = season.some((m) => m.rating != null);

  const newestFirst = [...all].reverse();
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
                <i style={{ background: "var(--pos-defender)" }} /> Minuten
              </span>
              {hasRatings && (
                <span>
                  <i style={{ background: "var(--pos-attack)" }} /> Rapportcijfer (FotMob)
                </span>
              )}
            </div>
            <ResponsiveContainer width="100%" height={230}>
              <ComposedChart data={chartData} margin={{ top: 10, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "var(--text-faint)", fontSize: 10 }}
                  interval="preserveStartEnd"
                  tickLine={false}
                  axisLine={{ stroke: "var(--border)" }}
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
                  fill="var(--pos-defender)"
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
                    stroke="var(--pos-attack)"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    connectNulls
                    isAnimationActive={false}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </>
      )}

      <h3 style={{ marginBottom: 10 }}>Recente wedstrijden</h3>
      {matchSort.chips()}
      <div className="table-wrap">
        <table className="data compact match-table">
          <thead>
            <tr>
              {matchSort.header("Datum", "date")}
              {matchSort.header("Competitie", "competition")}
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
            </tr>
          </thead>
          <tbody>
            {recent.map((m) => (
              <tr key={m.key}>
                <td className="muted">
                  <MatchLink leagueKey={m.league_key} matchId={m.match_id} externalUrl={m.match_url}>
                    {formatDate(m.date)}
                  </MatchLink>
                </td>
                <td>
                  <Competition m={m} />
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
                  {m.minutes}
                  {m.started === false && <span className="muted" title="Invaller"> ↑</span>}
                </td>
                <td className="num">{m.goals || <span className="muted">0</span>}</td>
                <td className="num">{m.assists || <span className="muted">0</span>}</td>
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
              </tr>
            ))}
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
