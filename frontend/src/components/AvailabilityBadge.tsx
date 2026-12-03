import { Ban, Cross } from "lucide-react";
import type { Availability } from "../api";
import { formatDate } from "../format";

// Veelvoorkomende Transfermarkt-blessures in het Nederlands; de rest blijft Engels.
const INJURY_NL: Record<string, string> = {
  "unknown injury": "Onbekende blessure",
  "Hamstring injury": "Hamstringblessure",
  "Muscle injury": "Spierblessure",
  Ill: "Ziek",
  "Knee injury": "Knieblessure",
  "muscular problems": "Spierproblemen",
  "Ankle injury": "Enkelblessure",
  Knock: "Tik",
  Fitness: "Conditie",
  "Cruciate ligament tear": "Gescheurde kruisband",
  "Shoulder injury": "Schouderblessure",
  "Thigh problems": "Dijbeenproblemen",
  "Calf injury": "Kuitblessure",
  "Knee problems": "Knieproblemen",
  "Groin injury": "Liesblessure",
  "Foot injury": "Voetblessure",
  "Back injury": "Rugblessure",
  "Adductor injury": "Adductorenblessure",
  "Broken collarbone": "Gebroken sleutelbeen",
  "Achilles tendon rupture": "Gescheurde achillespees",
  "Torn muscle fibre": "Spiervezelscheur",
  Concussion: "Hersenschudding",
  Rest: "Rust",
};

export function injuryLabel(a: Availability): string {
  if (a.status === "suspended") return "Geschorst";
  if (a.injury) return INJURY_NL[a.injury] ?? a.injury;
  return "Geblesseerd";
}

function returnText(a: Availability): string | null {
  if (a.expected_return) return a.expected_return;
  if (a.until) return `rond ${formatDate(a.until)}`;
  return null;
}

// "Geblesseerd: Hamstringblessure", of gewoon "Geblesseerd" als de bron (bv.
// FotMob) geen soort blessure meegeeft - niet "Geblesseerd: Geblesseerd".
export function availabilityHeadline(a: Availability): string {
  if (a.status === "suspended") return "Geschorst";
  return a.injury ? `Geblesseerd: ${injuryLabel(a)}` : "Geblesseerd (soort blessure onbekend)";
}

export function availabilityTooltip(a: Availability): string {
  const parts = [availabilityHeadline(a)];
  if (a.since) parts.push(`sinds ${formatDate(a.since)}`);
  const back = returnText(a);
  if (back) parts.push(`verwachte terugkeer: ${back}`);
  const src = a.sources.map((s) => (s === "fotmob" ? "FotMob" : "Transfermarkt")).join(" + ");
  parts.push(`bron: ${src}${a.fotmob_updated ? ` (opstelling ${formatDate(a.fotmob_updated)})` : ""}`);
  return parts.join(" · ");
}

// Klein icoon voor lijsten (zoekresultaten, kern); details in de tooltip.
export function AvailabilityIcon({ availability }: { availability?: Availability | null }) {
  if (!availability) return null;
  const Icon = availability.status === "suspended" ? Ban : Cross;
  return (
    <span
      className={`availability-icon ${availability.status}`}
      title={availabilityTooltip(availability)}
      aria-label={availabilityTooltip(availability)}
    >
      <Icon size={11} strokeWidth={3} />
    </span>
  );
}

// Volledige melding voor de spelerspagina.
export default function AvailabilityBanner({ availability }: { availability: Availability | null }) {
  if (!availability) return null;
  const back = returnText(availability);
  const Icon = availability.status === "suspended" ? Ban : Cross;
  return (
    <div className={`availability-banner ${availability.status}`}>
      <span className="availability-banner-icon">
        <Icon size={16} strokeWidth={3} />
      </span>
      <div>
        <strong>{availabilityHeadline(availability)}</strong>
        <div className="availability-banner-meta">
          {availability.since && <span>sinds {formatDate(availability.since)}</span>}
          {back && <span>verwachte terugkeer: {back}</span>}
          <span className="muted">
            bron: {availability.sources.map((s) => (s === "fotmob" ? "FotMob" : "Transfermarkt")).join(" + ")}
            {availability.fotmob_updated && ` (opstelling ${formatDate(availability.fotmob_updated)})`}
          </span>
        </div>
      </div>
    </div>
  );
}
