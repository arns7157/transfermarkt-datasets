import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { FotmobMatchDetail, MatchScorer } from "../api";
import { ClubLink, CompetitionLink, PlayerLink } from "./EntityLinks";
import TeamShotMap from "./TeamShotMap";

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

export default function MatchDetailView({ detail }: { detail: FotmobMatchDetail }) {
  const { home, away, score_str, status_reason, top_stats, momentum, lineup, shots, info } = detail;
  const date = info?.date ? new Date(info.date) : null;
  // Nog niet gespeeld (of geen details bij FotMob): enkel het scorebord.
  const hasDetail =
    top_stats.length > 0 || momentum.length > 0 || shots.length > 0 ||
    lineup.home.starters.length > 0 || lineup.away.starters.length > 0;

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
                {date.toLocaleDateString("nl-BE", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}{" "}
                {date.toLocaleTimeString("nl-BE", { hour: "2-digit", minute: "2-digit" })}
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
            {info.attendance ? <span>{Number(info.attendance).toLocaleString("nl-BE")} toeschouwers</span> : null}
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
      <div className="match-detail-top">
        <div className="card">
          <h3 className="match-card-title">Statistieken</h3>
          {top_stats.length === 0 ? (
            <div className="muted">Geen wedstrijdstatistieken beschikbaar.</div>
          ) : (
            top_stats.map((s, i) => <StatBar key={`${s.title}-${i}`} stat={s} homeColor={home.color} awayColor={away.color} />)
          )}
        </div>
        <div className="card">
          <h3 className="match-card-title">Shotmap</h3>
          <TeamShotMap
            groups={[
              { shots: shots.filter((s) => s.team_id === home.id), color: home.color, label: home.name },
              { shots: shots.filter((s) => s.team_id === away.id), color: away.color, label: away.name },
            ]}
          />
        </div>
      </div>

      <div>
        <div className="card">
          <h3 className="match-card-title">Momentum</h3>
          {momentum.length === 0 ? (
            <div className="muted">Geen momentum-data beschikbaar.</div>
          ) : (
            <>
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={momentum} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                  <XAxis dataKey="minute" tick={{ fill: "var(--text-faint)", fontSize: 10 }} tickLine={false} axisLine={{ stroke: "var(--border)" }} />
                  <YAxis hide />
                  <Tooltip
                    contentStyle={{ background: "var(--surface-raised)", border: "1px solid var(--border)", borderRadius: 8, fontSize: "0.8rem" }}
                    labelFormatter={(m) => `Minuut ${m}`}
                  />
                  <Bar dataKey="value" isAnimationActive={false}>
                    {momentum.map((m, i) => (
                      <Cell key={i} fill={m.value >= 0 ? home.color : away.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
              <p className="muted" style={{ textAlign: "center", fontSize: "0.76rem", margin: "6px 0 0" }}>
                Boven = {home.name} · onder = {away.name}
              </p>
            </>
          )}
        </div>
      </div>

      <div className="card">
        <h3 className="match-card-title">Opstellingen</h3>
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
                  <tbody>
                    {team.starters.map((p, j) => (
                      <tr key={`${p.name}-${j}`}>
                        <td className="num muted" style={{ width: 30 }}>
                          {p.shirt_number}
                        </td>
                        <td>
                          <PlayerLink playerId={p.player_id}>{p.name}</PlayerLink>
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
                      </tr>
                    ))}
                  </tbody>
                </table>
                {team.subs.length > 0 && (
                  <p className="muted" style={{ fontSize: "0.78rem", margin: "8px 0 0" }}>
                    Bank:{" "}
                    {team.subs.map((p, j) => (
                      <span key={`${p.name}-${j}`}>
                        {j > 0 && ", "}
                        <PlayerLink playerId={p.player_id}>{p.name}</PlayerLink>
                      </span>
                    ))}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>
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

function StatBar({
  stat,
  homeColor,
  awayColor,
}: {
  stat: { title: string; home: number | string; away: number | string };
  homeColor: string;
  awayColor: string;
}) {
  const home = Number(stat.home);
  const away = Number(stat.away);
  const total = Math.abs(home) + Math.abs(away) || 1;
  const homePct = (Math.abs(home) / total) * 100;
  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.84rem", marginBottom: 4 }}>
        <span style={{ fontWeight: 700 }}>{stat.home}</span>
        <span className="muted">{stat.title}</span>
        <span style={{ fontWeight: 700 }}>{stat.away}</span>
      </div>
      <div style={{ display: "flex", height: 6, borderRadius: 3, overflow: "hidden", background: "var(--border)", gap: 2 }}>
        <div style={{ width: `${homePct}%`, background: homeColor, borderRadius: 3 }} />
        <div style={{ width: `${100 - homePct}%`, background: awayColor, borderRadius: 3 }} />
      </div>
    </div>
  );
}
