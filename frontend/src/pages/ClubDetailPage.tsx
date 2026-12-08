import { CalendarDays, Coins, Shirt, Trophy, Users } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { getClub, type ClubDetail, type ClubMatch, type ClubSport, type TeamStat } from "../api";
import { AvailabilityIcon } from "../components/AvailabilityBadge";
import BackLink from "../components/BackLink";
import ClubLabel, { Crest, LoanNote, PlayingAtNote } from "../components/ClubLabel";
import CompetitionLabel from "../components/CompetitionLabel";
import { ClubLink, CompetitionLink, MatchLink, NationalityLink, PlayerLink, matchPath, useRowLink } from "../components/EntityLinks";
import ExportButton from "../components/ExportButton";
import { playerColumns } from "../exportColumns";
import FormDots from "../components/FormDots";
import FotmobOnlyNote from "../components/FotmobOnlyNote";
import { MatchesCell, PositionCell } from "../components/PositionBadge";
import MarketValue from "../components/MarketValue";
import { positionKey, useSortable, type SortKeys } from "../components/SortHeader";
import StickyTable from "../components/StickyTable";
import { TeamBreakdownRow } from "../components/TeamBreakdown";
import { dateKey, formatContract, formatDate, formatValue, fotmobTeamLogo, moneyKey, sharpImage } from "../format";
import { useScrollMemory, useScrollTopOnPush } from "../pageMemory";
import { LOCALE } from "../i18n";

type SquadRow = ClubDetail["squad"][number];
const EMPTY: SquadRow[] = [];
const TEXT_SORTS = ["name", "position", "club", "loan_until"];
const SQUAD_KEYS: SortKeys<SquadRow> = {
  name: (p) => p.name,
  position: (p) => positionKey(p.position),
  foot: (p) => p.foot,
  age: (p) => (p.age != null ? Number(p.age) : null),
  nationality: (p) => p.country_of_citizenship,
  contract: (p) => dateKey(p.contract_expiration_date ?? null),
  matches: (p) => p.season_matches,
  minutes: (p) => p.season_minutes,
  goals: (p) => p.season_goals,
  assists: (p) => p.season_assists,
  value: (p) => p.market_value_in_eur,
  club: (p) => p.current_club_name,
  loan_until: (p) => dateKey(p.loan_until ?? null),
};
const SQUAD_TEXT = ["name", "position", "foot", "nationality", "contract", "club", "loan_until"];

type Tab = "overview" | "squad";

function MatchList({ matches, teamId, upcoming = false }: { matches: ClubMatch[]; teamId: number; upcoming?: boolean }) {
  const rowLink = useRowLink();
  if (matches.length === 0) return <div className="muted">Geen wedstrijden.</div>;
  return (
    <div className="match-list">
      {matches.map((m) => (
        <div
          key={m.match_id}
          className="match-row clickable-match"
          {...rowLink(matchPath(m.league_key, m.match_id))}
        >
          <span className="muted">
            {m.date ? formatDate(m.date.slice(0, 10)) : "-"}
            {upcoming && m.date && <div className="match-comp-small">{m.date.slice(11, 16)}</div>}
          </span>
          <span className="muted" title={m.home ? "Thuis" : "Uit"}>
            {m.home ? "T" : "U"}
          </span>
          <span className="match-opp">
            <ClubLink clubId={m.opponent_club_id} teamId={m.opponent_id} className="match-comp">
              <Crest url={fotmobTeamLogo(m.opponent_id)} small />
              {m.opponent_name}
            </ClubLink>
            <span className="muted match-comp-small">
              ·{" "}
              <CompetitionLink leagueKey={m.league_key} teamId={m.home ? teamId : m.opponent_id}>
                {m.competition}
              </CompetitionLink>
            </span>
          </span>
          {upcoming || m.result == null ? (
            <MatchLink leagueKey={m.league_key} matchId={m.match_id} className="muted">
              bekijk
            </MatchLink>
          ) : (
            <MatchLink
              leagueKey={m.league_key}
              matchId={m.match_id}
              className={`result-pill result-pill-${m.result}`}
              title="Wedstrijddetail: statistieken, shotmap, opstellingen"
            >
              {m.goals_for} - {m.goals_against}
            </MatchLink>
          )}
        </div>
      ))}
    </div>
  );
}

