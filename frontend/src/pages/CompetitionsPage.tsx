import { Coins, Globe2, Search, Trophy, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { listCompetitions, type Competition } from "../api";
import { Crest } from "../components/ClubLabel";
import { ClubLink } from "../components/EntityLinks";
import ExportButton from "../components/ExportButton";
import MultiSelect from "../components/MultiSelect";
import Skeleton from "../components/Skeleton";
import { useSortable, type SortKeys, type SortSpec } from "../components/SortHeader";
import StickyTable from "../components/StickyTable";
import { formatValue, fotmobTeamLogo, sharpImage } from "../format";
import { useRemember, useRemembered, useScrollMemory } from "../pageMemory";
import { LOCALE } from "../i18n";

type Tier = "all" | "1" | "2" | "3";

const KEYS: SortKeys<Competition> = {
  name: (c) => c.name,
  country: (c) => c.country,
  tier: (c) => Number.parseInt(c.tier_label ?? "", 10) || 9,
  clubs: (c) => c.club_count,
  value: (c) => c.total_value,
  avg: (c) => c.avg_club_value,
  age: (c) => c.avg_age,
  leader: (c) => c.leader_name,
};

interface CompetitionsMemory {
  q: string;
  countries: string[];
  tier: Tier;
  specs: SortSpec[];
}

const TIER_COLORS: Record<string, string> = { "1e": "#b8892e", "2e": "#2f5fb3", "3e": "#64748b" };

export default function CompetitionsPage() {
  const navigate = useNavigate();
  const memory = useRemembered<CompetitionsMemory>("competitions");
  const [competitions, setCompetitions] = useState<Competition[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState(memory?.q ?? "");
  const [countries, setCountries] = useState<string[]>(memory?.countries ?? []);
  const [tier, setTier] = useState<Tier>(memory?.tier ?? "all");

  useEffect(() => {
    listCompetitions()
      .then(setCompetitions)
      .catch((err) => setError(String(err)))
      .finally(() => setLoading(false));
  }, []);

  const countryOptions = useMemo(() => {
    const m = new Map<string, { flag: string | null; n: number }>();
    for (const c of competitions) {
      const e = m.get(c.country) ?? { flag: c.flag_url, n: 0 };
      e.n += 1;
      m.set(c.country, e);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [competitions]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return competitions.filter((c) => {
      const t = Number.parseInt(c.tier_label ?? "", 10) || 9;
      return (
        (!term || c.name.toLowerCase().includes(term) || c.country.toLowerCase().includes(term)) &&
        (!countries.length || countries.includes(c.country)) &&
        (tier === "all" || (tier === "3" ? t >= 3 : t === Number(tier)))
      );
    });
  }, [competitions, q, countries, tier]);

  // Standaard: duurste competitie eerst.
  const { sorted, header, chips, specs } = useSortable(filtered, KEYS, {
    textFields: ["name", "country", "tier", "leader"],
    initial: memory?.specs ?? [],
    defaults: [{ field: "value", order: "desc" }],
  });
  useRemember<CompetitionsMemory>("competitions", { q, countries, tier, specs });
  useScrollMemory("competitions", !loading);

  const totals = useMemo(
    () => ({
      value: filtered.reduce((s, c) => s + (c.total_value ?? 0), 0),
      clubs: filtered.reduce((s, c) => s + c.club_count, 0),
      countries: new Set(filtered.map((c) => c.country)).size,
    }),
    [filtered],
  );

  if (error) return <p className="error">{error}</p>;

  return (
    <div className="page-wide">
      <h1>Competities</h1>
      <p className="subtitle">Alle gevolgde competities: waarde, niveau, leider en de duurste club. Klik door voor stand, topspelers en wedstrijden.</p>

      <div className="stat-grid" style={{ marginBottom: 16 }}>
        <div className="stat-tile">
          <div className="stat-label">
            <Trophy size={13} /> Competities
          </div>
          <div className="stat-value">{filtered.length}</div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">
            <Globe2 size={13} /> Landen
          </div>
          <div className="stat-value">{totals.countries}</div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">
            <Trophy size={13} /> Clubs
          </div>
          <div className="stat-value">{totals.clubs.toLocaleString(LOCALE)}</div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">
            <Coins size={13} /> Totale marktwaarde
          </div>
          <div className="stat-value" style={{ fontSize: "1.05rem" }}>
            {totals.value ? formatValue(totals.value) : "-"}
          </div>
        </div>
      </div>

      <div className="filter-toolbar">
        <label className="filter-search">
          <Search size={16} />
          <input placeholder="Zoek een competitie of land..." value={q} onChange={(e) => setQ(e.target.value)} />
          {q && (
            <button type="button" aria-label="Wissen" onClick={() => setQ("")}>
              <X size={14} />
            </button>
          )}
        </label>
        <MultiSelect
          compact
          ariaLabel="Landen"
          allLabel="Land"
          options={countryOptions.map(([name, { flag, n }]) => ({
            value: name,
            label: name,
            hint: String(n),
            icon: flag ? <img className="crest" src={sharpImage(flag) ?? flag} alt="" /> : <span className="crest" />,
          }))}
          selected={countries}
          onChange={setCountries}
        />
        <div className="segmented" role="group" aria-label="Niveau">
          {(
            [
              ["all", "Alle niveaus"],
              ["1", "1e niveau"],
              ["2", "2e niveau"],
              ["3", "Lager"],
            ] as [Tier, string][]
          ).map(([key, label]) => (
            <button key={key} className={tier === key ? "active" : ""} onClick={() => setTier(key)}>
              {label}
            </button>
          ))}
        </div>
        <ExportButton
          filename="Competities"
          rows={sorted}
          columns={[
            { header: "Competitie", value: (c) => c.name },
            { header: "Land", value: (c) => c.country },
            { header: "Niveau", value: (c) => c.tier_label ?? c.tier },
            { header: "Clubs", value: (c) => c.club_count },
            { header: "Totale waarde (€)", value: (c) => c.total_value },
            { header: "Gem. per club (€)", value: (c) => (c.avg_club_value != null ? Math.round(c.avg_club_value) : null) },
            { header: "Gem. leeftijd", value: (c) => (c.avg_age != null ? Number(c.avg_age.toFixed(1)) : null) },
            { header: "Leider", value: (c) => c.leader_name },
            { header: "Punten leider", value: (c) => c.leader_points },
            { header: "Duurste club", value: (c) => c.top_club_name },
          ]}
        />
      </div>
      {chips()}

      {loading ? (
        <Skeleton rows={10} />
      ) : sorted.length === 0 ? (
        <div className="empty-state">Geen competities gevonden.</div>
      ) : (
        <StickyTable>
          <table className="data compact competitions-table">
            <thead>
              <tr>
                <th></th>
                {header("Competitie", "name")}
                {header("Niveau", "tier")}
                {header("Clubs", "clubs", true)}
                {header("Waarde", "value", true, "Totale marktwaarde van alle clubs")}
                {header("Gem./club", "avg", true, "Gemiddelde marktwaarde per club")}
                {header("Gem. lft.", "age", true, "Gemiddelde leeftijd")}
                {header("Leider", "leader")}
                <th>Duurste club</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((c) => {
                const logo = c.fm_logo_url ?? c.logo_url;
                return (
                  <tr
                    key={c.competition_id}
                    className="clickable-row"
                    onClick={(e) => {
                      // klik op een link in de rij (club) volgt die link
                      if ((e.target as HTMLElement).closest("a")) return;
                      navigate(`/competities/${c.competition_id}`);
                    }}
                  >
                    <td>{logo && <img className="competition-logo" src={logo} alt="" loading="lazy" />}</td>
                    <td>
                      <Link to={`/competities/${c.competition_id}`} className="competition-name">
                        {c.name}
                      </Link>
                      <div className="cell-sub muted competition-country">
                        {c.flag_url && <img src={sharpImage(c.flag_url) ?? c.flag_url} alt="" />}
                        {c.country}
                      </div>
                    </td>
                    <td>
                      <span
                        className="tier-badge"
                        style={{ background: TIER_COLORS[c.tier_label ?? ""] ?? "#6b7280" }}
                        title={c.tier}
                      >
                        {c.tier_label ? `${c.tier_label} niveau` : c.tier}
                      </span>
                    </td>
                    <td className="num">{c.club_count}</td>
                    <td className="num badge-value">{c.total_value ? formatValue(c.total_value) : "-"}</td>
                    <td className="num">{c.avg_club_value ? formatValue(c.avg_club_value) : "-"}</td>
                    <td className="num">{c.avg_age ? c.avg_age.toFixed(1) : "-"}</td>
                    <td>
                      {c.leader_name ? (
                        <span className="match-comp">
                          <ClubLink clubId={c.leader_club_id} teamId={c.leader_team_id} className="match-comp">
                            <Crest url={fotmobTeamLogo(c.leader_team_id)} small />
                            {c.leader_name}
                          </ClubLink>
                          <span className="muted" style={{ marginLeft: 4 }}>
                            {c.leader_points} ptn
                          </span>
                        </span>
                      ) : (
                        <span className="muted">-</span>
                      )}
                    </td>
                    <td>
                      {c.top_club_name ? (
                        <ClubLink clubId={c.top_club_id} className="match-comp">
                          <Crest url={c.top_club_crest_url} small />
                          {c.top_club_name}
                        </ClubLink>
                      ) : (
                        <span className="muted">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </StickyTable>
      )}
    </div>
  );
}
