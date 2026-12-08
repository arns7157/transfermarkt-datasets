/**
 * Meertaligheid (NL / FR / EN).
 *
 * De site is in het Nederlands geschreven. In het Frans of Engels vertaalt een
 * observer alle zichtbare tekst (tekstknopen en de attributen title,
 * placeholder, aria-label en alt) met de woordenboeken in src/locales/.
 * De logica blijft zo volledig in het Nederlands werken: enkel wat op het
 * scherm komt, wordt vertaald.
 *
 * Woordenboek: { "Nederlandse tekst": "vertaling" }. Een sleutel met {0}, {1}
 * ... is een patroon: "{0} wedstrijden" vertaalt ook "12 wedstrijden".
 * Een element met translate="no" (of class "notranslate") wordt overgeslagen.
 */

export type Lang = "nl" | "fr" | "en";
export const LANGS: { key: Lang; label: string; name: string }[] = [
  { key: "nl", label: "NL", name: "Nederlands" },
  { key: "fr", label: "FR", name: "Français" },
  { key: "en", label: "EN", name: "English" },
];

const STORAGE_KEY = "myscout:lang";

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "nl" || saved === "fr" || saved === "en") return saved;
  } catch {
    /* geen opslag */
  }
  const nav = (navigator.language || "nl").slice(0, 2).toLowerCase();
  return nav === "fr" ? "fr" : nav === "en" ? "en" : "nl";
}

export const LANG: Lang = initialLang();
/** Locale voor datums en getallen (Intl). */
export const LOCALE = { nl: "nl-BE", fr: "fr-BE", en: "en-GB" }[LANG];

export function setLang(lang: Lang): void {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* geen opslag */
  }
  window.location.reload();
}

/* ---------------- woordenboek ---------------- */

const exact = new Map<string, string>();
const lower = new Map<string, string>();
interface Pattern {
  re: RegExp;
  needle: string;
  out: string;
}
const patterns: Pattern[] = [];

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function norm(s: string) {
  return s.replace(/\s+/g, " ").trim();
}

function loadDict(dict: Record<string, string>) {
  for (const [k, v] of Object.entries(dict)) {
    if (!v) continue;
    const key = norm(k);
    if (/\{\d+\}/.test(key)) {
      const parts = key.split(/\{\d+\}/);
      const order = [...key.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1]));
      const re = new RegExp("^" + parts.map(escapeRe).join("([^\n]*?)") + "$");
      const needle = parts.reduce((a, b) => (b.trim().length > a.length ? b.trim() : a), "");
      // groepen in volgorde van voorkomen -> {n} in de vertaling
      let out = v;
      order.forEach((n, i) => {
        out = out.split(`{${n}}`).join(`\u0000${i}\u0000`);
      });
      if (needle.replace(/[^A-Za-zÀ-ÿ]/g, "").length < 3) continue; // te algemeen (bv. "{0}e")
      patterns.push({ re, needle, out });
    } else {
      exact.set(key, v);
      lower.set(key.toLowerCase(), v);
    }
  }
  patterns.sort((a, b) => b.needle.length - a.needle.length);
}

function matchCase(src: string, out: string): string {
  // "goals" -> lowercase sleutel gevonden via hoofdletterloos zoeken: hoofdletter overnemen
  if (src[0] && src[0] === src[0].toUpperCase() && src[0] !== src[0].toLowerCase()) return out[0].toUpperCase() + out.slice(1);
  if (src[0] && src[0] === src[0].toLowerCase() && src[0] !== src[0].toUpperCase()) return out[0].toLowerCase() + out.slice(1);
  return out;
}

function lookup(core: string, depth = 0): string | null {
  const hit = exact.get(core);
  if (hit != null) return hit;
  const low = lower.get(core.toLowerCase());
  if (low != null) return matchCase(core, low);
  if (depth > 4) return null;
  for (const p of patterns) {
    if (p.needle && !core.includes(p.needle)) continue;
    const m = p.re.exec(core);
    if (!m) continue;
    return p.out.replace(/\u0000(\d+)\u0000/g, (_, i) => {
      const g = m[Number(i) + 1] ?? "";
      return translateCompound(g, depth + 1) ?? g;
    });
  }
  return null;
}

