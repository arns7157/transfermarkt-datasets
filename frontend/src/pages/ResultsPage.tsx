import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  getFotmobStandings,
  getLatestResults,
  getLeagueResults,
  getRbfaReeks,
  getRbfaReeksen,
  type FotmobStanding,
  type LeagueResults,
  type RbfaMatch,
  type RbfaReeks,
  type ResultLeague,
  type ResultMatch,
} from "../api";
import BackLink from "../components/BackLink";
import { usePageState } from "../pageMemory";
import { ClubLink, CompetitionLink, matchPath } from "../components/EntityLinks";
import FormDots from "../components/FormDots";
import { ZoneLegend, zoneKeys, zoneLabel, zoneStyle } from "../components/StandingZones";
import LevelBadge from "../components/LevelBadge";
import { fotmobTeamLogo, sharpImage } from "../format";
import { Crest, REGIO_NL, REGIONS_ORDER, amateurPaths, reeksLabel } from "./AmateurPages";
import { LOCALE } from "../i18n";

/* Uitslagen.
   - Startpagina (/): een overzicht van alle competities per land en de
     Belgische amateurreeksen per niveau. Elke competitie/reeks opent een
     eigen pagina.
   - /uitslagen/:leagueKey: 1 competitie (FotMob), per speelronde.
   - /uitslagen/amateur/:reeksId: 1 amateurreeks (RBFA), per speelweek, met
     het klassement ernaast. */

export const resultsPaths = {
  league: (leagueKey: string) => `/uitslagen/${encodeURIComponent(leagueKey)}`,
  amateur: (reeksId: string) => `/uitslagen/amateur/${encodeURIComponent(reeksId)}`,
};

const ROUND_NL: [RegExp, string][] = [
  [/^final$/i, "Finale"],
  [/semi-?finals?/i, "Halve finales"],
  [/quarter-?finals?/i, "Kwartfinales"],
  [/round of 16/i, "1/8e finales"],
  [/round of 32/i, "1/16e finales"],
  [/round of 64/i, "1/32e finales"],
  [/play-?offs?/i, "Play-offs"],
  [/^league stage$/i, "Competitiefase"],
  [/^group stage$/i, "Groepsfase"],
];

const DAY = new Intl.DateTimeFormat(LOCALE, { weekday: "short", day: "numeric", month: "short" });
const DAY_LONG = new Intl.DateTimeFormat(LOCALE, { weekday: "long", day: "numeric", month: "long" });
const SHORT_DATE = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short" });
const TIME = new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit" });

function roundLabel(round: string | null): string | null {
  if (!round) return null;
  if (/^\d+$/.test(round)) return `Speeldag ${round}`;
  const week = /^week:(\d{4}-\d{2}-\d{2})$/.exec(round);
  if (week) return `Week van ${SHORT_DATE.format(new Date(week[1]))}`;
  let r = round.replace(/^(Apertura|Clausura) - /, "");
  for (const [re, nl] of ROUND_NL) r = r.replace(re, nl);
  return r;
}

// "NED Eredivisie" -> "Eredivisie": het land staat er al bij.
function cleanLabel(label: string): string {
  return label.replace(/^[A-Z]{3} /, "");
}

function relDay(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const days = Math.round((Date.now() - d.getTime()) / 86_400_000);
  if (days <= 0) return "vandaag";
  if (days === 1) return "gisteren";
  if (days < 7) return DAY.format(d);
  return SHORT_DATE.format(d);
}

function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setError(null);
    load()
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error };
}

/* ---------------- Gedeelde wedstrijdrij ---------------- */

interface RowTeam {
  name: string;
  logo: string | null | undefined;
  /** huidige plaats in het klassement */
  rank?: number | null;
}

function RankTag({ rank }: { rank?: number | null }) {
  if (rank == null) return null;
  return (
    <span className="rs-rank" title={`${rank}e in het klassement`}>
      {rank}
    </span>
  );
}

