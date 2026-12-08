import { useEffect, useState } from "react";
import { getMatchPlayerStats, type MatchPlayerStats } from "../api";
import { statLabel } from "../statLabels";
import ShotMap from "./ShotMap";
import { LOCALE } from "../i18n";

/* Alle FotMob-cijfers van 1 speler in 1 wedstrijd (uitklapper in de vormcurve
   en in de opstellingen van een wedstrijd). */

const GROUP_NL: Record<string, string> = {
  "Top stats": "Topstatistieken",
  Attack: "Aanval",
  Passes: "Passes",
  Defense: "Verdedigen",
  Duels: "Duels",
  "Physical metrics": "Fysiek",
  Goalkeeping: "Keepen",
  Discipline: "Discipline",
};

// Bovenaan als tegel, niet nog eens in de lijst.
const HEADLINE: [string, string][] = [
  ["Minutes played", "Minuten"],
  ["FotMob rating", "Cijfer"],
  ["Goals", "Goals"],
  ["Assists", "Assists"],
  ["Expected goals (xG)", "xG"],
  ["Expected assists (xA)", "xA"],
];
const HEADLINE_NAMES = new Set(HEADLINE.map(([n]) => n));
const DISTANCE = new Set(["Distance covered", "Walking", "Jogging", "Running", "Sprinting"]);

const EVENT_NL: Record<string, string> = { Goal: "Goal", AttemptSaved: "Gered", Miss: "Naast", Post: "Paal" };
const SITUATION_NL: Record<string, string> = {
  RegularPlay: "open spel", FastBreak: "counter", SetPiece: "standaardsituatie", FromCorner: "na hoekschop",
  FreeKick: "vrije trap", Penalty: "strafschop", ThrowInSetPiece: "na inworp",
};
const SHOT_TYPE_NL: Record<string, string> = {
  RightFoot: "rechtervoet", LeftFoot: "linkervoet", Header: "kopbal", OtherBodyParts: "ander lichaamsdeel",
};

function num(v: number): string {
  return v.toLocaleString(LOCALE, { maximumFractionDigits: 2 });
}

function formatStat(name: string, value: number | null, total: number | null): string {
  if (value == null) return "-";
  if (DISTANCE.has(name)) {
    // Lopen/sprinten: total = afgelegde afstand, geen "geslaagd/pogingen"
    return value >= 1000 ? `${num(Math.round(value / 100) / 10)} km` : `${Math.round(value)} m`;
  }
  if (name === "Top speed") return `${num(Math.round(value * 10) / 10)} km/u`;
  if (total != null && total > 0) return `${num(value)}/${num(total)} (${Math.round((value / total) * 100)}%)`;
  return num(value);
}

function ratingClass(r: number): string {
  return r >= 9 ? "r-top" : r >= 7 ? "r-good" : r >= 6 ? "r-mid" : "r-low";
}

export default function PlayerMatchPanel({
  leagueKey,
  matchId,
  playerId,
}: {
  leagueKey: string;
  matchId: number;
  playerId: number;
}) {
  const [data, setData] = useState<MatchPlayerStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    getMatchPlayerStats(leagueKey, matchId, playerId)
      .then(setData)
      .catch((e) => setError(String(e)));
  }, [leagueKey, matchId, playerId]);

  if (error) return <div className="pm-panel error">{error}</div>;
  if (!data) return <div className="pm-panel muted">Cijfers laden...</div>;
  if (!data.matched || !data.has_stats) {
    return <div className="pm-panel muted">Geen FotMob-cijfers voor deze speler in deze wedstrijd.</div>;
  }
  const all = new Map(data.groups.flatMap((g) => g.stats.map((s) => [s.name, s] as const)));
  return (
    <div className="pm-panel">
      <div className="pm-tiles">
        {HEADLINE.map(([name, label]) => {
          const s = all.get(name);
          if (!s || s.value == null) return null;
          return (
            <div key={name} className="pm-tile">
              <span>{label}</span>
              {name === "FotMob rating" ? (
                <strong className={`pm-rating ${ratingClass(s.value)}`}>{s.value.toFixed(1)}</strong>
              ) : (
                <strong>{formatStat(name, s.value, s.total)}</strong>
              )}
            </div>
          );
        })}
      </div>
      <div className="pm-groups">
        {data.groups.map((g) => {
          const stats = g.stats.filter((s) => !HEADLINE_NAMES.has(s.name));
          if (!stats.length) return null;
          return (
            <section key={g.group} className="pm-group">
              <h5>{GROUP_NL[g.group] ?? g.group}</h5>
              <dl>
                {stats.map((s) => (
                  <div key={s.name}>
                    <dt>{statLabel(s.name)}</dt>
                    <dd>{formatStat(s.name, s.value, s.total)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          );
        })}
        {data.shots.some((s) => s.x != null && s.y != null) && (
          <section className="pm-group pm-shotmap">
            <ShotMap
              title="Schotenkaart in deze wedstrijd"
              shots={data.shots.filter((s) => s.x != null && s.y != null)}
              subtitle={`${data.shots.length} ${data.shots.length === 1 ? "schot" : "schoten"} in deze wedstrijd`}
            />
          </section>
        )}
        {data.shots.length > 0 && (
          <section className="pm-group">
            <h5>Schoten</h5>
            <ul className="pm-shots">
              {data.shots.map((sh, i) => (
                <li key={i}>
                  <span className={sh.event_type === "Goal" ? "pm-shot goal" : "pm-shot"}>
                    {sh.event_type === "Goal" && sh.is_own_goal ? "Eigen goal" : EVENT_NL[sh.event_type] ?? sh.event_type}
                  </span>
                  <span>
                    {sh.minute}' · xG {(sh.expected_goals ?? 0).toFixed(2)}
                    {sh.situation ? ` · ${SITUATION_NL[sh.situation] ?? sh.situation}` : ""}
                    {sh.shot_type ? ` · ${SHOT_TYPE_NL[sh.shot_type] ?? sh.shot_type}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
