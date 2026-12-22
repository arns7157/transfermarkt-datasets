import type { CSSProperties } from "react";
import type { FotmobStanding } from "../api";

/* Wat elke plaats in een stand oplevert (FotMob-legende): Europese tickets,
   promotie/degradatie, rechtstreeks naar de 1/8e finales of via een
   tussenronde, ... Kleur per zone van FotMob, naam in het Nederlands. */

const ZONE_NL: Record<string, string> = {
  championsleague: "Champions League",
  clqual: "Champions League-voorrondes",
  europaleague: "Europa League",
  euroqual: "Europa League-voorrondes",
  europa_conference_league: "Conference League-voorrondes",
  europa_conference_league_playoff: "Play-off voor de Conference League",
  q1of8finals: "Naar de 1/8e finales",
  q1of16finals: "Tussenronde: play-offs voor de 1/8e finales",
  q1ofquarterfinals: "Naar de kwartfinales",
  q1ofsemifinals: "Naar de halve finales",
  qualification_next_stage: "Naar de volgende ronde",
  possible_qualification_next_stage: "Mogelijk naar de volgende ronde",
  championship_playoff: "Play-off om de titel",
  promotion: "Promotie",
  promotionqual: "Promotie-eindronde",
  relegation: "Degradatie",
  // 1 plaats (barrage) of een hele groep na een split (bv. Denemarken 7-12)
  relegationqual: "Degradatie-play-off",
  possiblerelegation: "Mogelijke degradatie",
  copaLibertadores: "Copa Libertadores",
  copaLibertadoresQual: "Copa Libertadores-voorrondes",
  copaSudAmericana: "Copa Sudamericana",
  tr_afcchampionsleague: "AFC Champions League Elite",
  tr_afcchampionsleaguequal: "AFC Champions League Elite-voorrondes",
  tr_afcccup: "AFC Champions League Two",
  tr_cafchampionsleaguequal: "CAF Champions League-voorrondes",
  tr_cafconfederationcupqual: "CAF Confederation Cup-voorrondes",
};

// Zones zonder sleutel: op de Engelse titel.
const TITLE_NL: Record<string, string> = {
  "CONMEBOL Libertadores Play-offs": "Play-offs Copa Libertadores",
  Champion: "Kampioen",
  Final: "Finale",
  "Middle Play-off": "Play-off middenmoot",
  "Play-off": "Play-off",
  "Possible Promotion Play-off": "Mogelijke promotie-play-off",
  "Promotion Group": "Promotiegroep",
};

/** Nederlandse naam van de zone van een rij (keys = alle zones van die stand). */
export function zoneLabel(row: FotmobStanding, keys: Set<string>): string | null {
  if (!row.zone_color) return null;
  const key = row.zone_key ?? "";
  // Met een tussenronde erbij (Champions League e.d.): de top gaat rechtstreeks door.
  if (key === "q1of8finals" && keys.has("q1of16finals")) return "Rechtstreeks naar de 1/8e finales";
  let label = ZONE_NL[key] ?? TITLE_NL[row.zone_title ?? ""] ?? row.zone_title ?? null;
  if (label && row.zone_target && (key === "relegation" || key === "promotion")) label += ` (naar ${row.zone_target})`;
  return label;
}

/** Gekleurde streep links van de plaats (op de #-cel). */
export function zoneStyle(row: FotmobStanding): CSSProperties | undefined {
  return row.zone_color ? { boxShadow: `inset 4px 0 0 ${row.zone_color}` } : undefined;
}

export function zoneKeys(rows: FotmobStanding[]): Set<string> {
  return new Set(rows.map((r) => r.zone_key ?? "").filter(Boolean));
}

/** "1-4", "5", "18-20" (aaneensluitende plaatsen samen). */
function placesText(places: number[]): string {
  const parts: string[] = [];
  let start = places[0];
  let prev = places[0];
  for (const p of places.slice(1).concat([NaN])) {
    if (p === prev + 1) {
      prev = p;
      continue;
    }
    parts.push(start === prev ? `${start}` : `${start}-${prev}`);
    start = prev = p;
  }
  return parts.join(", ");
}

/** Legende onder een stand: kleur, plaatsen en wat ze opleveren. */
export function ZoneLegend({ rows, international }: { rows: FotmobStanding[]; international?: boolean }) {
  const keys = zoneKeys(rows);
  const zones = new Map<string, { color: string; label: string; places: number[] }>();
  for (const r of rows) {
    const label = zoneLabel(r, keys);
    if (!label || !r.zone_color) continue;
    const id = `${r.zone_color}|${label}`;
    const z = zones.get(id) ?? { color: r.zone_color, label, places: [] };
    if (!z.places.includes(r.idx)) z.places.push(r.idx);
    zones.set(id, z);
  }
  if (zones.size === 0) return null;
  const list = [...zones.values()].sort((a, b) => Math.min(...a.places) - Math.min(...b.places));
  const grouped = new Set(rows.map((r) => r.group_name ?? "")).size > 1;
  // Competitiefase van een Europees toernooi: wie buiten de zones valt, ligt eruit.
  const knockout = international && keys.has("q1of16finals");
  return (
    <div className="zone-legend">
      {list.map((z) => (
        <span key={`${z.color}-${z.label}`} className="zone-legend-item">
          <span className="zone-swatch" style={{ background: z.color }} />
          {!grouped && <span className="zone-places">{placesText([...z.places].sort((a, b) => a - b))}</span>}
          {z.label}
        </span>
      ))}
      {knockout && (
        <span className="zone-legend-item muted">
          <span className="zone-swatch zone-swatch-out" />
          Overige plaatsen: uitgeschakeld
        </span>
      )}
    </div>
  );
}
