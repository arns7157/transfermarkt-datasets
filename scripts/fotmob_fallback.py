#!/usr/bin/env python3
"""
Vult competities zonder Transfermarkt-clubdata aan met FotMob-data
(zie backend/app/fotmob_only.py): clubs uit de stand, spelers uit de
opstellingen (laatste wedstrijd = huidige club) en optredens uit de
wedstrijdstatistieken, als rijen in tm_clubs / tm_players / tm_appearances.

Draait automatisch aan het einde van scripts/transfermarkt_to_duckdb.py;
apart opnieuw draaien kan ook (eerst worden de vorige FotMob-rijen gewist):

    python scripts/fotmob_fallback.py
"""
import json
import re
import sys
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

from app.fotmob_only import FOTMOB_ID_OFFSET, FOTMOB_ONLY_COMPETITIONS  # noqa: E402
from app.positions import FOTMOB_ROLE, TM_ROLE  # noqa: E402

DB_PATH = ROOT / "data" / "fotmob.duckdb"
FOTMOB_DIR = ROOT / "data" / "Fotmob"

TEAM_LOGO = "https://images.fotmob.com/image_resources/logo/teamlogo/{}.png"
PLAYER_IMAGE = "https://images.fotmob.com/image_resources/playerimages/{}.png"

# FotMob usualPlayingPositionId -> Transfermarkt-hoofdpositie
_USUAL_POSITION = {0: "Goalkeeper", 1: "Defender", 2: "Midfield", 3: "Attack"}
_ROLE_TO_SUB = {role: sub for sub, role in TM_ROLE.items()}

# FotMob-landnamen die anders heten bij Transfermarkt.
_COUNTRY_ALIASES = {
    "USA": "United States",
    "Czechia": "Czech Republic",
    "Turkey": "Türkiye",
    "Turkiye": "Türkiye",
    "UAE": "United Arab Emirates",
    "China PR": "China",
    "Taiwan": "Chinese Taipei",
    "South Sudan": "Southern Sudan",
    "Central African Rep.": "Central African Republic",
    "St. Vincent and the Grenadines": "St. Vincent & Grenadinen",
    "Saint Vincent and The Grenadines": "St. Vincent & Grenadinen",
    "Unknown": None,
    "Bosnia & Herzegovina": "Bosnia-Herzegovina",
    "Bosnia and Herzegovina": "Bosnia-Herzegovina",
    "South Korea": "Korea, South",
    "Korea Republic": "Korea, South",
    "North Korea": "Korea, North",
    "Ivory Coast": "Cote d'Ivoire",
    "Côte d'Ivoire": "Cote d'Ivoire",
    "DR Congo": "DR Congo",
    "Congo DR": "DR Congo",
    "Cape Verde": "Cape Verde",
    "Cabo Verde": "Cape Verde",
    "Republic of Ireland": "Ireland",
    "North Macedonia": "North Macedonia",
    "Curacao": "Curacao",
    "Curaçao": "Curacao",
    "St. Kitts and Nevis": "St. Kitts & Nevis",
    "Trinidad and Tobago": "Trinidad and Tobago",
    "Antigua and Barbuda": "Antigua and Barbuda",
    "Kyrgyzstan": "Kyrgyzstan",
    "Chinese Taipei": "Chinese Taipei",
    "The Gambia": "The Gambia",
    "Gambia": "The Gambia",
    "Guinea-Bissau": "Guinea-Bissau",
    "Eswatini": "Eswatini",
}

_SEASON = re.compile(r"-(\d{4})(?:-(\d{4}))?$")


def _latest_folder(key: str) -> Path | None:
    best, best_rank = None, -1
    for d in FOTMOB_DIR.glob(f"{key}-*"):
        rest = d.name[len(key):]
        m = _SEASON.fullmatch(rest)
        if not m:
            continue  # bv. SVN_Prva_Liga_Qualification-... hoort niet bij SVN_Prva_Liga
        rank = int(m.group(2) or m.group(1))
        if rank > best_rank:
            best, best_rank = d, rank
    return best


def _money(value: float | None) -> str | None:
    if not value:
        return None
    if value >= 1e9:
        return f"€{value / 1e9:.2f}B"
    if value >= 1e6:
        return f"€{value / 1e6:.2f}M"
    return f"€{value / 1e3:.0f}K"


def _country(name, known: set) -> str | None:
    if not name:
        return None
    return _COUNTRY_ALIASES.get(name, name)


