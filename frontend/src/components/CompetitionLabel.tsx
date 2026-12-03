import type { ReactNode } from "react";
import { sharpImage } from "../format";
import { CompetitionLink, type CompetitionTarget } from "./EntityLinks";

// Competitie met landvlag + competitielogo + naam, overal hetzelfde getoond.
export default function CompetitionLabel({
  name,
  logoUrl,
  flagUrl,
  country,
  suffix,
  link,
}: {
  name: string | null | undefined;
  logoUrl?: string | null;
  flagUrl?: string | null;
  country?: string | null;
  suffix?: ReactNode;
  /** Maakt het label klikbaar (niet gebruiken als het al in een link staat). */
  link?: CompetitionTarget;
}) {
  if (!name) return <span className="muted">-</span>;
  const label = (
    <span className="competition-label" title={country ? `${name} (${country})` : name}>
      <span className="competition-label-icons">
        {flagUrl && <img className="comp-flag" src={sharpImage(flagUrl) ?? flagUrl} alt={country ?? ""} loading="lazy" />}
        {logoUrl && <img className="comp-logo" src={logoUrl} alt="" loading="lazy" />}
      </span>
      <span>
        {name}
        {suffix}
      </span>
    </span>
  );
  return link ? <CompetitionLink {...link}>{label}</CompetitionLink> : label;
}
