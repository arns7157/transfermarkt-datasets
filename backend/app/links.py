"""
Welke pagina hoort bij welke club, ploeg, competitie, speler of wedstrijd?

De site maakt alles klikbaar (clubs, competities, uitslagen, spelers). Dit
bestand is de enige plek die bepaalt waar zo'n link naartoe gaat, zodat er
nooit een link naar een foutpagina ontstaat:

- clubs: enkel clubs met een naam in tm_clubs. Oude, naamloze rijen verwijzen
  door naar de echte club als ze bij dezelfde FotMob-ploeg horen.
- FotMob-ploegen: de bijbehorende club, anders een eenvoudige FotMob-pagina
  (id = FOTMOB_ID_OFFSET + ploeg-id), bv. nationale ploegen en amateurclubs.
- competities: de Transfermarkt-competitie, anders (bekers, Europees,
  interlands) een pagina op basis van de FotMob-competitie.
- spelers: FotMob-id -> speler, via gedeelde ploeg + naam. Bij twijfel geen link.

Alles wordt 1 keer per database-versie berekend (gecachet op mtime).
"""
import re
import threading
from collections import defaultdict
from datetime import timedelta

from app.db import DB_PATH, get_allowed_competition_ids
from app.fotmob_only import FOTMOB_ID_OFFSET
from app.routers.fotmob import _SEASON_SUFFIX, _normalize

# Transfermarkt-code -> FotMob-competitie (mapnaam zonder seizoen), voor
# toernooien zonder eigen clublijst. Voorrondes zitten bij FotMob in het toernooi.
TM_CUP_TO_FOTMOB = {
    "CL": "INTL_Champions_League", "CLQ": "INTL_Champions_League",
    "EL": "INTL_Europa_League", "ELQ": "INTL_Europa_League",
    "UCOL": "INTL_Conference_League", "ECLQ": "INTL_Conference_League",
    "FIWC": "INTL_World_Cup", "FS": "INTL_Friendlies",
    "UNLA": "INTL_Nations_League_A", "UNLB": "INTL_Nations_League_B",
    "UNLC": "INTL_Nations_League_C", "UNLD": "INTL_Nations_League_D",
    "CGB": "ENG_EFL_Cup", "FAC": "ENG_FA_Cup", "DFB": "GER_DFB_Pokal", "CDR": "ESP_Copa_del_Rey",
    "CIT": "ITA_Coppa_Italia", "FRC": "FRA_Coupe_de_France", "CCB": "BEL_Cup", "NLP": "NED_Cup",
    "POPO": "POR_Cup", "ofb": "AUT_Cup", "POPU": "POL_Cup", "RUP": "RUS_Cup", "ROMP": "ROU_Cup",
    "GRP": "GRE_Cup", "UNGP": "HUN_Cup", "NOPO": "NOR_Cup", "SKC": "SVK_Cup", "EGYP": "EGY_Cup",
    "SCC": "SUI_Cup", "UKRP": "UKR_Cup", "SERP": "SRB_Cup", "DKP": "DEN_Cup",
}

_lock = threading.Lock()
_cache: dict = {"mtime": None}


def link_index(con) -> dict:
    mtime = DB_PATH.stat().st_mtime
    if _cache.get("mtime") != mtime:
        with _lock:
            if _cache.get("mtime") != mtime:
                _cache.update(_build(con))
                _cache["mtime"] = mtime
    return _cache


