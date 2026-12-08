import type { LoanInfo, PlayingClub } from "../api";
import { sharpImage } from "../format";
import { Crest, LoanNote } from "./ClubLabel";
import { ClubLink, CompetitionLink } from "./EntityLinks";

/* Clubcel in de spelerslijsten, altijd in dezelfde volgorde:
     1. de club van de speler (huurlabel zoals altijd)
     2. de competitie van die club: landvlag + naam + klasse ("· 2e")
     3. onderaan, als dat zo is: "Speelt bij" + de ploeg waar hij echt speelt
   Bij hover: volledige competitie, land, klasse en niveau (Opta). */

const TIER_SHORT: Record<string, string> = {
  "First Tier": "1e", "Second Tier": "2e", "Third Tier": "3e", "Fourth Tier": "4e",
  "Fifth Tier": "5e", "Sixth Tier": "6e", "Play-Offs": "play-offs",
};

export function tierShort(tier: string | null | undefined): string | null {
  if (!tier) return null;
  return TIER_SHORT[tier] ?? tier;
}

export interface CellCompetition {
  id?: string | null;
  name?: string | null;
  flagUrl?: string | null;
  country?: string | null;
  /** "1e", "2e", ... of de Engelse Transfermarkt-naam ("Second Tier") */
  tier?: string | null;
  levelRating?: number | null;
  levelRank?: number | null;
}

function competitionTitle(c: CellCompetition): string {
  const tier = tierShort(c.tier);
  return [
    c.name,
    [c.country, tier && (/^\d/.test(tier) ? `${tier} klasse` : tier)].filter(Boolean).join(" · "),
    c.levelRating != null &&
      `Niveau ${Math.round(c.levelRating)}/100 (Opta Power Rankings${c.levelRank ? `, #${c.levelRank} wereldwijd` : ""})`,
  ]
    .filter(Boolean)
    .join("\n");
}

export default function PlayerClubCell({
  name,
  crestUrl,
  clubId,
  loan,
  competition,
  playing,
}: {
  name: string | null | undefined;
  crestUrl?: string | null;
  clubId?: number | null;
  loan?: LoanInfo;
  competition?: CellCompetition | null;
  playing?: PlayingClub;
}) {
  if (!name) return <span className="muted">-</span>;
  const tier = tierShort(competition?.tier);
  const playingTier = tierShort(playing?.playing_competition_tier);
  return (
    <div className="player-club">
      <span className="club-label-row">
        <ClubLink clubId={clubId} crestUrl={crestUrl}>
          <span className="club-label">
            <Crest url={crestUrl} />
            {name}
          </span>
        </ClubLink>
        {loan && <LoanNote loan={loan} />}
      </span>

      {competition?.name && (
        <CompetitionLink competitionId={competition.id} className="player-club-comp" title={competitionTitle(competition)}>
          {competition.flagUrl && (
            <img className="comp-flag" src={sharpImage(competition.flagUrl) ?? competition.flagUrl} alt="" loading="lazy" />
          )}
          <span className="player-club-comp-name">{competition.name}</span>
          {tier && <span className="player-club-tier">· {tier}</span>}
        </CompetitionLink>
      )}

      {playing?.playing_club_name && (
        <span
          className="player-club-playing"
          title={[
            `Speelt bij ${playing.playing_club_name}`,
            playing.playing_competition_name &&
              `${playing.playing_competition_name}${playingTier ? ` (${playingTier} klasse)` : ""}${
                playing.playing_competition_country ? ` · ${playing.playing_competition_country}` : ""
              }`,
            "De laatste maanden de meeste speelminuten bij deze ploeg",
          ]
            .filter(Boolean)
            .join("\n")}
        >
          <span className="badge badge-playing badge-xs">Speelt bij</span>
          <ClubLink clubId={playing.playing_club_id} crestUrl={playing.playing_club_crest_url}>
            <Crest url={playing.playing_club_crest_url} small />
            {playing.playing_club_name}
          </ClubLink>
          {(playing.playing_competition_flag_url || playingTier) && (
            <span className="player-club-tier player-club-playing-comp">
              {playing.playing_competition_flag_url && (
                <img
                  className="comp-flag"
                  src={sharpImage(playing.playing_competition_flag_url) ?? playing.playing_competition_flag_url}
                  alt={playing.playing_competition_country ?? ""}
                  loading="lazy"
                />
              )}
              {playingTier && `${playing.playing_competition_flag_url ? "" : "· "}${playingTier}`}
            </span>
          )}
        </span>
      )}
    </div>
  );
}
