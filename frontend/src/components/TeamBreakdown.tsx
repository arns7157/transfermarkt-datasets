import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useState } from "react";
import { getPlayerTeams, type TeamRow } from "../api";
import { formatDate } from "../format";
import { Crest } from "./ClubLabel";
import CompetitionLabel from "./CompetitionLabel";
import { ClubLink } from "./EntityLinks";

const KIND_LABEL: Record<TeamRow["kind"], string> = {
  first: "Eerste elftal",
  senior: "B-ploeg / andere club",
  youth: "Jeugd",
  national: "Nationale ploeg",
};

// Knop onder het aantal wedstrijden: "+7" = wedstrijden buiten het eerste
// elftal; klikken klapt de rij open met alle ploegen en competities.
export function ExpandMatchesButton({
  other,
  open,
  onToggle,
}: {
  other: number;
  open: boolean;
  onToggle: () => void;
}) {
  const Icon = open ? ChevronUp : ChevronDown;
  return (
    <button
      type="button"
      className={`expand-matches${open ? " open" : ""}`}
      onClick={onToggle}
      aria-expanded={open}
      title={
        open
          ? "Verberg de wedstrijden per ploeg"
          : `+${other} wedstrijd${other > 1 ? "en" : ""} buiten het eerste elftal (B-ploeg, jeugd, interlands) - klik voor alle ploegen en competities`
      }
    >
      {other > 0 ? `+${other}` : ""}
      <Icon size={12} strokeWidth={2.5} />
    </button>
  );
}

// Uitgeklapte rij: alle ploegen en competities van de speler in de periode.
export function TeamBreakdownRow({ playerId, days, colSpan }: { playerId: number; days?: number; colSpan: number }) {
  const [data, setData] = useState<{ since: string; teams: TeamRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getPlayerTeams(playerId, days).then(setData).catch((e) => setError(String(e)));
  }, [playerId, days]);

  return (
    <tr className="team-breakdown-row">
      <td colSpan={colSpan}>
        {error ? (
          <span className="error">{error}</span>
        ) : !data ? (
          <span className="muted">Laden...</span>
        ) : data.teams.length === 0 ? (
          <span className="muted">Geen wedstrijden met speeltijd sinds {formatDate(data.since)}.</span>
        ) : (
          <>
            <div className="team-breakdown-title muted">
              Alle wedstrijden met speeltijd sinds {formatDate(data.since)}, per ploeg en competitie
            </div>
            <table className="team-breakdown">
              <thead>
                <tr>
                  <th>Ploeg</th>
                  <th>Competitie</th>
                  <th className="num">Wed.</th>
                  <th className="num">Min.</th>
                  <th className="num">Goals</th>
                  <th className="num">Assists</th>
                  <th className="num">Kaarten</th>
                </tr>
              </thead>
              <tbody>
                {data.teams.map((t, i) => (
                  <tr key={`${t.club_id}-${t.competition_name}-${i}`} className={`kind-${t.kind}`}>
                    <td>
                      <span className="team-breakdown-club">
                        <ClubLink clubId={t.club_id} crestUrl={t.club_crest_url}>
                          <Crest url={t.club_crest_url} small />
                          <span>{t.club_name}</span>
                        </ClubLink>
                        <span className={`team-kind team-kind-${t.kind}`}>{KIND_LABEL[t.kind]}</span>
                      </span>
                    </td>
                    <td>
                      <CompetitionLabel
                        name={t.competition_name}
                        logoUrl={t.competition_logo_url}
                        flagUrl={t.competition_flag_url}
                        suffix={t.competition_tier && <span className="muted"> · {t.competition_tier}</span>}
                        link={{ competitionId: t.competition_id }}
                      />
                    </td>
                    <td className="num">{t.matches}</td>
                    <td className="num">{t.minutes}</td>
                    <td className="num">{t.goals || <span className="muted">0</span>}</td>
                    <td className="num">{t.assists || <span className="muted">0</span>}</td>
                    <td className="num">
                      {t.yellow_cards > 0 && <span className="card-icon yellow" title={`${t.yellow_cards} geel`} />}
                      {t.yellow_cards > 1 && <span className="muted">{t.yellow_cards}</span>}
                      {t.red_cards > 0 && <span className="card-icon red" title={`${t.red_cards} rood`} />}
                      {!t.yellow_cards && !t.red_cards && <span className="muted">-</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </td>
    </tr>
  );
}