function LeagueTable({ sport }: { sport: ClubSport }) {
  return (
    <div className="table-wrap">
      <table className="data compact">
        <thead>
          <tr>
            <th className="num">#</th>
            <th>Club</th>
            <th className="num">Wed.</th>
            <th className="num">W-G-V</th>
            <th className="num">Saldo</th>
            <th className="num">Ptn</th>
            <th>Vorm</th>
          </tr>
        </thead>
        <tbody>
          {sport.table.map((r) => (
            <tr key={`${r.group}-${r.fm_team_id}`} className={r.is_current ? "is-current" : undefined}>
              <td className="num">{r.position}</td>
              <td>
                <ClubLink clubId={r.club_id} teamId={r.fm_team_id} className="match-comp">
                  <Crest url={fotmobTeamLogo(r.fm_team_id)} small />
                  {r.name}
                </ClubLink>
              </td>
              <td className="num">{r.played}</td>
              <td className="num wdl">
                <span className="w">{r.wins}</span>-{r.draws}-<span className="l">{r.losses}</span>
              </td>
              <td className={`num ${r.goal_diff > 0 ? "pos" : r.goal_diff < 0 ? "neg" : ""}`}>
                {r.goal_diff > 0 ? "+" : ""}
                {r.goal_diff}
              </td>
              <td className="num">
                <strong>{r.points}</strong>
              </td>
              <td>
                <FormDots form={r.form} matches={r.form_matches} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const TEAM_STAT_GROUPS: { title: string; keys: string[] }[] = [
  {
    title: "Aanval",
    keys: [
      "goals_team_match", "expected_goals_team", "_xg_diff_team", "big_chance_team", "big_chance_missed_team",
      "ontarget_scoring_att_team", "touches_in_opp_box_team", "penalty_won_team",
    ],
  },
  {
    title: "Verdediging",
    keys: [
      "goals_conceded_team_match", "expected_goals_conceded_team", "clean_sheet_team", "total_tackle_team",
      "interception_team", "effective_clearance_team", "poss_won_att_3rd_team", "saves_team",
    ],
  },
  { title: "Balbezit en opbouw", keys: ["possession_percentage_team", "accurate_pass_team", "accurate_long_balls_team", "accurate_cross_team"] },
  { title: "Stilstaande fasen", keys: ["corner_taken_team", "_set_piece_goals_team", "_set_piece_goals_conceded_team"] },
];

function teamStatGroup(key: string): string {
  const g = TEAM_STAT_GROUPS.find((x) => x.keys.includes(key));
  if (g) return g.title;
  if (/card|foul|penalty_conceded/.test(key)) return "Discipline";
  return "Overig";
}

/** 1 = beste van de competitie, 0 = slechtste */
function teamStatScore(s: TeamStat): number {
  return s.total > 1 ? 1 - (s.rank - 1) / (s.total - 1) : 1;
}

function teamStatColor(score: number): string {
  return score >= 0.66 ? "#16a34a" : score >= 0.33 ? "#f59e0b" : "#dc2626";
}

function fmtTeamStat(v: number): string {
  return Number.isInteger(v) ? v.toLocaleString(LOCALE) : v.toLocaleString(LOCALE, { maximumFractionDigits: 1 });
}

function TeamStats({ stats }: { stats: TeamStat[] }) {
  if (stats.length === 0) return <div className="muted">Geen teamstatistieken voor deze competitie.</div>;
  const order = [...TEAM_STAT_GROUPS.map((g) => g.title), "Discipline", "Overig"];
  const groups = new Map<string, TeamStat[]>();
  for (const s of stats) {
    const g = teamStatGroup(s.key);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(s);
  }
  for (const [title, list] of groups) {
    const keys = TEAM_STAT_GROUPS.find((g) => g.title === title)?.keys ?? [];
    list.sort((a, b) => (keys.indexOf(a.key) + 1 || 99) - (keys.indexOf(b.key) + 1 || 99));
  }
  const byRank = [...stats].filter((s) => s.total > 2).sort((a, b) => teamStatScore(b) - teamStatScore(a));
  const best = byRank.filter((s) => teamStatScore(s) >= 0.66).slice(0, 4);
  const worst = byRank.filter((s) => teamStatScore(s) < 0.33).reverse().slice(0, 4);
  const chip = (s: TeamStat) => (
    <span key={s.key} className="ts-chip" style={{ borderColor: teamStatColor(teamStatScore(s)) }}>
      {s.label} <strong>{s.rank}e</strong>
    </span>
  );
  return (
    <div className="ts">
      {(best.length > 0 || worst.length > 0) && (
        <div className="ts-summary">
          {best.length > 0 && (
            <div>
              <span className="ts-summary-label">Sterkst in</span>
              {best.map(chip)}
            </div>
          )}
          {worst.length > 0 && (
            <div>
              <span className="ts-summary-label">Zwakst in</span>
              {worst.map(chip)}
            </div>
          )}
        </div>
      )}
      <div className="ts-grid">
        {order
          .filter((g) => groups.has(g))
          .map((title) => (
            <section key={title} className="ts-group">
              <h4>{title}</h4>
              {groups.get(title)!.map((s) => {
                const score = teamStatScore(s);
                const color = teamStatColor(score);
                return (
                  <div key={s.key} className="ts-row" title={`${s.rank}e van ${s.total} in de competitie (1 = beste)`}>
                    <span className="ts-label">{s.label}</span>
                    <strong className="ts-value">{fmtTeamStat(s.value)}</strong>
                    <span className="ts-rank" style={{ background: color }}>
                      {s.rank}
                      <small>/{s.total}</small>
                    </span>
                    <div className="team-stat-bar">
                      <div style={{ width: `${Math.max(4, score * 100)}%`, background: color }} />
                    </div>
                  </div>
                );
              })}
            </section>
          ))}
      </div>
    </div>
  );
}

export default function ClubDetailPage() {
  const { clubId } = useParams();
  const [data, setData] = useState<ClubDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Tabblad in de URL (?tab=selectie): "Terug" van een speler komt zo weer op de selectie uit.
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: Tab = searchParams.get("tab") === "selectie" ? "squad" : "overview";
  const setTab = (t: Tab) => setSearchParams(t === "squad" ? { tab: "selectie" } : {}, { replace: true });
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const toggleExpanded = (id: number) =>
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  useEffect(() => {
    if (!clubId) return;
    setData(null);
    getClub(Number(clubId)).then(setData).catch((err) => setError(String(err)));
  }, [clubId]);

  useScrollTopOnPush(clubId);
  // ...en op dezelfde hoogte (zodra de gegevens er zijn).
  useScrollMemory(`club:${clubId}`, !!data);
  const squadSort = useSortable(data?.squad ?? EMPTY, SQUAD_KEYS, {
    textFields: SQUAD_TEXT,
    defaults: [
      { field: "position", order: "asc" },
      { field: "value", order: "desc" },
    ],
  });
  const loanSort = useSortable(data?.loaned_out ?? EMPTY, SQUAD_KEYS, {
    textFields: TEXT_SORTS,
    defaults: [{ field: "value", order: "desc" }],
  });

  if (error) return <p className="error">{error}</p>;
  if (!data)
    return (
      <div className="page-wide">
        <div className="skeleton" style={{ height: 140, borderRadius: 14, marginBottom: 20 }} />
        <div className="skeleton" style={{ height: 300, borderRadius: 14 }} />
      </div>
    );

  const { club, sport } = data;
  const squad = squadSort.sorted;
  const loaned_out = loanSort.sorted;
  const value = moneyKey(club.total_market_value ?? null);

  return (
    <div className="page-wide">
      <BackLink fallback="/clubs">Terug</BackLink>
      <div className="profile-hero">
        {club.crest_url && <img className="crest-lg" src={String(club.crest_url)} alt="" />}
        <div style={{ minWidth: 0 }}>
          <h1>{club.name}</h1>
          <div className="club-hero-meta">
            {club.competition_name && (
              <CompetitionLink
                className="meta-chip"
                competitionId={club.domestic_competition_id}
                leagueKey={sport?.league_key}
                teamId={sport?.fm_team_id}
              >
                <CompetitionLabel
                  name={club.competition_name}
                  logoUrl={club.competition_logo_url}
                  flagUrl={club.competition_flag_url}
                  country={club.competition_country}
                  suffix={club.competition_tier && <span className="muted"> · {club.competition_tier}</span>}
                />
              </CompetitionLink>
            )}
            {club.coach_name && <span className="meta-chip">Trainer: {String(club.coach_name)}</span>}
            {club.stadium_name && (
              <span className="meta-chip">
                {String(club.stadium_name)}
                {club.stadium_seats ? ` · ${Number(club.stadium_seats).toLocaleString(LOCALE)} plaatsen` : ""}
              </span>
            )}
          </div>
          {data.fotmob_only && <FotmobOnlyNote kind="club" />}
          {data.fotmob_team && <FotmobOnlyNote kind="team" />}
        </div>
      </div>

      <div className="stat-grid" style={{ marginBottom: 24 }}>
        <div className="stat-tile">
          <div className="stat-label">
            <Trophy size={13} /> Stand
          </div>
          <div className="stat-value">
            {sport?.position != null ? (
              <>
                {Math.round(sport.position)}
                <span className="muted" style={{ fontSize: "0.9rem" }}>
                  {" "}
                  / {sport.league_size}
                </span>
              </>
            ) : (
              "-"
            )}
          </div>
          {sport?.points != null && (
            <div className="muted" style={{ fontSize: "0.8rem" }}>
              {sport.points} ptn · {sport.wins}-{sport.draws}-{sport.losses} · {sport.goals_for}-{sport.goals_against}
            </div>
          )}
        </div>
        <div className="stat-tile">
          <div className="stat-label">
            <CalendarDays size={13} /> Vorm
          </div>
          <div style={{ marginTop: 6 }}>
            <FormDots form={sport?.form} matches={sport?.form_matches} size="md" />
          </div>
        </div>
        {!data.fotmob_team && (
        <>
        <div className="stat-tile">
          <div className="stat-label">
            <Coins size={13} /> Marktwaarde
          </div>
          <div className="stat-value" style={{ fontSize: "1.05rem" }}>
            {value ? formatValue(value) : "-"}
          </div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">
            <Users size={13} /> Selectie
          </div>
          <div className="stat-value" style={{ fontSize: "1.05rem" }}>
            {club.squad_size ?? "-"}
            <span className="muted" style={{ fontSize: "0.8rem" }}>
              {club.average_age ? ` · gem. ${Number(club.average_age).toFixed(1)} jaar` : ""}
            </span>
          </div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">
            <Shirt size={13} /> Buitenlanders / internationals
          </div>
          <div className="stat-value" style={{ fontSize: "1.05rem" }}>
            {club.foreigners_percentage != null ? `${Math.round(Number(club.foreigners_percentage))}%` : "-"}
            <span className="muted" style={{ fontSize: "0.8rem" }}>
              {club.national_team_players != null ? ` · ${club.national_team_players} internationals` : ""}
            </span>
          </div>
        </div>
        </>
        )}
      </div>

      <div className="tab-bar">
        <button className={tab === "overview" ? "active" : ""} onClick={() => setTab("overview")}>
          Seizoen
        </button>
        {!data.fotmob_team && (
          <button className={tab === "squad" ? "active" : ""} onClick={() => setTab("squad")}>
            Selectie ({data.squad.length})
          </button>
        )}
      </div>

      {tab === "overview" ? (
        !sport ? (
          <div className="empty-state">Geen FotMob-gegevens (stand, wedstrijden) voor deze club.</div>
        ) : (
          <>
          <div className="two-col">
            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              <div className="card">
                <h3 style={{ marginBottom: 6 }}>Laatste wedstrijden</h3>
                <MatchList matches={sport.recent} teamId={sport.fm_team_id} />
              </div>
              {sport.upcoming.length > 0 && (
                <div className="card">
                  <h3 style={{ marginBottom: 6 }}>Volgende wedstrijden</h3>
                  <MatchList matches={sport.upcoming} teamId={sport.fm_team_id} upcoming />
                </div>
              )}
            </div>
            {sport.table.length > 0 && (
              <div className="card">
                <h3 style={{ marginBottom: 10 }}>
                  <CompetitionLink leagueKey={sport.league_key} teamId={sport.fm_team_id}>
                    Stand {sport.league_label} →
                  </CompetitionLink>
                </h3>
                <LeagueTable sport={sport} />
              </div>
            )}
          </div>
          {sport.league_key && sport.team_stats.length > 0 && (
            <div className="card ts-card">
              <div className="ts-head">
                <h3>Teamstatistieken</h3>
                <span className="muted">
                  in{" "}
                  <CompetitionLink leagueKey={sport.league_key} teamId={sport.fm_team_id}>
                    {sport.league_label}
                  </CompetitionLink>{" "}
                  · plaats 1 = beste van de competitie
                </span>
              </div>
              <TeamStats stats={sport.team_stats} />
            </div>
          )}
          </>
        )
      ) : (
        <>
          <div className="section-actions">
            {squadSort.chips()}
            <ExportButton
              filename={`${club.name} - selectie`}
              rows={squad}
              columns={playerColumns<SquadRow>([
                { header: "Wedstrijden (seizoen)", value: (p) => p.season_matches ?? 0 },
                { header: "Minuten", value: (p) => p.season_minutes ?? 0 },
                { header: "Goals", value: (p) => p.season_goals ?? 0 },
                { header: "Assists", value: (p) => p.season_assists ?? 0 },
                { header: "Wedstrijden elders", value: (p) => p.season_other_matches ?? 0 },
              ])}
            />
          </div>
          <StickyTable>
            <table className="data compact">
              <thead>
                <tr>
                  <th></th>
                  {squadSort.header("Naam", "name")}
                  {squadSort.header("Lft.", "age", true, "Sorteer op leeftijd")}
                  {squadSort.multiHeader([
                    ["Positie", "position"],
                    ["Voet", "foot", "Sorteer op voorkeursvoet"],
                  ])}
                  {squadSort.header("Nationaliteit", "nationality")}
                  {squadSort.header("Contract", "contract", false, "Sorteer op contracteinde")}
                  {squadSort.header("Wed.", "matches", true, "Wedstrijden eerste elftal dit seizoen")}
                  {squadSort.header("Min.", "minutes", true, "Speelminuten eerste elftal dit seizoen")}
                  {squadSort.header("G", "goals", true, "Goals eerste elftal dit seizoen")}
                  {squadSort.header("A", "assists", true, "Assists eerste elftal dit seizoen")}
                  {squadSort.header("Waarde", "value", true, "Marktwaarde")}
                </tr>
              </thead>
              <tbody>
                {squad.map((p) => (
                  <Fragment key={p.player_id}>
                    <tr className={expanded.has(p.player_id) ? "is-expanded" : undefined}>
                      <td>
                        {p.image_url && (
                          <PlayerLink playerId={p.player_id}>
                            <img className="avatar" src={p.image_url} alt="" loading="lazy" />
                          </PlayerLink>
                        )}
                      </td>
                      <td>
                        <PlayerLink playerId={p.player_id}>{p.name}</PlayerLink>
                        <AvailabilityIcon availability={p.availability} />
                        <div className="club-label-row" style={{ display: "flex", marginTop: 3 }}>
                          <LoanNote loan={p} />
                          <PlayingAtNote row={p} />
                        </div>
                      </td>
                      <td className="num">{p.age}</td>
                      <td>
                        <PositionCell position={p.position} subPosition={p.sub_position} foot={p.foot} />
                      </td>
                      <td>
                        <NationalityLink country={p.country_of_citizenship} className="match-comp">
                          {p.country_of_citizenship_flag_url && (
                            <img className="crest" src={sharpImage(p.country_of_citizenship_flag_url) ?? ""} alt="" />
                          )}
                          {p.country_of_citizenship}
                        </NationalityLink>
                      </td>
                      <td className="muted" title={formatDate(p.contract_expiration_date ?? null)}>
                        {formatContract(p.contract_expiration_date)}
                      </td>
                      <td className="num">
                        <MatchesCell
                          matches={p.season_matches}
                          other={p.season_other_matches}
                          open={expanded.has(p.player_id)}
                          onToggle={() => toggleExpanded(p.player_id)}
                        />
                      </td>
                      <td className="num">{p.season_minutes || <span className="muted">0</span>}</td>
                      <td className="num">{p.season_goals || <span className="muted">0</span>}</td>
                      <td className="num">{p.season_assists || <span className="muted">0</span>}</td>
                      <td className="num badge-value">
                        <MarketValue player={p} stacked />
                      </td>
                    </tr>
                    {expanded.has(p.player_id) && <TeamBreakdownRow playerId={p.player_id} colSpan={11} />}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </StickyTable>

          {loaned_out.length > 0 && (
            <>
              <h2>Uitgeleend aan andere clubs</h2>
              {loanSort.chips()}
              <div className="table-wrap">
                <table className="data compact">
                  <thead>
                    <tr>
                      <th></th>
                      {loanSort.header("Naam", "name")}
                      {loanSort.header("Positie", "position")}
                      {loanSort.header("Speelt bij", "club")}
                      {loanSort.header("Huur tot", "loan_until")}
                      {loanSort.header("Marktwaarde", "value", true)}
                    </tr>
                  </thead>
                  <tbody>
                    {loaned_out.map((p) => (
                      <tr key={p.player_id}>
                        <td>
                          {p.image_url && (
                            <PlayerLink playerId={p.player_id}>
                              <img className="avatar" src={p.image_url} alt="" />
                            </PlayerLink>
                          )}
                        </td>
                        <td>
                          <PlayerLink playerId={p.player_id}>{p.name}</PlayerLink>
                        </td>
                        <td>
                          <PositionCell position={p.position} subPosition={p.sub_position} />
                        </td>
                        <td>
                          <ClubLabel name={p.current_club_name} crestUrl={p.current_club_crest_url} clubId={p.current_club_id} />
                        </td>
                        <td className="muted">{formatDate(p.loan_until ?? null)}</td>
                        <td className="num badge-value">
                        <MarketValue player={p} stacked />
                      </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
