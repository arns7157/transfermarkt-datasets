import { CalendarDays, Download, Goal, MapPin, Search, Shield, Timer, Trophy, Users } from "lucide-react";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePageState } from "../pageMemory";
import { Link, useParams } from "react-router-dom";
import {
  getRbfaMatch,
  getRbfaPlayer,
  getRbfaReeks,
  getRbfaReeksen,
  getRbfaTeam,
  getRbfaTeams,
  searchRbfa,
  searchRbfaPlayers,
  type RbfaEvent,
  type RbfaLineupPlayer,
  type RbfaMatch,
  type RbfaMatchDetail,
  type RbfaPlayerSeason,
  type RbfaCareerRow,
  type RbfaReeks,
  type RbfaStanding,
  type RbfaTeamCard,
  type RbfaTeamRow,
  type RbfaPlayerFilters,
  type RbfaPlayerRow,
  type RbfaCardRisk,
  type RbfaSuspension,
  type RbfaSuspensions,
  type RbfaPreviewTeam,
  type RbfaRecord,
} from "../api";
import { downloadXlsx } from "../xlsx";
import BackLink from "../components/BackLink";
import { SoccerBall } from "../components/MatchIcons";
import FormDots from "../components/FormDots";
import { CardIcon, GoalIcon, SubIcon } from "../components/MatchTimeline";
import { sortParam, useSortState, useSortable, type SortKeys } from "../components/SortHeader";
import { LOCALE } from "../i18n";

/* Belgisch amateurvoetbal uit de RBFA-export (scripts/rbfa_to_duckdb.py):
   overzicht van de reeksen, klassement, wedstrijden, ploegen, wedstrijdverslag
   (tijdlijn + opstellingen) en spelers. Spelers hebben geen RBFA-id: hun
   pagina hangt aan ploeg + naam. */

export const amateurPaths = {
  home: "/amateur",
  teams: "/amateur/ploegen",
  players: "/amateur/spelers",
  reeks: (id: string) => `/amateur/reeksen/${encodeURIComponent(id)}`,
  team: (id: number) => `/amateur/ploegen/${id}`,
  match: (id: number) => `/amateur/wedstrijden/${id}`,
  player: (key: string) => `/amateur/spelers/${encodeURIComponent(key)}`,
};

