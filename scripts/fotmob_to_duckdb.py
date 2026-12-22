#!/usr/bin/env python3
"""
Flattened de FotMob-JSON-dump (data/Fotmob/, ~2,6GB ruwe JSON over ~55
competities) naar nette, genormaliseerde tabellen in een lokaal DuckDB-
bestand (data/fotmob.duckdb, niet gecommit).

Doel: lokaal testen hoe groot/snel dit wordt vóórdat we beslissen wat er
naar een echte (gehoste) Postgres gaat - zie het gesprek in deze sessie
over DuckDB (lokale voorbereiding) vs Postgres (bediening van de live site).

Dekt: teams, standenlijst, wedstrijden, schoten (shotmap), spelersstats per
wedstrijd (lange vorm, want de veldnamen verschillen per speler/wedstrijd),
en de leaderboard-bestanden (stats/players, stats/teams). Dekt NIET (bewust,
voor deze eerste test): lineups/momentum - klein volume, lagere prioriteit.

Gebruik:
    python scripts/fotmob_to_duckdb.py
"""
import json
from collections import Counter
from pathlib import Path

import duckdb
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
FOTMOB_DIR = ROOT / "data" / "Fotmob"
DB_PATH = ROOT / "data" / "fotmob.duckdb"


def _load(path: Path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _team_names(league_dir: Path) -> dict:
    """team_id -> naam, unie van alle home/away-vermeldingen in fixtures.json."""
    names = {}
    fixtures = _load(league_dir / "fixtures.json")
    for m in fixtures.get("allMatches", []):
        for side in ("home", "away"):
            team = m.get(side) or {}
            tid = team.get("id")
            if tid is not None:
                names[int(tid)] = team.get("name", "")
    return names


def _standings_rows(league_key: str, league_dir: Path) -> list:
    """Meeste competities hebben 1 tabel (data.table.all); competities met
    meerdere reeksen (bv. Primera Federacion Grupo I/II) hebben in de plaats
    data.tables, een lijst van groepstabellen - group_name onderscheidt ze."""
    path = league_dir / "table.json"
    if not path.exists():
        return []
    block = _load(path)[0]["data"]
    groups = [(None, block["table"])] if "table" in block else [
        (g.get("leagueName", ""), g["table"]) for g in block.get("tables", [])
    ]
    out = []
    for group_name, table in groups:
        for r in table.get("all", []):
            out.append(
                {
                    "league_key": league_key,
                    "group_name": group_name,
                    "team_id": r["id"],
                    "name": r.get("name", ""),
                    "idx": r.get("idx"),
                    "played": r.get("played"),
                    "wins": r.get("wins"),
                    "draws": r.get("draws"),
                    "losses": r.get("losses"),
                    "scores_str": r.get("scoresStr", ""),
                    "goal_con_diff": r.get("goalConDiff"),
                    "pts": r.get("pts"),
                }
            )
    return out


LEGEND_DDL = """
    CREATE TABLE IF NOT EXISTS standings_legend (
        league_key TEXT, group_name TEXT, idx INTEGER, tkey TEXT, title TEXT, color TEXT, target TEXT
    )
"""


def _legend_rows(league_key: str, league_dir: Path) -> list:
    """Wat elke plaats in de stand oplevert (Champions League, degradatie,
    1/8e finales, ...): de legende van table.json, 1 rij per plaats (idx 1 = eerste)."""
    path = league_dir / "table.json"
    if not path.exists():
        return []
    data = _load(path)
    block = data[0].get("data") if isinstance(data, list) and data and isinstance(data[0], dict) else None
    if not isinstance(block, dict):
        return []
    groups = [(None, block.get("legend"))] if "table" in block else [
        (g.get("leagueName", ""), g.get("legend") or block.get("legend")) for g in block.get("tables") or []
    ]
    out = []
    for group_name, legend in groups:
        for entry in legend or []:
            target = (entry.get("targetLeague") or {}).get("name")
            for i in entry.get("indices") or []:
                out.append({
                    "league_key": league_key, "group_name": group_name, "idx": int(i) + 1,
                    "tkey": entry.get("tKey") or "", "title": entry.get("title") or "",
                    "color": entry.get("color") or "", "target": target,
                })
    return out


def refresh_legends(db_path=DB_PATH) -> None:
    """standings_legend (her)opbouwen voor alle competities in de database."""
    con = duckdb.connect(str(db_path))
    try:
        con.execute("BEGIN")
        con.execute(LEGEND_DDL)
        con.execute("DELETE FROM standings_legend")
        rows = []
        for (key,) in con.execute("SELECT DISTINCT league_key FROM standings").fetchall():
            try:
                rows += _legend_rows(key, FOTMOB_DIR / key)
            except Exception as e:
                print(f"  WAARSCHUWING legende {key}: {e}")
        if rows:
            df = pd.DataFrame(rows)
            con.execute("INSERT INTO standings_legend SELECT * FROM df")
        con.execute("COMMIT")
        print(f"standings_legend: {len(rows):,} plaatsen in "
              f"{len({r['league_key'] for r in rows}):,} competities")
    finally:
        con.close()


def _match_rows(league_key: str, league_dir: Path) -> list:
    path = league_dir / "fixtures.json"
    if not path.exists():
        return []
    data = _load(path)
    rows = []
    for m in data.get("allMatches", []):
        status = m.get("status", {})
        rows.append(
            {
                "league_key": league_key,
                "match_id": int(m["id"]),
                "round": m.get("roundName") or m.get("round"),
                "date": status.get("utcTime"),
                "home_id": int(m["home"]["id"]),
                "home_name": m["home"].get("name", ""),
                "away_id": int(m["away"]["id"]),
                "away_name": m["away"].get("name", ""),
                "score": status.get("scoreStr"),
                "finished": bool(status.get("finished", False)),
            }
        )
    return rows


MATCH_MINUTES = 90


def _basic_stats_from_lineup(content: dict) -> list:
    """Kleinere competities (bv. de Russische 1. Division) hebben geen
    playerStats per wedstrijd, maar wel opstellingen met per speler zijn
    goals/kaarten/wissels. Daaruit: basisplaats, minuten en goals - de
    kaarten komen voor álle wedstrijden uit _card_rows().
    -> (player_id, naam, team_id, stat_name, waarde)."""
    rows = []
    lineup = content.get("lineup") or {}
    for side in ("homeTeam", "awayTeam"):
        team = lineup.get(side) or {}
        for started, players in ((True, team.get("starters") or []), (False, team.get("subs") or [])):
            for p in players:
                perf = p.get("performance") or {}
                subs = {e.get("type"): e.get("time") for e in perf.get("substitutionEvents") or []}
                events = perf.get("events") or []
                if not started and "subIn" not in subs:
                    continue
                sent_off = [e.get("time") for e in events if e.get("type") in ("redCard", "secondYellow")]
                start = 0 if started else (subs.get("subIn") or 0)
                end = min([t for t in [subs.get("subOut"), *sent_off] if t is not None] or [MATCH_MINUTES])
                stats = {
                    "Minutes played": max(0, min(end, MATCH_MINUTES) - min(start, MATCH_MINUTES)),
                    "Started": int(started),
                    "Goals": sum(1 for e in events if e.get("type") == "goal"),
                }
                rows.extend((p.get("id"), p.get("name", ""), team.get("id"), name, value) for name, value in stats.items())
    return rows


def _card_rows(content: dict) -> list:
    """Gele/rode kaarten per speler uit de opstellingen - FotMob's playerStats
    bevatten geen kaarten, de opstellingen wel (voor elke competitie). Enkel
    spelers met minstens 1 kaart; geen rij = 0 kaarten."""
    rows = []
    lineup = content.get("lineup") or {}
    for side in ("homeTeam", "awayTeam"):
        team = lineup.get(side) or {}
        for p in (team.get("starters") or []) + (team.get("subs") or []):
            events = (p.get("performance") or {}).get("events") or []
            yellow = sum(1 for e in events if e.get("type") in ("yellowCard", "secondYellow"))
            red = sum(1 for e in events if e.get("type") in ("redCard", "secondYellow"))
            if yellow:
                rows.append((p.get("id"), p.get("name", ""), team.get("id"), "Yellow cards", yellow))
            if red:
                rows.append((p.get("id"), p.get("name", ""), team.get("id"), "Red cards", red))
    return rows


def _goal_event_rows(league_key: str, match_id: int, content: dict) -> list:
    """Elk doelpunt met de stand ná dat doelpunt (bv. 2-1) - de shots-tabel
    zelf heeft geen stand, en de stand uit de schoten reconstrueren klopt
    maar in ~91% van de wedstrijden (eigen doelpunten e.d.)."""
    events = ((content.get("matchFacts") or {}).get("events") or {}).get("events") or []
    rows = []
    for e in events:
        if e.get("type") != "Goal" or e.get("isPenaltyShootoutEvent"):
            continue
        new_score = e.get("newScore") or [e.get("homeScore"), e.get("awayScore")]
        rows.append(
            {
                "league_key": league_key,
                "match_id": match_id,
                "minute": e.get("time"),
                "added_time": e.get("overloadTime"),
                "player_id": (e.get("player") or {}).get("id") or e.get("playerId"),
                "is_home": e.get("isHome"),
                "own_goal": bool(e.get("ownGoal")),
                "home_score": new_score[0],
                "away_score": new_score[1],
            }
        )
    return rows


def _lineup_position_rows(league_key: str, match_id: int, content: dict) -> list:
    """Positie van elke basisspeler in deze wedstrijd: FotMob's positionId
    (vaste plek op het veld, bv. 11 = keeper, 32 = rechtsachter, 115 = spits)
    plus de formatie - zo zie je waar een speler écht gespeeld heeft."""
    rows = []
    lineup = content.get("lineup") or {}
    for side in ("homeTeam", "awayTeam"):
        team = lineup.get(side) or {}
        for p in team.get("starters") or []:
            if p.get("id") is None or p.get("positionId") is None:
                continue
            rows.append({
                "league_key": league_key,
                "match_id": match_id,
                "team_id": team.get("id"),
                "player_id": int(p["id"]),
                "position_id": int(p["positionId"]),
                "formation": team.get("formation"),
            })
    return rows


_LINEUP_POSITIONS_DDL = """
    CREATE TABLE lineup_positions (
        league_key TEXT, match_id BIGINT, team_id BIGINT, player_id BIGINT,
        position_id INTEGER, formation TEXT
    )
"""


def _market_value_rows(match_id: int, content: dict) -> list:
    """Marktwaarde (schatting van FotMob, in euro) van elke speler in de opstelling."""
    lineup = content.get("lineup") or {}
    rows = []
    for side in ("homeTeam", "awayTeam"):
        team = lineup.get(side) or {}
        for group in ("starters", "subs", "unavailable"):
            for p in team.get(group) or []:
                if p.get("id") and p.get("marketValue"):
                    rows.append({"match_id": match_id, "player_id": int(p["id"]), "value": int(p["marketValue"])})
    return rows


_MARKET_VALUES_DDL = """
    CREATE TABLE fotmob_market_values (league_key TEXT, player_id BIGINT, value BIGINT, date DATE)
"""


def _insert_market_values(con, league_key: str, rows: list) -> None:
    """Enkel de recentste waarde per speler en competitie (na de tabel matches)."""
    if not rows:
        return
    df = pd.DataFrame(rows)  # noqa: F841 - gebruikt in de query
    con.execute(
        """
        INSERT INTO fotmob_market_values
        SELECT m.league_key, df.player_id, arg_max(df.value, m.date), max(m.date)::DATE
        FROM df JOIN matches m ON m.league_key = ? AND m.match_id = df.match_id
        WHERE m.date IS NOT NULL
        GROUP BY m.league_key, df.player_id
        """,
        [league_key],
    )


def dedupe_stats(df: pd.DataFrame) -> pd.DataFrame:
    """FotMob zet sommige statistieken in 2 rubrieken van dezelfde wedstrijd
    (bv. "Defensive actions" in Top stats en Defense, "Distance covered" en
    "Top speed" in Top stats en Physical metrics). Optellen telde ze dubbel.
    Exact dezelfde waarde in dezelfde wedstrijd = 1 rij, die van Top stats."""
    if df.empty:
        return df
    first = (df["stat_group"] != "Top stats").astype(int)
    return (
        df.assign(_o=first)
        .sort_values("_o", kind="stable")
        .drop_duplicates(subset=["league_key", "match_id", "player_id", "stat_name", "value"])
        .drop(columns="_o")
        .sort_index()
    )


def _shot_and_stat_rows(league_key: str, league_dir: Path) -> tuple:
    """1 keer over alle matches/*.json lopen, shots, player-match-stats en
    doelpunten (met stand) samen opbouwen (vermijdt het bestand 3x te parsen)."""
    match_dir = league_dir / "matches"
    shots, stats, goals = [], [], []
    positions: dict = {}
    if not match_dir.exists():
        return shots, stats, goals, [], [], [], [], []
    lineup_teams, unavailable, lineup_positions, market_values = [], [], [], []
    for path in match_dir.glob("*.json"):
        match_id = int(path.stem)
        content = _load(path)["payload"]["content"]
        goals.extend(_goal_event_rows(league_key, match_id, content))
        lineup_positions.extend(_lineup_position_rows(league_key, match_id, content))
        market_values.extend(_market_value_rows(match_id, content))
        lineup = content.get("lineup") or {}
        for side in ("homeTeam", "awayTeam"):
            team = lineup.get(side) or {}
            for p in (team.get("starters") or []) + (team.get("subs") or []):
                if p.get("id") is not None and p.get("usualPlayingPositionId") is not None:
                    positions.setdefault(int(p["id"]), Counter())[int(p["usualPlayingPositionId"])] += 1
            # Afwezigen (blessure/schorsing/interland) - FotMob vult die lijst
            # enkel in bij een deel van de competities; has_unavailable_list
            # onderscheidt "niemand afwezig" van "geen gegevens".
            if team.get("id") is not None and team.get("starters"):
                absent = team.get("unavailable")
                lineup_teams.append({
                    "league_key": league_key,
                    "match_id": match_id,
                    "team_id": int(team["id"]),
                    "has_unavailable_list": absent is not None,
                })
                for p in absent or []:
                    info = p.get("unavailability") or {}
                    if p.get("id") is None:
                        continue
                    unavailable.append({
                        "league_key": league_key,
                        "match_id": match_id,
                        "team_id": int(team["id"]),
                        "player_id": int(p["id"]),
                        "player_name": p.get("name", ""),
                        "type": info.get("type"),
                        "injury_id": info.get("injuryId"),
                        "expected_return": info.get("expectedReturn"),
                        "expected_return_date": info.get("expectedReturnDate"),
                        "last_updated": info.get("lastUpdated"),
                    })

        for shot in (content.get("shotmap") or {}).get("shots", []):
            on_goal = shot.get("onGoalShot") or {}
            shots.append(
                {
                    "league_key": league_key,
                    "match_id": match_id,
                    "player_id": shot.get("playerId"),
                    "player_name": shot.get("playerName", ""),
                    "team_id": shot.get("teamId"),
                    "event_type": shot.get("eventType", ""),
                    "expected_goals": shot.get("expectedGoals"),
                    "minute": shot.get("min"),
                    "x": shot.get("x"),
                    "y": shot.get("y"),
                    "situation": shot.get("situation"),
                    "shot_type": shot.get("shotType"),
                    "is_on_target": shot.get("isOnTarget"),
                    "on_goal_x": on_goal.get("x"),
                    "on_goal_y": on_goal.get("y"),
                    "expected_goals_on_target": shot.get("expectedGoalsOnTarget"),
                    "keeper_id": shot.get("keeperId"),
                    "is_own_goal": shot.get("isOwnGoal"),
                }
            )

        derived = [("Discipline", r) for r in _card_rows(content)]
        if not content.get("playerStats"):
            derived += [("Top stats", r) for r in _basic_stats_from_lineup(content)]
        for group_title, (player_id, player_name, team_id, stat_name, value) in derived:
            if player_id is None:
                continue
            stats.append(
                {
                    "league_key": league_key,
                    "match_id": match_id,
                    "player_id": int(player_id),
                    "player_name": player_name,
                    "team_id": team_id,
                    "stat_group": group_title,
                    "stat_name": stat_name,
                    "value": value,
                    "total": None,
                }
            )

        for pid_str, info in (content.get("playerStats") or {}).items():
            try:
                player_id = int(pid_str)
            except (TypeError, ValueError):
                continue
            team_id = info.get("teamId")
            player_name = info.get("name", "")
            for group in info.get("stats", []):
                group_title = group.get("title", "")
                for stat_name, stat_info in group.get("stats", {}).items():
                    stat = stat_info.get("stat") or {}
                    value = stat.get("value")
                    if value is None:
                        continue
                    stats.append(
                        {
                            "league_key": league_key,
                            "match_id": match_id,
                            "player_id": player_id,
                            "player_name": player_name,
                            "team_id": team_id,
                            "stat_group": group_title,
                            "stat_name": stat_name,
                            "value": value,
                            # Pogingen bij "x van y"-statistieken (passes, lange
                            # ballen, ...) - nodig voor de percentages.
                            "total": stat.get("total"),
                        }
                    )
    # Gebruikelijke positie per speler (meest voorkomende in de opstellingen):
    # 0 = keeper, 1 = verdediger, 2 = middenvelder, 3 = aanvaller.
    position_rows = [
        {"league_key": league_key, "player_id": pid, "position_id": counts.most_common(1)[0][0]}
        for pid, counts in positions.items()
    ]
    return shots, stats, goals, position_rows, lineup_teams, unavailable, lineup_positions, market_values


def _leaderboard_rows(league_key: str, league_dir: Path, kind: str) -> list:
    """kind: 'players' of 'teams' -> rijen uit stats/<kind>/*.json."""
    stat_dir = league_dir / "stats" / kind
    rows = []
    if not stat_dir.exists():
        return rows
    id_col = "fotmob_id" if kind == "players" else "team_id"
    for path in stat_dir.glob("*.json"):
        stat_key = path.stem
        data = _load(path)
        for entry in data.get("statsData", []):
            value = entry.get("statValue")
            value = value.get("value") if isinstance(value, dict) else value
            rows.append(
                {
                    "league_key": league_key,
                    "stat_key": stat_key,
                    id_col: entry.get("id"),
                    "team_id": entry.get("teamId"),
                    "name": entry.get("name", ""),
                    "value": value,
                    "rank": entry.get("rank"),
                }
            )
    return rows


def _load_league(con, league_dir: Path) -> None:
    """Alle FotMob-tabellen aanvullen met 1 competitiemap."""
    league_key = league_dir.name
    try:
        names = _team_names(league_dir)
        if names:
            df = pd.DataFrame(
                [{"league_key": league_key, "team_id": tid, "name": n} for tid, n in names.items()]
            )
            con.execute("INSERT INTO teams SELECT * FROM df")
    except Exception as e:
        print(f"  WAARSCHUWING teams: {e}")

    try:
        standings = _standings_rows(league_key, league_dir)
        if standings:
            df = pd.DataFrame(standings)
            con.execute("INSERT INTO standings SELECT * FROM df")
    except Exception as e:
        print(f"  WAARSCHUWING standings: {e}")

    try:
        legend = _legend_rows(league_key, league_dir)
        if legend:
            df = pd.DataFrame(legend)
            con.execute("INSERT INTO standings_legend SELECT * FROM df")
    except Exception as e:
        print(f"  WAARSCHUWING legende: {e}")

    try:
        matches = _match_rows(league_key, league_dir)
        if matches:
            df = pd.DataFrame(matches)
            # ISO8601: FotMob mengt "14:00:00Z" en "14:00:00.000Z"; zonder format wordt het tweede NaT.
            df["date"] = pd.to_datetime(df["date"], errors="coerce", utc=True, format="ISO8601").dt.tz_localize(None)
            con.execute("INSERT INTO matches SELECT * FROM df")
    except Exception as e:
        print(f"  WAARSCHUWING matches: {e}")

    try:
        (
            shots, stats, goals, positions, lineup_teams, unavailable, lineup_positions, market_values,
        ) = _shot_and_stat_rows(league_key, league_dir)
        _insert_market_values(con, league_key, market_values)
        if lineup_positions:
            df = pd.DataFrame(lineup_positions)
            con.execute("INSERT INTO lineup_positions SELECT * FROM df")
        if lineup_teams:
            df = pd.DataFrame(lineup_teams)
            con.execute("INSERT INTO lineup_teams SELECT * FROM df")
        if unavailable:
            df = pd.DataFrame(unavailable)
            con.execute("INSERT INTO unavailable_players SELECT * FROM df")
        if shots:
            df = pd.DataFrame(shots)
            con.execute("INSERT INTO shots SELECT * FROM df")
        if goals:
            df = pd.DataFrame(goals)
            con.execute("INSERT INTO goal_events SELECT * FROM df")
        if positions:
            df = pd.DataFrame(positions)
            con.execute("INSERT INTO player_positions SELECT * FROM df")
        if stats:
            df = dedupe_stats(pd.DataFrame(stats))
            con.execute("INSERT INTO player_match_stats SELECT * FROM df")
    except Exception as e:
        print(f"  WAARSCHUWING shots/stats: {e}")

    try:
        player_lb = _leaderboard_rows(league_key, league_dir, "players")
        if player_lb:
            df = pd.DataFrame(player_lb)
            con.execute("INSERT INTO leaderboard_player_stats SELECT * FROM df")
    except Exception as e:
        print(f"  WAARSCHUWING leaderboard players: {e}")

    try:
        team_lb = _leaderboard_rows(league_key, league_dir, "teams")
        if team_lb:
            df = pd.DataFrame(team_lb)
            con.execute("INSERT INTO leaderboard_team_stats SELECT * FROM df")
    except Exception as e:
        print(f"  WAARSCHUWING leaderboard teams: {e}")


def main():
    if DB_PATH.exists():
        DB_PATH.unlink()
    con = duckdb.connect(str(DB_PATH))

    con.execute("""
        CREATE TABLE teams (league_key TEXT, team_id BIGINT, name TEXT)
    """)
    con.execute("""
        CREATE TABLE standings (
            league_key TEXT, group_name TEXT, team_id BIGINT, name TEXT, idx INTEGER,
            played INTEGER, wins INTEGER, draws INTEGER, losses INTEGER,
            scores_str TEXT, goal_con_diff INTEGER, pts INTEGER
        )
    """)
    con.execute(LEGEND_DDL)
    con.execute("""
        CREATE TABLE matches (
            league_key TEXT, match_id BIGINT, round TEXT, date TIMESTAMP,
            home_id BIGINT, home_name TEXT, away_id BIGINT, away_name TEXT,
            score TEXT, finished BOOLEAN
        )
    """)
    con.execute("""
        CREATE TABLE shots (
            league_key TEXT, match_id BIGINT, player_id BIGINT, player_name TEXT,
            team_id BIGINT, event_type TEXT, expected_goals DOUBLE, minute INTEGER,
            x DOUBLE, y DOUBLE, situation TEXT, shot_type TEXT,
            is_on_target BOOLEAN, on_goal_x DOUBLE, on_goal_y DOUBLE,
            expected_goals_on_target DOUBLE, keeper_id BIGINT, is_own_goal BOOLEAN
        )
    """)
    con.execute("""
        CREATE TABLE goal_events (
            league_key TEXT, match_id BIGINT, minute INTEGER, added_time INTEGER,
            player_id BIGINT, is_home BOOLEAN, own_goal BOOLEAN,
            home_score INTEGER, away_score INTEGER
        )
    """)
    con.execute("""
        CREATE TABLE player_positions (league_key TEXT, player_id BIGINT, position_id INTEGER)
    """)
    con.execute(_LINEUP_POSITIONS_DDL)
    con.execute(_MARKET_VALUES_DDL)
    con.execute("""
        CREATE TABLE lineup_teams (league_key TEXT, match_id BIGINT, team_id BIGINT, has_unavailable_list BOOLEAN)
    """)
    con.execute("""
        CREATE TABLE unavailable_players (
            league_key TEXT, match_id BIGINT, team_id BIGINT, player_id BIGINT, player_name TEXT,
            type TEXT, injury_id DOUBLE, expected_return TEXT,
            expected_return_date TEXT, last_updated TEXT
        )
    """)
    con.execute("""
        CREATE TABLE player_match_stats (
            league_key TEXT, match_id BIGINT, player_id BIGINT, player_name TEXT,
            team_id BIGINT, stat_group TEXT, stat_name TEXT, value DOUBLE, total DOUBLE
        )
    """)
    con.execute("""
        CREATE TABLE leaderboard_player_stats (
            league_key TEXT, stat_key TEXT, fotmob_id BIGINT, team_id BIGINT,
            name TEXT, value DOUBLE, rank INTEGER
        )
    """)
    con.execute("""
        CREATE TABLE leaderboard_team_stats (
            league_key TEXT, stat_key TEXT, team_id BIGINT,
            name TEXT, value DOUBLE, rank INTEGER
        )
    """)

    league_dirs = sorted(d for d in FOTMOB_DIR.iterdir() if d.is_dir())
    print(f"{len(league_dirs)} competities gevonden")

    for i, league_dir in enumerate(league_dirs, 1):
        league_key = league_dir.name
        print(f"[{i}/{len(league_dirs)}] {league_key}")

        _load_league(con, league_dir)

    print("\nRijtellingen:")
    for table in [
        "teams", "standings", "matches", "shots", "goal_events", "player_positions", "lineup_positions",
        "fotmob_market_values", "player_match_stats", "leaderboard_player_stats", "leaderboard_team_stats",
    ]:
        count = con.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
        print(f"  {table}: {count:,}")

    con.close()
    size_mb = DB_PATH.stat().st_size / 1024 / 1024
    print(f"\n{DB_PATH} geschreven: {size_mb:.1f} MB")


def refresh_lineup_positions():
    """Enkel de tabel lineup_positions (her)opbouwen in de bestaande
    database, zonder de rest te wissen (die volledige rebuild verwijdert ook
    de Transfermarkt-tabellen)."""
    con = duckdb.connect(str(DB_PATH))
    con.execute("DROP TABLE IF EXISTS lineup_positions")
    con.execute(_LINEUP_POSITIONS_DDL)
    for league_dir in sorted(d for d in FOTMOB_DIR.iterdir() if d.is_dir()):
        rows = []
        for path in (league_dir / "matches").glob("*.json"):
            try:
                content = _load(path)["payload"]["content"]
            except Exception as e:
                print(f"  WAARSCHUWING {path.name}: {e}")
                continue
            rows.extend(_lineup_position_rows(league_dir.name, int(path.stem), content))
        if rows:
            df = pd.DataFrame(rows)
            con.execute("INSERT INTO lineup_positions SELECT * FROM df")
        print(f"  {league_dir.name}: {len(rows):,} basisplaatsen")
    print(f"lineup_positions: {con.execute('SELECT count(*) FROM lineup_positions').fetchone()[0]:,} rijen")
    con.close()


def refresh_market_values(db_path=DB_PATH):
    """Enkel fotmob_market_values (her)opbouwen; draai daarna fotmob_fill.py."""
    con = duckdb.connect(str(db_path))
    con.execute("DROP TABLE IF EXISTS fotmob_market_values")
    con.execute(_MARKET_VALUES_DDL)
    for league_dir in sorted(d for d in FOTMOB_DIR.iterdir() if d.is_dir()):
        rows = []
        for path in (league_dir / "matches").glob("*.json"):
            try:
                rows.extend(_market_value_rows(int(path.stem), _load(path)["payload"]["content"]))
            except Exception as e:
                print(f"  WAARSCHUWING {path.name}: {e}")
        _insert_market_values(con, league_dir.name, rows)
    print(con.execute("SELECT count(*), count(DISTINCT player_id) FROM fotmob_market_values").fetchone())
    con.close()


LEAGUE_TABLES = (
    "teams", "standings", "standings_legend", "matches", "shots", "goal_events", "player_positions",
    "lineup_positions", "lineup_teams", "unavailable_players", "player_match_stats", "leaderboard_player_stats",
    "leaderboard_team_stats", "fotmob_market_values",
)


def refresh_league(folder: str, db_path=DB_PATH):
    """1 competitiemap (bv. een vorig seizoen) (her)laden in een bestaande database,
    zonder de rest te wissen. Draai daarna transfermarkt_to_duckdb.py of
    fotmob_fill.py voor de koppelingen."""
    league_dir = FOTMOB_DIR / folder
    if not league_dir.is_dir():
        raise SystemExit(f"map niet gevonden: {league_dir}")
    con = duckdb.connect(str(db_path))
    try:
        con.execute(LEGEND_DDL)
        con.execute("BEGIN")
        for table in LEAGUE_TABLES:
            con.execute(f"DELETE FROM {table} WHERE league_key = ?", [folder])
        _load_league(con, league_dir)
        con.execute("COMMIT")
        for table in ("matches", "shots", "player_match_stats", "lineup_positions", "standings"):
            n = con.execute(f"SELECT count(*) FROM {table} WHERE league_key = ?", [folder]).fetchone()[0]
            print(f"  {table}: {n:,}")
    finally:
        con.close()


if __name__ == "__main__":
    import sys

    if "--only-lineup-positions" in sys.argv:
        refresh_lineup_positions()
    elif "--only-league" in sys.argv:
        args = [a for a in sys.argv[1:] if not a.startswith("--")]
        refresh_league(args[0], *args[1:2])
    elif "--only-legends" in sys.argv:
        paths = [a for a in sys.argv[1:] if not a.startswith("--")]
        refresh_legends(*paths[:1])
    elif "--only-market-values" in sys.argv:
        paths = [a for a in sys.argv[1:] if not a.startswith("--")]
        refresh_market_values(*paths[:1])
    else:
        main()
