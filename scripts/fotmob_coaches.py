#!/usr/bin/env python3
"""
Trainers (T1) per wedstrijd uit de FotMob-wedstrijddetails in fotmob.duckdb.

De opstelling van elke wedstrijd (raw_match, gecomprimeerde JSON) bevat per
ploeg de trainer: id, naam, leeftijd, land en zijn kaarten. Dit script zet die
in de tabel coach_matches (1 rij per ploeg per wedstrijd); de uitslag, datum
en tegenstander komen uit de tabel matches. Incrementeel: enkel wedstrijden
waarvan de JSON nieuw of gewijzigd is (raw_match.mtime) worden opnieuw gelezen.

    python scripts/fotmob_coaches.py [pad/naar/fotmob.duckdb]

De wekelijkse update (fotmob_weekly.py) roept sync() op na het inlezen van de
JSON; los draaien schrijft rechtstreeks in de opgegeven database.
"""
import json
import sys
import time
import zlib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BATCH = 2000

COLUMNS = (
    "league_key VARCHAR, match_id BIGINT, is_home BOOLEAN, coach_id BIGINT, coach_name VARCHAR, "
    "first_name VARCHAR, last_name VARCHAR, age INTEGER, country VARCHAR, country_code VARCHAR, "
    "yellow INTEGER, red INTEGER"
)


def _coaches(item: tuple) -> list[tuple]:
    """(league_key, match_id, blob) -> rijen voor coach_matches."""
    lk, mid, blob = item
    try:
        d = json.loads(zlib.decompress(blob))
    except Exception:
        return []
    d = d.get("payload", d)
    lineup = (d.get("content") or {}).get("lineup") or {}
    out = []
    for side, is_home in (("homeTeam", True), ("awayTeam", False)):
        coach = (lineup.get(side) or {}).get("coach")
        if not isinstance(coach, dict) or not coach.get("id"):
            continue
        events = ((coach.get("performance") or {}).get("events")) or []
        kinds = [str(e.get("type", "")).lower() for e in events if isinstance(e, dict)]
        yellow = sum(1 for k in kinds if k == "yellowcard")
        red = sum(1 for k in kinds if k in ("redcard", "yellowredcard", "secondyellow"))
        age = coach.get("age")
        out.append((
            lk, int(mid), is_home, int(coach["id"]), coach.get("name"),
            coach.get("firstName"), coach.get("lastName"),
            int(age) if isinstance(age, (int, float)) else None,
            coach.get("countryName"), coach.get("countryCode"), yellow, red,
        ))
    return out


def sync(con, log=print) -> int:
    """Werkt coach_matches bij voor nieuwe/gewijzigde raw_match-rijen. Geeft het
    aantal opnieuw gelezen wedstrijden terug."""
    con.execute(f"CREATE TABLE IF NOT EXISTS coach_matches ({COLUMNS})")
    con.execute("CREATE TABLE IF NOT EXISTS coach_sync (league_key VARCHAR, match_id BIGINT, mtime DOUBLE)")
    todo = con.execute("""
        SELECT r.league_key, r.match_id, r.mtime FROM raw_match r
        LEFT JOIN coach_sync s USING (league_key, match_id)
        WHERE s.mtime IS NULL OR s.mtime <> r.mtime
    """).fetchall()
    if not todo:
        log("   trainers: niets nieuw")
        return 0
    log(f"   trainers: {len(todo):,} wedstrijden lezen")
    t0 = time.time()
    with ProcessPoolExecutor() as pool:
        for i in range(0, len(todo), BATCH):
            part = todo[i:i + BATCH]
            con.execute("CREATE OR REPLACE TEMP TABLE _keys (league_key VARCHAR, match_id BIGINT, mtime DOUBLE)")
            con.executemany("INSERT INTO _keys VALUES (?, ?, ?)", part)
            blobs = con.execute("""
                SELECT r.league_key, r.match_id, r.data FROM raw_match r JOIN _keys k USING (league_key, match_id)
            """).fetchall()
            rows = [r for res in pool.map(_coaches, blobs, chunksize=50) for r in res]
            con.execute("DELETE FROM coach_matches WHERE (league_key, match_id) IN (SELECT (league_key, match_id) FROM _keys)")
            con.execute("DELETE FROM coach_sync WHERE (league_key, match_id) IN (SELECT (league_key, match_id) FROM _keys)")
            if rows:
                con.executemany(f"INSERT INTO coach_matches VALUES ({', '.join('?' * 12)})", rows)
            con.execute("INSERT INTO coach_sync SELECT * FROM _keys")
            log(f"     {min(i + BATCH, len(todo)):,}/{len(todo):,} ({time.time() - t0:.0f} s)")
    n = con.execute("SELECT count(*), count(DISTINCT coach_id) FROM coach_matches").fetchone()
    log(f"   trainers: {n[0]:,} rijen, {n[1]:,} trainers")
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