const DAY = new Intl.DateTimeFormat(LOCALE, { weekday: "short", day: "numeric", month: "short" });
const DAY_LONG = new Intl.DateTimeFormat(LOCALE, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const TIME = new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit" });

export const REGIO_NL: Record<string, string> = { ACFF: "ACFF (Wallonië-Brussel)" };

const PROV_NL: Record<string, string> = {
  Antw: "Antwerpen",
  Limb: "Limburg",
  Ovl: "Oost-Vlaanderen",
  Wvl: "West-Vlaanderen",
  "Vl Brab": "Vlaams-Brabant",
};

/** "2 Provinciaal Antw A" -> "2e Provinciale Antwerpen A", "2de Afdeling Voetb Vl A" -> "2e Afdeling VV A". */
export function reeksLabel(r: { reeks: string; regio?: string | null }): string {
  const name = r.reeks.trim();
  const prov = /^(\d)\s*(?:Provinciaal|Prov\.|PROV\.)\s*(?:([A-H])\s+)?(.+?)(?:\s+([A-H]))?$/i.exec(name);
  if (prov) {
    const [, n, letterBefore, region, letterAfter] = prov;
    const letter = letterBefore ?? letterAfter;
    return `${n}e Provinciale ${PROV_NL[region] ?? region}${letter ? ` ${letter.toUpperCase()}` : ""}`;
  }
  return name
    .replace(/^(\d)(?:de|e)? Afdeling Voetb Vl/, "$1e Afdeling VV")
    .replace(/ Voetb Vl/, " VV");
}

export const REGIONS_ORDER = ["Voetbal Vlaanderen", "ACFF", "Waals-Brabant/Brussel", "Henegouwen", "Luik", "Luxemburg", "Namen"];

export function Crest({ src, size = 22 }: { src?: string | null; size?: number }) {
  const [failed, setFailed] = useState(false);
  return src && !failed ? (
    <img
      className="amateur-crest"
      src={src}
      alt=""
      loading="lazy"
      style={{ width: size, height: size }}
      onError={() => setFailed(true)}
    />
  ) : (
    <span className="amateur-crest" style={{ width: size, height: size }} />
  );
}

function TeamLink({ id, name, logo, size }: { id: number; name: string; logo?: string | null; size?: number }) {
  return (
    <Link to={amateurPaths.team(id)} className="amateur-team-link">
      <Crest src={logo} size={size} />
      <span>{name}</span>
    </Link>
  );
}

/* ---------- Schorsingen ---------- */

const REDEN: Record<RbfaSuspension["reden"], string> = {
  geel: "gele kaarten",
  "tweede geel": "tweede gele kaart",
  rood: "rode kaart",
};

function ReasonIcon({ s }: { s: RbfaSuspension }) {
  if (s.reden === "rood") return <CardIcon card="Red" />;
  if (s.reden === "tweede geel") return <CardIcon card="YellowRed" />;
  return (
    <span className="susp-yellows" title={`${s.gele_kaarten} gele kaarten`}>
      <CardIcon card="Yellow" />
      <b>{s.gele_kaarten}</b>
    </span>
  );
}

function nextLabel(s: { volgende_aftrap: string | null; tegen: string | null }): string {
  if (!s.volgende_aftrap) return "geen volgende wedstrijd gepland";
  return `${DAY.format(new Date(s.volgende_aftrap))}${s.tegen ? ` tegen ${s.tegen}` : ""}`;
}

/** Spelers op 1 gele kaart van een schorsing, gegroepeerd per ploeg. */
function riskGroups(rand: RbfaCardRisk[]) {
  const byTeam = new Map<number, RbfaCardRisk[]>();
  for (const r of rand) byTeam.set(r.team_id, [...(byTeam.get(r.team_id) ?? []), r]);
  return [...byTeam.values()]
    .map((rows) => ({
      ...rows[0],
      rows: [...rows].sort((x, y) => y.gele_kaarten - x.gele_kaarten || x.speler.localeCompare(y.speler)),
    }))
    .sort((x, y) => x.ploeg.localeCompare(y.ploeg));
}

/** Wie is (verwacht) geschorst voor de volgende wedstrijd, en wie staat op 1 gele kaart. */
function SuspensionsPanel({ data, showTeam = true }: { data: RbfaSuspensions; showTeam?: boolean }) {
  const { geschorst, op_de_rand: rand, drempel } = data;
  return (
    <div className="susp-wrap">
      <div className="card">
        <h3 className="card-title">{`Geschorst voor de volgende wedstrijd (${geschorst.length})`}</h3>
        {geschorst.length === 0 ? (
          <div className="muted">Niemand: geen schorsingen na de laatste speeldag.</div>
        ) : (
          <table className="data compact susp-table">
            <thead>
              <tr>
                <th>Speler</th>
                {showTeam && <th>Ploeg</th>}
                <th>Reden</th>
                <th>Volgende wedstrijd</th>
              </tr>
            </thead>
            <tbody>
              {geschorst.map((s) => (
                <tr key={`${s.team_id}-${s.speler_key ?? s.speler}`}>
                  <td>
                    {s.speler_key ? (
                      <Link to={amateurPaths.player(s.speler_key)}>
                        <strong>{s.speler}</strong>
                      </Link>
                    ) : (
                      <strong>{s.speler}</strong>
                    )}
                  </td>
                  {showTeam && (
                    <td>
                      <TeamLink id={s.team_id} name={s.ploeg} logo={s.logo_url} size={18} />
                    </td>
                  )}
                  <td>
                    <span className="susp-reason">
                      <ReasonIcon s={s} />
                      <span>
                        {s.reden === "geel" ? `${s.gele_kaarten}e gele kaart` : REDEN[s.reden]}
                        {s.kaart_aftrap && (
                          <span className="muted">
                            {" · "}
                            <Link to={amateurPaths.match(s.kaart_match_id)}>{DAY.format(new Date(s.kaart_aftrap))}</Link>
                          </span>
                        )}
                      </span>
                    </span>
                  </td>
                  <td>
                    {s.volgende_match_id ? (
                      <Link to={amateurPaths.match(s.volgende_match_id)}>{nextLabel(s)}</Link>
                    ) : (
                      <span className="muted">{nextLabel(s)}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="card">
        <h3 className="card-title">{`Op 1 gele kaart van een schorsing (${rand.length})`}</h3>
        {rand.length === 0 ? (
          <div className="muted">Niemand.</div>
        ) : (
          <div className="susp-groups">
            {riskGroups(rand).map((g) => (
              <div key={g.team_id} className="susp-group">
                {showTeam && (
                  <div className="susp-group-head">
                    <TeamLink id={g.team_id} name={g.ploeg} logo={g.logo_url} size={20} />
                    <span className="susp-group-count">{g.rows.length}</span>
                  </div>
                )}
                <div className="susp-group-next muted">
                  {g.volgende_match_id ? (
                    <Link to={amateurPaths.match(g.volgende_match_id)}>{`Volgende: ${nextLabel(g)}`}</Link>
                  ) : (
                    nextLabel(g)
                  )}
                </div>
                <ul className="susp-group-list">
                  {g.rows.map((r) => (
                    <li key={r.speler_key ?? r.speler}>
                      {r.speler_key ? <Link to={amateurPaths.player(r.speler_key)}>{r.speler}</Link> : <span>{r.speler}</span>}
                      <span className="susp-yellows" title={`${r.gele_kaarten} gele kaarten`}>
                        <CardIcon card="Yellow" />
                        <b>{r.gele_kaarten}</b>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
      <p className="muted susp-note">
        {`Verwacht op basis van de kaarten op de wedstrijdbladen, volgens het bondsreglement (B11.180-184): elke ${drempel}e gele kaart, een tweede gele kaart in dezelfde wedstrijd of een rode kaart in de laatste wedstrijd geeft een schorsing voor de volgende wedstrijd. Gele kaarten in een wedstrijd met een uitsluiting tellen niet mee, gele kaarten bij eerste elftallen van dezelfde club worden samengeteld, en ook trainers en afgevaardigden kunnen geschorst worden. Bij een rode kaart beslist het comité over de duur; bekerkaarten zitten niet in deze telling en de officiële beslissing van de bond kan afwijken.`}
      </p>
    </div>
  );
}

function Loading() {
  return (
    <div className="page-wide">
      <div className="skeleton" style={{ height: 140, borderRadius: 14, marginBottom: 20 }} />
      <div className="skeleton" style={{ height: 360, borderRadius: 14 }} />
    </div>
  );
}

function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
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

const played = (m: RbfaMatch) => m.goals_thuis != null && m.goals_uit != null;

function statusLabel(m: RbfaMatch): string | null {
  if (m.status === "gespeeld" || m.status === "gepland") return null;
  return m.status.charAt(0).toUpperCase() + m.status.slice(1);
}

/** Uitslag vanuit het standpunt van 1 ploeg. */
function resultFor(m: RbfaMatch, teamId: number): "W" | "D" | "L" | null {
  if (!played(m)) return null;
  const own = m.thuis_team_id === teamId ? m.goals_thuis! : m.goals_uit!;
  const opp = m.thuis_team_id === teamId ? m.goals_uit! : m.goals_thuis!;
  return own > opp ? "W" : own < opp ? "L" : "D";
}

/* ---------- Wedstrijdlijst (zelfde opmaak als de Uitslagen-pagina) ---------- */

function MatchRow({ m }: { m: RbfaMatch }) {
  const d = m.aftrap ? new Date(m.aftrap) : null;
  const done = played(m);
  const hw = done && m.goals_thuis! > m.goals_uit!;
  const aw = done && m.goals_uit! > m.goals_thuis!;
  const status = statusLabel(m);
  return (
    <li>
      <Link className="result-row" to={amateurPaths.match(m.match_id)} title="Bekijk de wedstrijd">
        <span className="result-date muted">
          {d ? (
            <>
              {DAY.format(d)}
              <small>{TIME.format(d)}</small>
            </>
          ) : (
            "-"
          )}
        </span>
        <span className={hw ? "result-side won" : "result-side"}>
          <span className="result-team right">
            <span className="result-team-name">{m.thuisploeg}</span>
            <Crest src={m.thuis_logo} />
          </span>
        </span>
        <span className={done ? "result-score" : "result-score upcoming"} title={status ?? undefined}>
          {done ? `${m.goals_thuis}-${m.goals_uit}` : status ? status.slice(0, 4) + "." : d ? TIME.format(d) : "-"}
        </span>
        <span className={aw ? "result-side won" : "result-side"}>
          <span className="result-team left">
            <Crest src={m.uit_logo} />
            <span className="result-team-name">{m.uitploeg}</span>
          </span>
        </span>
      </Link>
    </li>
  );
}

function MatchList({ matches }: { matches: RbfaMatch[] }) {
  return (
    <ul className="result-list">
      {matches.map((m) => (
        <MatchRow key={m.match_id} m={m} />
      ))}
    </ul>
  );
}

/** Wedstrijden per weekend (de export heeft geen speeldagnummer). */
function groupByWeekend(matches: RbfaMatch[]): { label: string; matches: RbfaMatch[] }[] {
  const groups = new Map<string, RbfaMatch[]>();
  for (const m of matches) {
    let key = "Datum onbekend";
    if (m.aftrap) {
      const d = new Date(m.aftrap);
      // Maandag van die week als sleutel: vrijdag-zondag horen samen.
      const monday = new Date(d);
      monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      key = monday.toISOString().slice(0, 10);
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(m);
  }
  return [...groups.entries()].map(([key, ms]) => {
    if (key === "Datum onbekend") return { label: key, matches: ms };
    const first = new Date(ms[0].aftrap!);
    const last = new Date(ms[ms.length - 1].aftrap!);
    const fmt = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "long" });
    const label = fmt.format(first) === fmt.format(last) ? fmt.format(first) : `${fmt.format(first)} - ${fmt.format(last)}`;
    return { label: `Weekend van ${label}`, matches: ms };
  });
}

/* ---------- Overzicht ---------- */

function AmateurSearch() {
  const [q, setQ] = usePageState("amateur-search", "");
  const [res, setRes] = useState<Awaited<ReturnType<typeof searchRbfa>> | null>(null);
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) {
      setRes(null);
      return;
    }
    const h = setTimeout(() => searchRbfa(t).then(setRes).catch(() => setRes(null)), 200);
    return () => clearTimeout(h);
  }, [q]);
  return (
    <div className="amateur-search">
      <label className="filter-search">
        <Search size={16} />
        <input type="search" placeholder="Zoek een speler of ploeg..." value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      {res && (
        <div className="card amateur-search-results">
          {res.ploegen.length === 0 && res.spelers.length === 0 && <div className="muted">Niets gevonden.</div>}
          {res.ploegen.map((p) => (
            <Link key={`t${p.team_id}`} to={amateurPaths.team(p.team_id)} className="amateur-search-row">
              <Crest src={p.logo_url} />
              <strong>{p.naam}</strong>
              <span className="muted">{reeksLabel(p)}</span>
            </Link>
          ))}
          {res.spelers.map((s) => (
            <Link key={s.speler_key} to={amateurPaths.player(s.speler_key)} className="amateur-search-row">
              <Crest src={s.logo_url} />
              <strong>{s.speler}</strong>
              <span className="muted">
                {s.ploeg} · {s.gespeeld} wedstr. · {s.doelpunten} goals
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function ReeksCard({ r }: { r: RbfaReeks }) {
  return (
    <div className="card card-hover amateur-reeks-card">
      <Link to={amateurPaths.reeks(r.reeks_id)} className="amateur-reeks-main">
      <div className="amateur-reeks-head">
        <strong>{reeksLabel(r)}</strong>
        <span className="amateur-level">{r.niveau}</span>
      </div>
      <div className="muted" style={{ fontSize: "0.82rem" }}>
        {REGIO_NL[r.regio] ?? r.regio} · {r.ploegen} ploegen
        {r.heeft_wedstrijden ? ` · ${r.gespeeld}/${r.wedstrijden} wedstrijden gespeeld` : " · nog geen wedstrijdgegevens"}
      </div>
      {r.leider && (
        <div className="amateur-reeks-leader">
          <Trophy size={14} />
          <Crest src={r.leider_logo} size={20} />
          <span>{r.leider}</span>
        </div>
      )}
      </Link>
      {(r.ploegen_lijst ?? []).length > 0 && (
        <div className="amateur-crest-strip">
          {r.ploegen_lijst!.map((t) => (
            <Link key={t.team_id} to={amateurPaths.team(t.team_id)} title={t.naam}>
              <Crest src={t.logo_url} size={24} />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function AmateurHome() {
  const { data, error } = useLoad(getRbfaReeksen, []);
  const [regio, setRegio] = usePageState("amateur-home-regio", "");
  const regios = useMemo(
    () =>
      [...new Set((data?.reeksen ?? []).map((r) => r.regio))].sort(
        (a, b) => (REGIONS_ORDER.indexOf(a) + 1 || 99) - (REGIONS_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b),
      ),
    [data],
  );
  const byLevel = useMemo(() => {
    const m = new Map<string, RbfaReeks[]>();
    for (const r of data?.reeksen ?? []) {
      if (regio && r.regio !== regio) continue;
      if (!m.has(r.niveau)) m.set(r.niveau, []);
      m.get(r.niveau)!.push(r);
    }
    return [...m.entries()];
  }, [data, regio]);

  if (error) return <div className="page-wide"><p className="error">{error}</p></div>;
  if (!data) return <Loading />;
  const last = data.laatste_wedstrijd ? new Date(data.laatste_wedstrijd) : null;

  return (
    <div className="page-wide">
      <div className="amateur-title-row">
        <h1>Amateurvoetbal België</h1>
        <AmateurViewToggle active="reeksen" />
      </div>
      <p className="subtitle">
        {data.reeksen.length} nationale en provinciale reeksen uit de RBFA-gegevens: ploegen en clubs, en waar beschikbaar
        klassement, uitslagen, opstellingen en spelerscijfers
        {last && ` · bijgewerkt tot ${DAY_LONG.format(last)}`}.
      </p>
      <div className="filter-toolbar amateur-home-toolbar">
        <AmateurSearch />
        <select className="result-country" value={regio} onChange={(e) => setRegio(e.target.value)} aria-label="Regio">
          <option value="">Alle regio's</option>
          {regios.map((r) => (
            <option key={r} value={r}>
              {REGIO_NL[r] ?? r}
            </option>
          ))}
        </select>
      </div>

      <p className="amateur-results-hint">
        Uitslagen per speelweek van elke reeks staan bij{" "}
        <Link to="/">Uitslagen</Link> (onderaan: Belgisch amateurvoetbal), of via de knop op elke reekspagina.
      </p>

      {byLevel.map(([niveau, reeksen]) => (
        <section key={niveau} style={{ marginBottom: 24 }}>
          <h2 className="amateur-level-title">{niveau}</h2>
          <div className="amateur-reeks-grid">
            {reeksen.map((r) => (
              <ReeksCard key={r.reeks_id} r={r} />
            ))}
          </div>
        </section>
      ))}

    </div>
  );
}

/* ---------- Reeks ---------- */

function StandingsTable({ rows, highlight }: { rows: RbfaStanding[]; highlight?: number }) {
  return (
    <div className="table-wrap">
      <table className="data compact amateur-standings">
        <thead>
          <tr>
            <th className="num">#</th>
            <th>Ploeg</th>
            <th className="num" title="Gespeeld">GS</th>
            <th className="num" title="Gewonnen">W</th>
            <th className="num" title="Gelijk">G</th>
            <th className="num" title="Verloren">V</th>
            <th className="num" title="Doelpunten voor - tegen">Doelp.</th>
            <th className="num" title="Doelsaldo">+/-</th>
            <th className="num">Ptn</th>
            <th>Vorm</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.team_id} className={r.team_id === highlight ? "amateur-highlight" : undefined}>
              <td className="num">{r.positie}</td>
              <td>
                <TeamLink id={r.team_id} name={r.naam} logo={r.logo_url} />
              </td>
              <td className="num">{r.gespeeld}</td>
              <td className="num">{r.gewonnen}</td>
              <td className="num">{r.gelijk}</td>
              <td className="num">{r.verloren}</td>
              <td className="num">
                {r.voor}-{r.tegen}
              </td>
              <td className="num">{r.saldo > 0 ? `+${r.saldo}` : r.saldo}</td>
              <td className="num">
                <strong>{r.punten}</strong>
              </td>
              <td>
                <FormDots form={[...r.vorm].reverse()} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const DOB = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "long", year: "numeric" });

function fmtDob(iso: string | null | undefined): string {
  return iso ? DOB.format(new Date(`${iso}T12:00:00`)) : "";
}

/** Leeftijd uit de Transfermarkt-koppeling; een ~ betekent enkel op naam gekoppeld. */
function AgeCell({ p }: { p: { leeftijd?: number | null; geboortedatum?: string | null; tm_zeker?: boolean | null } }) {
  if (p.leeftijd == null) return <span className="muted">-</span>;
  const title = `Geboren ${fmtDob(p.geboortedatum)} (Transfermarkt${p.tm_zeker ? "" : ", enkel op naam gekoppeld - niet zeker"})`;
  return (
    <span title={title} className={p.tm_zeker ? undefined : "muted"}>
      {p.tm_zeker ? "" : "~"}
      {p.leeftijd}
    </span>
  );
}

const PLAYER_KEYS: SortKeys<RbfaPlayerSeason> = {
  speler: (p) => p.speler,
  leeftijd: (p) => p.leeftijd ?? null,
  ploeg: (p) => p.ploeg ?? "",
  gespeeld: (p) => p.gespeeld,
  basis: (p) => p.basis,
  minuten: (p) => p.minuten,
  doelpunten: (p) => p.doelpunten,
  per90: (p) => (p.minuten && p.minuten >= 270 ? ((p.doelpunten ?? 0) * 90) / p.minuten : null),
  geel: (p) => p.geel,
  rood: (p) => p.rood,
};

function PlayersTable({ rows, showTeam, defaultSort = "doelpunten" }: { rows: RbfaPlayerSeason[]; showTeam?: boolean; defaultSort?: string }) {
  const [q, setQ] = usePageState("players-table-q", "");
  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? rows.filter((p) => `${p.speler} ${p.ploeg ?? ""}`.toLowerCase().includes(t)) : rows;
  }, [rows, q]);
  const sort = useSortable(filtered, PLAYER_KEYS, {
    textFields: ["speler", "ploeg"],
    defaults: [{ field: defaultSort, order: "desc" }],
    memoryKey: "players-table-sort",
  });
  return (
    <>
      <div className="filter-toolbar">
        <label className="filter-search">
          <Search size={16} />
          <input type="search" placeholder="Zoek een speler..." value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        {sort.chips()}
      </div>
      <div className="table-wrap">
        <table className="data compact">
          <thead>
            <tr>
              {sort.header("Speler", "speler")}
              {sort.header("Lft.", "leeftijd", true, "Leeftijd (geboortedatum via Transfermarkt)")}
              {showTeam && sort.header("Ploeg", "ploeg")}
              {sort.header("Wedstr.", "gespeeld", true, "Gespeeld (basis + ingevallen)")}
              {sort.header("Basis", "basis", true)}
              {sort.header("Minuten", "minuten", true)}
              {sort.header("Goals", "doelpunten", true)}
              {sort.header("Goals/90", "per90", true, "Doelpunten per 90 minuten (vanaf 270 minuten)")}
              {sort.header("Geel", "geel", true)}
              {sort.header("Rood", "rood", true)}
            </tr>
          </thead>
          <tbody>
            {sort.sorted.map((p) => {
              const per90 = PLAYER_KEYS.per90(p) as number | null;
              return (
                <tr key={p.speler_key}>
                  <td>
                    <Link to={amateurPaths.player(p.speler_key)}>{p.speler}</Link>
                    {(p.keeper ?? 0) > 0 && <span className="amateur-tag" title={`${p.keeper}x als doelman`}>DM</span>}
                    {(p.kapitein ?? 0) > 0 && <span className="amateur-tag" title={`${p.kapitein}x kapitein`}>C</span>}
                  </td>
                  <td className="num">
                    <AgeCell p={p} />
                  </td>
                  {showTeam && (
                    <td>
                      <TeamLink id={p.team_id} name={p.ploeg ?? ""} logo={p.logo_url} size={18} />
                    </td>
                  )}
                  <td className="num">{p.gespeeld ?? 0}</td>
                  <td className="num">{p.basis ?? 0}</td>
                  <td className="num">{(p.minuten ?? 0).toLocaleString(LOCALE)}</td>
                  <td className="num">
                    <strong>{p.doelpunten ?? 0}</strong>
                    {(p.penalties ?? 0) > 0 && <span className="muted"> ({p.penalties} pen.)</span>}
                  </td>
                  <td className="num">{per90 != null ? per90.toFixed(2).replace(".", ",") : "-"}</td>
                  <td className="num">{p.geel || ""}</td>
                  <td className="num">{p.rood || ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function FixturesView({ matches }: { matches: RbfaMatch[] }) {
  const done = matches.filter((m) => m.status !== "gepland");
  const todo = matches.filter((m) => m.status === "gepland");
  const [mode, setMode] = usePageState<"results" | "fixtures">("fixtures-mode", "results");
  const shown = mode === "results" ? [...done].reverse() : todo;
  const groups = groupByWeekend(mode === "results" ? [...done].sort((a, b) => (b.aftrap ?? "").localeCompare(a.aftrap ?? "")) : shown);
  return (
    <>
      <div className="seg-toggle" role="group" style={{ marginBottom: 14 }}>
        <button className={mode === "results" ? "active" : ""} onClick={() => setMode("results")}>
          Uitslagen ({done.length})
        </button>
        <button className={mode === "fixtures" ? "active" : ""} onClick={() => setMode("fixtures")}>
          Kalender ({todo.length})
        </button>
      </div>
      {groups.length === 0 && <div className="empty-state">Geen wedstrijden.</div>}
      <div className="amateur-weekends">
        {groups.map((g) => (
          <section key={g.label} className="card result-card">
            <div className="result-card-sub muted" style={{ marginTop: 0 }}>
              {g.label}
            </div>
            <MatchList matches={mode === "results" ? [...g.matches].reverse() : g.matches} />
          </section>
        ))}
      </div>
    </>
  );
}

export function AmateurReeksPage() {
  const { reeksId = "" } = useParams();
  const { data, error } = useLoad(() => getRbfaReeks(reeksId), [reeksId]);
  const [tab, setTab] = usePageState<"table" | "matches" | "players" | "teams" | "susp" | null>("reeks-tab", null);
  if (error) return <div className="page-wide"><p className="error">{error}</p></div>;
  if (!data) return <Loading />;
  const { reeks } = data;
  const hasData = data.klassement.length > 0 || data.wedstrijden.length > 0;
  const activeTab = tab ?? (hasData ? "table" : "teams");
  const topscorer = data.spelers[0];
  const goals = data.wedstrijden.filter(played).reduce((s, m) => s + m.goals_thuis! + m.goals_uit!, 0);
  const nPlayed = data.wedstrijden.filter(played).length;
  return (
    <div className="page-wide">
      <BackLink fallback={amateurPaths.home}>Amateurvoetbal</BackLink>
      <h1>{reeksLabel(reeks)}</h1>
      <div className="club-hero-meta amateur-chips" style={{ marginBottom: 18 }}>
        <span className="meta-chip">{reeks.niveau}</span>
        <span className="meta-chip">{REGIO_NL[reeks.regio] ?? reeks.regio}</span>
        <span className="meta-chip">{data.ploegen.length} ploegen</span>
        {hasData && (
          <Link className="meta-chip amateur-chip-accent" to={`/uitslagen/amateur/${encodeURIComponent(reeks.reeks_id)}`}>
            Uitslagen per speelweek →
          </Link>
        )}
      </div>
      {!hasData && (
        <p className="muted" style={{ marginTop: -6 }}>
          Van deze reeks zijn er nog geen wedstrijdgegevens: hieronder de ploegen en hun clubs.
        </p>
      )}
      {hasData && (
      <div className="stat-grid" style={{ marginBottom: 22 }}>
        <Tile icon={<Trophy size={13} />} label="Leider">
          {data.klassement[0] ? (
            <TeamLink id={data.klassement[0].team_id} name={data.klassement[0].naam} logo={data.klassement[0].logo_url} />
          ) : (
            "-"
          )}
        </Tile>
        <Tile icon={<Goal size={13} />} label="Topschutter">
          {topscorer ? (
            <>
              <Link to={amateurPaths.player(topscorer.speler_key)}>{topscorer.speler}</Link>
              <div className="muted" style={{ fontSize: "0.8rem" }}>
                {topscorer.doelpunten} goals ·{" "}
                <TeamLink id={topscorer.team_id} name={topscorer.ploeg ?? ""} logo={topscorer.logo_url} size={16} />
              </div>
            </>
          ) : (
            "-"
          )}
        </Tile>
        <Tile icon={<CalendarDays size={13} />} label="Gespeeld">
          {nPlayed} / {data.wedstrijden.length}
        </Tile>
        <Tile icon={<Goal size={13} />} label="Goals per wedstrijd">
          {nPlayed ? (goals / nPlayed).toFixed(2).replace(".", ",") : "-"}
        </Tile>
      </div>
      )}
      <div className="tab-bar">
        {hasData && (
          <>
            <button className={activeTab === "table" ? "active" : ""} onClick={() => setTab("table")}>
              Klassement
            </button>
            <button className={activeTab === "matches" ? "active" : ""} onClick={() => setTab("matches")}>
              Wedstrijden
            </button>
            <button className={activeTab === "players" ? "active" : ""} onClick={() => setTab("players")}>
              Spelers ({data.spelers.length})
            </button>
            <button className={activeTab === "susp" ? "active" : ""} onClick={() => setTab("susp")}>
              Schorsingen ({data.schorsingen.geschorst.length})
            </button>
          </>
        )}
        <button className={activeTab === "teams" ? "active" : ""} onClick={() => setTab("teams")}>
          Ploegen ({data.ploegen.length})
        </button>
      </div>
      <div className="tab-panel">
        {activeTab === "teams" && <TeamGrid teams={data.ploegen} />}
        {activeTab === "table" && (
          <div className="card">
            <StandingsTable rows={data.klassement} />
          </div>
        )}
        {activeTab === "matches" && <FixturesView matches={data.wedstrijden} />}
        {activeTab === "players" && (
          <div className="card">
            <PlayersTable rows={data.spelers} showTeam />
          </div>
        )}
        {activeTab === "susp" && <SuspensionsPanel data={data.schorsingen} />}
      </div>
    </div>
  );
}

function TeamGrid({ teams }: { teams: RbfaTeamCard[] }) {
  return (
    <div className="amateur-team-grid">
      {teams.map((t) => (
        <Link key={t.team_id} to={amateurPaths.team(t.team_id)} className="card card-hover amateur-team-card">
          <Crest src={t.logo_url} size={44} />
          <div style={{ minWidth: 0 }}>
            <strong>{t.naam}</strong>
            <div className="muted">
              {[t.terrein_gemeente ?? t.gemeente, t.stamnummer && `stamnr. ${t.stamnummer}`].filter(Boolean).join(" · ")}
            </div>
            {t.jeugdlabel && <div className="amateur-team-card-label">Jeugdlabel: {t.jeugdlabel}</div>}
          </div>
        </Link>
      ))}
    </div>
  );
}

function Tile({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="stat-tile">
      <div className="stat-label">
        {icon} {label}
      </div>
      <div className="stat-value amateur-tile-value">{children}</div>
    </div>
  );
}

/* ---------- Ploeg ---------- */

const NIVEAU_NL: Record<string, string> = {
  elite: "elite",
  national: "nationaal",
  interprovincial: "interprovinciaal",
  provincial: "provinciaal",
  regional: "regionaal",
};
const DISCIPLINE_NL: Record<string, string> = {
  football: "voetbal",
  futsal: "futsal",
  gfootball: "G-voetbal",
  beachsoccer: "beachsoccer",
  walkingfootball: "walking football",
};

function niveausNL(s: string): string {
  return s
    .split(",")
    .map((x) => NIVEAU_NL[x.trim()] ?? x.trim())
    .join(", ");
}

function disciplinesNL(s: string): string {
  return s
    .split(",")
    .map((x) => DISCIPLINE_NL[x.trim()] ?? x.trim())
    .join(", ");
}

function kitText(s: string | null): string | null {
  if (!s) return null;
  return s.replace(/shirt: /i, "shirt ").replace(/short: /i, "broek ").replace(/socks: /i, "kousen ");
}

function TeamMatches({ matches, teamId }: { matches: RbfaMatch[]; teamId: number }) {
  const sorted = [...matches].sort((a, b) => (a.aftrap ?? "").localeCompare(b.aftrap ?? ""));
  return (
    <div className="table-wrap">
      <table className="data compact">
        <thead>
          <tr>
            <th>Datum</th>
            <th></th>
            <th>Tegenstander</th>
            <th className="num">Uitslag</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((m) => {
            const home = m.thuis_team_id === teamId;
            const res = resultFor(m, teamId);
            const d = m.aftrap ? new Date(m.aftrap) : null;
            const status = statusLabel(m);
            return (
              <tr key={m.match_id}>
                <td className="muted">{d ? `${DAY.format(d)} ${TIME.format(d)}` : "-"}</td>
                <td className="muted">{home ? "Thuis" : "Uit"}</td>
                <td>
                  <TeamLink
                    id={home ? m.uit_team_id : m.thuis_team_id}
                    name={home ? m.uitploeg : m.thuisploeg}
                    logo={home ? m.uit_logo : m.thuis_logo}
                    size={18}
                  />
                </td>
                <td className="num">
                  <Link
                    to={amateurPaths.match(m.match_id)}
                    className={res ? `result-pill result-pill-${res}` : "muted"}
                    title="Wedstrijdverslag"
                  >
                    {res ? `${m.goals_thuis} - ${m.goals_uit}` : status ?? "bekijk"}
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function AmateurTeamPage() {
  const { teamId = "" } = useParams();
  const { data, error } = useLoad(() => getRbfaTeam(teamId), [teamId]);
  const reeks = useLoad(() => (data ? getRbfaReeks(data.ploeg.reeks_id) : Promise.resolve(null)), [data?.ploeg.reeks_id]);
  const [tab, setTab] = usePageState<"matches" | "squad" | "table" | "susp">("team-tab", "matches");
  if (error) return <div className="page-wide"><p className="error">{error}</p></div>;
  if (!data) return <Loading />;
  const { ploeg, club } = data;
  const hasData = data.wedstrijden.length > 0 || data.spelers.length > 0;
  const tid = Number(teamId);
  const form = data.wedstrijden
    .filter(played)
    .sort((a, b) => (a.aftrap ?? "").localeCompare(b.aftrap ?? ""))
    .slice(-5)
    .map((m) => resultFor(m, tid)!)
    .filter(Boolean);
  const scorers = [...data.spelers].sort((a, b) => (b.doelpunten ?? 0) - (a.doelpunten ?? 0));
  const address = club && [club.terrein, [club.terrein_postcode, club.terrein_gemeente].filter(Boolean).join(" ")].filter(Boolean).join(", ");

  return (
    <div className="page-wide">
      <BackLink fallback={amateurPaths.reeks(ploeg.reeks_id)}>Terug</BackLink>
      <div className="profile-hero">
        {ploeg.logo_url && <img className="crest-lg amateur-crest-lg" src={ploeg.logo_url} alt="" />}
        <div style={{ minWidth: 0 }}>
          <h1>{ploeg.naam}</h1>
          <div className="club-hero-meta amateur-chips">
            <Link className="meta-chip" to={amateurPaths.reeks(ploeg.reeks_id)}>
              {reeksLabel(ploeg)} · {ploeg.niveau}
            </Link>
            {club?.stamnummer && <span className="meta-chip">Stamnummer {club.stamnummer}</span>}
            {address && (
              <span className="meta-chip">
                <MapPin size={12} /> {address}
              </span>
            )}
            {club?.jeugdlabel && <span className="meta-chip">Jeugdlabel: {club.jeugdlabel}</span>}
            {club?.website && (
              <a className="meta-chip" href={club.website} target="_blank" rel="noreferrer">
                Website
              </a>
            )}
          </div>
        </div>
      </div>

      {hasData && (
      <div className="stat-grid" style={{ marginBottom: 22 }}>
        <Tile icon={<Trophy size={13} />} label="Stand">
          {ploeg.positie != null ? (
            <>
              {ploeg.positie}
              <span className="muted" style={{ fontSize: "0.9rem" }}> / {(ploeg as { ploegen?: number }).ploegen}</span>
              <div className="muted" style={{ fontSize: "0.8rem", fontWeight: 400 }}>
                {ploeg.punten} ptn · {ploeg.gewonnen}-{ploeg.gelijk}-{ploeg.verloren} · {ploeg.voor}-{ploeg.tegen}
              </div>
            </>
          ) : (
            "-"
          )}
        </Tile>
        <Tile icon={<CalendarDays size={13} />} label="Vorm">
          <FormDots form={form} size="md" />
        </Tile>
        <Tile icon={<Goal size={13} />} label="Topschutter">
          {scorers[0] && (scorers[0].doelpunten ?? 0) > 0 ? (
            <>
              <Link to={amateurPaths.player(scorers[0].speler_key)}>{scorers[0].speler}</Link>
              <div className="muted" style={{ fontSize: "0.8rem", fontWeight: 400 }}>{scorers[0].doelpunten} goals</div>
            </>
          ) : (
            "-"
          )}
        </Tile>
        <Tile icon={<Users size={13} />} label="Gebruikte spelers">
          {data.spelers.filter((p) => (p.gespeeld ?? 0) > 0).length}
        </Tile>
      </div>
      )}

      {club && (
        <div className="card amateur-club-card">
          <h3 className="card-title">
            <Shield size={15} /> Club
          </h3>
          <dl className="amateur-club-facts">
            {club.kleuren_thuis && (
              <div>
                <dt>Thuistenue</dt>
                <dd>{kitText(club.kleuren_thuis)}</dd>
              </div>
            )}
            {club.kleuren_uit && (
              <div>
                <dt>Uittenue</dt>
                <dd>{kitText(club.kleuren_uit)}</dd>
              </div>
            )}
            {club.aantal_ploegen != null && (
              <div>
                <dt>Ploegen</dt>
                <dd>
                  {club.aantal_ploegen} in totaal
                  {club.jeugdploegen ? ` · ${club.jeugdploegen} jeugd` : ""}
                  {club.vrouwenploegen ? ` · ${club.vrouwenploegen} vrouwen` : ""}
                  {club.g_voetbal_ploegen ? ` · ${club.g_voetbal_ploegen} G-voetbal` : ""}
                </dd>
              </div>
            )}
            {(club.straat || club.gemeente) && (
              <div>
                <dt>Adres</dt>
                <dd>{[club.straat, [club.postcode, club.gemeente].filter(Boolean).join(" ")].filter(Boolean).join(", ")}</dd>
              </div>
            )}
            {club.taal && (
              <div>
                <dt>Taal</dt>
                <dd>{club.taal}</dd>
              </div>
            )}
            {club.reeks_eerste_ploeg && (
              <div>
                <dt>Eerste ploeg speelt in</dt>
                <dd>
                  {reeksLabel({ reeks: club.reeks_eerste_ploeg })}
                  {club.niveau ? ` (${club.niveau})` : ""}
                </dd>
              </div>
            )}
            {club.niveaus_club && (
              <div>
                <dt>Niveaus in de club</dt>
                <dd>{niveausNL(club.niveaus_club)}</dd>
              </div>
            )}
            {club.disciplines && (
              <div>
                <dt>Disciplines</dt>
                <dd>{disciplinesNL(club.disciplines)}</dd>
              </div>
            )}
            {club.terrein_adres && (
              <div>
                <dt>Terrein</dt>
                <dd>
                  {[club.terrein, club.terrein_adres, [club.terrein_postcode, club.terrein_gemeente].filter(Boolean).join(" ")]
                    .filter(Boolean)
                    .join(", ")}
                </dd>
              </div>
            )}
            {club.stamnummer && (
              <div>
                <dt>Stamnummer</dt>
                <dd>{club.stamnummer}</dd>
              </div>
            )}
          </dl>
          {data.andere_ploegen.length > 0 && (
            <div className="amateur-other-teams">
              <dt>Andere ploegen van de club</dt>
              <div>
                {data.andere_ploegen.map((t) => (
                  <Link key={t.team_id} to={amateurPaths.team(t.team_id)} className="meta-chip">
                    <Crest src={t.logo_url} size={16} />
                    {t.naam} · {reeksLabel(t)}
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {!hasData ? (
        <div className="empty-state">
          Van {reeksLabel(ploeg)} zijn er nog geen wedstrijdgegevens. Bekijk de{" "}
          <Link to={amateurPaths.reeks(ploeg.reeks_id)}>andere ploegen in deze reeks</Link>.
        </div>
      ) : (
      <>
      <div className="tab-bar">
        <button className={tab === "matches" ? "active" : ""} onClick={() => setTab("matches")}>
          Wedstrijden
        </button>
        <button className={tab === "squad" ? "active" : ""} onClick={() => setTab("squad")}>
          Selectie ({data.spelers.length})
        </button>
        <button className={tab === "table" ? "active" : ""} onClick={() => setTab("table")}>
          Klassement
        </button>
        <button className={tab === "susp" ? "active" : ""} onClick={() => setTab("susp")}>
          Schorsingen ({data.schorsingen.geschorst.length})
        </button>
      </div>
      <div className="tab-panel">
        {tab === "matches" && (
          <div className="card">
            <TeamMatches matches={data.wedstrijden} teamId={tid} />
          </div>
        )}
        {tab === "squad" && (
          <div className="card">
            <PlayersTable rows={data.spelers} defaultSort="minuten" />
          </div>
        )}
        {tab === "table" && (
          <div className="card">
            {reeks.data ? <StandingsTable rows={reeks.data.klassement} highlight={tid} /> : <div className="muted">Laden...</div>}
          </div>
        )}
        {tab === "susp" && <SuspensionsPanel data={data.schorsingen} showTeam={false} />}
      </div>
      </>
      )}
    </div>
  );
}

/* ---------- Wedstrijd ---------- */

type TlItem =
  | { kind: "goal"; minute: number | null; home: boolean; e: RbfaEvent; score: [number, number] }
  | { kind: "card"; minute: number | null; home: boolean; e: RbfaEvent }
  | { kind: "sub"; minute: number | null; home: boolean; inn: RbfaEvent | null; out: RbfaEvent | null };

function buildTimeline(d: RbfaMatchDetail): TlItem[] {
  const homeId = d.wedstrijd.thuis_team_id;
  const items: TlItem[] = [];
  let h = 0;
  let a = 0;
  // Wissels: "in" en "out" van dezelfde ploeg in dezelfde minuut koppelen.
  const outs = new Map<string, RbfaEvent[]>();
  for (const e of d.events) {
    if (e.type === "out") {
      const k = `${e.team_id}-${e.minuut}`;
      if (!outs.has(k)) outs.set(k, []);
      outs.get(k)!.push(e);
    }
  }
  for (const e of d.events) {
    const home = e.team_id === homeId;
    if (e.type === "goal" || e.type === "penalty" || e.type === "owngoal") {
      // Eigen doelpunt telt voor de tegenstander en staat aan diens kant.
      const forHome = e.type === "owngoal" ? !home : home;
      if (forHome) h++;
      else a++;
      items.push({ kind: "goal", minute: e.minuut, home: forHome, e, score: [h, a] });
    } else if (e.type === "yellow" || e.type === "red" || e.type === "yellowred") {
      items.push({ kind: "card", minute: e.minuut, home, e });
    } else if (e.type === "in") {
      const out = outs.get(`${e.team_id}-${e.minuut}`)?.shift() ?? null;
      items.push({ kind: "sub", minute: e.minuut, home, inn: e, out });
    }
  }
  for (const rest of outs.values()) {
    for (const o of rest) items.push({ kind: "sub", minute: o.minuut, home: o.team_id === homeId, inn: null, out: o });
  }
  return items.sort((x, y) => (x.minute ?? 0) - (y.minute ?? 0));
}

const CARD_TYPE: Record<string, string> = { yellow: "Yellow", red: "Red", yellowred: "YellowRed" };

function PlayerName({ e }: { e: RbfaEvent | null }) {
  if (!e) return <span className="muted">?</span>;
  // geen spelerspagina (bv. kaart voor een trainer): enkel de naam
  if (!e.speler_key) return <span>{e.speler}</span>;
  return <Link to={amateurPaths.player(e.speler_key)}>{e.speler}</Link>;
}

function TlBody({ it }: { it: TlItem }) {
  if (it.kind === "goal") {
    return (
      <>
        <span className="tl-icon">
          <GoalIcon own={it.e.type === "owngoal"} />
        </span>
        <span className="tl-text">
          <strong>
            <PlayerName e={it.e} />
          </strong>
          {it.e.type === "owngoal" && <span className="muted"> (eigen doelpunt)</span>}
          {it.e.type === "penalty" && <span className="muted"> (strafschop)</span>}
        </span>
        <span className="tl-score">{it.score.join(" - ")}</span>
      </>
    );
  }
  if (it.kind === "card") {
    return (
      <>
        <span className="tl-icon">
          <CardIcon card={CARD_TYPE[it.e.type]} />
        </span>
        <span className="tl-text">
          <PlayerName e={it.e} />
        </span>
      </>
    );
  }
  return (
    <>
      <span className="tl-icon">
        <SubIcon />
      </span>
      <span className="tl-text">
        <span className="tl-in">
          <PlayerName e={it.inn} />
        </span>
        <small className="tl-out">
          <PlayerName e={it.out} />
        </small>
      </span>
    </>
  );
}

function Timeline({ d }: { d: RbfaMatchDetail }) {
  const items = buildTimeline(d);
  if (!items.length) return <div className="muted">Geen wedstrijdverloop beschikbaar.</div>;
  // Nieuwste bovenaan: einde van de match eerst, aftrap onderaan.
  const rev = [...items].reverse();
  const hasSecond = rev.some((i) => (i.minute ?? 0) > 45);
  const firstHalfStart = rev.findIndex((i) => (i.minute ?? 0) <= 45);
  const breakAt = hasSecond ? (firstHalfStart < 0 ? rev.length : firstHalfStart) : -1;
  const rust = (
    <li className="tl-half">
      <span>Rust</span>
    </li>
  );
  return (
    <ol className="match-timeline">
      <li className="tl-half">
        <span>
          Einde · {d.wedstrijd.goals_thuis} - {d.wedstrijd.goals_uit}
        </span>
      </li>
      {rev.map((it, i) => (
        <Fragment key={i}>
          {i === breakAt && breakAt > 0 && rust}
          <li className={`tl-row ${it.home ? "home" : "away"} tl-${it.kind === "sub" ? "substitution" : it.kind}`}>
            <div className="tl-side home">{it.home && <TlBody it={it} />}</div>
            <span className="tl-minute">{it.minute != null ? `${it.minute}'` : "-"}</span>
            <div className="tl-side away">{!it.home && <TlBody it={it} />}</div>
          </li>
        </Fragment>
      ))}
      {breakAt === rev.length && rust}
    </ol>
  );
}

function LineupIcons({ p }: { p: RbfaLineupPlayer }) {
  const goals = (p.goals ?? 0) + (p.penalties ?? 0);
  return (
    <span className="amateur-lineup-icons">
      {Array.from({ length: goals }, (_, i) => (
        <GoalIcon key={`g${i}`} />
      ))}
      {Array.from({ length: p.eigen_goals ?? 0 }, (_, i) => (
        <span key={`o${i}`} title="Eigen doelpunt">
          <GoalIcon own />
        </span>
      ))}
      {(p.rood ?? 0) > 0 ? (
        <CardIcon card={(p.geel ?? 0) > 0 ? "YellowRed" : "Red"} />
      ) : (p.geel ?? 0) > 0 ? (
        <CardIcon card="Yellow" />
      ) : null}
      {p.uit_minuut != null && (
        <span className="amateur-sub out" title={`Gewisseld in minuut ${p.uit_minuut}`}>
          ↓{p.uit_minuut}'
        </span>
      )}
      {p.in_minuut != null && (
        <span className="amateur-sub in" title={`Ingevallen in minuut ${p.in_minuut}`}>
          ↑{p.in_minuut}'
        </span>
      )}
    </span>
  );
}

function LineupTable({ players }: { players: RbfaLineupPlayer[] }) {
  return (
    <table className="data compact lineup-table">
      <tbody>
        {players.map((p) => (
          <tr key={p.speler_key}>
            <td className="num muted" style={{ width: 30 }}>
              {p.rugnummer}
            </td>
            <td>
              <Link to={amateurPaths.player(p.speler_key)}>{p.speler}</Link>
              {p.keeper && <span className="amateur-tag" title="Doelman">DM</span>}
              {p.kapitein && <span className="amateur-tag" title="Kapitein">C</span>}
            </td>
            <td className="num">
              <LineupIcons p={p} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* ---------- Voorbeschouwing (geplande wedstrijd) ---------- */

type Side = { id: number; name: string; logo?: string | null; home: boolean };

const ppg = (r: RbfaRecord) => (r.gespeeld ? (r.punten / r.gespeeld).toFixed(2) : "-");
const wgv = (r: { gewonnen: number; gelijk: number; verloren: number }) => `${r.gewonnen}W ${r.gelijk}G ${r.verloren}V`;

function PreviewForm({ t }: { t: RbfaPreviewTeam }) {
  if (t.vorm.length === 0) return <span className="muted">-</span>;
  return (
    <span className="form-dots md">
      {[...t.vorm].reverse().map((m) => (
        <Link
          key={m.match_id}
          to={amateurPaths.match(m.match_id)}
          className={`form-dot form-${m.uitslag}`}
          title={`${m.thuis ? "thuis" : "uit"} tegen ${m.tegen}: ${m.voor}-${m.tegen_goals}`}
        >
          {m.uitslag === "W" ? "W" : m.uitslag === "D" ? "G" : "V"}
        </Link>
      ))}
    </span>
  );
}

/** Rij in de vergelijking: waarde thuisploeg | label | waarde uitploeg; de betere kant wordt gemarkeerd. */
function CompareRow({ label, home, away, better }: { label: string; home: ReactNode; away: ReactNode; better?: -1 | 0 | 1 }) {
  return (
    <div className="preview-row">
      <div className={`preview-val home${better === -1 ? " best" : ""}`}>{home}</div>
      <div className="preview-label muted">{label}</div>
      <div className={`preview-val away${better === 1 ? " best" : ""}`}>{away}</div>
    </div>
  );
}

const cmp = (a: number, b: number, higherIsBetter = true): -1 | 0 | 1 =>
  a === b ? 0 : (a > b) === higherIsBetter ? -1 : 1;

function MatchPreview({ d, sides }: { d: RbfaMatchDetail; sides: Side[] }) {
  const v = d.voorbeschouwing!;
  const [h, a] = [v.ploegen.find((p) => p.thuis), v.ploegen.find((p) => !p.thuis)];
  const geschorst = d.geschorst ?? [];
  return (
    <div className="card match-preview">
      <h3 className="card-title">Voorbeschouwing</h3>
      {h && a && (
        <div className="preview-compare">
          <div className="preview-row preview-head">
            <div className="preview-val home">
              <Crest src={sides[0].logo} size={22} /> <strong>{sides[0].name}</strong>
            </div>
            <div />
            <div className="preview-val away">
              <Crest src={sides[1].logo} size={22} /> <strong>{sides[1].name}</strong>
            </div>
          </div>
          {h.stand && a.stand && (
            <>
              <CompareRow
                label="Klassement"
                home={`${h.stand.positie}e · ${h.stand.punten} ptn`}
                away={`${a.stand.positie}e · ${a.stand.punten} ptn`}
                better={cmp(h.stand.positie, a.stand.positie, false)}
              />
              <CompareRow label="Winst / gelijk / verlies" home={wgv(h.stand)} away={wgv(a.stand)} />
              <CompareRow
                label="Doelpunten"
                home={`${h.stand.voor}-${h.stand.tegen} (${h.stand.saldo > 0 ? "+" : ""}${h.stand.saldo})`}
                away={`${a.stand.voor}-${a.stand.tegen} (${a.stand.saldo > 0 ? "+" : ""}${a.stand.saldo})`}
                better={cmp(h.stand.saldo, a.stand.saldo)}
              />
            </>
          )}
          <CompareRow label="Vorm (laatste 5)" home={<PreviewForm t={h} />} away={<PreviewForm t={a} />} />
          <CompareRow
            label="Punten per wedstrijd, laatste 5"
            home={ppg(h.laatste5)}
            away={ppg(a.laatste5)}
            better={cmp(h.laatste5.punten, a.laatste5.punten)}
          />
          <CompareRow
            label="Thuis / uit dit seizoen"
            home={`${wgv(h.thuis_uit)} · ${ppg(h.thuis_uit)} ptn/wed. (thuis)`}
            away={`${wgv(a.thuis_uit)} · ${ppg(a.thuis_uit)} ptn/wed. (uit)`}
            better={h.thuis_uit.gespeeld && a.thuis_uit.gespeeld ? cmp(h.thuis_uit.punten / h.thuis_uit.gespeeld, a.thuis_uit.punten / a.thuis_uit.gespeeld) : 0}
          />
          <CompareRow
            label="Kaarten"
            home={
              <span className="preview-cards">
                <CardIcon card="Yellow" /> {h.geel} <CardIcon card="Red" /> {h.rood}
              </span>
            }
            away={
              <span className="preview-cards">
                <CardIcon card="Yellow" /> {a.geel} <CardIcon card="Red" /> {a.rood}
              </span>
            }
          />
        </div>
      )}

      <div className="preview-cols">
        {sides.map((side) => {
          const t = v.ploegen.find((p) => p.team_id === side.id);
          const susp = geschorst.filter((g) => g.team_id === side.id);
          const risk = v.op_de_rand.filter((r) => r.team_id === side.id);
          return (
            <div key={String(side.home)} className="preview-side">
              <div className="susp-match-team">
                <Crest src={side.logo} size={18} /> {side.name}
              </div>
              <div className="preview-sub">Geschorst</div>
              {susp.length === 0 ? (
                <div className="muted">Niemand</div>
              ) : (
                susp.map((g) => (
                  <div key={g.speler_key ?? g.speler} className="susp-risk-row">
                    <ReasonIcon s={g} />
                    {g.speler_key ? <Link to={amateurPaths.player(g.speler_key)}>{g.speler}</Link> : <span>{g.speler}</span>}
                    <span className="muted">{g.reden === "geel" ? `${g.gele_kaarten}e gele kaart` : REDEN[g.reden]}</span>
                  </div>
                ))
              )}
              <div className="preview-sub">Op 1 gele kaart van een schorsing</div>
              {risk.length === 0 ? (
                <div className="muted">Niemand</div>
              ) : (
                risk.map((r) => (
                  <div key={r.speler_key ?? r.speler} className="susp-risk-row">
                    <span className="susp-yellows">
                      <CardIcon card="Yellow" />
                      <b>{r.gele_kaarten}</b>
                    </span>
                    {r.speler_key ? <Link to={amateurPaths.player(r.speler_key)}>{r.speler}</Link> : <span>{r.speler}</span>}
                  </div>
                ))
              )}
              <div className="preview-sub">Topschutters</div>
              {!t || t.topschutters.length === 0 ? (
                <div className="muted">Nog geen doelpunten</div>
              ) : (
                t.topschutters.map((p) => (
                  <div key={p.speler_key} className="susp-risk-row">
                    <SoccerBall size={14} />
                    <Link to={amateurPaths.player(p.speler_key)}>{p.speler}</Link>
                    <span className="muted">{`${p.doelpunten} goals in ${p.gespeeld} wedstrijden`}</span>
                  </div>
                ))
              )}
            </div>
          );
        })}
      </div>

      <div className="preview-sub">{`Onderlinge duels (${v.onderling.length})`}</div>
      {v.onderling.length === 0 ? (
        <div className="muted">Nog geen onderlinge duels in de beschikbare data.</div>
      ) : (
        <MatchList matches={v.onderling} />
      )}

      {v.scheidsrechter && (
        <>
          <div className="preview-sub">{`Scheidsrechter: ${v.scheidsrechter.naam}`}</div>
          <div className="muted">
            {`${v.scheidsrechter.wedstrijden} wedstrijden geleid · ${v.scheidsrechter.geel_per_match} gele en ${v.scheidsrechter.rood_per_match} rode kaarten per wedstrijd · ${v.scheidsrechter.goals_per_match} doelpunten per wedstrijd · ${v.scheidsrechter.thuiszeges_pct}% thuiszeges`}
          </div>
        </>
      )}
      {geschorst.length + v.op_de_rand.length > 0 && (
        <p className="muted susp-note">
          Schorsingen zijn een verwachting op basis van de kaarten op de wedstrijdbladen; de officiële beslissing van de bond kan afwijken.
        </p>
      )}
    </div>
  );
}

export function AmateurMatchPage() {
  const { matchId = "" } = useParams();
  const { data, error } = useLoad(() => getRbfaMatch(matchId), [matchId]);
  const [tab, setTab] = usePageState<"timeline" | "lineups">("match-tab", "timeline");
  if (error) return <div className="page-wide"><p className="error">{error}</p></div>;
  if (!data) return <Loading />;
  const w = data.wedstrijd;
  const d = w.aftrap ? new Date(w.aftrap) : null;
  const done = played(w);
  const scorers = (home: boolean) =>
    buildTimeline(data)
      .filter((i): i is Extract<TlItem, { kind: "goal" }> => i.kind === "goal" && i.home === home)
      .map((i) => `${i.e.speler} ${i.minute}'${i.e.type === "penalty" ? " (pen.)" : i.e.type === "owngoal" ? " (e.d.)" : ""}`);
  const sides = [
    { id: w.thuis_team_id, name: w.thuisploeg, logo: w.thuis_logo, home: true },
    { id: w.uit_team_id, name: w.uitploeg, logo: w.uit_logo, home: false },
  ];
  const hasLineups = data.opstellingen.length > 0;
  const hasEvents = data.events.length > 0;
  const activeTab = tab === "timeline" && !hasEvents && hasLineups ? "lineups" : tab;

  return (
    <div className="page-wide">
      <BackLink fallback={amateurPaths.reeks(w.reeks_id)}>Terug</BackLink>
      <div className="match-detail">
        <div className="card match-scoreboard-card">
          <div className="match-meta-top">
            <Link to={amateurPaths.reeks(w.reeks_id)} className="match-meta-competition">
              <strong>{reeksLabel({ reeks: w.reeks ?? "" })}</strong>
            </Link>
            {d && (
              <span className="muted">
                · {DAY_LONG.format(d)} {TIME.format(d)}
              </span>
            )}
          </div>
          <div className="match-scoreboard">
            {sides.map((s, i) => (
              <Fragment key={s.id}>
                {i === 1 && (
                  <div className="score">
                    <div>{done ? `${w.goals_thuis} - ${w.goals_uit}` : "-"}</div>
                    <span className="muted">{statusLabel(w) ?? (done ? "Einde" : "Nog te spelen")}</span>
                  </div>
                )}
                <div className={`team ${s.home ? "home" : "away"}`}>
                  <div className="team-line">
                    {!s.home && <Crest src={s.logo} size={44} />}
                    <span>
                      <Link to={amateurPaths.team(s.id)}>{s.name}</Link>
                    </span>
                    {s.home && <Crest src={s.logo} size={44} />}
                  </div>
                  <div className={`match-scorers ${s.home ? "right" : "left"} muted`}>
                    {scorers(s.home).map((t, j) => (
                      <div key={j}>{t}</div>
                    ))}
                  </div>
                </div>
              </Fragment>
            ))}
          </div>
          <div className="match-meta-bottom muted">
            {w.terrein && (
              <span>
                <MapPin size={12} /> {w.terrein}
                {w.gemeente ? `, ${w.gemeente}` : ""}
                {w.kunstgras ? " · kunstgras" : ""}
              </span>
            )}
            {w.scheidsrechter && (
              <span>
                Scheidsrechter: {w.scheidsrechter}
                {(w.assistent_1 || w.assistent_2) && ` (assistenten: ${[w.assistent_1, w.assistent_2].filter(Boolean).join(", ")})`}
              </span>
            )}
          </div>
        </div>

        {data.voorbeschouwing && <MatchPreview d={data} sides={sides} />}

        {!hasEvents && !hasLineups ? (
          !data.voorbeschouwing && <div className="empty-state">Nog geen wedstrijdverslag beschikbaar.</div>
        ) : (
          <>
            <div className="tab-bar match-tabs">
              {hasEvents && (
                <button className={activeTab === "timeline" ? "active" : ""} onClick={() => setTab("timeline")}>
                  Tijdlijn
                </button>
              )}
              {hasLineups && (
                <button className={activeTab === "lineups" ? "active" : ""} onClick={() => setTab("lineups")}>
                  Opstellingen
                </button>
              )}
            </div>
            {activeTab === "timeline" && (
              <div className="card">
                <Timeline d={data} />
              </div>
            )}
            {activeTab === "lineups" && (
              <div className="card">
                <div className="match-lineups">
                  {sides.map((s) => {
                    const ps = data.opstellingen.filter((p) => p.team_id === s.id);
                    const starters = ps.filter((p) => p.basis);
                    const bench = ps.filter((p) => !p.basis);
                    return (
                      <div key={s.id}>
                        <div className="lineup-head">
                          <Crest src={s.logo} />
                          <strong>{s.name}</strong>
                        </div>
                        <LineupTable players={starters} />
                        {bench.length > 0 && (
                          <>
                            <div className="amateur-bench-title muted">Bank</div>
                            <LineupTable players={bench} />
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* ---------- Speler ---------- */

const seasonLabel = (y: number) => `${y}/${String(y + 1).slice(2)}`;

/** Loopbaan uit de Transfermarkt-kernen: elk seizoen bij een club uit de nationale amateurreeksen (vanaf 2012). */
function CareerCard({ rows, tmUrl, tmStale }: { rows: RbfaCareerRow[]; tmUrl?: string | null; tmStale?: string | null }) {
  const first = rows[rows.length - 1];
  const known = new Set(rows.map((r) => r.club));
  const origin = first?.vorige_club && !known.has(first.vorige_club) ? first.vorige_club : null;
  const clubs = new Set(rows.map((r) => r.club)).size;
  return (
    <div className="card" style={{ marginBottom: 22 }}>
      <h3 className="card-title">
        Loopbaan{" "}
        <span className="muted" style={{ fontWeight: 400, fontSize: "0.85rem" }}>
          · {clubs} club{clubs === 1 ? "" : "s"} in {new Set(rows.map((r) => r.seizoen)).size} seizoenen
        </span>
      </h3>
      <div className="table-wrap">
        <table className="data compact">
          <thead>
            <tr>
              <th>Seizoen</th>
              <th>Club</th>
              <th>Reeks</th>
              <th className="num">Nr.</th>
              <th>Bron</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const newSeason = i === 0 || rows[i - 1].seizoen !== r.seizoen;
              return (
                <tr key={`${r.seizoen}-${r.tm_club_id ?? r.rbfa_team_id}`} className={newSeason ? undefined : "amateur-career-same"}>
                  <td className="muted">{newSeason ? seasonLabel(r.seizoen) : ""}</td>
                  <td>
                    {r.rbfa_team_id ? (
                      <TeamLink id={r.rbfa_team_id} name={r.club} logo={r.logo_url} size={18} />
                    ) : (
                      <span className="amateur-team-link">
                        <Crest src={r.logo_url} size={18} />
                        {r.club}
                      </span>
                    )}
                  </td>
                  <td>
                    {r.bron === "rbfa" && r.reeks_id ? (
                      <Link to={amateurPaths.reeks(r.reeks_id)} className="amateur-level">
                        {reeksLabel({ reeks: r.reeks ?? "", regio: r.regio })}
                      </Link>
                    ) : r.reeks ? (
                      <span className="amateur-level">{r.reeks}</span>
                    ) : (
                      <span className="muted" title="De club speelde dat seizoen niet in de nationale amateurreeksen: provinciaal of prof">
                        provinciaal of prof
                      </span>
                    )}
                  </td>
                  <td className="num">{r.rugnummer ?? ""}</td>
                  <td className="muted" title={r.bron === "rbfa" ? "Uit de RBFA-wedstrijdbladen van dit seizoen" : "Uit de kern op Transfermarkt"}>
                    {r.bron === "rbfa" ? "RBFA" : "TM"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: "0.8rem", margin: "10px 2px 0" }}>
        {tmStale && (
          <>
            Transfermarkt vermeldt dit seizoen nog <strong>{tmStale}</strong>, maar volgens de RBFA-wedstrijdbladen speelt deze speler nu
            hier.{" "}
          </>
        )}
        {origin && <>Daarvoor: {origin}. </>}
        Vorige seizoenen: kernen op Transfermarkt bij clubs uit de nationale amateurreeksen sinds 2012 (reeksnamen in de
        huidige benaming); Transfermarkt zet een speler soms nog in de kern van een seizoen waarin hij al vertrokken was.
        {tmUrl && (
          <>
            {" "}Volledige loopbaan op{" "}
            <a href={tmUrl} target="_blank" rel="noreferrer">
              Transfermarkt ↗
            </a>
          </>
        )}
      </p>
    </div>
  );
}

export function AmateurPlayerPage() {
  const { playerKey = "" } = useParams();
  const { data, error } = useLoad(() => getRbfaPlayer(playerKey), [playerKey]);
  if (error) return <div className="page-wide"><p className="error">{error}</p></div>;
  if (!data) return <Loading />;
  const s = data.speler;
  const goals = s.doelpunten ?? 0;
  const minutes = s.minuten ?? 0;
  return (
    <div className="page-wide">
      <BackLink fallback={amateurPaths.team(s.team_id)}>Terug</BackLink>
      <div className="profile-hero">
        {s.logo_url && <img className="crest-lg amateur-crest-lg" src={s.logo_url} alt="" />}
        <div style={{ minWidth: 0 }}>
          <h1>{s.speler}</h1>
          <div className="club-hero-meta amateur-chips">
            <Link className="meta-chip" to={amateurPaths.team(s.team_id)}>
              <Crest src={s.logo_url} size={16} />
              {s.ploeg}
            </Link>
            <Link className="meta-chip" to={amateurPaths.reeks(s.reeks_id)}>
              {reeksLabel(s)} · {s.niveau}
            </Link>
            {(s.keeper ?? 0) > 0 && <span className="meta-chip">Doelman ({s.keeper}x)</span>}
            {(s.kapitein ?? 0) > 0 && <span className="meta-chip">Kapitein ({s.kapitein}x)</span>}
          </div>
          {s.geboortedatum && (
            <div className="club-hero-meta amateur-chips" style={{ marginTop: 6 }}>
              <span className="meta-chip" title={s.tm_zeker ? undefined : "Enkel op naam gekoppeld aan Transfermarkt - niet zeker"}>
                {s.leeftijd} jaar · {fmtDob(s.geboortedatum)}
                {!s.tm_zeker && " (?)"}
              </span>
              {s.nationaliteit && <span className="meta-chip">{s.nationaliteit.replace(/; /g, " / ")}</span>}
              {s.tm_positie && <span className="meta-chip">{s.tm_positie}</span>}
              {s.lengte_cm && <span className="meta-chip">{(s.lengte_cm / 100).toFixed(2).replace(".", ",")} m</span>}
              {s.voet && <span className="meta-chip">{s.voet}voetig</span>}
              {s.tm_url && (
                <a className="meta-chip" href={s.tm_url} target="_blank" rel="noreferrer">
                  Transfermarkt ↗
                </a>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="stat-grid" style={{ marginBottom: 22 }}>
        <Tile icon={<CalendarDays size={13} />} label="Wedstrijden">
          {s.gespeeld ?? 0}
          <div className="muted" style={{ fontSize: "0.8rem", fontWeight: 400 }}>
            {s.basis ?? 0} basis · {s.ingevallen ?? 0} ingevallen · {s.op_wedstrijdblad ?? 0} op het blad
          </div>
        </Tile>
        <Tile icon={<Timer size={13} />} label="Minuten">
          {minutes.toLocaleString(LOCALE)}
        </Tile>
        <Tile icon={<Goal size={13} />} label="Doelpunten">
          {goals}
          <div className="muted" style={{ fontSize: "0.8rem", fontWeight: 400 }}>
            {goals > 0 && minutes > 0 ? `1 per ${Math.round(minutes / goals)} min.` : ""}
            {(s.penalties ?? 0) > 0 ? ` · ${s.penalties} strafschop${s.penalties === 1 ? "" : "pen"}` : ""}
          </div>
        </Tile>
        <Tile icon={<Shield size={13} />} label="Kaarten">
          <span className="amateur-cards">
            <CardIcon card="Yellow" /> {s.geel ?? 0}
            <CardIcon card="Red" /> {s.rood ?? 0}
          </span>
        </Tile>
      </div>
      {data.historiek.length > 0 && <CareerCard rows={data.historiek} tmUrl={s.tm_url} tmStale={data.tm_afwijkend} />}
      <div className="card">
        <h3 className="card-title">Wedstrijden</h3>
        <div className="table-wrap">
          <table className="data compact">
            <thead>
              <tr>
                <th>Datum</th>
                <th>Wedstrijd</th>
                <th className="num">Uitslag</th>
                <th className="num">Min.</th>
                <th>In / uit</th>
                <th className="num">Goals</th>
                <th>Kaarten</th>
              </tr>
            </thead>
            <tbody>
              {data.wedstrijden.map((m) => {
                const res = resultFor(m, s.team_id);
                const d = m.aftrap ? new Date(m.aftrap) : null;
                const g = (m.goals ?? 0) + (m.penalties ?? 0);
                return (
                  <tr key={m.match_id}>
                    <td className="muted">{d ? DAY.format(d) : "-"}</td>
                    <td>
                      <span className="amateur-fixture">
                        <Link to={amateurPaths.team(m.thuis_team_id)} className={m.thuis ? "amateur-team-link amateur-own" : "amateur-team-link"}>
                          <Crest src={m.thuis_logo} size={18} />
                          <span>{m.thuisploeg}</span>
                        </Link>
                        <span className="muted">-</span>
                        <Link to={amateurPaths.team(m.uit_team_id)} className={!m.thuis ? "amateur-team-link amateur-own" : "amateur-team-link"}>
                          <Crest src={m.uit_logo} size={18} />
                          <span>{m.uitploeg}</span>
                        </Link>
                      </span>
                    </td>
                    <td className="num">
                      <Link to={amateurPaths.match(m.match_id)} className={res ? `result-pill result-pill-${res}` : "muted"}>
                        {res ? `${m.goals_thuis} - ${m.goals_uit}` : "bekijk"}
                      </Link>
                    </td>
                    <td className="num">{m.minuten ?? 0}'</td>
                    <td className="muted">
                      {m.basis ? "Basis" : m.in_minuut != null ? `In ${m.in_minuut}'` : "Bank"}
                      {m.uit_minuut != null ? ` · uit ${m.uit_minuut}'` : ""}
                    </td>
                    <td className="num">
                      {g > 0 ? <strong>{g}</strong> : ""}
                      {(m.eigen_goals ?? 0) > 0 && <span className="muted"> (e.d.)</span>}
                    </td>
                    <td>
                      {(m.rood ?? 0) > 0 ? (
                        <CardIcon card={(m.geel ?? 0) > 0 ? "YellowRed" : "Red"} />
                      ) : (m.geel ?? 0) > 0 ? (
                        <CardIcon card="Yellow" />
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ---------- Alle ploegen (sorteerbare lijst) ---------- */

/** Overzicht <-> lijst van alle ploegen. */
function AmateurViewToggle({ active }: { active: "reeksen" | "ploegen" | "spelers" }) {
  return (
    <div className="seg-toggle amateur-view-toggle" role="group" aria-label="Weergave">
      <Link className={active === "reeksen" ? "active" : ""} to={amateurPaths.home}>
        Reeksen
      </Link>
      <Link className={active === "ploegen" ? "active" : ""} to={amateurPaths.teams}>
        Alle ploegen
      </Link>
      <Link className={active === "spelers" ? "active" : ""} to={amateurPaths.players}>
        Alle spelers
      </Link>
    </div>
  );
}

// Jeugdlabels van hoog naar laag (Voetbal Vlaanderen: Elite 1-2, 4-1 sterren;
// ACFF: goud, zilver, brons, basic quality ...).
const YOUTH_LABEL_RANK: Record<string, number> = {
  "Elite 1": 12,
  "Elite 2": 11,
  Goud: 9,
  "4 sterren": 9,
  Zilver: 8,
  "3 sterren": 8,
  Brons: 7,
  "2 sterren": 7,
  "1 ster": 6,
  "Basic Quality label Gew": 5,
  "Basic Quality label Prov": 4,
  Groeiclub: 3,
  "Getuigschrift van deelname": 2,
};

const youthRank = (label: string | null) => (label ? (YOUTH_LABEL_RANK[label] ?? 1) : null);

const PROVINCE_ORDER = [
  "Antwerpen",
  "Limburg",
  "Oost-Vlaanderen",
  "Vlaams-Brabant",
  "West-Vlaanderen",
  "Brussel",
  "Waals-Brabant",
  "Henegouwen",
  "Luik",
  "Luxemburg",
  "Namen",
];

const TEAM_KEYS: SortKeys<RbfaTeamRow> = {
  naam: (t) => t.naam,
  provincie: (t) => t.provincie,
  gemeente: (t) => t.terrein_gemeente ?? t.gemeente,
  niveau: (t) => t.rang,
  reeks: (t) => reeksLabel(t),
  stand: (t) => t.positie,
  punten: (t) => t.punten,
  jeugd: (t) => youthRank(t.jeugdlabel),
  ploegen: (t) => t.aantal_ploegen,
  jeugdploegen: (t) => t.jeugdploegen,
  vrouwen: (t) => t.vrouwenploegen,
  stamnummer: (t) => t.stamnummer,
};

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string; count?: number }[];
}) {
  return (
    <select className="result-country" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">{label}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
          {o.count != null ? ` (${o.count})` : ""}
        </option>
      ))}
    </select>
  );
}

export function AmateurTeamsPage() {
  const { data, error } = useLoad(getRbfaTeams, []);
  const [q, setQ] = usePageState("teams-q", "");
  const [provincie, setProvincie] = usePageState("teams-provincie", "");
  const [niveau, setNiveau] = usePageState("teams-niveau", "");
  const [regio, setRegio] = usePageState("teams-regio", "");
  const [jeugd, setJeugd] = usePageState("teams-jeugd", "");
  const [onlyFirst, setOnlyFirst] = usePageState("teams-first", false);

  const all = data?.ploegen ?? [];
  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return all.filter(
      (p) =>
        (!t || `${p.naam} ${p.gemeente ?? ""} ${p.terrein_gemeente ?? ""} ${p.stamnummer ?? ""}`.toLowerCase().includes(t)) &&
        (!provincie || p.provincie === provincie) &&
        (!niveau || p.niveau === niveau) &&
        (!regio || p.regio === regio) &&
        (!jeugd || (jeugd === "__none" ? !p.jeugdlabel : jeugd === "__any" ? !!p.jeugdlabel : p.jeugdlabel === jeugd)) &&
        // Eerste ploeg = de hoogst spelende ploeg van de club in deze lijst.
        (!onlyFirst || !all.some((o) => o.club_id === p.club_id && o.team_id !== p.team_id && (o.rang ?? 9) < (p.rang ?? 9))),
    );
  }, [all, q, provincie, niveau, regio, jeugd, onlyFirst]);

  const sort = useSortable(filtered, TEAM_KEYS, {
    textFields: ["naam", "provincie", "gemeente", "reeks", "stamnummer"],
    defaults: [
      { field: "niveau", order: "asc" },
      { field: "naam", order: "asc" },
    ],
    memoryKey: "teams-sort",
  });

  const count = (key: (p: RbfaTeamRow) => string | null) => {
    const m = new Map<string, number>();
    for (const p of all) {
      const k = key(p);
      if (k) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  };
  const provinces = count((p) => p.provincie);
  const levels = new Map([...count((p) => p.niveau)].sort((a, b) => {
    const ra = all.find((p) => p.niveau === a[0])?.rang ?? 9;
    const rb = all.find((p) => p.niveau === b[0])?.rang ?? 9;
    return ra - rb;
  }));
  const regions = count((p) => p.regio);
  const labels = [...count((p) => p.jeugdlabel)].sort((a, b) => (youthRank(b[0]) ?? 0) - (youthRank(a[0]) ?? 0));

  function exportXlsx() {
    downloadXlsx("amateur-ploegen.xlsx", sort.sorted, [
      { header: "Ploeg", value: (t) => t.naam },
      { header: "Stamnummer", value: (t) => t.stamnummer },
      { header: "Provincie", value: (t) => t.provincie },
      { header: "Gemeente", value: (t) => t.terrein_gemeente ?? t.gemeente },
      { header: "Niveau", value: (t) => t.niveau },
      { header: "Reeks", value: (t) => reeksLabel(t) },
      { header: "Regio", value: (t) => t.regio },
      { header: "Stand", value: (t) => t.positie },
      { header: "Punten", value: (t) => t.punten },
      { header: "Jeugdlabel", value: (t) => t.jeugdlabel },
      { header: "Ploegen in club", value: (t) => t.aantal_ploegen },
      { header: "Jeugdploegen", value: (t) => t.jeugdploegen },
      { header: "Vrouwenploegen", value: (t) => t.vrouwenploegen },
      { header: "Terrein", value: (t) => t.terrein },
      { header: "Website", value: (t) => t.website },
    ]);
  }

  if (error) return <div className="page-wide"><p className="error">{error}</p></div>;
  if (!data) return <Loading />;
  const anyFilter = q || provincie || niveau || regio || jeugd || onlyFirst;

  return (
    <div className="page-wide">
      <div className="amateur-title-row">
        <h1>Amateurvoetbal België</h1>
        <AmateurViewToggle active="ploegen" />
      </div>
      <p className="subtitle">
        Alle {all.length} ploegen: filter op provincie, niveau, regio of jeugdlabel en sorteer op elke kolom (klik een
        tweede kolom om erbij te sorteren).
      </p>

      <div className="filter-toolbar amateur-team-filters">
        <label className="filter-search">
          <Search size={16} />
          <input type="search" placeholder="Zoek ploeg, gemeente, stamnr..." value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <FilterSelect
          label="Alle provincies"
          value={provincie}
          onChange={setProvincie}
          options={PROVINCE_ORDER.filter((p) => provinces.has(p)).map((p) => ({ value: p, label: p, count: provinces.get(p) }))}
        />
        <FilterSelect
          label="Alle niveaus"
          value={niveau}
          onChange={setNiveau}
          options={[...levels].map(([v, n]) => ({ value: v, label: v, count: n }))}
        />
        <FilterSelect
          label="Alle regio's"
          value={regio}
          onChange={setRegio}
          options={[...regions]
            .sort((a, b) => (REGIONS_ORDER.indexOf(a[0]) + 1 || 99) - (REGIONS_ORDER.indexOf(b[0]) + 1 || 99))
            .map(([v, n]) => ({ value: v, label: REGIO_NL[v] ?? v, count: n }))}
        />
        <FilterSelect
          label="Elk jeugdlabel"
          value={jeugd}
          onChange={setJeugd}
          options={[
            { value: "__any", label: "Met jeugdlabel", count: all.filter((p) => p.jeugdlabel).length },
            { value: "__none", label: "Zonder jeugdlabel", count: all.filter((p) => !p.jeugdlabel).length },
            ...labels.map(([v, n]) => ({ value: v, label: v, count: n })),
          ]}
        />
        <label className="amateur-check">
          <input type="checkbox" checked={onlyFirst} onChange={(e) => setOnlyFirst(e.target.checked)} />
          Enkel eerste ploegen
        </label>
        {anyFilter && (
          <button
            type="button"
            className="filter-pill"
            onClick={() => {
              setQ("");
              setProvincie("");
              setNiveau("");
              setRegio("");
              setJeugd("");
              setOnlyFirst(false);
            }}
          >
            Wis filters
          </button>
        )}
        <button type="button" className="filter-pill export-button" onClick={exportXlsx} title="Deze lijst (met filters en sortering) als Excel (.xlsx)">
          <Download size={14} />
          Excel
        </button>
      </div>
      <div className="amateur-list-meta">
        <span className="muted">
          {sort.sorted.length} {sort.sorted.length === 1 ? "ploeg" : "ploegen"}
        </span>
        {sort.chips()}
      </div>

      <div className="card">
        <div className="table-wrap">
          <table className="data compact amateur-teams-table">
            <thead>
              <tr>
                {sort.header("Ploeg", "naam")}
                {sort.header("Provincie", "provincie")}
                {sort.header("Gemeente", "gemeente")}
                {sort.header("Niveau", "niveau", false, "Sorteert van hoogste (1e Afdeling) naar laagste klasse")}
                {sort.header("Reeks", "reeks")}
                {sort.header("Stand", "stand", true, "Plaats in het klassement (enkel reeksen met wedstrijdgegevens)")}
                {sort.header("Jeugdlabel", "jeugd", false, "Sorteert van hoogste label (Elite 1) naar laagste")}
                {sort.header("Ploegen", "ploegen", true, "Aantal ploegen in de club")}
                {sort.header("Jeugd", "jeugdploegen", true, "Aantal jeugdploegen")}
                {sort.header("Vrouwen", "vrouwen", true, "Aantal vrouwenploegen")}
              </tr>
            </thead>
            <tbody>
              {sort.sorted.map((t) => (
                <tr key={t.team_id}>
                  <td>
                    <TeamLink id={t.team_id} name={t.naam} logo={t.logo_url} />
                  </td>
                  <td>{t.provincie ?? "-"}</td>
                  <td className="muted">{t.terrein_gemeente ?? t.gemeente ?? "-"}</td>
                  <td>
                    <span className="amateur-level">{t.niveau}</span>
                  </td>
                  <td>
                    <Link to={amateurPaths.reeks(t.reeks_id)}>{reeksLabel(t)}</Link>
                  </td>
                  <td className="num">
                    {t.positie != null ? (
                      <span title={`${t.punten} punten na ${t.gespeeld} wedstrijden`}>
                        {t.positie}
                        <span className="muted">/{t.ploegen_in_reeks}</span>
                      </span>
                    ) : (
                      <span className="muted">-</span>
                    )}
                  </td>
                  <td>{t.jeugdlabel ? <YouthLabel label={t.jeugdlabel} /> : <span className="muted">-</span>}</td>
                  <td className="num">{t.aantal_ploegen ?? "-"}</td>
                  <td className="num">{t.jeugdploegen ?? "-"}</td>
                  <td className="num">{t.vrouwenploegen || "-"}</td>
                </tr>
              ))}
              {sort.sorted.length === 0 && (
                <tr>
                  <td colSpan={10} className="muted" style={{ textAlign: "center", padding: 24 }}>
                    Geen ploegen voor deze filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function YouthLabel({ label }: { label: string }) {
  const stars = /^(\d) ster/.exec(label);
  if (stars) {
    const n = Number(stars[1]);
    return (
      <span className="amateur-stars" title={`Jeugdlabel: ${label}`}>
        {"★".repeat(n)}
        <span className="off">{"★".repeat(Math.max(0, 4 - n))}</span>
      </span>
    );
  }
  return <span className={/^Elite/.test(label) ? "amateur-youth elite" : "amateur-youth"}>{label}</span>;
}

/* ---------- Alle spelers (zoals Spelers zoeken bij de profs) ---------- */

const PLAYER_PAGE = 60;
const PLAYER_TEXT_SORTS = ["speler", "ploeg", "provincie"];

function fmt1(v: number | null | undefined, digits = 2): string {
  return v == null ? "-" : v.toLocaleString(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function AmateurPlayersPage() {
  const teamsMeta = useLoad(getRbfaTeams, []);
  const reeksenMeta = useLoad(getRbfaReeksen, []);
  const [q, setQ] = usePageState("players-q", "");
  const [debouncedQ, setDebouncedQ] = usePageState("players-dq", "");
  const [provincie, setProvincie] = usePageState("players-provincie", "");
  const [niveau, setNiveau] = usePageState("players-niveau", "");
  const [regio, setRegio] = usePageState("players-regio", "");
  const [reeks, setReeks] = usePageState("players-reeks", "");
  const [rol, setRol] = usePageState("players-rol", "");
  const [minMin, setMinMin] = usePageState("players-minmin", 0);
  const [age, setAge] = usePageState("players-age", "");
  const sorting = useSortState(PLAYER_TEXT_SORTS, [], [{ field: "doelpunten", order: "desc" }], "players-sort");
  const sort = sortParam(sorting.active);

  // geladen rijen ("Meer spelers laden" inbegrepen) blijven bewaard voor "terug"
  const [rows, setRows] = usePageState<RbfaPlayerRow[]>("players-rows", []);
  const [total, setTotal] = usePageState("players-total", 0);
  const [loadedKey, setLoadedKey] = usePageState("players-loaded", "");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const h = setTimeout(() => setDebouncedQ(q.trim()), 250);
    return () => clearTimeout(h);
  }, [q]);

  const filters: RbfaPlayerFilters = useMemo(
    () => {
      const [kind, n] = age.split(":");
      return {
        q: debouncedQ, provincie, niveau, regio, reeks_id: reeks, rol, min_minuten: minMin,
        min_leeftijd: kind === "min" ? Number(n) : 0,
        max_leeftijd: kind === "max" ? Number(n) : 0,
      };
    },
    [debouncedQ, provincie, niveau, regio, reeks, rol, minMin, age],
  );
  const queryKey = JSON.stringify([filters, sort]);

  useEffect(() => {
    // Rijen horen al bij deze filters (na "terug" of een refresh): meteen tonen, zodat de
    // scrollhoogte klopt, en stil vernieuwen met evenveel rijen (de data kan intussen
    // veranderd zijn, bv. nieuwe geboortedata).
    if (loadedKey === queryKey && rows.length > 0) {
      setLoading(false);
      let alive = true;
      searchRbfaPlayers(filters, sort, Math.min(rows.length, 5000))
        .then((r) => {
          if (!alive) return;
          setRows(r.spelers);
          setTotal(r.total);
        })
        .catch(() => {
          /* bewaarde rijen blijven staan */
        });
      return () => {
        alive = false;
      };
    }
    let alive = true;
    setLoading(true);
    setError(null);
    searchRbfaPlayers(filters, sort, PLAYER_PAGE)
      .then((r) => {
        if (!alive) return;
        setRows(r.spelers);
        setTotal(r.total);
        setLoadedKey(queryKey);
      })
      .catch((e) => alive && setError(String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey]);

  function loadMore() {
    setLoadingMore(true);
    searchRbfaPlayers(filters, sort, PLAYER_PAGE, rows.length)
      .then((r) => setRows((cur) => [...cur, ...r.spelers]))
      .catch((e) => setError(String(e)))
      .finally(() => setLoadingMore(false));
  }

  async function exportAll() {
    setExporting(true);
    try {
      const all = await searchRbfaPlayers(filters, sort, 5000);
      downloadXlsx("amateur-spelers.xlsx", all.spelers, [
        { header: "Speler", value: (p) => p.speler },
        { header: "Geboortedatum", value: (p) => p.geboortedatum },
        { header: "Leeftijd", value: (p) => p.leeftijd },
        { header: "Geboortedatum zeker", value: (p) => (p.leeftijd == null ? null : p.tm_zeker ? "ja" : "enkel op naam") },
        { header: "Ploeg", value: (p) => p.ploeg },
        { header: "Reeks", value: (p) => reeksLabel(p) },
        { header: "Niveau", value: (p) => p.niveau },
        { header: "Provincie", value: (p) => p.provincie },
        { header: "Stand ploeg", value: (p) => p.positie },
        { header: "Wedstrijden", value: (p) => p.gespeeld },
        { header: "Basis", value: (p) => p.basis },
        { header: "Ingevallen", value: (p) => p.ingevallen },
        { header: "Minuten", value: (p) => p.minuten },
        { header: "Speeltijd %", value: (p) => (p.speeltijd_pct != null ? Math.round(p.speeltijd_pct) : null) },
        { header: "Goals", value: (p) => p.doelpunten },
        { header: "Waarvan strafschop", value: (p) => p.penalties },
        { header: "Goals per 90", value: (p) => (p.goals_per90 != null ? Number(p.goals_per90.toFixed(2)) : null) },
        { header: "Minuten per goal", value: (p) => (p.min_per_goal != null ? Math.round(p.min_per_goal) : null) },
        { header: "Geel", value: (p) => p.geel },
        { header: "Rood", value: (p) => p.rood },
        { header: "Doelman (wedstr.)", value: (p) => p.keeper },
        { header: "Kapitein (wedstr.)", value: (p) => p.kapitein },
      ]);
    } catch (e) {
      setError(String(e));
    } finally {
      setExporting(false);
    }
  }

  const teams = teamsMeta.data?.ploegen ?? [];
  const provinces = PROVINCE_ORDER.filter((p) => teams.some((t) => t.provincie === p));
  const levels = [...new Map(teams.map((t) => [t.niveau, t.rang ?? 9])).entries()].sort((a, b) => a[1] - b[1]).map(([n]) => n);
  const regions = [...new Set(teams.map((t) => t.regio))].sort(
    (a, b) => (REGIONS_ORDER.indexOf(a) + 1 || 99) - (REGIONS_ORDER.indexOf(b) + 1 || 99),
  );
  const reeksOptions = (reeksenMeta.data?.reeksen ?? [])
    .filter((r) => (!niveau || r.niveau === niveau) && (!regio || r.regio === regio))
    .sort((a, b) => (a.rang ?? 9) - (b.rang ?? 9) || reeksLabel(a).localeCompare(reeksLabel(b)));
  const anyFilter = q || provincie || niveau || regio || reeks || rol || minMin || age;

  return (
    <div className="page-wide">
      <div className="amateur-title-row">
        <h1>Amateurvoetbal België</h1>
        <AmateurViewToggle active="spelers" />
      </div>
      <p className="subtitle">
        Alle spelers uit de amateurreeksen met hun seizoenscijfers. Filter op provincie, niveau, reeks, rol of leeftijd en
        sorteer op elke kolom; speeltijd = deel van de mogelijke minuten van zijn ploeg. Leeftijden komen van Transfermarkt
        (~ = enkel op naam gekoppeld).
      </p>

      <div className="filter-toolbar amateur-team-filters">
        <label className="filter-search">
          <Search size={16} />
          <input type="search" placeholder="Zoek speler of ploeg..." value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <FilterSelect label="Alle provincies" value={provincie} onChange={setProvincie} options={provinces.map((p) => ({ value: p, label: p }))} />
        <FilterSelect
          label="Alle niveaus"
          value={niveau}
          onChange={(v) => {
            setNiveau(v);
            setReeks("");
          }}
          options={levels.map((l) => ({ value: l, label: l }))}
        />
        <FilterSelect
          label="Alle regio's"
          value={regio}
          onChange={(v) => {
            setRegio(v);
            setReeks("");
          }}
          options={regions.map((r) => ({ value: r, label: REGIO_NL[r] ?? r }))}
        />
        <FilterSelect
          label="Alle reeksen"
          value={reeks}
          onChange={setReeks}
          options={reeksOptions.map((r) => ({ value: r.reeks_id, label: reeksLabel(r) }))}
        />
        <FilterSelect
          label="Alle rollen"
          value={rol}
          onChange={setRol}
          options={[
            { value: "veld", label: "Veldspelers" },
            { value: "keeper", label: "Doelmannen" },
            { value: "kapitein", label: "Kapiteins" },
          ]}
        />
        <FilterSelect
          label="Elk aantal minuten"
          value={minMin ? String(minMin) : ""}
          onChange={(v) => setMinMin(Number(v) || 0)}
          options={[270, 450, 675, 900].map((m) => ({ value: String(m), label: `Min. ${m} minuten` }))}
        />
        <FilterSelect
          label="Alle leeftijden"
          value={age}
          onChange={setAge}
          options={[
            { value: "max:19", label: "U19 (max. 19)" },
            { value: "max:21", label: "U21 (max. 21)" },
            { value: "max:23", label: "U23 (max. 23)" },
            { value: "min:24", label: "24+" },
            { value: "min:30", label: "30+" },
          ]}
        />
        {anyFilter && (
          <button
            type="button"
            className="filter-pill"
            onClick={() => {
              setQ("");
              setProvincie("");
              setNiveau("");
              setRegio("");
              setReeks("");
              setRol("");
              setMinMin(0);
              setAge("");
            }}
          >
            Wis filters
          </button>
        )}
        <button
          type="button"
          className="filter-pill export-button"
          disabled={exporting || total === 0}
          onClick={exportAll}
          title={`Download ${Math.min(total, 5000).toLocaleString(LOCALE)} spelers met deze filters als Excel (.xlsx)`}
        >
          <Download size={14} />
          {exporting ? "Bezig..." : "Excel"}
        </button>
      </div>
      <div className="amateur-list-meta">
        <span className="muted">{loading ? "Laden..." : `${total.toLocaleString(LOCALE)} spelers`}</span>
        {sorting.chips()}
      </div>
      {error && <p className="error">{error}</p>}

      <div className="card">
        <div className="table-wrap">
          <table className="data compact amateur-teams-table">
            <thead>
              <tr>
                {sorting.header("Speler", "speler")}
                {sorting.header("Lft.", "leeftijd", true, "Leeftijd (geboortedatum via Transfermarkt)")}
                {sorting.header("Ploeg", "ploeg")}
                {sorting.header("Niveau", "niveau", false, "Van hoogste (1e Afdeling) naar laagste klasse")}
                {sorting.header("Provincie", "provincie")}
                {sorting.header("Wedstr.", "gespeeld", true, "Gespeeld (basis + ingevallen)")}
                {sorting.header("Basis", "basis", true)}
                {sorting.header("Min.", "minuten", true)}
                {sorting.header("Speeltijd", "speeltijd", true, "Deel van alle minuten die zijn ploeg speelde")}
                {sorting.header("Goals", "doelpunten", true)}
                {sorting.header("Goals/90", "per90", true, "Doelpunten per 90 minuten (vanaf 270 minuten)")}
                {sorting.header("Min/goal", "minpergoal", true, "Minuten per doelpunt")}
                {sorting.header("Geel", "geel", true)}
                {sorting.header("Rood", "rood", true)}
              </tr>
            </thead>
            <tbody className={loading ? "loading-rows" : undefined}>
              {rows.map((p) => (
                <tr key={p.speler_key}>
                  <td>
                    <Link to={amateurPaths.player(p.speler_key)}>{p.speler}</Link>
                    {p.keeper > 0 && p.keeper * 2 >= p.gespeeld && <span className="amateur-tag" title={`${p.keeper}x als doelman`}>DM</span>}
                    {p.kapitein > 0 && <span className="amateur-tag" title={`${p.kapitein}x kapitein`}>C</span>}
                  </td>
                  <td className="num">
                    <AgeCell p={p} />
                  </td>
                  <td>
                    <TeamLink id={p.team_id} name={p.ploeg} logo={p.logo_url} size={18} />
                    {p.positie != null && <span className="muted amateur-pos"> ({p.positie}e)</span>}
                  </td>
                  <td>
                    <Link to={amateurPaths.reeks(p.reeks_id)} className="amateur-level" title={reeksLabel(p)}>
                      {p.niveau}
                    </Link>
                  </td>
                  <td className="muted">{p.provincie ?? "-"}</td>
                  <td className="num">{p.gespeeld}</td>
                  <td className="num">{p.basis}</td>
                  <td className="num">{p.minuten.toLocaleString(LOCALE)}</td>
                  <td className="num">
                    {p.speeltijd_pct != null ? (
                      <span className="amateur-share" title={`${Math.round(p.speeltijd_pct)}% van de mogelijke minuten`}>
                        <i style={{ width: `${p.speeltijd_pct}%` }} />
                        <span>{Math.round(p.speeltijd_pct)}%</span>
                      </span>
                    ) : (
                      "-"
                    )}
                  </td>
                  <td className="num">
                    <strong>{p.doelpunten}</strong>
                    {p.penalties > 0 && <span className="muted"> ({p.penalties} pen.)</span>}
                  </td>
                  <td className="num">{fmt1(p.goals_per90)}</td>
                  <td className="num">{p.min_per_goal != null ? Math.round(p.min_per_goal) : "-"}</td>
                  <td className="num">{p.geel || ""}</td>
                  <td className="num">{p.rood || ""}</td>
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr>
                  <td colSpan={13} className="muted" style={{ textAlign: "center", padding: 24 }}>
                    Geen spelers voor deze filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="amateur-load-more">
          {rows.length < total ? (
            <button type="button" className="filter-pill" disabled={loadingMore} onClick={loadMore}>
              {loadingMore ? "Laden..." : `Meer spelers laden (${rows.length.toLocaleString(LOCALE)} van ${total.toLocaleString(LOCALE)})`}
            </button>
          ) : (
            rows.length > PLAYER_PAGE && <span className="muted">Alle {total.toLocaleString(LOCALE)} spelers geladen</span>
          )}
        </div>
      </div>
    </div>
  );
}
