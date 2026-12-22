import { Coins, Trophy, Users } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  getAllPlayerStats,
  getAllTeamStats,
  getCompetition,
  getFotmobMatches,
  getFotmobStandings,
  type CompetitionClub,
  type CompetitionDetail,
  type FotmobLeaderboardRow,
  type FotmobMatch,
  type FotmobStanding,
} from "../api";
import BackLink from "../components/BackLink";
import { Crest } from "../components/ClubLabel";
import { ClubLink, MatchLink, PlayerLink, matchPath, useRowLink } from "../components/EntityLinks";
import FormDots from "../components/FormDots";
import Skeleton from "../components/Skeleton";
import { useSortable, type SortKeys } from "../components/SortHeader";
import { formatDate, formatValue, fotmobTeamLogo, sharpImage } from "../format";
import { useScrollMemory, useScrollTopOnPush } from "../pageMemory";
import ExportButton from "../components/ExportButton";
import { ZoneLegend, zoneKeys, zoneLabel, zoneStyle } from "../components/StandingZones";
import { LOCALE } from "../i18n";

type Tab = "table" | "clubs" | "players" | "teams" | "matches";
const TABS: [Tab, string][] = [
  ["table", "Stand"],
  ["clubs", "Clubs"],
  ["players", "Topspelers"],
  ["teams", "Teamstatistieken"],
  ["matches", "Wedstrijden"],
];

// Volgorde van de kaarten: belangrijkste statistieken eerst, de rest alfabetisch.
const PLAYER_ORDER = ["goals", "goal_assist", "expected_goals", "expected_assists", "rating", "big_chance_created"];
const TEAM_ORDER = [
  "goals_team_match", "goals_conceded_team_match", "expected_goals_team", "expected_goals_conceded_team",
  "possession_percentage_team", "clean_sheet_team", "big_chance_team", "rating_team",
];
const orderKeys = (keys: string[], first: string[]) =>
  [...keys].sort((a, b) => {
    const ia = first.indexOf(a);
    const ib = first.indexOf(b);
    if (ia >= 0 || ib >= 0) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    return statLabel(a).localeCompare(statLabel(b));
  });
const fmtStat = (v: number) => (Number.isInteger(v) ? v.toLocaleString(LOCALE) : v.toLocaleString(LOCALE, { maximumFractionDigits: 2 }));