def drop_linked_stubs(con) -> int:
    """FotMob-kopieën van spelers die Transfermarkt wel heeft (club zonder naam,
    bv. Ierland, IJsland, Superettan) weghalen: de echte speler krijgt de
    FotMob-gegevens via de koppeling (app/links.py) en fotmob_fill."""
    from app.club_stats import _build as build_club_data
    from app.links import _player_map

    real = _player_map(con, build_club_data(con)["club_team"], include_stubs=False)
    stubs = [FOTMOB_ID_OFFSET + f for f in real]
    if not stubs:
        return 0
    con.execute("CREATE OR REPLACE TEMP TABLE _dup_stubs AS SELECT unnest(?::BIGINT[]) AS player_id", [stubs])
    n = con.execute("SELECT count(*) FROM tm_players WHERE player_id IN (SELECT player_id FROM _dup_stubs)").fetchone()[0]
    for table in ("tm_appearances", "tm_players"):
        con.execute(f"DELETE FROM {table} WHERE player_id IN (SELECT player_id FROM _dup_stubs)")
    return int(n)


def _clear(con) -> None:
    for table, col in (("tm_appearances", "player_id"), ("tm_players", "player_id"), ("tm_clubs", "club_id")):
        con.execute(f"DELETE FROM {table} WHERE {col} >= ?", [FOTMOB_ID_OFFSET])


