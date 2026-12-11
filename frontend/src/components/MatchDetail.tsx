import { ChevronDown } from "lucide-react";
import { Fragment, useState } from "react";
import PlayerMatchPanel from "./PlayerMatchPanel";
import type { FotmobLineupPlayer, FotmobMatchDetail, FotmobMatchTopStat, MatchScorer } from "../api";
import { ClubLink, CompetitionLink, PlayerLink } from "./EntityLinks";
import LineupPitch, { EventIcons, PlayerPhoto } from "./LineupPitch";
import MatchTimeline from "./MatchTimeline";
import MomentumChart from "./MomentumChart";
import TeamShotMap from "./TeamShotMap";
import { usePageState } from "../pageMemory";
import { LOCALE } from "../i18n";

// Wedstrijddetail (FotMob) in kaarten: scorebord, statistieken, shotmap,
// momentum en opstellingen.
function Scorers({ scorers, align }: { scorers: MatchScorer[]; align: "left" | "right" }) {
  if (!scorers.length) return null;
  return (
    <div className={`match-scorers ${align}`}>
      {scorers.map((g, i) => (
        <div key={i}>
          <span>
            ⚽ <PlayerLink playerId={g.player_id}>{g.name}</PlayerLink>
          </span>
          <span className="muted">
            {" "}
            {g.minute}'{g.penalty ? " (pen.)" : ""}
            {g.own_goal ? " (e.d.)" : ""}
          </span>
        </div>
      ))}
    </div>
  );
}

function TeamName({ team }: { team: FotmobMatchDetail["home"] }) {
  return (
    <ClubLink clubId={team.club_id} teamId={team.id}>
      {team.name}
    </ClubLink>
  );
}

function TeamLogo({ team }: { team: FotmobMatchDetail["home"] }) {
  if (!team.image_url) return null;
  return (
    <ClubLink clubId={team.club_id} teamId={team.id}>
      <img src={team.image_url} alt="" />
    </ClubLink>
  );
}