// Samengestelde teksten ("Finale · 8 wedstrijden · 6 dec.", tooltips met
// regeleinden, "Label - Klik om ...") stuk per stuk vertalen.
const SEPARATORS = ["\n", " · ", " | ", " - ", " — ", ", ", "; "];

function translateCompound(text: string, depth = 0): string | null {
  const core = norm(text);
  if (!core || !/[A-Za-zÀ-ÿ]/.test(core)) return null;
  // meerdere regels (tooltips): elke regel apart
  if (/\n/.test(text.trim())) {
    let changed = false;
    const lines = text.split("\n").map((line) => {
      const t = translateCompound(line, depth);
      if (t == null) return line;
      changed = true;
      return t;
    });
    return changed ? lines.join("\n") : null;
  }
  const direct = lookup(core, depth);
  if (direct != null) return direct;
  if (depth > 3) return null;
  // voorloop-/naloopteken ("· plaats 1 = ...", "(Opta ...)", "Label:")
  const wrap = core.match(/^([·•\-–(]\s*)?(.*?)(\s*[):.]?)$/s);
  if (wrap && (wrap[1] || wrap[3]) && wrap[2] && wrap[2] !== core) {
    const inner = lookup(wrap[2], depth);
    if (inner != null) return (wrap[1] ?? "") + inner + (wrap[3] ?? "");
  }
  for (const sep of SEPARATORS) {
    if (!text.includes(sep)) continue;
    let changed = false;
    const parts = text.split(sep).map((part) => {
      const lead = part.match(/^\s*/)![0];
      const trail = part.slice(lead.length).match(/\s*$/)![0];
      const t = translateCompound(part, depth + 1);
      if (t == null) return part;
      changed = true;
      return lead + t + trail;
    });
    if (changed) return parts.join(sep);
  }
  return null;
}

/** Vertaal 1 tekst (Nederlands -> gekozen taal); onbekend blijft ongewijzigd. */
export function tr(text: string): string {
  if (LANG === "nl" || !text || !/[A-Za-zÀ-ÿ]/.test(text)) return text;
  const lead = text.match(/^\s*/)![0];
  const trail = text.slice(lead.length).match(/\s*$/)![0];
  const out = translateCompound(text.slice(lead.length, text.length - trail.length || undefined));
  return out == null ? text : lead + out + trail;
}

/* ---------------- DOM-vertaler ---------------- */

const ATTRS = ["title", "placeholder", "aria-label", "alt"];
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE", "PRE"]);
const done = new WeakMap<Node, string>(); // knoop -> laatst gezette vertaling

function skipped(el: Element | null): boolean {
  for (let e = el; e; e = e.parentElement) {
    if (SKIP_TAGS.has(e.tagName)) return true;
    if (e.getAttribute("translate") === "no" || e.classList.contains("notranslate")) return true;
  }
  return false;
}

function translateText(node: Text) {
  const v = node.nodeValue ?? "";
  if (done.get(node) === v) return;
  if (skipped(node.parentElement)) return;
  const t = tr(v);
  if (t !== v) {
    done.set(node, t);
    node.nodeValue = t;
  }
}

function translateAttrs(el: Element) {
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (!v) continue;
    const t = tr(v);
    if (t !== v) el.setAttribute(a, t);
  }
}

function translateTree(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) {
    translateText(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const el = root as Element;
  if (skipped(el)) return;
  translateAttrs(el);
  el.querySelectorAll("[title],[placeholder],[aria-label],[alt]").forEach(translateAttrs);
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) translateText(n as Text);
}

/** Start de vertaler (doet niets in het Nederlands). */
export async function startTranslation(): Promise<void> {
  document.documentElement.lang = LANG;
  if (LANG === "nl") return;
  const dict = (await import(`./locales/${LANG}.json`)).default as Record<string, string>;
  loadDict(dict);
  (window as unknown as { __tr: typeof tr }).__tr = tr;
  document.title = tr(document.title);
  const obs = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "characterData") translateText(r.target as Text);
      else if (r.type === "attributes") translateAttrs(r.target as Element);
      else r.addedNodes.forEach(translateTree);
    }
  });
  obs.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTRS,
  });
  translateTree(document.body);
  const title = document.querySelector("title");
  if (title) new MutationObserver(() => {
    const t = tr(document.title);
    if (t !== document.title) document.title = t;
  }).observe(title, { childList: true, characterData: true, subtree: true });
}