def apply(con) -> None:
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    needed = {"tm_clubs", "tm_players", "tm_appearances", "tm_competitions", "standings", "matches", "player_match_stats"}
    if not needed <= tables:
        print("  FotMob-terugval overgeslagen: tabellen ontbreken")
        return
    _clear(con)

    comps = {
        r[0]: {"name": r[1], "country": r[2], "flag": r[3], "logo": r[4]}
        for r in con.execute(
            "SELECT competition_id, name, country, flag_url, logo_url FROM tm_competitions"
        ).fetchall()
    }
    # Competities waar Transfermarkt al echte clubs voor levert: niet aanvullen.
    has_tm_clubs = {
        r[0]
        for r in con.execute(
            "SELECT DISTINCT domestic_competition_id FROM tm_clubs WHERE name IS NOT NULL AND name <> ''"
        ).fetchall()
    }
    known_countries = {
        r[0] for r in con.execute("SELECT DISTINCT country_of_citizenship FROM tm_players WHERE country_of_citizenship IS NOT NULL").fetchall()
    }

    # 1. Per FotMob-competitie: team -> Transfermarkt-competitie.
    team_comp: dict[int, tuple[str, str]] = {}  # team_id -> (competition_id, league_key)
    team_name: dict[int, str] = {}
    league_keys = []
    for key, target in FOTMOB_ONLY_COMPETITIONS.items():
        folder = _latest_folder(key)
        if folder is None:
            continue
        league_key = folder.name
        rows = con.execute(
            "SELECT team_id, name, group_name FROM standings WHERE league_key = ?", [league_key]
        ).fetchall()
        used = False
        for team_id, name, group in rows:
            comp = target.get(group) if isinstance(target, dict) else target
            if not comp or comp in has_tm_clubs or comp not in comps:
                continue
            team_id = int(team_id)
            # Bij meerdere tabellen (fase + groepen) blijft de eerste toewijzing.
            team_comp.setdefault(team_id, (comp, league_key))
            team_name.setdefault(team_id, name)
            used = True
        if used:
            league_keys.append(league_key)
    if not team_comp:
        print("  FotMob-terugval: geen competities aan te vullen")
        return

    # 2. Spelers uit de opstellingen; de meest recente wedstrijd bepaalt de club.
    match_dates = {
        int(m): d
        for m, d in con.execute(
            f"SELECT match_id, date FROM matches WHERE league_key IN ({','.join('?' for _ in league_keys)})", league_keys
        ).fetchall()
    }
    players: dict[int, dict] = {}
    coach: dict[int, tuple] = {}
    for league_key in league_keys:
        for path in (FOTMOB_DIR / league_key / "matches").glob("*.json"):
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                payload = data.get("payload") or {}
                lineup = (payload.get("content") or {}).get("lineup") or {}
            except (OSError, ValueError):
                continue
            match_date = match_dates.get(int(path.stem))
            if match_date is None:
                continue
            for side in ("homeTeam", "awayTeam"):
                team = lineup.get(side) or {}
                team_id = team.get("id")
                if team_id is None or int(team_id) not in team_comp:
                    continue
                team_id = int(team_id)
                c = team.get("coach") or {}
                if c.get("name") and (team_id not in coach or coach[team_id][0] < match_date):
                    coach[team_id] = (match_date, c["name"])
                for p in (team.get("starters") or []) + (team.get("subs") or []):
                    pid = p.get("id")
                    if pid is None:
                        continue
                    pid = int(pid)
                    if pid <= 0:  # onbekende spelers hebben bij FotMob allemaal id 0
                        continue
                    current = players.get(pid)
                    if current and current["_date"] >= match_date:
                        continue
                    players[pid] = {**p, "_date": match_date, "_team": team_id}

    # Competities zonder opstellingen bij FotMob (enkel stand, uitslagen en
    # toplijsten): dan de spelers uit de toplijsten (doelpunten, assists, kaarten).
    if "leaderboard_player_stats" in tables:
        for fm_id, name, team_id in con.execute(
            f"""
            SELECT fotmob_id, any_value(name), arg_max(team_id, value)
            FROM leaderboard_player_stats
            WHERE league_key IN ({','.join('?' for _ in league_keys)}) AND fotmob_id IS NOT NULL
            GROUP BY fotmob_id
            """,
            league_keys,
        ).fetchall():
            if team_id is None or int(fm_id) <= 0 or int(team_id) not in team_comp or int(fm_id) in players:
                continue
            players[int(fm_id)] = {"id": int(fm_id), "name": name, "_team": int(team_id)}

    # 3. Positie: meest gespeelde plek in de FotMob-opstellingen.
    main_role: dict[int, str] = {}
    if "lineup_positions" in tables and players:
        for pid, position_id, _n in con.execute(
            """
            SELECT player_id, position_id, count(*) AS n FROM lineup_positions
            WHERE player_id IN (SELECT unnest(?::BIGINT[])) GROUP BY 1, 2 ORDER BY 1, n DESC
            """,
            [list(players)],
        ).fetchall():
            role = FOTMOB_ROLE.get(int(position_id)) if position_id is not None else None
            if role and int(pid) not in main_role:
                main_role[int(pid)] = role

    # 4. Rijen opbouwen.
    club_rows: dict[int, dict] = {}
    player_rows = []
    for pid, p in players.items():
        team_id = p["_team"]
        comp_id, _ = team_comp[team_id]
        comp = comps[comp_id]
        club_id = FOTMOB_ID_OFFSET + team_id
        role = main_role.get(pid)
        sub_position = _ROLE_TO_SUB.get(role) if role else None
        position = (
            sub_position.split(" - ")[0] if sub_position else _USUAL_POSITION.get(p.get("usualPlayingPositionId"))
        )
        country = _country(p.get("countryName"), known_countries)
        name = p.get("name") or ""
        last = (p.get("lastName") or "").strip() or (name.split()[-1] if name else None)
        first = (p.get("firstName") or "").strip() or None
        value = p.get("marketValue") or None
        age = p.get("age")
        player_rows.append({
            "player_id": FOTMOB_ID_OFFSET + pid,
            "name": name,
            "first_name": first,
            "last_name": last,
            "age": str(age) if age else None,
            "country_of_citizenship": country,
            "position": position,
            "sub_position": sub_position,
            "market_value_in_eur": int(value) if value else None,
            "highest_market_value_in_eur": int(value) if value else None,
            "current_club_id": club_id,
            "current_club_name": team_name.get(team_id),
            "current_club_domestic_competition_id": comp_id,
            "current_club_crest_url": TEAM_LOGO.format(team_id),
            "current_club_competition_logo_url": comp["logo"],
            "current_club_country_flag_url": comp["flag"],
            "image_url": PLAYER_IMAGE.format(pid),
            "url": f"https://www.fotmob.com/players/{pid}",
        })
        club = club_rows.setdefault(team_id, {"values": [], "ages": [], "foreign": 0, "n": 0})
        club["n"] += 1
        if value:
            club["values"].append(value)
        if age:
            club["ages"].append(age)
        if country and comp["country"] and country != comp["country"]:
            club["foreign"] += 1

    clubs = []
    for team_id, (comp_id, _) in team_comp.items():
        stats = club_rows.get(team_id, {"values": [], "ages": [], "foreign": 0, "n": 0})
        comp = comps[comp_id]
        clubs.append({
            "club_id": FOTMOB_ID_OFFSET + team_id,
            "name": team_name.get(team_id),
            "domestic_competition_id": comp_id,
            "squad_size": stats["n"] or None,
            "average_age": round(sum(stats["ages"]) / len(stats["ages"]), 1) if stats["ages"] else None,
            "total_market_value": _money(sum(stats["values"])),
            "coach_name": coach.get(team_id, (None, None))[1],
            "foreigners_number": stats["foreign"] if stats["n"] else None,
            "foreigners_percentage": f"{100 * stats['foreign'] / stats['n']:.1f} %" if stats["n"] else None,
            "crest_url": TEAM_LOGO.format(team_id),
            "competition_logo_url": comp["logo"],
            "country_flag_url": comp["flag"],
            "url": f"https://www.fotmob.com/teams/{team_id}",
        })

    def insert(table, rows):
        if not rows:
            return
        cols = list(rows[0])
        con.executemany(
            f"INSERT INTO {table} ({', '.join(cols)}) VALUES ({', '.join('?' for _ in cols)})",
            [[r[c] for c in cols] for r in rows],
        )

    insert("tm_clubs", clubs)
    insert("tm_players", player_rows)

    # 5. Optredens in de aangevulde competities (voor de seizoenscijfers in de lijsten).
    con.execute("CREATE OR REPLACE TEMP TABLE _fb_team_comp (team_id BIGINT, competition_id VARCHAR, league_key VARCHAR)")
    con.executemany("INSERT INTO _fb_team_comp VALUES (?, ?, ?)", [[t, c, lk] for t, (c, lk) in team_comp.items()])
    appearances = con.execute(
        f"""
        INSERT INTO tm_appearances (appearance_id, game_id, player_id, player_club_id, date, player_name,
                                    competition_id, yellow_cards, red_cards, goals, assists, minutes_played)
        SELECT 'FM' || s.match_id || '_' || s.player_id, {FOTMOB_ID_OFFSET} + s.match_id,
               {FOTMOB_ID_OFFSET} + s.player_id, {FOTMOB_ID_OFFSET} + s.team_id, m.date::DATE, any_value(s.player_name),
               tc.competition_id,
               coalesce(max(TRY_CAST(s.value AS DOUBLE)) FILTER (WHERE s.stat_name = 'Yellow cards'), 0)::BIGINT,
               coalesce(max(TRY_CAST(s.value AS DOUBLE)) FILTER (WHERE s.stat_name = 'Red cards'), 0)::BIGINT,
               coalesce(max(TRY_CAST(s.value AS DOUBLE)) FILTER (WHERE s.stat_name = 'Goals'), 0)::BIGINT,
               coalesce(max(TRY_CAST(s.value AS DOUBLE)) FILTER (WHERE s.stat_name = 'Assists'), 0)::BIGINT,
               coalesce(max(TRY_CAST(s.value AS DOUBLE)) FILTER (WHERE s.stat_name = 'Minutes played'), 0)::BIGINT
        FROM player_match_stats s
        JOIN _fb_team_comp tc ON tc.team_id = s.team_id AND tc.league_key = s.league_key
        JOIN matches m ON m.league_key = s.league_key AND m.match_id = s.match_id
        WHERE {FOTMOB_ID_OFFSET} + s.player_id IN (SELECT player_id FROM tm_players WHERE player_id >= {FOTMOB_ID_OFFSET})
        GROUP BY s.match_id, s.player_id, s.team_id, m.date, tc.competition_id
        """
    ).fetchone()[0]
    per_comp = con.execute(
        f"SELECT domestic_competition_id, count(*) FROM tm_clubs WHERE club_id >= {FOTMOB_ID_OFFSET} GROUP BY 1 ORDER BY 1"
    ).fetchall()
    print(
        f"  FotMob-terugval: {len(clubs)} clubs, {len(player_rows):,} spelers, {appearances:,} optredens "
        f"in {len(per_comp)} competities ({', '.join(f'{c} {n}' for c, n in per_comp)})"
    )
    dropped = drop_linked_stubs(con)
    print(f"  FotMob-kopieën weggehaald (speler staat al bij Transfermarkt): {dropped:,}")


def main():
    con = duckdb.connect(str(DB_PATH))
    try:
        apply(con)
        from transfermarkt_to_duckdb import _fill_missing_flags
        _fill_missing_flags(con)
    finally:
        con.close()


if __name__ == "__main__":
    main()
