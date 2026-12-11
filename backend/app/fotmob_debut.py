"""Debuut in de hoogste klasse volgens de FotMob-loopbaan.

Transfermarkt geeft dit niet voor elke speler (bv. Haaland). FotMob kent per
seizoen de competities waarin een speler speelde; de eerste competitie die bij
Transfermarkt "First Tier" is, geldt dan als debuut (enkel seizoen, geen datum).
Alleen competities die we zelf volgen kunnen herkend worden: hun FotMob-id
staat in data/Fotmob/<league_key>/details.json, de koppeling met de
Transfermarkt-competitie komt uit club_stats (waar de clubs in de stand staan).
"""

import json

from app.club_stats import club_fotmob_data
from app.db import DB_PATH, FOTMOB_DIR
from app.match_log import FOTMOB_TEAM_LOGO

_cache: dict = {"mtime": None, "map": {}}


def _first_tier_leagues(con) -> dict[int, dict]:
    """FotMob-competitie-id -> Transfermarkt-competitie (enkel hoogste klasse)."""
    mtime = DB_PATH.stat().st_mtime
    if _cache["mtime"] == mtime:
        return _cache["map"]
    comp_league = club_fotmob_data(con)["comp_league"]
    comps = {
        r[0]: r
        for r in con.execute(
            "SELECT competition_id, name, country, logo_url, flag_url FROM tm_competitions WHERE tier = 'First Tier'"
        ).fetchall()
    }
    out: dict[int, dict] = {}
    for comp_id, league_key in comp_league.items():
        comp = comps.get(comp_id)
        if not comp:
            continue
        try:
            with open(FOTMOB_DIR / league_key / "details.json", encoding="utf-8") as f:
                fm_id = int((json.load(f) or {}).get("id"))
        except (OSError, ValueError, TypeError):
            continue
        out[fm_id] = {
            "competition_id": comp[0],
            "competition": comp[1],
            "competition_country": comp[2],
            "competition_logo_url": comp[3],
            "competition_flag_url": comp[4],
        }
    _cache.update(mtime=mtime, map=out)
    return out


def fotmob_debut(con, fotmob_id) -> dict | None:
    """Eerste seizoen in een hoogste klasse uit de FotMob-loopbaan, of None."""
    if not fotmob_id:
        return None
    try:
        with open(FOTMOB_DIR / "players" / f"{int(fotmob_id)}.json", encoding="utf-8") as f:
            page = json.load(f) or {}
    except (OSError, ValueError, TypeError):
        return None
    page = page.get("payload") or page
    seasons = (((page.get("careerHistory") or {}).get("careerItems") or {}).get("senior") or {}).get(
        "seasonEntries"
    ) or []
    leagues = _first_tier_leagues(con)
    # FotMob zet het nieuwste seizoen eerst
    for entry in reversed(seasons):
        for t in entry.get("tournamentStats") or []:
            comp = leagues.get(t.get("leagueId"))
            if not comp:
                continue
            try:
                apps = int(t.get("appearances") or 0)
            except ValueError:
                apps = 0
            if apps <= 0:
                continue
            team_id = entry.get("teamId")
            return {
                **comp,
                "season": t.get("seasonName") or entry.get("seasonName"),
                "club": entry.get("team"),
                "club_crest_url": FOTMOB_TEAM_LOGO.format(int(team_id)) if team_id else None,
                "source": "fotmob",
            }
    return None