def _build(con) -> dict:
    from app.club_stats import club_fotmob_data

    data = club_fotmob_data(con)
    comp_league = data["comp_league"]
    allowed = get_allowed_competition_ids()
    club_comp = {
        int(c): comp
        for c, comp in con.execute(
            "SELECT club_id, domestic_competition_id FROM tm_clubs WHERE name IS NOT NULL AND name <> ''"
        ).fetchall()
    }

    # 1. FotMob-ploeg -> club. Horen er meerdere clubs bij dezelfde ploeg, dan
    # die uit de competitie waarin de ploeg nu speelt, en anders bij voorkeur
    # een club uit een zichtbare competitie.
    candidates = defaultdict(list)
    for club, team in data["club_team"].items():
        candidates[int(team)].append(int(club))
    teams = {}
    for team, clubs in candidates.items():
        named = [c for c in clubs if c in club_comp]
        if not named:
            continue
        league = (data["standing"].get(team) or {}).get("league_key")
        teams[team] = max(
            named,
            key=lambda c: (
                league is not None and comp_league.get(club_comp[c]) == league,
                club_comp[c] in allowed,
                c < FOTMOB_ID_OFFSET,
                -c,
            ),
        )
    aliases = {
        int(club): teams[int(team)]
        for club, team in data["club_team"].items()
        if int(club) not in club_comp and int(team) in teams
    }

    # 2. Competities met een eigen pagina, en FotMob-competitie -> pagina.
    competitions = {comp for comp in club_comp.values() if comp in allowed}
    league_keys = {r[0] for r in con.execute("SELECT DISTINCT league_key FROM matches").fetchall()}
    by_league = defaultdict(list)
    for comp, league in comp_league.items():
        if comp in competitions:
            by_league[league].append(comp)
    # 1 FotMob-competitie met meerdere reeksen (Serie C, Regionalliga, ...):
    # de reeks van de ploeg, en zonder ploeg de volledige FotMob-competitie.
    leagues, split = {}, {}
    for league in league_keys:
        comps = by_league.get(league) or []
        leagues[league] = comps[0] if len(comps) == 1 else league
        if len(comps) > 1:
            split[league] = {
                team: club_comp[club] for team, club in teams.items() if club_comp[club] in comps
            }

    latest = {}
    for league in sorted(league_keys):
        latest[_SEASON_SUFFIX.sub("", league)] = league
    cups = {code: latest[base] for code, base in TM_CUP_TO_FOTMOB.items() if base in latest}

    return {
        "clubs": set(club_comp),
        "aliases": aliases,
        "teams": teams,
        "competitions": competitions,
        "leagues": leagues,
        "split": split,
        "cups": cups,
        "players": (players := _player_map(con, data["club_team"])),
        "fotmob_ids": {page: fotmob for fotmob, page in players.items()},
        "team_matches": _team_matches(con),
        "placeholders": _placeholders(con) - set(teams),
    }


def _placeholders(con) -> set[int]:
    """Nog onbekende ploegen in een loting ("Winner SF 1", "3ABC",
    "Spain/France"): geen pagina. Een schuine streep telt enkel als de ploeg
    nog nooit speelde (Ull/Kisa is wel een echte club)."""
    return {
        int(team)
        for (team,) in con.execute(
            """
            SELECT team_id FROM (
                SELECT home_id AS team_id, home_name AS name, finished FROM matches
                UNION ALL SELECT away_id, away_name, finished FROM matches
            ) WHERE team_id IS NOT NULL GROUP BY team_id
            HAVING bool_or(regexp_matches(name, '^(Winner|Loser) |^[0-9][A-L]+$'))
                OR (bool_or(contains(name, '/')) AND NOT coalesce(bool_or(finished), false))
            """
        ).fetchall()
    }


# --- Spelers --------------------------------------------------------------

_WORDS = re.compile(r"[-'’.]")


def _name(value) -> str:
    return " ".join(_normalize(_WORDS.sub(" ", str(value or ""))).split())


