#!/usr/bin/env python3
"""
Sterkte van elke competitie volgens de Opta Power Rankings (Opta Analyst):
per competitie het gemiddelde Opta-cijfer (0-100) van alle clubs en de
wereldrangschikking. Gekoppeld aan onze Transfermarkt-competities en bewaard
in data/competition_strength.json (de site leest enkel dat bestand).

    python scripts/opta_league_strength.py            # ophalen + koppelen
    python scripts/opta_league_strength.py --dry-run  # enkel tonen

Koppeling: zelfde land, dan de best passende naam, anders het zoveelste
niveau van dat land (1e klasse = sterkste competitie van het land, ...).
Vaste uitzonderingen staan in MANUAL.
"""
import argparse
import difflib
import json
import re
import sys
import unicodedata
import urllib.request
from datetime import date
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = ROOT / "data" / "fotmob.duckdb"
OUT = ROOT / "data" / "competition_strength.json"
SOURCE = "https://dataviz.theanalyst.com/opta-power-rankings/league-meta.json"

# Transfermarkt-landnaam -> Opta-landnaam
COUNTRY = {
    "Türkiye": "Türkiye", "Turkey": "Türkiye", "Korea, South": "Korea Republic", "South Korea": "Korea Republic",
    "United States": "USA", "Bosnia-Herzegovina": "Bosnia and Herzegovina", "Czech Republic": "Czechia",
    "Ireland": "Republic of Ireland", "Chinese Taipei (Taiwan)": "Chinese Taipei", "Cote d'Ivoire": "Côte d'Ivoire",
}
# Competitie-id -> Opta-competitienaam, waar de automatische koppeling mis zou gaan.
MANUAL: dict[str, str] = {
    "L2": "German Bundesliga Zwei",
    "GR1": "Greek Super League",
    "AUS1": "Australian A-League Men",  # bij Opta onder Nieuw-Zeeland (Wellington Phoenix)
    "CNAT": "English National League",
    "UAE1": "UAE Pro League",
    "CSL": "Chinese Super League",
    # play-offrondes horen bij de gewone competitie
    "PVRR": "Serbian Super Liga", "PVCR": "Serbian Super Liga",
    "SLAR": "Slovakia 1. liga", "SLMR": "Slovakia 1. liga",
}
TIER = {"First Tier": 1, "Second Tier": 2, "Third Tier": 3, "Fourth Tier": 4, "Fifth Tier": 5}
# Regionale/staatscompetities (Brazilië), bekers en jeugd tellen niet mee als "niveau".
NOT_A_TIER = re.compile(r"(cup|copa|paulista|carioca|ga.cho|mineiro|goiano|amazonense|sergipano|capixaba|amapaense|"
                        r"piauiense|pernambucano|paraibano|paraense|brasiliense|baiano|paranaense|maranhense|"
                        r"matogrossense|catarinense|alagoano|acreano|cearense|youth|u\d\d|women|provincial)", re.I)


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    return " ".join(re.sub(r"[^a-z0-9 ]", " ", s).split())


def fetch() -> list[dict]:
    req = urllib.request.Request(SOURCE, headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--db", default=str(DB_PATH))
    args = ap.parse_args()

    leagues = fetch()
    by_country: dict[str, list[dict]] = {}
    for lg in leagues:
        by_country.setdefault(norm(lg["countryName"]), []).append(lg)
    by_name = {norm(lg["leagueName"]): lg for lg in leagues}

    con = duckdb.connect(args.db, read_only=True)
    comps = con.execute(
        """
        SELECT c.competition_id, c.name, c.country, c.tier, count(p.player_id) AS players
        FROM tm_competitions c JOIN tm_players p ON p.current_club_domestic_competition_id = c.competition_id
        GROUP BY ALL ORDER BY players DESC
        """
    ).fetchall()
    con.close()

    out, missing = {}, []
    for comp_id, name, country, tier, players in comps:
        lg = None
        if comp_id in MANUAL:
            lg = by_name.get(norm(MANUAL[comp_id]))
        else:
            cands = by_country.get(norm(COUNTRY.get(country, country)), [])
            if cands:
                # 1. naam (zonder sponsor): "Jupiler Pro League" ~ "Belgian Jupiler Pro League"
                scored = sorted(
                    ((difflib.SequenceMatcher(None, norm(name), norm(c["leagueName"])).ratio()
                      + (0.25 if norm(name) and norm(name) in norm(c["leagueName"]) else 0), c) for c in cands),
                    key=lambda t: -t[0],
                )
                if scored and scored[0][0] >= 0.75:
                    lg = scored[0][1]
                # 2. niveau: de zoveelste sterkste nationale competitie van het land
                elif tier in TIER:
                    national = sorted((c for c in cands if not NOT_A_TIER.search(c["leagueName"])),
                                      key=lambda c: c["globalRank"])
                    if len(national) >= TIER[tier]:
                        lg = national[TIER[tier] - 1]
        if not lg:
            missing.append((comp_id, name, country, tier, players))
            continue
        out[comp_id] = {
            "opta_league": lg["leagueName"],
            "country": lg["countryName"],
            "rating": round(float(lg["seasonAverageRating"]), 1),
            "global_rank": int(lg["globalRank"]),
            "global_size": int(lg.get("globalSize") or 0),
        }

    for comp_id, v in sorted(out.items(), key=lambda kv: kv[1]["global_rank"]):
        print(f"{comp_id:6} #{v['global_rank']:<4} {v['rating']:5.1f}  {v['opta_league']} ({v['country']})")
    print(f"\n{len(out)} gekoppeld, {len(missing)} zonder Opta-competitie:")
    for m in missing:
        print("  ", m)
    if not args.dry_run:
        OUT.write_text(json.dumps({
            "source": "Opta Power Rankings (theanalyst.com), gemiddeld cijfer van alle clubs in de competitie",
            "fetched": date.today().isoformat(),
            "competitions": out,
        }, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"bewaard: {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