// Leesbare naam voor FotMob-statistiekcodes ("expected_goals_team" -> "Expected goals").
const STAT_NL: Record<string, string> = {
  goals: "Goals",
  goal_assist: "Assists",
  expected_goals: "Expected goals (xG)",
  expected_assists: "Expected assists (xA)",
  rating: "Rapportcijfer",
  mins_played: "Speelminuten",
  clean_sheet: "Clean sheets",
  saves: "Reddingen",
  big_chance_created: "Grote kansen gecreëerd",
  total_scoring_att: "Schoten",
  ontarget_scoring_att: "Schoten op doel",
  won_contest: "Geslaagde dribbels",
  total_tackle: "Tackles",
  interception: "Onderscheppingen",
  yellow_card: "Gele kaarten",
  red_card: "Rode kaarten",
  goals_team_match: "Goals per wedstrijd",
  goals_conceded_team_match: "Tegengoals per wedstrijd",
  expected_goals_team: "xG",
  expected_goals_conceded_team: "xG tegen",
  possession_percentage_team: "Balbezit %",
  clean_sheet_team: "Clean sheets",
  big_chance_team: "Grote kansen",
  rating_team: "Gemiddeld rapportcijfer",
  home_attendance_team: "Gem. toeschouwers thuis",
  squad_value_team: "Selectiewaarde",
};
const statLabel = (key: string) =>
  STAT_NL[key] ?? key.replace(/_team(_match)?$/, "").replace(/^_/, "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

// Gespeelde wedstrijden per speeldag, recentste speeldag eerst.
function byRound(matches: FotmobMatch[]): [string, FotmobMatch[]][] {
  const groups = new Map<string, FotmobMatch[]>();
  for (const m of matches) {
    const key = String(m.round ?? "?");
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  return [...groups.entries()].sort((a, b) => {
    const da = a[1][0]?.date ?? "";
    const db = b[1][0]?.date ?? "";
    return db.localeCompare(da);
  });
}

const CLUB_KEYS: SortKeys<CompetitionClub> = {
  name: (c) => c.name,
  position: (c) => c.position,
  points: (c) => c.points,
  value: (c) => c.market_value,
  squad: (c) => c.squad_size,
  age: (c) => c.average_age,
  foreigners: (c) => c.foreigners_percentage,
};

export default function CompetitionDetailPage() {
  const { competitionId } = useParams();
  const rowLink = useRowLink();
  const [data, setData] = useState<CompetitionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Tabblad in de URL (?tab=wedstrijden): "Terug" vanaf een wedstrijd komt weer op dit tabblad uit.
  const [searchParams, setSearchParams] = useSearchParams();
  const setTab = (t: Tab) => setSearchParams({ tab: t }, { replace: true });
  const [standings, setStandings] = useState<FotmobStanding[]>([]);
  // Zonder stand (bekers) opent de pagina op de wedstrijden.
  const [noStandings, setNoStandings] = useState(false);
  const tab = (
    TABS.some(([k]) => k === searchParams.get("tab")) ? searchParams.get("tab") : noStandings ? "matches" : "table"
  ) as Tab;
  const [playerStats, setPlayerStats] = useState<Record<string, FotmobLeaderboardRow[]>>({});
  const [teamStats, setTeamStats] = useState<Record<string, FotmobLeaderboardRow[]>>({});
  const [matches, setMatches] = useState<FotmobMatch[]>([]);

  useScrollTopOnPush(competitionId);
  useScrollMemory(`competition:${competitionId}`, !!data);

  useEffect(() => {
    if (!competitionId) return;
    setData(null);
    getCompetition(competitionId).then(setData).catch((e) => setError(String(e)));
  }, [competitionId]);

  const league = data?.fotmob?.league_key;
  // 1 FotMob-competitie met meerdere reeksen (Regionalliga's, Segunda
  // Federación): enkel de ploegen van deze reeks tonen.
  const ownTeams = useMemo(
    () => (data?.fotmob?.only_listed_teams ? new Set(Object.keys(data.fotmob.team_clubs).map(Number)) : null),
    [data],
  );
  useEffect(() => {
    if (!league) return;
    const own = (id: number) => !ownTeams || ownTeams.has(Number(id));
    const ownRows = (stats: Record<string, FotmobLeaderboardRow[]>) =>
      ownTeams
        ? Object.fromEntries(Object.entries(stats).map(([k, rows]) => [k, rows.filter((r) => own(r.team_id)).slice(0, 20)]))
        : stats;
    getFotmobStandings(league)
      .then((rows) => {
        const ownStandings = rows.filter((s) => own(s.team_id));
        setStandings(ownStandings);
        setNoStandings(ownStandings.length === 0);
      })
      .catch(() => setStandings([]));
    getAllPlayerStats(league, ownTeams ? 100 : 20)
      .then((s) => setPlayerStats(ownRows(s)))
      .catch(() => setPlayerStats({}));
    getAllTeamStats(league).then((s) => setTeamStats(ownRows(s))).catch(() => setTeamStats({}));
    getFotmobMatches(league)
      .then((rows) => setMatches(rows.filter((m) => own(m.home_id) || own(m.away_id))))
      .catch(() => setMatches([]));
  }, [league, ownTeams]);

  const clubSort = useSortable(data?.clubs ?? [], CLUB_KEYS, {
    textFields: ["name", "position"],
    defaults: [{ field: "value", order: "desc" }],
  });

  // FotMob-team -> Transfermarkt-club (link, vorm)
  const clubByTeam = useMemo(() => {
    const m = new Map<number, CompetitionClub>();
    for (const c of data?.clubs ?? []) if (c.fm_team_id != null) m.set(Number(c.fm_team_id), c);
    return m;
  }, [data]);
  const teamClubId = (teamId: number) =>
    clubByTeam.get(teamId)?.club_id ?? data?.fotmob?.team_clubs[String(teamId)] ?? null;

  const finished = useMemo(
    () => matches.filter((m) => m.finished).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")),
    [matches],
  );
  const upcoming = useMemo(
    () => matches.filter((m) => !m.finished).sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "")).slice(0, 10),
    [matches],
  );

  if (error) return <p className="error">{error}</p>;
  if (!data)
    return (
      <div className="page-wide">
        <div className="skeleton" style={{ height: 120, borderRadius: 14, marginBottom: 20 }} />
        <Skeleton rows={10} />
      </div>
    );

  const { competition: comp, fotmob } = data;
  const teamLink = (id: number, children: ReactNode, className?: string) => (
    <ClubLink clubId={teamClubId(id)} teamId={id} className={className}>
      {children}
    </ClubLink>
  );
  const matchRow = (m: FotmobMatch, middle: ReactNode) => (
    <div key={m.match_id} className="match-link-row" {...rowLink(matchPath(league ?? "", m.match_id))}>
      <MatchLink leagueKey={league} matchId={m.match_id} className="muted">
        {m.date ? formatDate(m.date.slice(0, 10)) : "-"}
      </MatchLink>
      {teamLink(
        m.home_id,
        <>
          {m.home_name} <Crest url={fotmobTeamLogo(m.home_id)} small />
        </>,
        "match-comp home",
      )}
      <MatchLink leagueKey={league} matchId={m.match_id} className="score">
        {middle}
      </MatchLink>
      {teamLink(
        m.away_id,
        <>
          <Crest url={fotmobTeamLogo(m.away_id)} small /> {m.away_name}
        </>,
        "match-comp",
      )}
    </div>
  );

  return (
    <div className="page-wide">
      <BackLink fallback="/competities">Terug</BackLink>
      <div className="profile-hero">
        {(fotmob?.logo_url ?? comp.logo_url) && (
          <img className="crest-lg" src={fotmob?.logo_url ?? comp.logo_url ?? ""} alt="" />
        )}
        <div>
          <h1>{comp.name}</h1>
          <div className="club-hero-meta">
            <span className="meta-chip">
              {comp.flag_url && <img className="crest" src={sharpImage(comp.flag_url) ?? comp.flag_url} alt="" />}
              {comp.country ?? comp.tier}
            </span>
            {comp.country && (
              <span className="meta-chip">{comp.tier_label ? `${comp.tier_label} niveau` : comp.tier}</span>
            )}
            {comp.player_count != null && (
              <Link className="meta-chip entity-link" to={`/spelers?competitie=${encodeURIComponent(comp.competition_id)}`}>
                {comp.player_count.toLocaleString(LOCALE)} spelers
              </Link>
            )}
          </div>
        </div>
      </div>

      <div className="stat-grid" style={{ marginBottom: 24 }}>
        <div className="stat-tile">
          <div className="stat-label">
            <Coins size={13} /> Totale marktwaarde
          </div>
          <div className="stat-value" style={{ fontSize: "1.05rem" }}>
            {comp.total_value ? formatValue(comp.total_value) : "-"}
          </div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">
            <Coins size={13} /> Gemiddeld per club
          </div>
          <div className="stat-value" style={{ fontSize: "1.05rem" }}>
            {comp.avg_club_value ? formatValue(comp.avg_club_value) : "-"}
          </div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">
            <Users size={13} /> Clubs / gem. leeftijd
          </div>
          <div className="stat-value" style={{ fontSize: "1.05rem" }}>
            {comp.club_count} · {comp.avg_age ? comp.avg_age.toFixed(1) : "-"} jaar
          </div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">
            <Trophy size={13} /> Leider
          </div>
          <div className="stat-value" style={{ fontSize: "1.05rem" }}>
            {standings[0] ? (
              teamLink(
                Number(standings[0].team_id),
                <>
                  <Crest url={fotmobTeamLogo(standings[0].team_id)} />
                  {standings[0].name}
                </>,
                "match-comp",
              )
            ) : (
              "-"
            )}
          </div>
        </div>
      </div>

      <div className="tab-bar">
        {(
          [
            ["table", "Stand"],
            ["clubs", "Clubs"],
            ["players", "Topspelers"],
            ["teams", "Teamstatistieken"],
            ["matches", "Wedstrijden"],
          ] as [Tab, string][]
        ).map(([key, label]) => (
          <button key={key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>

      {!fotmob && tab !== "clubs" ? (
        <div className="empty-state">Geen FotMob-gegevens (stand, wedstrijden) voor deze competitie.</div>
      ) : tab === "table" ? (
        standings.length === 0 ? (
          <div className="empty-state">Geen stand beschikbaar.</div>
        ) : (
          <>
          <div className="section-actions">
            <ExportButton
              filename={`${comp.name} - stand`}
              rows={standings}
              columns={[
                { header: "#", value: (s) => s.idx },
                { header: "Club", value: (s) => s.name },
                { header: "Groep", value: (s) => s.group_name },
                { header: "Wed.", value: (s) => s.played },
                { header: "W", value: (s) => s.wins },
                { header: "G", value: (s) => s.draws },
                { header: "V", value: (s) => s.losses },
                { header: "Doelpunten", value: (s) => s.scores_str },
                { header: "Saldo", value: (s) => Number(s.goal_con_diff) },
                { header: "Punten", value: (s) => s.pts },
                { header: "Zone", value: (s) => zoneLabel(s, zoneKeys(standings)) },
                { header: "Vorm (laatste 5)", value: (s) => (clubByTeam.get(Number(s.team_id))?.form ?? []).join("") },
                { header: "Marktwaarde (€)", value: (s) => clubByTeam.get(Number(s.team_id))?.market_value ?? null },
              ]}
            />
          </div>
          <div className="table-wrap">
            <table className="data compact">
              <thead>
                <tr>
                  <th className="num">#</th>
                  <th>Club</th>
                  <th className="num">Wed.</th>
                  <th className="num">W</th>
                  <th className="num">G</th>
                  <th className="num">V</th>
                  <th className="num">Doelp.</th>
                  <th className="num">Saldo</th>
                  <th className="num">Ptn</th>
                  <th>Vorm</th>
                  <th className="num">Waarde</th>
                </tr>
              </thead>
              <tbody>
                {standings.map((s) => {
                  const club = clubByTeam.get(Number(s.team_id));
                  const zones = zoneKeys(standings);
                  return (
                    <tr key={`${s.group_name}-${s.team_id}`}>
                      <td className="num muted zone-cell" style={zoneStyle(s)} title={zoneLabel(s, zones) ?? undefined}>
                        {s.idx}
                      </td>
                      <td>
                        <span className="match-comp">
                          {teamLink(
                            Number(s.team_id),
                            <>
                              <Crest url={club?.crest_url ?? fotmobTeamLogo(s.team_id)} />
                              {s.name}
                            </>,
                            "match-comp",
                          )}
                          {s.group_name && <span className="muted"> ({s.group_name})</span>}
                        </span>
                      </td>
                      <td className="num">{s.played}</td>
                      <td className="num">{s.wins}</td>
                      <td className="num">{s.draws}</td>
                      <td className="num">{s.losses}</td>
                      <td className="num muted">{s.scores_str}</td>
                      <td className={`num ${Number(s.goal_con_diff) > 0 ? "pos" : Number(s.goal_con_diff) < 0 ? "neg" : ""}`}>
                        {Number(s.goal_con_diff) > 0 ? "+" : ""}
                        {s.goal_con_diff}
                      </td>
                      <td className="num">
                        <strong>{s.pts}</strong>
                      </td>
                      <td>
                        <FormDots form={club?.form} matches={club?.form_matches} />
                      </td>
                      <td className="num badge-value">{club?.market_value ? formatValue(club.market_value) : "-"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ZoneLegend rows={standings} international={league?.startsWith("INTL_")} />
          </>
        )
      ) : tab === "clubs" ? (
        <>
          <div className="section-actions">
            {clubSort.chips()}
            <ExportButton
              filename={`${comp.name} - clubs`}
              rows={clubSort.sorted}
              columns={[
                { header: "Club", value: (c) => c.name },
                { header: "Plaats", value: (c) => c.position },
                { header: "Punten", value: (c) => c.points },
                { header: "Marktwaarde (€)", value: (c) => c.market_value },
                { header: "Selectie", value: (c) => c.squad_size },
                { header: "Gem. leeftijd", value: (c) => (c.average_age != null ? Number(c.average_age.toFixed(1)) : null) },
                { header: "Buitenlanders %", value: (c) => c.foreigners_percentage },
                { header: "Trainer", value: (c) => c.coach_name },
                { header: "Stadion", value: (c) => c.stadium_name },
              ]}
            />
          </div>
          <div className="table-wrap">
            <table className="data compact">
              <thead>
                <tr>
                  <th></th>
                  {clubSort.header("Club", "name")}
                  {clubSort.header("#", "position", true, "Plaats in de stand")}
                  {clubSort.header("Ptn", "points", true)}
                  {clubSort.header("Waarde", "value", true)}
                  {clubSort.header("Selectie", "squad", true)}
                  {clubSort.header("Gem. lft.", "age", true)}
                  {clubSort.header("Buitenl.", "foreigners", true)}
                  <th>Trainer</th>
                  <th>Stadion</th>
                </tr>
              </thead>
              <tbody>
                {clubSort.sorted.map((c) => (
                  <tr key={c.club_id}>
                    <td>
                      <ClubLink clubId={c.club_id}>
                        <Crest url={c.crest_url} />
                      </ClubLink>
                    </td>
                    <td>
                      <ClubLink clubId={c.club_id}>{c.name}</ClubLink>
                    </td>
                    <td className="num">{c.position ?? "-"}</td>
                    <td className="num">{c.points ?? "-"}</td>
                    <td className="num badge-value">{c.market_value ? formatValue(c.market_value) : "-"}</td>
                    <td className="num">{c.squad_size ?? "-"}</td>
                    <td className="num">{c.average_age ? c.average_age.toFixed(1) : "-"}</td>
                    <td className="num">{c.foreigners_percentage != null ? `${Math.round(c.foreigners_percentage)}%` : "-"}</td>
                    <td className="muted">{c.coach_name ?? "-"}</td>
                    <td className="muted">{c.stadium_name ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : tab === "players" ? (
        Object.keys(playerStats).length === 0 ? (
          <div className="empty-state">Geen spelersstatistieken voor deze competitie.</div>
        ) : (
          <>
            <div className="section-actions">
              <span className="muted" style={{ fontSize: "0.82rem" }}>
                Top 20 per statistiek - scroll in een kaart voor de hele top.
              </span>
              <ExportButton
                filename={`${comp.name} - topspelers`}
                rows={orderKeys(Object.keys(playerStats), PLAYER_ORDER).flatMap((k) =>
                  playerStats[k].map((r) => ({ ...r, stat: statLabel(k) })),
                )}
                columns={[
                  { header: "Statistiek", value: (r) => r.stat },
                  { header: "Plaats", value: (r) => r.rank },
                  { header: "Speler", value: (r) => r.name },
                  { header: "Club", value: (r) => clubByTeam.get(Number(r.team_id))?.name ?? "" },
                  { header: "Waarde", value: (r) => r.value },
                ]}
              />
            </div>
            <div className="stat-cards">
              {orderKeys(Object.keys(playerStats), PLAYER_ORDER).map((key) => (
                <div key={key} className="card stat-card">
                  <h4>{statLabel(key)}</h4>
                  <div className="stat-card-list">
                    {playerStats[key].map((r, i) => (
                      <div key={`${r.fotmob_id}-${i}`} className={`stat-card-row${i === 0 ? " top1" : ""}`}>
                        <span className="rank">{r.rank}</span>
                        <span className="who">
                          {teamLink(Number(r.team_id), <Crest url={fotmobTeamLogo(r.team_id)} small />)}
                          <span title={clubByTeam.get(Number(r.team_id))?.name ?? ""}>
                            <PlayerLink playerId={r.player_id}>{r.name}</PlayerLink>
                          </span>
                        </span>
                        <span className="value">{fmtStat(Number(r.value))}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </>
        )
      ) : tab === "teams" ? (
        Object.keys(teamStats).length === 0 ? (
          <div className="empty-state">Geen teamstatistieken voor deze competitie.</div>
        ) : (
          <>
            <div className="section-actions">
              <span className="muted" style={{ fontSize: "0.82rem" }}>
                Alle teamstatistieken - scroll in een kaart voor alle clubs.
              </span>
              <ExportButton
                filename={`${comp.name} - teamstatistieken`}
                title="Download alle teamstatistieken als Excel: clubs in de rijen, statistieken in de kolommen"
                rows={[
                  ...new Map(
                    Object.values(teamStats)
                      .flat()
                      .map((r) => [Number(r.team_id), r.name]),
                  ).entries(),
                ]}
                columns={[
                  { header: "Club", value: ([, name]) => name },
                  ...orderKeys(Object.keys(teamStats), TEAM_ORDER).map((k) => ({
                    header: statLabel(k),
                    value: ([teamId]: [number, string]) => teamStats[k].find((r) => Number(r.team_id) === teamId)?.value ?? null,
                  })),
                ]}
              />
            </div>
            <div className="stat-cards">
              {orderKeys(Object.keys(teamStats), TEAM_ORDER).map((key) => (
                <div key={key} className="card stat-card">
                  <h4>{statLabel(key)}</h4>
                  <div className="stat-card-list">
                    {teamStats[key].map((r, i) => (
                      <div key={`${r.team_id}-${i}`} className={`stat-card-row${i === 0 ? " top1" : ""}`}>
                        <span className="rank">{r.rank}</span>
                        <span className="who">
                          {teamLink(
                            Number(r.team_id),
                            <Crest url={clubByTeam.get(Number(r.team_id))?.crest_url ?? fotmobTeamLogo(r.team_id)} small />,
                          )}
                          <span>{teamLink(Number(r.team_id), r.name)}</span>
                        </span>
                        <span className="value">{fmtStat(Number(r.value))}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </>
        )
      ) : (
        <div className="two-col">
          <div className="card">
            <h3 style={{ marginBottom: 2 }}>Gespeeld</h3>
            <p className="muted" style={{ fontSize: "0.76rem", marginTop: 0 }}>
              Klik op een wedstrijd voor statistieken, shotmap, momentum en opstellingen.
            </p>
            {byRound(finished).map(([round, list]) => (
              <div key={round}>
                <div className="match-round">Speeldag {round}</div>
                {list.map((m) => matchRow(m, m.score ?? "-"))}
              </div>
            ))}
          </div>
          <div className="card">
            <h3 style={{ marginBottom: 6 }}>Komende wedstrijden</h3>
            {upcoming.length === 0 ? (
              <div className="muted">Geen komende wedstrijden.</div>
            ) : (
              upcoming.map((m) => matchRow(m, <span className="muted">{m.date?.slice(11, 16) ?? "-"}</span>))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