def _player_map(con, club_team: dict, include_stubs: bool = True) -> dict[int, int]:
    """FotMob-speler -> speler-id. Enkel spelers van dezelfde ploeg worden
    vergeleken; een koppeling telt als ze in beide richtingen eenduidig is.
    Een echte Transfermarkt-speler gaat voor op een FotMob-kopie (id >= offset)."""
    tm_by_team = defaultdict(dict)
    for pid, name, club in con.execute(
        """
        SELECT DISTINCT p.player_id, p.name, c.club_id FROM tm_players p
        JOIN (
            SELECT player_id, current_club_id AS club_id FROM tm_players
            UNION
            SELECT player_id, player_club_id FROM tm_appearances WHERE date >= current_date - INTERVAL 550 DAY
              -- niet de rijen die zelf uit deze koppeling komen (scripts/fotmob_fill.py)
              AND NOT starts_with(appearance_id, 'FA')
        ) c ON c.player_id = p.player_id
        WHERE c.club_id IS NOT NULL AND p.name IS NOT NULL AND p.player_id < ?
        """,
        [FOTMOB_ID_OFFSET],
    ).fetchall():
        team = club_team.get(int(club))
        if team is not None:
            tm_by_team[int(team)][int(pid)] = _name(name)

    fm_by_team = defaultdict(dict)
    fm_names = defaultdict(set)
    for fid, team, name in con.execute(
        """
        -- min i.p.v. any_value + vaste volgorde: anders wisselen enkele koppelingen per keer
        SELECT player_id, team_id, min(player_name) FROM player_match_stats GROUP BY 1, 2
        UNION
        SELECT fotmob_id, team_id, min(name) FROM leaderboard_player_stats GROUP BY 1, 2
        ORDER BY 1, 2, 3
        """
    ).fetchall():
        if fid and team is not None and name:  # id 0 = onbekende speler
            fm_by_team[int(team)].setdefault(int(fid), _name(name))
            fm_names[int(fid)].add(_name(name))

    # Soms gebruikt FotMob 1 id voor 2 verschillende spelers: geen enkel
    # gemeenschappelijk woord in de namen -> niet koppelen.
    mixed = {
        f for f, names in fm_names.items()
        if len(names) > 1 and not set.intersection(*(set(n.split()) for n in names))
    }

    votes = defaultdict(set)
    for team, fm_players in fm_by_team.items():
        tm_players = dict(tm_by_team.get(team) or {})
        left = dict(fm_players)
        for same in (_same_name, _same_words, _same_initial_and_last):
            pairs = [(f, t) for f, fn in left.items() for t, tn in tm_players.items() if same(fn, tn)]
            fm_hits, tm_hits = defaultdict(set), defaultdict(set)
            for f, t in pairs:
                fm_hits[f].add(t)
                tm_hits[t].add(f)
            for f, hits in fm_hits.items():
                t = next(iter(hits))
                if len(hits) == 1 and len(tm_hits[t]) == 1:
                    votes[f].add(t)
            # Wie al een (ook dubbelzinnige) kandidaat had, niet losser vergelijken.
            for f in fm_hits:
                left.pop(f, None)
            for t in tm_hits:
                tm_players.pop(t, None)

    # Verschillende ploegen mogen elkaar niet tegenspreken (in geen van beide richtingen).
    claimed = defaultdict(set)
    for f, hits in votes.items():
        for t in hits:
            claimed[t].add(f)
    out = {
        f: next(iter(hits)) for f, hits in votes.items()
        if f not in mixed and len(hits) == 1 and len(claimed[next(iter(hits))]) == 1
    }
    # Spelers die uit FotMob zelf komen: het id klopt zeker, maar enkel als er
    # geen echte Transfermarkt-speler bij hoort (die heeft de volledige data).
    if include_stubs:
        for (pid,) in con.execute("SELECT player_id FROM tm_players WHERE player_id >= ?", [FOTMOB_ID_OFFSET]).fetchall():
            out.setdefault(int(pid) - FOTMOB_ID_OFFSET, int(pid))
    return out


def _same_name(a: str, b: str) -> bool:
    return bool(a) and a == b


def _same_words(a: str, b: str) -> bool:
    """Alle woorden van de kortste naam zitten in de langste ("Vinicius" /
    "Vinicius Junior"); bij 2+ woorden ook in een andere volgorde."""
    wa, wb = set(a.split()), set(b.split())
    return bool(wa and wb) and (wa <= wb or wb <= wa)


def _same_initial_and_last(a: str, b: str) -> bool:
    wa, wb = a.split(), b.split()
    return len(wa) > 1 and len(wb) > 1 and wa[-1] == wb[-1] and wa[0][0] == wb[0][0]


def player_page(con, fotmob_id) -> int | None:
    try:
        return link_index(con)["players"].get(int(fotmob_id))
    except (TypeError, ValueError):
        return None


def fotmob_id_of(con, player_id: int) -> int | None:
    """Omgekeerd: het FotMob-id van een speler, als die zeker gekoppeld is."""
    return link_index(con)["fotmob_ids"].get(int(player_id))


# --- Wedstrijden ----------------------------------------------------------

def _team_matches(con) -> dict[tuple, list]:
    """(thuisploeg, uitploeg) -> [(datum, competitie, wedstrijd)] van alle FotMob-wedstrijden."""
    out = defaultdict(list)
    for home, away, day, league, match in con.execute(
        "SELECT home_id, away_id, date::DATE, league_key, match_id FROM matches WHERE date IS NOT NULL"
    ).fetchall():
        if home is not None and away is not None:
            out[(int(home), int(away))].append((day, league, int(match)))
    return out


def find_match(con, home_club, away_club, day) -> tuple | None:
    """(competitie, wedstrijd) bij FotMob voor een Transfermarkt-wedstrijd:
    zelfde thuis- en uitploeg, hoogstens 1 dag verschil (tijdzones)."""
    from app.club_stats import club_fotmob_data

    club_team = club_fotmob_data(con)["club_team"]
    try:
        key = (int(club_team[int(home_club)]), int(club_team[int(away_club)]))
    except (KeyError, TypeError, ValueError):
        return None
    for match_day, league, match in link_index(con)["team_matches"].get(key, []):
        if abs(match_day - day) <= timedelta(days=1):
            return league, match
    return None
