#!/usr/bin/env python3
"""
Haalt het VORIGE seizoen op van alle FotMob-competities die we volgen (zie
fotmob_fetch_past_season.py), de duurste competities eerst.

    python scripts/fotmob_fetch_past_seasons.py --dry-run     # lijst tonen
    python scripts/fotmob_fetch_past_seasons.py               # alles ophalen

Al opgehaalde wedstrijden worden overgeslagen, dus opnieuw starten gaat verder
waar het gebleven was. Bij een weigering van FotMob stopt alles meteen.
Daarna inlezen per map:  python scripts/fotmob_to_duckdb.py --only-league <map>
"""
import argparse
import json
import re
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "scripts"))
from fotmob_fetch_past_season import FOTMOB_DIR, fetch_season  # noqa: E402

SEASON = re.compile(r"^(.+?)-(\d{4})(?:-(\d{4}))?$")
# Eenmalige toernooien, play-offs: geen "vorig seizoen" dat we nodig hebben.
LIST_FILE = FOTMOB_DIR / "_vorige_seizoenen.txt"
SKIP = re.compile(r"(World_Cup|EURO|Qualification|Copa_America)", re.I)


def previous(season_first: str, season_second: str | None) -> str:
    a = int(season_first) - 1
    return f"{a}-{a + 1}" if season_second else str(a)


def plan() -> list[dict]:
    """Nieuwste map per competitie -> het seizoen ervoor, met de waarde van de competitie.
    Mappen die we zelf als vorig seizoen ophaalden tellen niet als 'nieuwste'."""
    past = set(past_folders())
    newest: dict[str, tuple] = {}
    for folder in FOTMOB_DIR.iterdir():
        m = SEASON.match(folder.name)
        if not m or folder.name in past or not (folder / "details.json").exists() or SKIP.search(folder.name):
            continue
        details = json.loads((folder / "details.json").read_text(encoding="utf-8")) or {}
        if not details.get("id"):
            continue
        # De fase (Apertura/Clausura) zet fetch_season er zelf achter.
        current = (details.get("selectedSeason") or "").replace("/", "-")
        _, _, phase = current.partition(" - ")
        key = m.group(1).removesuffix("_" + phase.strip().replace(" ", "_")) if phase else m.group(1)
        rank = (int(m.group(3) or m.group(2)), int(m.group(2)))
        if key not in newest or rank > newest[key][0]:
            newest[key] = (rank, folder, m, details, current)
    value = _league_values()
    jobs = []
    for key, (_, folder, m, details, current) in newest.items():
        for season in _previous_seasons(folder, current) or [previous(m.group(2), m.group(3))]:
            jobs.append({
                "id": int(details["id"]),
                "key": key,
                "season": season,
                "current": folder.name,
                "value": value.get(folder.name, 0),
            })
    # duurste competities eerst, dan bekers en internationale toernooien
    return sorted(jobs, key=lambda j: (-j["value"], j["key"]))


def past_folders() -> list[str]:
    try:
        return [f for f in LIST_FILE.read_text(encoding="utf-8").split() if f]
    except OSError:
        return []


def _previous_seasons(folder: Path, current: str) -> list[str]:
    """Het vorige seizoen volgens FotMobs eigen lijst (allAvailableSeasons).
    Competities met fases (Apertura/Clausura): de andere fase van het huidige
    seizoen plus alle fases van het vorige. Onregelmatige reeksen (Nations
    League om de 2 jaar, J-League met overgangsseizoen 2026) kloppen zo ook."""
    try:
        league = json.loads((folder / "league.json").read_text(encoding="utf-8")) or {}
    except (OSError, ValueError):
        return []
    available = [str(s).replace("/", "-") for s in league.get("allAvailableSeasons") or []]
    if current not in available:
        return []
    later = available[available.index(current) + 1:]
    cur_base = current.split(" - ")[0]
    out = [s for s in later if s.split(" - ")[0] == cur_base]  # andere fase, zelfde seizoen
    older = [s for s in later if s.split(" - ")[0] != cur_base]
    if older:
        prev_base = older[0].split(" - ")[0]
        out += [s for s in older if s.split(" - ")[0] == prev_base]
    return out


def _league_values() -> dict:
    """FotMob-competitie -> totale marktwaarde van de Transfermarkt-competitie."""
    try:
        from app.club_stats import club_fotmob_data
        from app.db import get_connection

        con = get_connection()
        try:
            comp_league = club_fotmob_data(con)["comp_league"]
            values = dict(con.execute(
                "SELECT current_club_domestic_competition_id, sum(market_value_in_eur) FROM tm_players GROUP BY 1"
            ).fetchall())
        finally:
            con.close()
        out: dict = {}
        for comp, league in comp_league.items():
            out[league] = out.get(league, 0) + (values.get(comp) or 0)
        return out
    except Exception as exc:  # zonder database: alfabetisch
        print(f"let op: geen marktwaarden ({exc})")
        return {}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--pause", type=float, default=0.0)
    parser.add_argument("--only", help="enkel deze competities (mapnaam zonder seizoen, kommagescheiden)")
    args = parser.parse_args()
    jobs = plan()
    if args.only:
        wanted = set(args.only.split(","))
        jobs = [j for j in jobs if j["key"] in wanted]
    print(f"{len(jobs)} competities", flush=True)
    if args.dry_run:
        for j in jobs:
            print(f"  {j['key']:<45} {j['season']:<10} (nu {j['current']}, €{j['value'] / 1e6:,.0f}m)")
        return 0
    done = []
    for i, j in enumerate(jobs, 1):
        print(f"=== [{i}/{len(jobs)}] {j['key']} {j['season']} {datetime.now():%H:%M:%S}", flush=True)
        try:
            result = fetch_season(j["id"], j["key"], j["season"], args.pause)
        except Exception as exc:  # onverwachte fout bij 1 competitie: volgende
            print(f"  FOUT: {exc}", flush=True)
            continue
        if result["folder"]:
            done.append(result["folder"])
        if result["status"] == "stopped":
            print("=== GESTOPT: FotMob weigert. Later opnieuw starten gaat verder waar het bleef.", flush=True)
            break
    LIST_FILE.write_text("\n".join(sorted(set(done) | set(past_folders()))), encoding="utf-8")
    print(f"=== KLAAR {datetime.now():%H:%M:%S}: {len(done)} mappen (lijst in data/Fotmob/_vorige_seizoenen.txt)", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
