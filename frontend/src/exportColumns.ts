import type { Availability } from "./api";
import { footNL, formatDate, subPositionNL } from "./format";
import type { Column } from "./xlsx";

// Gemeenschappelijke velden van de spelerslijsten (Spelers zoeken, Potentie,
// Signalen, clubselectie) - elk veld optioneel.
export interface ExportPlayer {
  name: string;
  age?: string | number | null;
  position?: string | null;
  sub_position?: string | null;
  foot?: string | null;
  country_of_citizenship?: string | null;
  country?: string | null;
  current_club_name?: string | null;
  competition_name?: string | null;
  contract_expiration_date?: string | null;
  market_value_in_eur?: number | null;
  market_value_source?: string | null;
  on_loan?: boolean;
  parent_club_name?: string | null;
  loan_until?: string | null;
  playing_club_name?: string | null;
  availability?: Availability | null;
}

const POS_NL: Record<string, string> = { Goalkeeper: "Doelman", Defender: "Verdediger", Midfield: "Middenvelder", Attack: "Aanvaller" };

export function playerColumns<T extends ExportPlayer>(extra: Column<T>[] = []): Column<T>[] {
  return [
    { header: "Naam", value: (p) => p.name },
    { header: "Leeftijd", value: (p) => (p.age != null && p.age !== "" ? Number(p.age) : null) },
    { header: "Linie", value: (p) => (p.position ? (POS_NL[p.position] ?? p.position) : null) },
    { header: "Positie", value: (p) => subPositionNL(p.sub_position) },
    { header: "Voet", value: (p) => (p.foot ? footNL(p.foot) : null) },
    { header: "Nationaliteit", value: (p) => p.country_of_citizenship ?? p.country ?? null },
    { header: "Club", value: (p) => p.current_club_name },
    { header: "Speelt bij", value: (p) => p.playing_club_name ?? null },
    { header: "Competitie", value: (p) => p.competition_name ?? null },
    { header: "Contract tot", value: (p) => (p.contract_expiration_date ? formatDate(p.contract_expiration_date) : null) },
    ...extra,
    { header: "Marktwaarde (€)", value: (p) => p.market_value_in_eur ?? null },
    {
      header: "Bron marktwaarde",
      value: (p) =>
        !p.market_value_in_eur
          ? null
          : p.market_value_source === "fotmob"
            ? "FotMob (schatting)"
            : p.market_value_source === "transfermarkt_history"
              ? "Transfermarkt (laatste waarde)"
              : "Transfermarkt",
    },
    { header: "Gehuurd van", value: (p) => (p.on_loan ? (p.parent_club_name ?? "?") : null) },
    { header: "Huur tot", value: (p) => (p.on_loan && p.loan_until ? formatDate(p.loan_until) : null) },
    {
      header: "Beschikbaarheid",
      value: (p) =>
        p.availability
          ? p.availability.status === "suspended"
            ? "Geschorst"
            : `Geblesseerd${p.availability.injury ? `: ${p.availability.injury}` : ""}`
          : null,
    },
  ];
}