function ScoreRow({
  to,
  date,
  home,
  away,
  homeGoals,
  awayGoals,
  status,
}: {
  to: string;
  date: Date | null;
  home: RowTeam;
  away: RowTeam;
  homeGoals: number | null;
  awayGoals: number | null;
  status?: string | null;
}) {
  const done = homeGoals != null && awayGoals != null;
  const hw = done && homeGoals! > awayGoals!;
  const aw = done && awayGoals! > homeGoals!;
  return (
    <li>
      <Link className="rs-row" to={to} title="Bekijk de wedstrijd">
        <span className="rs-time muted">{date ? TIME.format(date) : "-"}</span>
        <span className={hw ? "rs-team home won" : "rs-team home"}>
          <RankTag rank={home.rank} />
          <span className="rs-name">{home.name}</span>
          <Crest src={home.logo} size={24} />
        </span>
        <span className={done ? "rs-score" : "rs-score upcoming"} title={status ?? undefined}>
          {done ? `${homeGoals} - ${awayGoals}` : status ? status : date ? TIME.format(date) : "-"}
        </span>
        <span className={aw ? "rs-team away won" : "rs-team away"}>
          <Crest src={away.logo} size={24} />
          <span className="rs-name">{away.name}</span>
          <RankTag rank={away.rank} />
        </span>
      </Link>
    </li>
  );
}

/** Wedstrijden per dag. */
function ByDay<T>({ items, dateOf, render }: { items: T[]; dateOf: (t: T) => string | null; render: (t: T) => ReactNode }) {
  const groups = new Map<string, T[]>();
  for (const it of items) {
    const iso = dateOf(it);
    const key = iso ? DAY_LONG.format(new Date(iso)) : "Datum onbekend";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(it);
  }
  return (
    <div className="rs-days">
      {[...groups.entries()].map(([day, list]) => (
        <section key={day} className="rs-day">
          <h3>{day}</h3>
          <ul className="rs-list">{list.map(render)}</ul>
        </section>
      ))}
    </div>
  );
}

function parseScore(score: string | null): [number | null, number | null] {
  const m = /^(\d+)\s*-\s*(\d+)/.exec(score ?? "");
  return m ? [Number(m[1]), Number(m[2])] : [null, null];
}

/** ‹ vorige | keuzelijst | volgende › */
function RoundNav({
  options,
  value,
  onChange,
}: {
  options: { key: string; label: string; sub?: string }[];
  value: string;
  onChange: (key: string) => void;
}) {
  const i = options.findIndex((o) => o.key === value);
  const prev = i > 0 ? options[i - 1] : null;
  const next = i >= 0 && i < options.length - 1 ? options[i + 1] : null;
  return (
    <div className="rs-nav">
      <button type="button" disabled={!prev} onClick={() => prev && onChange(prev.key)} title={prev ? prev.label : undefined}>
        <ChevronLeft size={18} />
        <span>Vorige</span>
      </button>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Speelronde">
        {options.map((o) => (
          <option key={o.key} value={o.key}>
            {o.label}
            {o.sub ? ` · ${o.sub}` : ""}
          </option>
        ))}
      </select>
      <button type="button" disabled={!next} onClick={() => next && onChange(next.key)} title={next ? next.label : undefined}>
        <span>Volgende</span>
        <ChevronRight size={18} />
      </button>
    </div>
  );
}

/* ---------------- Startpagina: overzicht ---------------- */

type Kind = "all" | ResultLeague["kind"] | "amateur";
const KINDS: { key: Kind; label: string }[] = [
  { key: "all", label: "Alles" },
  { key: "league", label: "Competities" },
  { key: "cup", label: "Bekers" },
  { key: "international", label: "Internationaal" },
  { key: "amateur", label: "Amateur België" },
];

