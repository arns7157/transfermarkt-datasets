import { CalendarDays, Goal, Home, Plane, Search, ShieldCheck, Trophy, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { getCoach, listCoaches, type CoachDetail, type CoachSummary, type CoachTotals } from "../api";
import BackLink from "../components/BackLink";
import { Crest } from "../components/ClubLabel";
import { ClubLink, MatchLink } from "../components/EntityLinks";
import FormDots from "../components/FormDots";
import Skeleton from "../components/Skeleton";
import { useSortable, type SortKeys, type SortSpec } from "../components/SortHeader";
import StickyTable from "../components/StickyTable";
import { LOCALE } from "../i18n";
import { useRemember, useRemembered, useScrollMemory } from "../pageMemory";

/* Trainers (T1) uit de FotMob-opstellingen: overzicht met punten per wedstrijd
   en een detailpagina per trainer (ploegen, seizoenen, alle wedstrijden). */

const PAGE = 80;
const FLAG = (code: string | null) =>
  code ? `https://images.fotmob.com/image_resources/logo/teamlogo/${code.toLowerCase()}.png` : null;
export const coachPath = (id: number) => `/trainers/${id}`;

function fmtDate(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleDateString(LOCALE, { day: "2-digit", month: "2-digit", year: "numeric" }) : "-";
}

function Photo({ url, size = 34 }: { url: string; size?: number }) {
  const [ok, setOk] = useState(true);
  return ok ? (
    <img className="coach-photo" src={url} alt="" width={size} height={size} loading="lazy" onError={() => setOk(false)} />
  ) : (
    <span className="coach-photo coach-photo-empty" style={{ width: size, height: size }} />
  );
}

function Ppg({ v }: { v: number | null | undefined }) {
  if (v == null) return <span className="muted">-</span>;
  const cls = v >= 2 ? "ppg-high" : v >= 1.5 ? "ppg-good" : v >= 1 ? "ppg-mid" : "ppg-low";
  return <span className={`ppg-badge ${cls}`}>{v.toFixed(2)}</span>;
}

function Wdl({ t }: { t: Pick<CoachTotals, "won" | "drawn" | "lost"> }) {
  return (
    <span className="wdl">
      <span className="w">{t.won}</span>-<span>{t.drawn}</span>-<span className="l">{t.lost}</span>
    </span>
  );
}

// --- Overzicht ------------------------------------------------------------------

interface Filters {
  q: string;
  minMatches: number;
  active: boolean;
}
const EMPTY: Filters = { q: "", minMatches: 10, active: true };

const KEYS: SortKeys<CoachSummary> = {
  name: (c) => c.coach_name,
  team: (c) => c.team_name,
  matches: (c) => c.matches,
  ppg: (c) => c.ppg,
  win_pct: (c) => c.win_pct,
  gf_pm: (c) => c.gf_pm,
  ga_pm: (c) => c.ga_pm,
  clean: (c) => (c.matches ? c.clean_sheets / c.matches : null),
  age: (c) => c.age,
  last: (c) => c.last_date,
};

export default function CoachesPage() {
  const memory = useRemembered<{ filters: Filters; specs: SortSpec[]; shown: number }>("coaches");
  const [filters, setFilters] = useState<Filters>(memory?.filters ?? EMPTY);
  const [rows, setRows] = useState<CoachSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(memory?.shown ?? PAGE);

  useEffect(() => {
    listCoaches(3)
      .then((d) => setRows(d.coaches))
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, []);

  const set = (patch: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setShown(PAGE);
  };

  const latest = useMemo(() => rows.reduce((m, r) => (r.last_date && r.last_date > m ? r.last_date : m), ""), [rows]);
  const filtered = useMemo(() => {
    const q = filters.q.trim().toLowerCase();
    const cutoff = latest ? new Date(new Date(latest).getTime() - 60 * 86400e3).toISOString() : "";
    return rows.filter(
      (c) =>
        c.matches >= filters.minMatches &&
        (!filters.active || (c.last_date ?? "") >= cutoff) &&
        (!q || c.coach_name.toLowerCase().includes(q) || (c.team_name ?? "").toLowerCase().includes(q)),
    );
  }, [rows, filters, latest]);

  const { sorted, header, chips, specs } = useSortable(filtered, KEYS, {
    textFields: ["name", "team"],
    initial: memory?.specs ?? [],
    defaults: [{ field: "ppg", order: "desc" }],
  });
  useRemember("coaches", { filters, specs, shown });
  useScrollMemory("coaches", !loading);

  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const obs = new IntersectionObserver((e) => e[0].isIntersecting && setShown((s) => s + PAGE), { rootMargin: "600px" });
    obs.observe(el);
    return () => obs.disconnect();
  }, [loading]);

  if (error) return <p className="error">{error}</p>;

  return (
    <div className="page-wide">
      <h1>Trainers</h1>
      <p className="subtitle">
        {rows.length > 0
          ? `Hoofdtrainers met hun resultaten uit de FotMob-opstellingen - ${rows.length.toLocaleString(LOCALE)} trainers.`
          : "Hoofdtrainers met hun resultaten uit de FotMob-opstellingen."}
      </p>

      <div className="filter-toolbar">
        <label className="filter-search">
          <Search size={16} />
          <input
            placeholder="Zoek een trainer of ploeg..."
            aria-label="Zoek een trainer"
            value={filters.q}
            onChange={(e) => set({ q: e.target.value })}
          />
          {filters.q && (
            <button type="button" aria-label="Zoekterm wissen" onClick={() => set({ q: "" })}>
              <X size={14} />
            </button>
          )}
        </label>
        <label className="coach-filter">
          <span className="muted">Min. wedstrijden</span>
          <select value={filters.minMatches} onChange={(e) => set({ minMatches: Number(e.target.value) })}>
            {[3, 5, 10, 20, 30, 50, 100].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="coach-filter">
          <input type="checkbox" checked={filters.active} onChange={(e) => set({ active: e.target.checked })} />
          <span>Enkel actieve trainers</span>
        </label>
      </div>
      {chips()}

      {loading ? (
        <Skeleton rows={12} />
      ) : sorted.length === 0 ? (
        <div className="empty-state">Geen trainers gevonden voor deze filters.</div>
      ) : (
        <>
          <StickyTable>
            <table className="data compact coaches-table">
              <thead>
                <tr>
                  <th></th>
                  {header("Trainer", "name")}
                  {header("Ploeg", "team", false, "Ploeg in zijn laatste wedstrijd")}
                  {header("Wed.", "matches", true, "Wedstrijden in de database")}
                  {header("Ptn/wed.", "ppg", true, "Gemiddeld aantal punten per wedstrijd")}
                  <th className="num" title="Winst - gelijk - verlies">W-G-V</th>
                  {header("Winst %", "win_pct", true)}
                  {header("Voor/wed.", "gf_pm", true, "Gemiddeld aantal gemaakte doelpunten per wedstrijd")}
                  {header("Tegen/wed.", "ga_pm", true, "Gemiddeld aantal tegendoelpunten per wedstrijd")}
                  {header("Clean sheets", "clean", true, "Percentage wedstrijden zonder tegendoelpunt")}
                  {header("Lft.", "age", true, "Leeftijd")}
                  {header("Laatste", "last", true, "Laatste wedstrijd")}
                </tr>
              </thead>
              <tbody>
                {sorted.slice(0, shown).map((c) => (
                  <tr key={c.coach_id}>
                    <td>
                      <Link to={coachPath(c.coach_id)}>
                        <Photo url={c.photo_url} />
                      </Link>
                    </td>
                    <td>
                      <Link to={coachPath(c.coach_id)} className="entity-link">
                        <strong>{c.coach_name}</strong>
                      </Link>
                      {c.country && (
                        <div className="cell-sub muted coach-country">
                          {FLAG(c.country_code) && <img src={FLAG(c.country_code)!} alt="" className="flag-xs" />}
                          {c.country}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className="coach-team">
                        <Crest url={c.team_logo} small />
                        <ClubLink teamId={c.team_id ?? undefined}>{c.team_name}</ClubLink>
                      </span>
                      {c.league && <div className="cell-sub muted">{c.league}</div>}
                    </td>
                    <td className="num">{c.matches}</td>
                    <td className="num">
                      <Ppg v={c.ppg} />
                    </td>
                    <td className="num">
                      <Wdl t={c} />
                    </td>
                    <td className="num">{c.win_pct != null ? `${Math.round(c.win_pct)}%` : "-"}</td>
                    <td className="num">{c.gf_pm?.toFixed(2) ?? "-"}</td>
                    <td className="num">{c.ga_pm?.toFixed(2) ?? "-"}</td>
                    <td className="num">{c.matches ? `${Math.round((100 * c.clean_sheets) / c.matches)}%` : "-"}</td>
                    <td className="num">{c.age ?? "-"}</td>
                    <td className="num muted">{fmtDate(c.last_date)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </StickyTable>
          <div ref={sentinel} className="load-more muted">
            {shown < sorted.length
              ? `${Math.min(shown, sorted.length)} van ${sorted.length.toLocaleString(LOCALE)} trainers - scroll voor meer`
              : `${sorted.length.toLocaleString(LOCALE)} trainers`}
          </div>
        </>
      )}
    </div>
  );
}

// --- Detail -----------------------------------------------------------------------

function Tile({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="stat-tile">
      <div className="stat-label">
        {icon} {label}
      </div>
      <div className="stat-value">{children}</div>
    </div>
  );
}

function SideRow({ label, t }: { label: string; t: CoachTotals | null }) {
  if (!t) return null;
  return (
    <tr>
      <td>{label}</td>
      <td className="num">{t.matches}</td>
      <td className="num">
        <Ppg v={t.ppg} />
      </td>
      <td className="num">
        <Wdl t={t} />
      </td>
      <td className="num">
        {t.goals_for}-{t.goals_against}
      </td>
    </tr>
  );
}

const MATCH_PAGE = 40;

export function CoachDetailPage() {
  const { coachId } = useParams();
  const [data, setData] = useState<CoachDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(MATCH_PAGE);

  useEffect(() => {
    setData(null);
    setError(null);
    setShown(MATCH_PAGE);
    if (coachId) getCoach(coachId).then(setData).catch((e) => setError(String(e)));
  }, [coachId]);

  if (error) return <p className="error">{error}</p>;
  if (!data) return <Skeleton rows={10} />;
  const { coach, totals: t } = data;
  const maxPpg = Math.max(3, ...data.seasons.map((s) => s.ppg ?? 0));

  return (
    <div className="page-wide">
      <BackLink fallback="/trainers">Terug</BackLink>
      <div className="profile-hero">
        <Photo url={coach.photo_url} size={84} />
        <div style={{ minWidth: 0 }}>
          <h1>{coach.name}</h1>
          <div className="club-hero-meta">
            <span className="meta-chip">Trainer</span>
            {coach.current_team.name && (
              <span className="meta-chip">
                <Crest url={coach.current_team.logo} small />
                <ClubLink teamId={coach.current_team.id ?? undefined}>{coach.current_team.name}</ClubLink>
                <span className="muted"> · {coach.current_league}</span>
              </span>
            )}
            {coach.country && (
              <span className="meta-chip">
                {FLAG(coach.country_code) && <img src={FLAG(coach.country_code)!} alt="" className="flag-xs" />}
                {coach.country}
              </span>
            )}
            {coach.age != null && <span className="meta-chip">{`${coach.age} jaar`}</span>}
          </div>
        </div>
      </div>

      <div className="stat-grid" style={{ marginBottom: 22 }}>
        <Tile icon={<Trophy size={13} />} label="Punten per wedstrijd">
          <Ppg v={t.ppg} />
          <div className="muted tile-sub">{`${t.matches} wedstrijden`}</div>
        </Tile>
        <Tile icon={<ShieldCheck size={13} />} label="Winst - gelijk - verlies">
          <Wdl t={t} />
          <div className="muted tile-sub">{t.win_pct != null ? `${Math.round(t.win_pct)}% gewonnen` : ""}</div>
        </Tile>
        <Tile icon={<Goal size={13} />} label="Doelpunten">
          {t.goals_for}-{t.goals_against}
          <div className="muted tile-sub">{`${t.gf_pm?.toFixed(2) ?? "-"} voor · ${t.ga_pm?.toFixed(2) ?? "-"} tegen per wedstrijd`}</div>
        </Tile>
        <Tile icon={<ShieldCheck size={13} />} label="Clean sheets">
          {t.clean_sheets}
          <div className="muted tile-sub">{t.matches ? `${Math.round((100 * t.clean_sheets) / t.matches)}% van de wedstrijden` : ""}</div>
        </Tile>
        <Tile icon={<CalendarDays size={13} />} label="Vorm">
          <FormDots
            form={[...data.form].reverse()}
            matches={data.matches
              .slice(0, data.form.length)
              .reverse()
              .map((m) => ({
                league_key: m.league_key,
                match_id: m.match_id,
                title: `${m.team.name} ${m.goals_for}-${m.goals_against} ${m.opponent.name}`,
              }))}
            size="md"
          />
        </Tile>
      </div>

      <div className="coach-grid">
        <div className="card">
          <h3 className="card-title">Per ploeg en competitie</h3>
          <div className="table-wrap">
            <table className="data compact">
              <thead>
                <tr>
                  <th>Ploeg</th>
                  <th>Competitie</th>
                  <th className="num">Wed.</th>
                  <th className="num">Ptn/wed.</th>
                  <th className="num">W-G-V</th>
                  <th className="num">Doelp.</th>
                  <th>Periode</th>
                </tr>
              </thead>
              <tbody>
                {data.stints.map((s) => (
                  <tr key={`${s.team_id}-${s.league_key}`}>
                    <td>
                      <span className="coach-team">
                        <Crest url={s.team_logo} small />
                        <ClubLink teamId={s.team_id}>{s.team_name}</ClubLink>
                      </span>
                    </td>
                    <td>
                      {s.league} <span className="muted">{s.season}</span>
                    </td>
                    <td className="num">{s.matches}</td>
                    <td className="num">
                      <Ppg v={s.ppg} />
                    </td>
                    <td className="num">
                      <Wdl t={s} />
                    </td>
                    <td className="num">
                      {s.goals_for}-{s.goals_against}
                    </td>
                    <td className="muted">
                      {fmtDate(s.first_date)} - {fmtDate(s.last_date)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="coach-side">
          <div className="card">
            <h3 className="card-title">Thuis en uit</h3>
            <table className="data compact">
              <thead>
                <tr>
                  <th></th>
                  <th className="num">Wed.</th>
                  <th className="num">Ptn/wed.</th>
                  <th className="num">W-G-V</th>
                  <th className="num">Doelp.</th>
                </tr>
              </thead>
              <tbody>
                <SideRow label="Thuis" t={data.home} />
                <SideRow label="Uit" t={data.away} />
              </tbody>
            </table>
          </div>
          {data.seasons.length > 0 && (
            <div className="card">
              <h3 className="card-title">Punten per wedstrijd per seizoen</h3>
              <div className="coach-seasons">
                {data.seasons.map((s) => (
                  <div key={s.season} className="coach-season" title={`${s.matches} wedstrijden, ${s.points} punten`}>
                    <span className="coach-season-label">{s.season}</span>
                    <span className="coach-season-bar">
                      <i style={{ width: `${((s.ppg ?? 0) / maxPpg) * 100}%` }} />
                    </span>
                    <Ppg v={s.ppg} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 22 }}>
        <h3 className="card-title">{`Wedstrijden (${data.matches.length})`}</h3>
        <div className="table-wrap">
          <table className="data compact coach-matches">
            <thead>
              <tr>
                <th>Datum</th>
                <th>Competitie</th>
                <th>Ploeg</th>
                <th></th>
                <th className="num">Uitslag</th>
                <th>Tegenstander</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.matches.slice(0, shown).map((m) => (
                <tr key={`${m.league_key}-${m.match_id}`}>
                  <td className="muted">{fmtDate(m.date)}</td>
                  <td>
                    {m.league} <span className="muted">{m.season}</span>
                  </td>
                  <td>
                    <span className="coach-team">
                      <Crest url={m.team.logo} small />
                      {m.team.name}
                    </span>
                  </td>
                  <td className="muted" title={m.is_home ? "Thuis" : "Uit"}>
                    {m.is_home ? <Home size={13} /> : <Plane size={13} />}
                  </td>
                  <td className="num">
                    <MatchLink leagueKey={m.league_key} matchId={m.match_id} className={`coach-score res-${m.result}`}>
                      {m.goals_for} - {m.goals_against}
                    </MatchLink>
                  </td>
                  <td>
                    <span className="coach-team">
                      <Crest url={m.opponent.logo} small />
                      <ClubLink teamId={m.opponent.id ?? undefined}>{m.opponent.name}</ClubLink>
                    </span>
                  </td>
                  <td>
                    {m.yellow > 0 && <span className="lp-ev lp-yc" title="Gele kaart voor de trainer" />}
                    {m.red > 0 && <span className="lp-ev lp-rc" title="Rode kaart voor de trainer" />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {shown < data.matches.length && (
          <button type="button" className="coach-more" onClick={() => setShown((s) => s + MATCH_PAGE)}>
            Meer wedstrijden
          </button>
        )}
      </div>
    </div>
  );
}
