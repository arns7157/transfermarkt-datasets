import { Trophy, Gauge } from "lucide-react";
import type { FotmobHistory } from "../api";
import { ClubLink } from "./EntityLinks";

// Prijzen en vergelijking met de positie volgens de FotMob-spelerspagina
// (enkel voor spelers waarvan die pagina opgehaald is).
export default function FotmobExtras({ history }: { history: FotmobHistory }) {
  const trophies = history.trophies ?? [];
  const traits = history.traits;
  if (trophies.length === 0 && !traits) return null;
  // Per club: de club 1 keer, daaronder elke competitie.
  const groups: { team: string | null; club_id: number | null; logo_url: string | null; items: typeof trophies }[] = [];
  for (const t of trophies) {
    const g = groups.find((x) => x.team === t.team);
    if (g) g.items.push(t);
    else groups.push({ team: t.team, club_id: t.club_id, logo_url: t.logo_url, items: [t] });
  }
  return (
    <div className="fotmob-extras">
      {trophies.length > 0 && (
        <div className="card">
          <h3 className="card-title">
            <Trophy size={17} />
            Prijzen <span className="source-badge fm">FotMob</span>
          </h3>
          <ul className="trophy-list">
            {groups.map((g) => (
              <li key={g.team ?? ""}>
                <ClubLink clubId={g.club_id} className="trophy-team">
                  {g.logo_url && <img className="crest" src={g.logo_url} alt="" loading="lazy" />}
                  {g.team}
                </ClubLink>
                {g.items.map((t, i) => (
                  <div key={i} className="trophy-row">
                    <span>{t.competition}</span>
                    <span>
                      {t.won.length > 0 && (
                        <span title={`Gewonnen: ${t.won.join(", ")}`}>
                          <strong>{t.won.length}x</strong> <span className="muted">{t.won.join(", ")}</span>
                        </span>
                      )}
                      {t.runner_up.length > 0 && (
                        <span className="muted" title="Tweede">
                          {t.won.length > 0 ? " · " : ""}
                          {t.runner_up.length}x tweede ({t.runner_up.join(", ")})
                        </span>
                      )}
                    </span>
                  </div>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}
      {traits && (
        <div className="card">
          <h3 className="card-title">
            <Gauge size={17} />
            Tegenover andere {traits.group} <span className="source-badge fm">FotMob</span>
          </h3>
          <p className="muted card-sub">Percentiel volgens FotMob: hoger = beter dan meer {traits.group}</p>
          <ul className="trait-list">
            {traits.items.map((t) => (
              <li key={t.key}>
                <span>{t.title}</span>
                <div className="position-bar">
                  <div style={{ width: `${Math.round(t.value * 100)}%` }} />
                </div>
                <strong>{Math.round(t.value * 100)}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
