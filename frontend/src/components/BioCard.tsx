import { Calendar, Coins, Flag, LogIn, MapPin, RefreshCw, Shirt, Star, UserRound } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import type { DebutInfo, FotmobDebut } from "../api";
import { formatDate, formatValue, sharpImage } from "../format";
import CompetitionLabel from "./CompetitionLabel";
import { ClubLink, NationalityLink } from "./EntityLinks";
import FmMark from "./FmMark";

function Field({
  icon: Icon,
  label,
  value,
}: {
  icon: ComponentType<{ size?: number }>;
  label: ReactNode;
  value: ReactNode;
}) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: 30,
          height: 30,
          borderRadius: 8,
          background: "var(--accent-dim)",
          color: "var(--accent-text)",
          flexShrink: 0,
          marginTop: 1,
        }}
      >
        <Icon size={15} />
      </div>
      <div style={{ minWidth: 0 }}>
        <div className="muted" style={{ fontSize: "0.66rem", textTransform: "uppercase", letterSpacing: "0.04em" }}>
          {label}
        </div>
        <div style={{ marginTop: 2, fontSize: "0.9rem", fontWeight: 600, overflowWrap: "break-word" }}>{value}</div>
      </div>
    </div>
  );
}

function WithImage({ src, children }: { src: string | null | undefined; children: ReactNode }) {
  return (
    <span className="bio-with-image">
      {src && <img className="crest" src={sharpImage(src) ?? src} alt="" />}
      <span>{children}</span>
    </span>
  );
}

export default function BioCard({
  player,
  debut,
  debutFotmob,
  fotmobOnly = false,
}: {
  player: Record<string, unknown>;
  debut?: DebutInfo | null;
  debutFotmob?: FotmobDebut | null;
  /** Profiel enkel uit FotMob: marktwaarde is een FotMob-schatting, link naar FotMob. */
  fotmobOnly?: boolean;
}) {
  // Transfermarkt plakt soms (harde) spaties achter de plaatsnaam ("Valencia  ").
  const str = (k: string) => (player[k] as string | null)?.replace(/ /g, " ").trim() || undefined;
  const num = (k: string) => (player[k] as number | null) ?? undefined;
  const dateField = (k: string) => (str(k) ? formatDate(str(k)) : undefined);
  const valueField = (k: string) => (num(k) ? formatValue(num(k)) : undefined);
  const birthPlace = [str("place_of_birth_city"), str("country_of_birth")].filter(Boolean).join(", ");
  const debutClub = str("debut_highest_division_club");
  const debutCompetition = str("debut_highest_division_competition");

  return (
    <div className="card bio-card">
      <h3 style={{ marginBottom: 16 }}>Biografie</h3>
      {/* De velden verdelen zich over de volle hoogte (de kaart is even hoog als de positiekaart ernaast). */}
      <div className="bio-grid">
        <Field
          icon={Calendar}
          label={<>Geboortedatum<FmMark player={player} field="date_of_birth" /></>}
          value={dateField("date_of_birth")}
        />
        <Field
          icon={MapPin}
          label="Geboorteplaats"
          value={birthPlace && <WithImage src={str("country_of_birth_flag_url")}>{birthPlace}</WithImage>}
        />
        <Field
          icon={Flag}
          label={<>Nationaliteit<FmMark player={player} field="country_of_citizenship" /></>}
          value={
            str("country_of_citizenship") && (
              <NationalityLink country={str("country_of_citizenship")}>
                <WithImage src={str("country_of_citizenship_flag_url")}>{str("country_of_citizenship")}</WithImage>
              </NationalityLink>
            )
          }
        />
        <Field
          icon={Coins}
          label={
            fotmobOnly || str("market_value_source") === "fotmob"
              ? "Marktwaarde (FotMob)"
              : str("market_value_source") === "transfermarkt_history" && str("market_value_date")
                ? `Marktwaarde op ${formatDate(str("market_value_date"))}`
                : "Huidige marktwaarde"
          }
          value={valueField("market_value_in_eur")}
        />
        <Field icon={LogIn} label="Bij club sinds" value={dateField("joined")} />
        <Field icon={RefreshCw} label="Laatste contractverlenging" value={dateField("day_of_last_contract_extension")} />
        <Field icon={UserRound} label="Zaakwaarnemer" value={str("player_agent_name")} />
        <Field icon={Shirt} label="Uitrusting" value={str("outfitter")} />
      {str("debut_highest_division_date") && (
        <div className="bio-debut-field">
          <Field
            icon={Star}
            label="Debuut hoogste klasse"
            value={
              <div className="bio-debut">
                <span>{dateField("debut_highest_division_date")}</span>
                {debutClub && (
                  <ClubLink crestUrl={debut?.club_crest_url}>
                    <WithImage src={debut?.club_crest_url}>{debutClub}</WithImage>
                  </ClubLink>
                )}
                {(debutCompetition || debut?.competition_country) && (
                  <CompetitionLabel
                    name={debutCompetition ?? debut?.competition_country ?? ""}
                    logoUrl={debut?.competition_logo_url}
                    flagUrl={debut?.competition_flag_url}
                    country={debut?.competition_country}
                    link={{ competitionId: debut?.competition_id }}
                    suffix={
                      debutCompetition &&
                      debut?.competition_country && <span className="muted"> · {debut.competition_country}</span>
                    }
                  />
                )}
              </div>
            }
          />
        </div>
      )}
      {!str("debut_highest_division_date") && (
        <div className="bio-debut-field">
          <Field
            icon={Star}
            label="Debuut hoogste klasse"
            value={
              debutFotmob ? (
                <div className="bio-debut">
                  <span title="Transfermarkt geeft geen debuutdatum; het seizoen komt uit de FotMob-loopbaan">
                    {`Seizoen ${debutFotmob.season ?? "?"}`}
                  </span>
                  {debutFotmob.club && (
                    <WithImage src={debutFotmob.club_crest_url}>{debutFotmob.club}</WithImage>
                  )}
                  <CompetitionLabel
                    name={debutFotmob.competition}
                    logoUrl={debutFotmob.competition_logo_url}
                    flagUrl={debutFotmob.competition_flag_url}
                    country={debutFotmob.competition_country}
                    link={{ competitionId: debutFotmob.competition_id }}
                    suffix={
                      debutFotmob.competition_country && (
                        <span className="muted"> · {debutFotmob.competition_country}</span>
                      )
                    }
                  />
                  <span className="muted" style={{ fontSize: "0.74rem", fontWeight: 500 }}>
                    Volgens de FotMob-loopbaan
                  </span>
                </div>
              ) : (
                <span className="muted" style={{ fontWeight: 500 }}>
                  {fotmobOnly ? "Volgt met de Transfermarkt-data" : "Niet bekend"}
                </span>
              )
            }
          />
        </div>
      )}
      </div>
      {str("url") && (
        <div style={{ paddingTop: 14, marginTop: 16, borderTop: "1px solid var(--border)" }}>
          <a href={str("url")} target="_blank" rel="noreferrer" style={{ fontSize: "0.85rem", color: "var(--accent-text)" }}>
            Volledig profiel op {fotmobOnly ? "FotMob" : "Transfermarkt"} &rarr;
          </a>
        </div>
      )}
    </div>
  );
}