export default function MatchDetailView({ detail, matchId }: { detail: FotmobMatchDetail; matchId?: number }) {
  const [openPlayer, setOpenPlayer] = useState<string | null>(null);
  const [openBench, setOpenBench] = useState<Record<number, boolean>>({});
  const { home, away, score_str, status_reason, top_stats, momentum, lineup, shots, info } = detail;

  // 1 rij in de opstellingslijst (basis of bank); klik klapt de spelerscijfers open.
  const renderRow = (p: FotmobLineupPlayer, key: string, color: string) => {
    const canOpen = p.player_id != null && matchId != null && !!info?.league_key;
    const open = openPlayer === key;
    const benchUnused = p.x === undefined && p.sub_in == null;
    return (
      <Fragment key={key}>
        <tr
          className={[canOpen ? (open ? "pm-row open" : "pm-row") : "", benchUnused ? "lineup-unused" : ""].join(" ").trim() || undefined}
          onClick={
            canOpen
              ? (e) => {
                  if ((e.target as HTMLElement).closest("a")) return;
                  setOpenPlayer(open ? null : key);
                }
              : undefined
          }
        >
          <td style={{ width: 48 }}>
            <PlayerPhoto p={p} color={color} size={38} />
          </td>
          <td>
            <div className="lineup-player">
              <PlayerLink playerId={p.player_id}>{p.name}</PlayerLink>
              {p.potm && (
                <span className="lp-potm-tag" title="Speler van de wedstrijd">
                  ★
                </span>
              )}
              <EventIcons p={p} />
            </div>
            {(p.role || p.age != null) && (
              <div className="lineup-sub muted">
                {[p.role, p.age != null ? `${p.age} jaar` : null, p.country].filter(Boolean).join(" · ")}
              </div>
            )}
          </td>
          <td className="num">
            {p.rating != null ? (
              <span className="rating-badge" style={{ background: ratingColor(Number(p.rating)) }}>
                {Number(p.rating).toFixed(1)}
              </span>
            ) : (
              <span className="muted">-</span>
            )}
          </td>
          <td style={{ width: 28 }}>
            {canOpen && (
              <button type="button" className={open ? "pm-toggle open" : "pm-toggle"} title="Al zijn cijfers uit deze wedstrijd">
                <ChevronDown size={15} style={{ transform: open ? "rotate(180deg)" : undefined }} />
              </button>
            )}
          </td>
        </tr>
        {open && canOpen && (
          <tr className="pm-detail-row">
            <td colSpan={4}>
              <PlayerMatchPanel leagueKey={info!.league_key} matchId={matchId!} playerId={p.player_id!} />
            </td>
          </tr>
        )}
      </Fragment>
    );
  };
  const date = info?.date ? new Date(info.date) : null;
  // Nog niet gespeeld (of geen details bij FotMob): enkel het scorebord.
  const hasDetail =
    top_stats.length > 0 || momentum.length > 0 || shots.length > 0 ||
    lineup.home.starters.length > 0 || lineup.away.starters.length > 0;
  // Tabbladen; een tab zonder gegevens (bv. bekermatch zonder statistieken) verschijnt niet.
  const tabs = (
    [
      { key: "stats", label: "Statistieken", show: top_stats.length > 0 },
      { key: "timeline", label: "Tijdlijn", show: (detail.timeline ?? []).length > 0 },
      { key: "shots", label: "Shotmap", show: shots.length > 0 },
      { key: "momentum", label: "Momentum", show: momentum.length > 0 },
      { key: "lineups", label: "Opstellingen", show: lineup.home.starters.length > 0 || lineup.away.starters.length > 0 },
    ] as const
  ).filter((t) => t.show);
  const [tab, setTab] = usePageState<string>("match-detail-tab", "stats");
  const activeTab = tabs.some((t) => t.key === tab) ? tab : tabs[0]?.key;

  return (
    <div className="match-detail">
      <div className="card match-scoreboard-card">
        {info && (
          <div className="match-meta-top">
            <CompetitionLink leagueKey={info.league_key} teamId={home.id} className="match-meta-competition">
              {info.competition_logo_url && <img src={info.competition_logo_url} alt="" />}
              <strong>{info.competition}</strong>
            </CompetitionLink>
            {info.round && <span className="muted">· speeldag {info.round}</span>}
            {date && (
              <span className="muted">
                ·{" "}
                {date.toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}{" "}
                {date.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })}
              </span>
            )}
          </div>
        )}
        <div className="match-scoreboard">
          <div className="team home">
            <div className="team-line">
              <span>
                <TeamName team={home} />
              </span>
              <TeamLogo team={home} />
            </div>
            <Scorers scorers={info?.home_scorers ?? []} align="right" />
          </div>
          <div className="score">
            <div>{score_str}</div>
            <span className="muted">{status_reason}</span>
          </div>
          <div className="team away">
            <div className="team-line">
              <TeamLogo team={away} />
              <span>
                <TeamName team={away} />
              </span>
            </div>
            <Scorers scorers={info?.away_scorers ?? []} align="left" />
          </div>
        </div>
        {info && (info.stadium || info.referee || info.attendance) && (
          <div className="match-meta-bottom muted">
            {info.stadium && (
              <span>
                🏟 {info.stadium}
                {info.city ? `, ${info.city}` : ""}
              </span>
            )}
            {info.referee && <span>Scheidsrechter: {info.referee}</span>}
            {info.attendance ? <span>{Number(info.attendance).toLocaleString(LOCALE)} toeschouwers</span> : null}
          </div>
        )}
      </div>

      {!hasDetail && (
        <div className="empty-state">
          Geen wedstrijddetails beschikbaar (nog niet gespeeld, of FotMob heeft er geen).
        </div>
      )}
      {hasDetail && (
      <>
      <div className="tab-bar match-tabs">
        {tabs.map((t) => (
          <button key={t.key} className={activeTab === t.key ? "active" : ""} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === "stats" && (
        <div className="card match-stats-card">
          {top_stats.length === 0 ? (
            <div className="muted">Geen wedstrijdstatistieken beschikbaar.</div>
          ) : (
            <>
              <div className="mstat-teams">
                <span className="mstat-team home">
                  <TeamLogo team={home} />
                  <strong style={{ color: home.color }}>{home.name}</strong>
                </span>
                <span className="mstat-team away">
                  <strong style={{ color: away.color }}>{away.name}</strong>
                  <TeamLogo team={away} />
                </span>
              </div>
              {groupStats(top_stats).map(([group, stats]) => (
                <section key={group} className="mstat-group">
                  {group && <h4>{GROUP_NL[group] ?? group}</h4>}
                  {stats.map((s, i) => (
                    <MatchStatRow key={`${s.title}-${i}`} stat={s} homeColor={home.color} awayColor={away.color} />
                  ))}
                </section>
              ))}
            </>
          )}
        </div>
      )}

      {activeTab === "timeline" && (
        <div className="card">
          <div className="mstat-teams">
            <span className="mstat-team home">
              <TeamLogo team={home} />
              <strong style={{ color: home.color }}>{home.name}</strong>
            </span>
            <span className="mstat-team away">
              <strong style={{ color: away.color }}>{away.name}</strong>
              <TeamLogo team={away} />
            </span>
          </div>
          <MatchTimeline events={detail.timeline ?? []} />
        </div>
      )}

      {activeTab === "shots" && (
        <div className="card match-shotmap-card">
          <TeamShotMap
            groups={[
              { shots: shots.filter((s) => s.team_id === home.id), color: home.color, label: home.name },
              { shots: shots.filter((s) => s.team_id === away.id), color: away.color, label: away.name },
            ]}
          />
        </div>
      )}

      {activeTab === "momentum" && (
        <div className="card">
          {momentum.length === 0 ? (
            <div className="muted">Geen momentum-data beschikbaar.</div>
          ) : (
            <>
              <MomentumChart
                momentum={momentum}
                events={detail.timeline ?? []}
                homeName={home.name}
                awayName={away.name}
                homeColor={home.color}
                awayColor={away.color}
              />
            </>
          )}
        </div>
      )}

      {activeTab === "lineups" && (
        <div className="card">
        <div className="match-lineups">
          {[lineup.home, lineup.away].map((team, i) => {
            const meta = i === 0 ? home : away;
            return (
              <div key={i}>
                <div className="lineup-head">
                  <TeamLogo team={meta} />
                  <strong>
                    <TeamName team={meta} />
                  </strong>
                  <span className="muted">{team.formation}</span>
                </div>
                <table className="data compact lineup-table">
                  <tbody>{team.starters.map((p, j) => renderRow(p, `${i}-s-${j}`, meta.color))}</tbody>
                </table>
                {team.subs.length > 0 && (() => {
                  const played = team.subs.filter((p) => p.sub_in != null).sort((a, b) => (a.sub_in ?? 0) - (b.sub_in ?? 0));
                  const unused = team.subs.filter((p) => p.sub_in == null);
                  const benchOpen = openBench[i];
                  return (
                    <div className={benchOpen ? "lineup-bench open" : "lineup-bench"}>
                      <button
                        type="button"
                        className="lineup-bench-toggle"
                        onClick={() => setOpenBench((b) => ({ ...b, [i]: !b[i] }))}
                        aria-expanded={benchOpen}
                      >
                        <ChevronDown size={16} style={{ transform: benchOpen ? "rotate(180deg)" : undefined }} />
                        <strong>Bank</strong>
                        <span className="muted">
                          {`${team.subs.length} spelers · ${played.length} ingevallen`}
                        </span>
                      </button>
                      {benchOpen && (
                        <table className="data compact lineup-table bench">
                          <tbody>
                            {played.map((p, j) => renderRow(p, `${i}-b-${j}`, meta.color))}
                            {unused.length > 0 && played.length > 0 && (
                              <tr className="lineup-bench-sep">
                                <td colSpan={4}>Niet ingevallen</td>
                              </tr>
                            )}
                            {unused.map((p, j) => renderRow(p, `${i}-u-${j}`, meta.color))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </div>
          <LineupPitch home={lineup.home} away={lineup.away} homeColor={home.color} awayColor={away.color} />
        </div>
      )}
      </>
      )}
    </div>
  );
}

// Zelfde kleurschaal als FotMob: blauw 9+, groen 7+, oranje 6+, rood daaronder.
function ratingColor(rating: number): string {
  if (rating >= 9) return "#2563eb";
  if (rating >= 7) return "#16a34a";
  if (rating >= 6) return "#f59e0b";
  return "#dc2626";
}

// Wedstrijdstatistieken per rubriek, in de volgorde van FotMob. Rijen zonder
// cijfers (FotMob herhaalt de rubrieknaam soms als lege rij) vallen weg.
function groupStats(stats: FotmobMatchTopStat[]): [string, FotmobMatchTopStat[]][] {
  const out = new Map<string, FotmobMatchTopStat[]>();
  for (const s of stats) {
    const empty = (v: unknown) => v == null || v === "";
    if (empty(s.home) && empty(s.away)) continue;
    const key = s.group ?? "";
    out.set(key, [...(out.get(key) ?? []), s]);
  }
  return [...out.entries()];
}

const GROUP_NL: Record<string, string> = {
  "Top stats": "Topstatistieken",
  Shots: "Schoten",
  "Expected goals (xG)": "Verwachte goals (xG)",
  "Physical performance": "Fysiek",
  Passes: "Passes",
  Defence: "Verdedigen",
  Defense: "Verdedigen",
  Duels: "Duels",
  Discipline: "Discipline",
};

const STAT_NL: Record<string, string> = {
  "Ball possession": "Balbezit (%)",
  "Expected goals (xG)": "Verwachte goals (xG)",
  "Total shots": "Totaal schoten",
  "Shots on target": "Schoten op doel",
  "Shots off target": "Schoten naast",
  "Blocked shots": "Geblokte schoten",
  "Hit woodwork": "Paal/lat",
  "Shots inside box": "Schoten in de zestien",
  "Shots outside box": "Schoten buiten de zestien",
  "Big chances": "Grote kansen",
  "Big chances missed": "Grote kansen gemist",
  "Accurate passes": "Geslaagde passes",
  Passes: "Passes",
  "Own half": "Eigen helft",
  "Opposition half": "Helft tegenstander",
  "Accurate long balls": "Geslaagde lange ballen",
  "Accurate crosses": "Geslaagde voorzetten",
  Throws: "Inworpen",
  "Touches in opposition box": "Balcontacten in de zestien",
  Offsides: "Buitenspel",
  Corners: "Hoekschoppen",
  "Yellow cards": "Gele kaarten",
  "Red cards": "Rode kaarten",
  "Fouls committed": "Overtredingen",
  Tackles: "Tackles",
  Interceptions: "Onderscheppingen",
  Blocks: "Blocks",
  Clearances: "Weggewerkte ballen",
  "Keeper saves": "Reddingen keeper",
  "Duels won": "Duels gewonnen",
  "Ground duels won": "Grondduels gewonnen",
  "Aerial duels won": "Luchtduels gewonnen",
  "Successful dribbles": "Geslaagde dribbels",
  "xG open play": "xG open spel",
  "xG set play": "xG standaardsituaties",
  "xG non-penalty": "xG zonder penalty's",
  "xG on target (xGOT)": "xG op doel (xGOT)",
  "Distance covered": "Afgelegde afstand (m)",
  "Running distance": "Gelopen afstand (m)",
  "Sprinting distance": "Sprintafstand (m)",
  "Number of sprints": "Aantal sprints",
  "Top speed": "Topsnelheid (km/u)",
};

// Minder is beter: het laagste cijfer krijgt het gekleurde label.
const LOWER_IS_BETTER = new Set(["Yellow cards", "Red cards", "Fouls committed", "Offsides", "Big chances missed"]);

/** 1 statistiek over de volle breedte: cijfer thuis | balk thuis (groeit naar
 * links) | naam | balk uit | cijfer uit. Het betere cijfer in de ploegkleur. */
function MatchStatRow({
  stat,
  homeColor,
  awayColor,
}: {
  stat: FotmobMatchTopStat;
  homeColor: string;
  awayColor: string;
}) {
  const home = parseFloat(String(stat.home)) || 0;
  const away = parseFloat(String(stat.away)) || 0;
  const total = Math.abs(home) + Math.abs(away);
  const homePct = total ? (Math.abs(home) / total) * 100 : 0;
  const awayPct = total ? (Math.abs(away) / total) * 100 : 0;
  const lower = LOWER_IS_BETTER.has(stat.title);
  const homeBetter = home !== away && (lower ? home < away : home > away);
  const awayBetter = home !== away && !homeBetter;
  const label = STAT_NL[stat.title] ?? stat.title;
  return (
    <div className="mstat-row">
      <span
        className={homeBetter ? "mstat-val lead" : "mstat-val"}
        style={homeBetter ? { background: homeColor } : undefined}
      >
        {stat.home}
      </span>
      <span className="mstat-bar home">
        <i style={{ width: `${homePct}%`, background: homeColor, opacity: homeBetter ? 1 : 0.45 }} />
      </span>
      <span className="mstat-label">{label}</span>
      <span className="mstat-bar away">
        <i style={{ width: `${awayPct}%`, background: awayColor, opacity: awayBetter ? 1 : 0.45 }} />
      </span>
      <span
        className={awayBetter ? "mstat-val away lead" : "mstat-val away"}
        style={awayBetter ? { background: awayColor } : undefined}
      >
        {stat.away}
      </span>
    </div>
  );
}
