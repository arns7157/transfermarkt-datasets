"""
Loopbaan, transfers en waardeverloop van een speler volgens zijn FotMob-pagina
(opgehaald met scripts/fotmob_fetch_players.py, in data/Fotmob/players/).

Enkel gebruikt waar Transfermarkt niets heeft: de spelerspagina toont het dan
met de bron FotMob erbij. Is er geen bestand, dan None.
"""
import json

from app.db import FOTMOB_DIR
from app.fotmob_only import FOTMOB_ID_OFFSET

PLAYERS_DIR = FOTMOB_DIR / "players"
TEAM_LOGO = "https://images.fotmob.com/image_resources/logo/teamlogo/{}_small.png"

# FotMob-transfertype -> eigen soort (zelfde als bij Transfermarkt waar het kan)
_KIND = {
    "on_loan": "loan",
    "transfer_type_back_from_loan": "loan_end",
    "transfer_type_free_transfer": "free",
    "transfer_fee": "transfer",
    "contract": "transfer",
}


def _day(value) -> str | None:
    if isinstance(value, dict):
        value = value.get("utcTime")
    return str(value)[:10] if value else None


def _int(value) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _club(index: dict, team_id) -> int | None:
    """FotMob-ploeg -> clubpagina (zelfde regel als de links op de site)."""
    if team_id is None:
        return None
    team_id = int(team_id)
    if team_id in index["placeholders"]:
        return None
    return index["teams"].get(team_id) or FOTMOB_ID_OFFSET + team_id


# Namen van de percentielen (FotMob-sleutel -> Nederlands)
_TRAITS_NL = {
    "goals": "Doelpunten", "shot_attempts": "Schoten", "chances_created": "Gecreëerde kansen",
    "aerials_won": "Gewonnen luchtduels", "defensive_actions": "Verdedigende acties", "touches": "Balcontacten",
    "saves": "Reddingen", "goals_conceded": "Tegengoals", "clean_sheets": "Clean sheets",
    "assists": "Assists", "dribbles": "Dribbels", "duels_won": "Gewonnen duels",
    "interceptions": "Onderscheppingen", "recoveries": "Balrecuperaties", "passes": "Passes",
}
_TRAITS_GROUP_NL = {
    "forwards": "aanvallers", "midfielders": "middenvelders", "defenders": "verdedigers",
    "keepers": "doelmannen", "goalkeepers": "doelmannen", "wingers": "vleugelspelers",
}


def _season_key(name: str) -> tuple:
    """"2024 Clausura" en "Clausura 2024" zijn hetzelfde seizoen."""
    return tuple(sorted(str(name).split()))


def _trophies(index: dict, raw: dict) -> list[dict]:
    out = []
    for team in (raw.get("trophies") or {}).get("playerTrophies") or []:
        for t in team.get("tournaments") or []:
            won = list({_season_key(s): s for s in t.get("seasonsWon") or []}.values())
            runner_up = list({_season_key(s): s for s in t.get("seasonsRunnerUp") or []}.values())
            if won or runner_up:
                out.append({
                    "team": team.get("teamName"),
                    "club_id": _club(index, team.get("teamId")),
                    "logo_url": TEAM_LOGO.format(team["teamId"]) if team.get("teamId") else None,
                    "competition": t.get("leagueName"),
                    "won": sorted(won, reverse=True),
                    "runner_up": sorted(runner_up, reverse=True),
                })
    return sorted(out, key=lambda t: (-len(t["won"]), t["team"] or ""))


def _traits(raw: dict) -> dict | None:
    traits = raw.get("traits") or {}
    items = [
        {"key": i.get("key"), "title": _TRAITS_NL.get(i.get("key"), i.get("title")), "value": i.get("value")}
        for i in traits.get("items") or []
        if isinstance(i.get("value"), (int, float))
    ]
    if not items:
        return None
    group = str(traits.get("key") or "").removeprefix("stats_comparison_")
    return {"group": _TRAITS_GROUP_NL.get(group, group.replace("_", " ")), "items": items}


def player_history(con, fotmob_id: int | None) -> dict | None:
    if not fotmob_id:
        return None
    path = PLAYERS_DIR / f"{int(fotmob_id)}.json"
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    from app.links import link_index

    index = link_index(con)
    items = (raw.get("careerHistory") or {}).get("careerItems") or {}

    def career(entries):
        out = []
        for e in entries or []:
            kind = (e.get("transferType") or {}).get("localizationKey")
            out.append({
                "team": e.get("team"),
                "team_id": _int(e.get("teamId")),
                "club_id": _club(index, e.get("teamId")),
                "logo_url": TEAM_LOGO.format(e["teamId"]) if e.get("teamId") else None,
                "start": _day(e.get("startDate")),
                "end": _day(e.get("endDate")),
                "active": bool(e.get("active")),
                "kind": _KIND.get(kind),
                "appearances": _int(e.get("appearances")),
                "goals": _int(e.get("goals")),
                "assists": _int(e.get("assists")),
            })
        return out

    transfers = []
    for t in raw.get("transfers") or []:
        fee = t.get("fee") or {}
        transfers.append({
            "date": _day(t.get("transferDate")),
            "from_team": t.get("fromClub"),
            "from_club_id": _club(index, t.get("fromClubId")),
            "to_team": t.get("toClub"),
            "to_club_id": _club(index, t.get("toClubId")),
            "on_loan": bool(t.get("onLoan")),
            "fee": _int(fee.get("value")),
            "fee_kind": _KIND.get(fee.get("localizedFeeText")),
        })
    values = [
        {
            "date": _day(v.get("date")),
            "value": _int(v.get("value")),
            "team": v.get("teamName"),
            "logo_url": TEAM_LOGO.format(v["teamId"]) if v.get("teamId") else None,
            "source": v.get("source"),
        }
        for v in (raw.get("marketValues") or {}).get("values") or []
        if v.get("value")
    ]
    return {
        "fetched_at": raw.get("fetched_at"),
        "career": career((items.get("senior") or {}).get("teamEntries")),
        "national": career((items.get("national team") or {}).get("teamEntries")),
        "transfers": transfers,
        "values": values,
        "contract_end": _day(raw.get("contractEnd")),
        # enkel in bestanden van versie 2 (scripts/fotmob_fetch_players.py)
        "trophies": _trophies(index, raw),
        "traits": _traits(raw),
    }
