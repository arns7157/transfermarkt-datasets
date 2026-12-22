#!/usr/bin/env python3
"""
Wedstrijdselecties (basis + bank) per wedstrijd uit de FotMob-wedstrijddetails
in fotmob.duckdb.

player_match_stats heeft enkel spelers die minuten maakten; wie op de bank
bleef, staat alleen in de opstelling van de wedstrijd-JSON (raw_match). Dit
script zet de volledige selectie in de tabel match_squads (rol 'basis' of
'bank'), zodat de spelerspagina per wedstrijd van zijn ploeg kan tonen of hij
speelde, op de bank zat of niet in de selectie stond. Afwezigen (blessure,
schorsing) staan al in unavailable_players.

Incrementeel: enkel wedstrijden waarvan de JSON nieuw of gewijzigd is
(raw_match.mtime) worden opnieuw gelezen.

    python scripts/fotmob_squads.py [pad/naar/fotmob.duckdb]

De wekelijkse update (fotmob_weekly.py) roept sync() op na het inlezen van de JSON.
"""
import json
import sys
import time
import zlib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BATCH = 2000
COLUMNS = "league_key VARCHAR, match_id BIGINT, team_id BIGINT, player_id BIGINT, role VARCHAR"


def _squads(item: tuple) -> list[tuple]:
    """(league_key, match_id, blob) -> rijen voor match_squads."""
    lk, mid, blob = item
    try:
        d = json.loads(zlib.decompress(blob))
    except Exception:
        return []
    d = d.get("payload", d)
    lineup = (d.get("content") or {}).get("lineup") or {}
    out = []
    for side in ("homeTeam", "awayTeam"):
        team = lineup.get(side) or {}
        try:
            team_id = int(team.get("id"))
        except (TypeError, ValueError):
            continue
        for key, role in (("starters", "basis"), ("subs", "bank")):
            for p in team.get(key) or []:
                try:
                    out.append((lk, int(mid), team_id, int(p["id"]), role))
                except (KeyError, TypeError, ValueError):
                    continue
    return out


def sync(con, log=print) -> int:
    """Werkt match_squads bij voor nieuwe/gewijzigde raw_match-rijen."""
    con.execute(f"CREATE TABLE IF NOT EXISTS match_squads ({COLUMNS})")
    con.execute("CREATE TABLE IF NOT EXISTS squad_sync (league_key VARCHAR, match_id BIGINT, mtime DOUBLE)")
    todo = con.execute("""
        SELECT r.league_key, r.match_id, r.mtime FROM raw_match r
        LEFT JOIN squad_sync s USING (league_key, match_id)
        WHERE s.mtime IS NULL OR s.mtime <> r.mtime
    """).fetchall()
    if not todo:
        log("   selecties: niets nieuw")
        return 0
    log(f"   selecties: {len(todo):,} wedstrijden lezen")
    t0 = time.time()
    with ProcessPoolExecutor() as pool:
        for i in range(0, len(todo), BATCH):
            part = todo[i:i + BATCH]
            con.execute("CREATE OR REPLACE TEMP TABLE _keys (league_key VARCHAR, match_id BIGINT, mtime DOUBLE)")
            con.executemany("INSERT INTO _keys VALUES (?, ?, ?)", part)
            blobs = con.execute("""
                SELECT r.league_key, r.match_id, r.data FROM raw_match r JOIN _keys k USING (league_key, match_id)
            """).fetchall()
            rows = [r for res in pool.map(_squads, blobs, chunksize=50) for r in res]
            con.execute("DELETE FROM match_squads WHERE (league_key, match_id) IN (SELECT (league_key, match_id) FROM _keys)")
            con.execute("DELETE FROM squad_sync WHERE (league_key, match_id) IN (SELECT (league_key, match_id) FROM _keys)")
            if rows:
                import pandas as pd

                df = pd.DataFrame(rows, columns=["league_key", "match_id", "team_id", "player_id", "role"])
                con.execute("INSERT INTO match_squads SELECT * FROM df")
            con.execute("INSERT INTO squad_sync SELECT * FROM _keys")
            log(f"     {min(i + BATCH, len(todo)):,}/{len(todo):,} ({time.time() - t0:.0f} s)")
    n = con.execute("SELECT count(*), count(DISTINCT (league_key, match_id)) FROM match_squads").fetchone()
    log(f"   selecties: {n[0]:,} spelers in {n[1]:,} wedstrijden")
    return len(todo)


def main(argv: list[str]) -> None:
    import duckdb

    db = Path(argv[0]) if argv else ROOT / "data" / "fotmob.duckdb"
    con = duckdb.connect(str(db))
    try:
        sync(con)
        con.execute("CHECKPOINT")
    finally:
        con.close()


if __name__ == "__main__":
    main(sys.argv[1:])
