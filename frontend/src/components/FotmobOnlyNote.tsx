import { Info } from "lucide-react";

/** Melding op pagina's van clubs/spelers die (nog) enkel uit FotMob komen. */
export default function FotmobOnlyNote({ kind }: { kind: "player" | "club" | "team" }) {
  return (
    <div className="fotmob-only-note">
      <Info size={15} />
      <span>
        {kind === "team"
          ? "Ploeg op basis van FotMob: enkel uitslagen, programma, vorm en (als die er is) de stand. Een selectie is er niet."
          : kind === "player"
          ? "Profiel op basis van FotMob: leeftijd, nationaliteit, positie en marktwaarde (schatting van FotMob). Contract, transfers, waardeverloop, voet en lengte volgen zodra de Transfermarkt-data voor deze competitie binnen is."
          : "Club en selectie op basis van FotMob (spelers uit de opstellingen, marktwaarden zijn schattingen van FotMob). Stadion, transfers en contracten volgen zodra de Transfermarkt-data voor deze competitie binnen is."}
      </span>
    </div>
  );
}
