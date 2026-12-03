import type { MarketValueInfo } from "../api";
import { formatDate, formatValue } from "../format";

/** Uitleg bij een waarde die niet van het Transfermarkt-profiel komt. */
export function marketValueNote(p: MarketValueInfo): string | undefined {
  if (!p.market_value_in_eur) return undefined;
  const date = p.market_value_date ? ` (${formatDate(p.market_value_date)})` : "";
  if (p.market_value_source === "fotmob") return `Schatting van FotMob${date}: geen recente waarde van Transfermarkt`;
  if (p.market_value_source === "transfermarkt_history") return `Laatste waarde op Transfermarkt${date}`;
  return undefined;
}

/** Marktwaarde, met een label "FM" als het een schatting van FotMob is.
 *  stacked: label onder het bedrag (tabellen), zodat de kolom niet breder wordt. */
export default function MarketValue({ player, stacked = false }: { player: MarketValueInfo; stacked?: boolean }) {
  const note = marketValueNote(player);
  const fotmob = !!player.market_value_in_eur && player.market_value_source === "fotmob";
  return (
    <span className={`market-value${stacked ? " stacked" : ""}`} title={note}>
      {formatValue(player.market_value_in_eur)}
      {fotmob && (
        <span className="source-badge fm" aria-label="schatting van FotMob">
          FM
        </span>
      )}
    </span>
  );
}
