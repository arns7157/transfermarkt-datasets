#!/usr/bin/env python3
"""
Haalt 1 FotMob-competitie op in exact dezelfde mappenstructuur als de rest
van data/Fotmob/ (zelfde routes/wrappers als fotmob-mcp), zodat
scripts/fotmob_to_duckdb.py ze zonder aanpassing inleest:

    data/Fotmob/<KEY>-<seizoen>/
        league.json details.json fixtures.json table.json overview.json
        seasons.json transfers.json errors.json
        stats/players/<stat>.json stats/teams/<stat>.json
        matches/<matchId>.json

Gebruik:
    python scripts/fotmob_fetch_league.py --id 338 --key RUS_1_Division --ccode3 RUS

Bestaande, afgelopen wedstrijden worden niet opnieuw opgehaald (rerun = enkel
nieuwe wedstrijden). Vind een competitie-id via
https://www.fotmob.com/api/data/allLeagues?country=<ccode3>.
"""
import argparse
import gzip
import json
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FOTMOB_DIR = ROOT / "data" / "Fotmob"
BASE_URL = "https://www.fotmob.com"
HEADERS = {"Accept": "application/json", "User-Agent": "Mozilla/5.0", "Accept-Encoding": "gzip"}
PAUSE_SECONDS = 0.6

PLAYER_STATS = ["goals", "goal_assist", "yellow_card", "red_card", "mins_played", "rating", "expected_goals"]
TEAM_STATS = ["goals_team_match", "goals_conceded_team_match", "clean_sheet_team"]


def fetch_json(url: str):
    with urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=30) as resp:
        raw = resp.read()
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    return json.loads(raw or b"{}")


def api(path: str, params: dict):
    time.sleep(PAUSE_SECONDS)
    return fetch_json(f"{BASE_URL}{path}?{urllib.parse.urlencode(params)}")


