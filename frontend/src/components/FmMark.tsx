// Klein "FM"-label bij een spelersveld dat leeg was bij Transfermarkt en
// aangevuld is met de FotMob-spelerspagina (tm_players.fotmob_fields).

export function fromFotmob(player: Record<string, unknown>, field: string): boolean {
  const fields = player.fotmob_fields;
  return typeof fields === "string" && fields.split(",").includes(field);
}

export default function FmMark({ player, field }: { player: Record<string, unknown>; field: string }) {
  if (!fromFotmob(player, field)) return null;
  return (
    <span className="source-badge fm" title="Aangevuld uit FotMob (ontbreekt bij Transfermarkt)" style={{ marginLeft: 6 }}>
      FM
    </span>
  );
}
