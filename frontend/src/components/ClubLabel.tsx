import type { SyntheticEvent } from "react";
import type { LoanInfo, PlayingClub } from "../api";
import { formatDate, sharpImage } from "../format";
import { ClubLink } from "./EntityLinks";

function hideBrokenImage(e: SyntheticEvent<HTMLImageElement>) {
  e.currentTarget.style.visibility = "hidden";
}

export function Crest({ url, small }: { url: string | null | undefined; small?: boolean }) {
  if (!url) return <span className={small ? "crest-sm" : "crest"} style={{ display: "inline-block" }} />;
  return (
    <img className={small ? "crest-sm" : "crest"} src={sharpImage(url) ?? url} alt="" loading="lazy" onError={hideBrokenImage} />
  );
}

// Compact huurlabel naast de clubnaam: "Huur" + logo van de moederclub; de
// details (van wie, sinds wanneer, tot wanneer) staan in de tooltip.
export function LoanNote({ loan }: { loan: LoanInfo }) {
  if (!loan.on_loan) return null;
  const details = [
    `Gehuurd${loan.parent_club_name ? ` van ${loan.parent_club_name}` : ""}`,
    loan.loan_since && `Sinds: ${formatDate(loan.loan_since)}`,
    loan.loan_until ? `Tot: ${formatDate(loan.loan_until)}` : "Einddatum huur onbekend",
    loan.parent_club_name && `Daarna terug naar ${loan.parent_club_name}`,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <span className="loan-inline" title={details} aria-label={details.replace(/\n/g, ", ")}>
      <span className="badge badge-loan badge-xs">Huur</span>
      {loan.parent_club_crest_url && (
        <ClubLink clubId={loan.parent_club_id} crestUrl={loan.parent_club_crest_url}>
          <Crest url={loan.parent_club_crest_url} small />
        </ClubLink>
      )}
    </span>
  );
}

// "speelt bij FC Liefering": ingeschreven bij de ene club, maar de minuten
// komen (de laatste maanden) bij een andere - B-ploeg, U21, satellietclub.
// Compact naast de clubnaam: "Speelt bij" + logo; ploeg en competitie in de tooltip.
export function PlayingAtNote({ row }: { row: PlayingClub }) {
  if (!row.playing_club_name) return null;
  const competition = row.playing_competition_name
    ? `${row.playing_competition_name}${row.playing_competition_tier ? ` (${row.playing_competition_tier} niveau)` : ""}${
        row.playing_competition_country ? ` - ${row.playing_competition_country}` : ""
      }`
    : null;
  const details = [
    `Speelt bij ${row.playing_club_name}`,
    competition && `Competitie: ${competition}`,
    "De laatste maanden de meeste speelminuten bij deze ploeg",
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <span className="loan-inline playing-at" title={details} aria-label={details.replace(/\n/g, ", ")}>
      <span className="badge badge-playing badge-xs">Speelt bij</span>
      {row.playing_club_crest_url && (
        <ClubLink clubId={row.playing_club_id} crestUrl={row.playing_club_crest_url}>
          <Crest url={row.playing_club_crest_url} small />
        </ClubLink>
      )}
    </span>
  );
}

export default function ClubLabel({
  name,
  crestUrl,
  clubId,
  loan,
  playing,
}: {
  name: string | null | undefined;
  crestUrl?: string | null;
  clubId?: number | null;
  loan?: LoanInfo;
  playing?: PlayingClub;
}) {
  if (!name) return <span className="muted">-</span>;
  const label = (
    <span className="club-label">
      <Crest url={crestUrl} />
      {name}
    </span>
  );
  return (
    <div>
      <span className="club-label-row">
        <ClubLink clubId={clubId} crestUrl={crestUrl}>
          {label}
        </ClubLink>
        {loan && <LoanNote loan={loan} />}
        {playing && <PlayingAtNote row={playing} />}
      </span>
    </div>
  );
}