def write(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")


def season_id_from_stat_links(league: dict):
    """Interne seizoens-id voor leagueseasondeepstats, uit de fetchAllUrl's
    (bv. https://data.fotmob.com/stats/338/season/38625/goals.json)."""
    for item in (league.get("stats") or {}).get("players", []):
        parts = (item.get("fetchAllUrl") or "").split("/season/")
        if len(parts) == 2:
            return parts[1].split("/")[0]
    return None


def deep_stats(league_id: int, season_id: str, kind: str, stat: str, errors: list):
    params = {"id": league_id, "season": season_id, "type": kind, "stat": stat}
    try:
        data = api("/api/data/leagueseasondeepstats", params)
    except Exception as exc:
        errors.append({"stat": stat, "type": kind, "error": str(exc)})
        return None
    rows = data.get("statsData") or []
    if not rows:
        return None
    return {
        "route": "league_top_stats",
        "source_route": "league_season_deep_stats",
        "path": "/api/data/leagueseasondeepstats",
        "params": params,
        "resolvedSeason": season_id,
        "statsData": rows,
    }


def top_list_stats(league: dict, errors: list) -> dict:
    """Fallback voor competities zonder deep stats: de kleine toplijsten van
    de competitiepagina, omgezet naar het statsData-formaat."""
    out = {}
    names = {"Top scorer": "goals", "Assists": "goal_assist", "Yellow cards": "yellow_card", "Red cards": "red_card"}
    for item in (league.get("stats") or {}).get("players", []):
        stat = names.get(item.get("header"))
        if not stat or not item.get("fetchAllUrl"):
            continue
        try:
            time.sleep(PAUSE_SECONDS)
            rows = fetch_json(item["fetchAllUrl"])["TopLists"][0]["StatList"]
        except Exception as exc:
            errors.append({"stat": stat, "error": str(exc)})
            continue
        out[stat] = {
            "route": "league_top_list",
            "path": item["fetchAllUrl"],
            "statsData": [
                {
                    "id": r.get("ParticiantId"),
                    "teamId": r.get("TeamId"),
                    "name": r.get("ParticipantName", ""),
                    "statValue": {"name": stat, "value": r.get("StatValue")},
                    "rank": rank,
                    "type": "players",
                }
                for rank, r in enumerate(rows, 1)
            ],
        }
    return out


def _stored_as_finished(path: Path) -> bool:
    """Een wedstrijd die bij een eerdere run nog bezig/gepland was, moet
    opnieuw opgehaald worden - anders blijft hij voor altijd onafgewerkt."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    status = data.get("status") or ((data.get("payload") or {}).get("header") or {}).get("status") or {}
    return bool(data.get("finished") or status.get("finished"))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--id", type=int, required=True, help="FotMob-competitie-id")
    parser.add_argument("--key", required=True, help="Mapnaam zonder seizoen, bv. RUS_1_Division")
    parser.add_argument("--ccode3", default="", help="Landcode, bv. RUS")
    parser.add_argument(
        "--only-season",
        help="Enkel bijwerken als FotMob nog dit seizoen toont (bv. 2026-2027); "
        "voorkomt dat een verversing een nieuwe seizoensmap aanmaakt.",
    )
    parser.add_argument(
        "--only-folder",
        help="Enkel deze bestaande map bijwerken (bv. MEX_Liga_MX_Apertura-2026-2027); "
        "overslaan als FotMob intussen een ander seizoen of een andere fase toont.",
    )
    args = parser.parse_args()

    league = api("/api/data/leagues", {"id": args.id, "ccode3": args.ccode3})
    season = (league.get("details") or {}).get("selectedSeason", "").replace("/", "-")
    if args.only_season and season.split(" - ")[0] != args.only_season:
        print(f"{args.key}: FotMob toont seizoen {season}, niet {args.only_season} - overgeslagen")
        return
    # Latijns-Amerikaanse competities tonen "2026-2027 - Apertura": de fase
    # hoort bij de naam, niet bij het seizoen (anders spaties in de map).
    key = args.key
    if " - " in season:
        season, phase = season.split(" - ", 1)
        key = f"{key}_{phase.strip().replace(' ', '_')}"
    out_dir = FOTMOB_DIR / f"{key}-{season}"
    if args.only_folder and out_dir.name != args.only_folder:
        print(f"{args.only_folder}: FotMob toont nu {out_dir.name} - overgeslagen")
        return
    if args.only_folder and not (league.get("fixtures") or {}).get("allMatches"):
        print(f"{args.only_folder}: geen wedstrijden in het antwoord - overgeslagen (bestaande data blijft)")
        return
    print(f"{league['details']['name']} ({season}) -> {out_dir}")

    write(out_dir / "league.json", league)
    for name in ("details", "fixtures", "table", "overview", "seasons", "transfers"):
        write(out_dir / f"{name}.json", league.get(name))

    errors = []
    season_id = season_id_from_stat_links(league)
    player_stats = {}
    if season_id:
        for stat in PLAYER_STATS:
            payload = deep_stats(args.id, season_id, "players", stat, errors)
            if payload:
                player_stats[stat] = payload
        for stat in TEAM_STATS:
            payload = deep_stats(args.id, season_id, "teams", stat, errors)
            if payload:
                write(out_dir / "stats" / "teams" / f"{stat}.json", payload)
    for stat, payload in top_list_stats(league, errors).items():
        player_stats.setdefault(stat, payload)
    for stat, payload in player_stats.items():
        write(out_dir / "stats" / "players" / f"{stat}.json", payload)
    (out_dir / "stats" / "teams").mkdir(parents=True, exist_ok=True)
    print(f"  {len(player_stats)} spelersstatistieken: {sorted(player_stats)}")

    finished = [m for m in (league.get("fixtures") or {}).get("allMatches", []) if (m.get("status") or {}).get("finished")]
    match_dir = out_dir / "matches"
    match_dir.mkdir(parents=True, exist_ok=True)
    fetched = skipped = 0
    for i, m in enumerate(finished, 1):
        path = match_dir / f"{m['id']}.json"
        if path.exists() and _stored_as_finished(path):
            skipped += 1
            continue
        try:
            payload = api("/api/data/matchDetails", {"matchId": m["id"]})
        except Exception as exc:
            errors.append({"matchId": m["id"], "error": str(exc)})
            continue
        status = (payload.get("header") or {}).get("status") or {}
        write(path, {
            "route": "match_details",
            "path": "/api/data/matchDetails",
            "params": {"matchId": str(m["id"])},
            "matchId": str(m["id"]),
            "useCache": False,
            "started": status.get("started"),
            "finished": status.get("finished"),
            "status": status,
            "payload": payload,
        })
        fetched += 1
        if i % 25 == 0:
            print(f"  wedstrijden {i}/{len(finished)}")

    write(out_dir / "errors.json", errors)
    print(f"  wedstrijden: {fetched} opgehaald, {skipped} al aanwezig, {len(errors)} fouten")


if __name__ == "__main__":
    main()
