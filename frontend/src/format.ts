import { LOCALE } from "./i18n";

export function formatDate(value: string | null | undefined): string {
  if (!value) return "-";
  const trimmed = value.trim();
  // Transfermarkt schrijft DD/MM/YYYY: new Date() leest dat als MM/DD (Amerikaans)
  // en verwisselt dag en maand ("01/07/2026" werd 7 januari).
  const eu = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  const d = eu ? new Date(Date.UTC(Number(eu[3]), Number(eu[2]) - 1, Number(eu[1]))) : new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed;
  return d.toLocaleDateString(LOCALE, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    ...(eu ? { timeZone: "UTC" } : {}),
  });
}

// Detailpositie van Transfermarkt (sub_position) in het Nederlands.
const SUB_POSITION_NL: Record<string, string> = {
  Goalkeeper: "Doelman",
  "Defender - Centre-Back": "Centrale verdediger",
  "Defender - Right-Back": "Rechtsachter",
  "Defender - Left-Back": "Linksachter",
  "Midfield - Defensive Midfield": "Verdedigende middenvelder",
  "Midfield - Central Midfield": "Centrale middenvelder",
  "Midfield - Attacking Midfield": "Aanvallende middenvelder",
  "Midfield - Right Midfield": "Rechtermiddenvelder",
  "Midfield - Left Midfield": "Linkermiddenvelder",
  "Attack - Right Winger": "Rechtsbuiten",
  "Attack - Left Winger": "Linksbuiten",
  "Attack - Centre-Forward": "Spits",
  "Attack - Second Striker": "Schaduwspits",
};
// Kort genoeg voor een tabelcel ("Verd. middenvelder").
// (badge in de lijsten: de volledige naam staat in de tooltip)
const SUB_POSITION_SHORT: Record<string, string> = {
  "Defender - Centre-Back": "Centr. verd.",
  "Midfield - Defensive Midfield": "Verd. middenv.",
  "Midfield - Central Midfield": "Centr. middenv.",
  "Midfield - Attacking Midfield": "Aanv. middenv.",
  "Midfield - Right Midfield": "Rechts midden",
  "Midfield - Left Midfield": "Links midden",
};
export const subPositionNL = (sub: string | null | undefined, short = false) =>
  sub ? ((short && SUB_POSITION_SHORT[sub]) || SUB_POSITION_NL[sub] || null) : null;

export const FOOT_NL: Record<string, string> ={ right: "Rechts", left: "Links", both: "Beide" };
export const footNL = (foot: string | null | undefined) => (foot ? (FOOT_NL[foot] ?? foot) : "-");

// Contracteinde kort ("jun. 2027"): bijna altijd 30 juni, de dag voegt weinig toe.
export function formatContract(value: string | null | undefined): string {
  const t = dateKey(value);
  if (t == null) return "-";
  return new Date(t).toLocaleDateString(LOCALE, { month: "short", year: "numeric", timeZone: "UTC" });
}

// Datum als getal om op te sorteren (ISO of DD/MM/YYYY); onbekend = null.
export function dateKey(value: string | null | undefined): number | null {
  if (!value) return null;
  value = value.trim();
  const eu = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  const t = eu ? Date.UTC(Number(eu[3]), Number(eu[2]) - 1, Number(eu[1])) : Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

// Bedrag uit een opgemaakte tekst ("€12.5m", "€800k", "€77.03M"); geen bedrag = null.
/** Bedrag in leesbare vorm: €60m, €8,5m, €500k. */
export function formatMoney(value: number): string {
  if (value >= 1_000_000) {
    const m = value / 1_000_000;
    return `€${m.toLocaleString(LOCALE, { maximumFractionDigits: m < 10 ? 2 : 1 })}m`;
  }
  if (value >= 1_000) return `€${Math.round(value / 1_000)}k`;
  return `€${value}`;
}

/** Transferbedrag van Transfermarkt in het Nederlands ("free transfer",
 * "Loan fee:<br /><i>€500k</i>", "€60.00M", "?", "-"). */
export function transferFeeText(fee: string | null | undefined, type?: string | null): string {
  const raw = (fee ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (type === "loan_end" || /^end of loan$/i.test(raw)) return "Einde huur";
  if (/^loan transfer$/i.test(raw)) return "Huur (zonder vergoeding)";
  if (/^loan fee:/i.test(raw)) {
    const n = moneyKey(raw.replace(/^loan fee:/i, ""));
    return n ? `Huurvergoeding ${formatMoney(n)}` : "Huur";
  }
  if (/free transfer/i.test(raw)) return "Transfervrij";
  if (/^draft$/i.test(raw)) return "Draft";
  const n = /\d/.test(raw) ? moneyKey(raw) : null;
  return n ? formatMoney(n) : "Onbekend";
}

export function moneyKey(value: string | number | null | undefined): number | null {
  if (value == null || value === "") return null;
  if (typeof value === "number") return value;
  const n = parseFloat(value.replace(/[^0-9.]/g, ""));
  if (Number.isNaN(n)) return null;
  if (/bn?\s*$/i.test(value)) return n * 1_000_000_000;
  if (/m\s*$/i.test(value)) return n * 1_000_000;
  if (/k\s*$/i.test(value)) return n * 1_000;
  return n;
}

// Transfermarkt levert logo's/vlaggen vaak in "tiny" (logo 15x15, vlag 12x7 px):
// op 20px - en zeker op een scherm met schaling - wordt dat wazig. Dezelfde
// afbeelding bestaat in scherpere varianten: normquad = vierkant 100x100 logo,
// headerRund = rond 80x80 vlagje (zelfde stijl als de competitievlaggen).
export function sharpImage(url: string | null | undefined): string | null {
  if (!url) return null;
  return url
    .replace(".net//images/", ".net/images/")
    .replace(/\/wappen\/(tiny|verysmall|small|smallquad|medium)\//, "/wappen/normquad/")
    .replace(/\/flagge\/(tiny|verysmall|small|medium)\//, "/flagge/headerRund/");
}

export function fotmobTeamLogo(teamId: number | null | undefined): string | null {
  return teamId ? `https://images.fotmob.com/image_resources/logo/teamlogo/${teamId}_small.png` : null;
}

export function formatValue(value: number | null | undefined): string {
  if (!value) return "-";
  if (value >= 1_000_000_000) return `€${(value / 1_000_000_000).toFixed(2)}mld`;
  if (value >= 1_000_000) return `€${(value / 1_000_000).toFixed(1)}m`;
  if (value >= 1_000) return `€${(value / 1_000).toFixed(0)}k`;
  return `€${value}`;
}

export const POSITION_COLORS: Record<string, string> = {
  Goalkeeper: "var(--pos-goalkeeper)",
  Defender: "var(--pos-defender)",
  Midfield: "var(--pos-midfield)",
  Attack: "var(--pos-attack)",
};