function CountryCard({ country, leagues, query }: { country: string; leagues: ResultLeague[]; query: string }) {
  const flag = leagues.find((l) => l.flag_url)?.flag_url;
  return (
    <section className="card rs-country">
      <header>
        {flag && <img className="result-flag" src={sharpImage(flag) ?? flag} alt="" />}
        <strong>{country}</strong>
        <span className="muted">{leagues.length}</span>
      </header>
      <ul>
        {leagues.map((l) => {
          const teamHit =
            query && !`${l.label} ${l.country ?? ""}`.toLowerCase().includes(query)
              ? l.matches.find((m) => `${m.home.name} ${m.away.name}`.toLowerCase().includes(query))
              : null;
          return (
            <li key={l.league_key}>
              <Link to={resultsPaths.league(l.league_key)} className="rs-index-row">
                {l.logo_url ? <img className="rs-index-logo" src={l.logo_url} alt="" loading="lazy" /> : <span className="rs-index-logo" />}
                <span className="rs-index-main">
                  <span className="rs-index-name">{cleanLabel(l.label)}</span>
                  <small className="muted">
                    {[roundLabel(l.round), `${l.matches.length} ${l.matches.length === 1 ? "wedstrijd" : "wedstrijden"}`, relDay(l.last_date)]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                  {teamHit && (
                    <small className="rs-index-hit">
                      {teamHit.home.name} {(teamHit.score ?? "").replace(/\s/g, "")} {teamHit.away.name}
                    </small>
                  )}
                </span>
                {l.level_rating != null && <LevelBadge level={{ level_rating: l.level_rating, level_rank: l.level_rank }} />}
                <ChevronRight size={16} className="rs-index-chevron" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function AmateurLevelCard({ niveau, reeksen }: { niveau: string; reeksen: RbfaReeks[] }) {
  return (
    <section className="card rs-country">
      <header>
        <strong>{niveau}</strong>
        <span className="muted">{reeksen.length}</span>
      </header>
      <ul>
        {reeksen.map((r) => (
          <li key={r.reeks_id}>
            <Link to={resultsPaths.amateur(r.reeks_id)} className="rs-index-row">
              <span className="rs-index-main">
                <span className="rs-index-name">{reeksLabel(r)}</span>
                <small className="muted">
                  {[REGIO_NL[r.regio] ?? r.regio, r.laatste ? relDay(r.laatste) : "nog niet gespeeld"].join(" · ")}
                </small>
              </span>
              {r.leider_logo && (
                <span className="rs-index-leader" title={`Leider: ${r.leider}`}>
                  <Crest src={r.leider_logo} size={20} />
                </span>
              )}
              <ChevronRight size={16} className="rs-index-chevron" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function ResultsPage() {
  const pro = useLoad(() => getLatestResults(), []);
  const amateur = useLoad(() => getRbfaReeksen(), []);
  const [kind, setKind] = usePageState<Kind>("results-kind", "all");
  const [country, setCountry] = usePageState("results-country", "");
  const [query, setQuery] = usePageState("results-query", "");
  const q = query.trim().toLowerCase();

  const countries = useMemo(
    () => [...new Set((pro.data?.leagues ?? []).map((l) => l.country).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b)),
    [pro.data],
  );

  // Landen: internationaal eerst, dan België, dan het sterkste land eerst.
  const byCountry = useMemo(() => {
    if (kind === "amateur") return [];
    const shown = (pro.data?.leagues ?? [])
      .filter((l) => kind === "all" || l.kind === kind)
      .filter((l) => !country || l.country === country)
      .filter(
        (l) =>
          !q ||
          `${l.label} ${l.country ?? ""}`.toLowerCase().includes(q) ||
          l.matches.some((m) => `${m.home.name} ${m.away.name}`.toLowerCase().includes(q)),
      );
    const m = new Map<string, ResultLeague[]>();
    for (const l of shown) {
      const c = l.country ?? "Overige";
      if (!m.has(c)) m.set(c, []);
      m.get(c)!.push(l);
    }
    const rank = (c: string, ls: ResultLeague[]) =>
      c === "Internationaal" ? -2000 : /^belgi/i.test(c) ? -1000 : -Math.max(...ls.map((l) => l.level_rating ?? 0));
    return [...m.entries()].sort((a, b) => rank(a[0], a[1]) - rank(b[0], b[1]) || a[0].localeCompare(b[0]));
  }, [pro.data, kind, country, q]);

  const amateurLevels = useMemo(() => {
    if (!(kind === "all" || kind === "amateur")) return [];
    if (country && !/^belgi/i.test(country)) return [];
    const m = new Map<string, RbfaReeks[]>();
    const list = [...(amateur.data?.reeksen ?? [])]
      .filter((r) => !q || `${reeksLabel(r)} ${r.regio} amateur`.toLowerCase().includes(q))
      .sort(
        (a, b) =>
          (a.rang ?? 9) - (b.rang ?? 9) ||
          (REGIONS_ORDER.indexOf(a.regio) + 1 || 99) - (REGIONS_ORDER.indexOf(b.regio) + 1 || 99) ||
          reeksLabel(a).localeCompare(reeksLabel(b)),
      );
    for (const r of list) {
      if (!m.has(r.niveau)) m.set(r.niveau, []);
      m.get(r.niveau)!.push(r);
    }
    return [...m.entries()];
  }, [amateur.data, kind, country, q]);

  const nLeagues = pro.data?.leagues.length ?? 0;
  const loading = !pro.data && !pro.error;

  return (
    <div className="page-wide">
      <h1>Uitslagen</h1>
      <p className="subtitle">
        Kies een competitie of reeks voor alle uitslagen per speelronde
        {pro.data && ` · ${nLeagues} competities met wedstrijden in de laatste 10 dagen`}
        {amateur.data && ` · ${amateur.data.reeksen.length} Belgische amateurreeksen`}.
      </p>

      <div className="filter-toolbar">
        <label className="filter-search">
          <Search size={16} />
          <input
            type="search"
            placeholder="Zoek een competitie, land of ploeg..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="seg-toggle" role="group" aria-label="Soort competitie">
          {KINDS.map((k) => (
            <button key={k.key} className={kind === k.key ? "active" : ""} onClick={() => setKind(k.key)}>
              {k.label}
            </button>
          ))}
        </div>
        <select className="result-country" value={country} onChange={(e) => setCountry(e.target.value)} aria-label="Land">
          <option value="">Alle landen</option>
          {countries.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {pro.error && <p className="error">{pro.error}</p>}
      {loading && <div className="skeleton" style={{ height: 400, borderRadius: 14 }} />}

      {byCountry.length > 0 && (
        <div className="rs-index-grid">
          {byCountry.map(([c, ls]) => (
            <CountryCard key={c} country={c} leagues={ls} query={q} />
          ))}
        </div>
      )}

      {amateurLevels.length > 0 && (
        <>
          <h2 className="rs-section-title">
            Belgisch amateurvoetbal
            <Link to={amateurPaths.home} className="rs-section-link">
              alle reeksen en ploegen <ChevronRight size={14} />
            </Link>
          </h2>
          <div className="rs-index-grid">
            {amateurLevels.map(([niveau, reeksen]) => (
              <AmateurLevelCard key={niveau} niveau={niveau} reeksen={reeksen} />
            ))}
          </div>
        </>
      )}

      {!loading && byCountry.length === 0 && amateurLevels.length === 0 && (
        <div className="empty-state">Geen competities voor deze filters.</div>
      )}
    </div>
  );
}

/* ---------------- 1 competitie (FotMob) ---------------- */

export function LeagueResultsPage() {
  const { leagueKey = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const round = params.get("ronde");
  const { data, error } = useLoad<LeagueResults>(() => getLeagueResults(leagueKey, round), [leagueKey, round]);
  const { data: standings } = useLoad<FotmobStanding[]>(() => getFotmobStandings(leagueKey), [leagueKey]);

  if (error) return <div className="page-wide"><BackLink fallback="/">Uitslagen</BackLink><p className="error">{error}</p></div>;
  if (!data)
    return (
      <div className="page-wide">
        <div className="skeleton" style={{ height: 120, borderRadius: 14, marginBottom: 16 }} />
        <div className="skeleton" style={{ height: 420, borderRadius: 14 }} />
      </div>
    );

  const roundOptions = data.rounds.map((r) => ({
    key: r.key,
    label: roundLabel(r.key) ?? r.key,
    sub:
      r.first && r.last
        ? SHORT_DATE.format(new Date(r.first)) === SHORT_DATE.format(new Date(r.last))
          ? SHORT_DATE.format(new Date(r.first))
          : `${SHORT_DATE.format(new Date(r.first))} - ${SHORT_DATE.format(new Date(r.last))}`
        : undefined,
  }));
  const played = data.matches.filter((m) => m.finished).length;

  return (
    <div className="page-wide rs-page">
      <BackLink fallback="/">Uitslagen</BackLink>
      <div className="card rs-head">
        {data.logo_url && <img className="rs-head-logo" src={data.logo_url} alt="" />}
        <div className="rs-head-main">
          <h1>{cleanLabel(data.label)}</h1>
          <div className="rs-head-meta muted">
            {data.flag_url && <img className="result-flag" src={sharpImage(data.flag_url) ?? data.flag_url} alt="" />}
            {[data.country, data.season].filter(Boolean).join(" · ")}
            {data.level_rating != null && <LevelBadge level={{ level_rating: data.level_rating, level_rank: data.level_rank }} showRank />}
          </div>
        </div>
        <CompetitionLink
          className="rs-head-link"
          competitionId={data.competition_id}
          leagueKey={data.competition_id ? undefined : data.league_key}
        >
          Competitiepagina <ChevronRight size={14} />
        </CompetitionLink>
      </div>

      <RoundNav
        options={roundOptions}
        value={data.round}
        onChange={(key) => setParams(key ? { ronde: key } : {}, { replace: false })}
      />

      <div className={standings?.length ? "rs-split" : undefined}>
      <div className="card rs-results">
        <div className="rs-results-head">
          <strong>{roundLabel(data.round)}</strong>
          <span className="muted">
            {played}/{data.matches.length} gespeeld
          </span>
        </div>
        <ByDay<ResultMatch>
          items={data.matches}
          dateOf={(m) => m.date}
          render={(m) => {
            const [h, a] = m.finished ? parseScore(m.score) : [null, null];
            return (
              <ScoreRow
                key={m.match_id}
                to={matchPath(data.league_key, m.match_id)}
                date={m.date ? new Date(m.date) : null}
                home={{ name: m.home.name, logo: m.home.logo, rank: m.home.rank }}
                away={{ name: m.away.name, logo: m.away.logo, rank: m.away.rank }}
                homeGoals={h}
                awayGoals={a}
              />
            );
          }}
        />
      </div>
      {!!standings?.length && <LeagueStandings rows={standings} international={leagueKey.startsWith("INTL_")} />}
      </div>
    </div>
  );
}

/** Stand naast de uitslagen, met per plaats wat die oplevert. */
function LeagueStandings({ rows, international }: { rows: FotmobStanding[]; international: boolean }) {
  const keys = zoneKeys(rows);
  const groups = [...new Set(rows.map((r) => r.group_name ?? ""))];
  return (
    // Lange standen (36 ploegen in de Champions League) niet laten meeschuiven: anders valt de onderkant weg.
    <aside className={`card rs-standings${rows.length > 20 ? " rs-standings-long" : ""}`}>
      <div className="rs-results-head">
        <strong>Stand</strong>
      </div>
      <ZoneLegend rows={rows} international={international} />
      {groups.map((g) => (
        <table key={g} className="data compact">
          <thead>
            <tr>
              <th className="num">#</th>
              <th>{g || "Ploeg"}</th>
              <th className="num">GS</th>
              <th className="num">+/-</th>
              <th className="num">Ptn</th>
            </tr>
          </thead>
          <tbody>
            {rows
              .filter((r) => (r.group_name ?? "") === g)
              .map((r) => (
                <tr key={r.team_id}>
                  <td className="num zone-cell" style={zoneStyle(r)} title={zoneLabel(r, keys) ?? undefined}>
                    {r.idx}
                  </td>
                  <td>
                    <ClubLink teamId={r.team_id} className="amateur-team-link">
                      <Crest src={fotmobTeamLogo(r.team_id)} size={18} />
                      <span className="rs-standings-name">{r.name}</span>
                    </ClubLink>
                  </td>
                  <td className="num">{r.played}</td>
                  <td className="num">{r.goal_con_diff > 0 ? `+${r.goal_con_diff}` : r.goal_con_diff}</td>
                  <td className="num">
                    <strong>{r.pts}</strong>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      ))}
    </aside>
  );
}

/* ---------------- 1 amateurreeks (RBFA) ---------------- */

const STATUS_SHORT: Record<string, string> = {
  uitgesteld: "Uitg.",
  gestaakt: "Gest.",
  forfait: "FF",
  "algemeen forfait": "FF",
  "forfait (geen spelerspassen)": "FF",
};

function weekKey(iso: string | null): string {
  if (!iso) return "onbekend";
  const d = new Date(iso);
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  return `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, "0")}-${String(monday.getDate()).padStart(2, "0")}`;
}

export function AmateurResultsPage() {
  const { reeksId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const { data, error } = useLoad(() => getRbfaReeks(reeksId), [reeksId]);

  const weeks = useMemo(() => {
    const m = new Map<string, RbfaMatch[]>();
    for (const w of [...(data?.wedstrijden ?? [])].sort((a, b) => (a.aftrap ?? "").localeCompare(b.aftrap ?? ""))) {
      const k = weekKey(w.aftrap);
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(w);
    }
    return [...m.entries()].map(([key, matches], i) => {
      const first = matches[0].aftrap ? new Date(matches[0].aftrap) : null;
      const last = matches[matches.length - 1].aftrap ? new Date(matches[matches.length - 1].aftrap!) : null;
      const range =
        first && last
          ? SHORT_DATE.format(first) === SHORT_DATE.format(last)
            ? SHORT_DATE.format(first)
            : `${SHORT_DATE.format(first)} - ${SHORT_DATE.format(last)}`
          : "";
      return {
        key,
        label: `Speelweek ${i + 1}`,
        sub: range,
        matches,
        played: matches.filter((x) => x.goals_thuis != null && x.goals_uit != null).length,
      };
    });
  }, [data]);

  if (error) return <div className="page-wide"><BackLink fallback="/">Uitslagen</BackLink><p className="error">{error}</p></div>;
  if (!data)
    return (
      <div className="page-wide">
        <div className="skeleton" style={{ height: 120, borderRadius: 14, marginBottom: 16 }} />
        <div className="skeleton" style={{ height: 420, borderRadius: 14 }} />
      </div>
    );

  const places = new Map(data.klassement.map((r) => [r.team_id, r.positie]));
  const lastPlayed = [...weeks].reverse().find((w) => w.played > 0) ?? weeks[0];
  const current = weeks.find((w) => w.key === params.get("week")) ?? lastPlayed;
  const { reeks } = data;

  return (
    <div className="page-wide rs-page">
      <BackLink fallback="/">Uitslagen</BackLink>
      <div className="card rs-head">
        <div className="rs-head-main">
          <h1>{reeksLabel(reeks)}</h1>
          <div className="rs-head-meta muted">
            <span className="amateur-level">{reeks.niveau}</span>
            {REGIO_NL[reeks.regio] ?? reeks.regio} · {data.ploegen.length} ploegen
          </div>
        </div>
        <Link className="rs-head-link" to={amateurPaths.reeks(reeks.reeks_id)}>
          Reekspagina <ChevronRight size={14} />
        </Link>
      </div>

      {weeks.length === 0 ? (
        <div className="empty-state">Nog geen wedstrijden voor deze reeks.</div>
      ) : (
        <>
          <RoundNav
            options={weeks.map((w) => ({ key: w.key, label: w.label, sub: w.sub }))}
            value={current!.key}
            onChange={(key) => setParams({ week: key })}
          />
          <div className="rs-split">
            <div className="card rs-results">
              <div className="rs-results-head">
                <strong>
                  {current!.label} <span className="muted">· {current!.sub}</span>
                </strong>
                <span className="muted">
                  {current!.played}/{current!.matches.length} gespeeld
                </span>
              </div>
              <ByDay<RbfaMatch>
                items={current!.matches}
                dateOf={(m) => m.aftrap}
                render={(m) => (
                  <ScoreRow
                    key={m.match_id}
                    to={amateurPaths.match(m.match_id)}
                    date={m.aftrap ? new Date(m.aftrap) : null}
                    home={{ name: m.thuisploeg, logo: m.thuis_logo, rank: places.get(m.thuis_team_id) }}
                    away={{ name: m.uitploeg, logo: m.uit_logo, rank: places.get(m.uit_team_id) }}
                    homeGoals={m.goals_thuis}
                    awayGoals={m.goals_uit}
                    status={m.status !== "gespeeld" && m.status !== "gepland" ? STATUS_SHORT[m.status] ?? m.status : null}
                  />
                )}
              />
            </div>
            {data.klassement.length > 0 && (
              <aside className="card rs-standings">
                <div className="rs-results-head">
                  <strong>Klassement</strong>
                </div>
                <table className="data compact">
                  <thead>
                    <tr>
                      <th className="num">#</th>
                      <th>Ploeg</th>
                      <th className="num">GS</th>
                      <th className="num">+/-</th>
                      <th className="num">Ptn</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.klassement.map((r) => (
                      <tr key={r.team_id}>
                        <td className="num">{r.positie}</td>
                        <td>
                          <Link to={amateurPaths.team(r.team_id)} className="amateur-team-link" title={`Vorm: ${r.vorm.join(" ")}`}>
                            <Crest src={r.logo_url} size={18} />
                            <span className="rs-standings-name">{r.naam}</span>
                          </Link>
                        </td>
                        <td className="num">{r.gespeeld}</td>
                        <td className="num">{r.saldo > 0 ? `+${r.saldo}` : r.saldo}</td>
                        <td className="num">
                          <strong>{r.punten}</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="rs-standings-form muted">
                  Vorm leider: <FormDots form={[...(data.klassement[0]?.vorm ?? [])].reverse()} />
                </div>
              </aside>
            )}
          </div>
        </>
      )}
    </div>
  );
}
