#!/usr/bin/env python3
"""
Ruwe FotMob-JSON gecomprimeerd in de database, zodat de site enkel
data/fotmob.duckdb nodig heeft (niet de ~15 GB losse bestanden in data/Fotmob).

Tabellen (data = zlib-gecomprimeerde JSON):
  raw_match  (league_key, match_id)  - van elke wedstrijd enkel wat de site
                                        gebruikt: general, header en content
                                        (matchFacts, stats, playerStats, lineup,
                                        momentum); schoten zitten al in 'shots'
  raw_player (fotmob_id)             - volledige spelerspagina (loopbaan, transfers,
                                        marktwaarden, trofeeën, seizoenscijfers)
  raw_league (league_key)            - details.json van elke competitie

Incrementeel: enkel bestanden die nieuw zijn of een andere wijzigingstijd
hebben dan in de database worden (opnieuw) ingelezen. fotmob_weekly.py roept
sync() aan op zijn kopie; los draaien op de live database:

    python scripts/fotmob_weekly.py --raw-only     # kopie, sync, omwisselen
"""
import json
import os
import zlib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

DDL = [
    """CREATE TABLE IF NOT EXISTS raw_match (
        league_key VARCHAR, match_id BIGINT, mtime DOUBLE, data BLOB, PRIMARY KEY (league_key, match_id))""",
    "CREATE TABLE IF NOT EXISTS raw_player (fotmob_id BIGINT PRIMARY KEY, mtime DOUBLE, data BLOB)",
    "CREATE TABLE IF NOT EXISTS raw_league (league_key VARCHAR PRIMARY KEY, mtime DOUBLE, data BLOB)",
]
MATCH_CONTENT = ("matchFacts", "stats", "playerStats", "lineup", "momentum")
BATCH = 2000


def _pack_match(path: str) -> bytes | None:
    try:
        with open(path, "rb") as f:
            match = json.loads(f.read())
    except (OSError, ValueError):
        return None
    payload = match.get("payload") or {}
    content = payload.get("content") or {}
    keep = {
        "payload": {
            "general": payload.get("general"),
            "header": payload.get("header"),
            "content": {k: content.get(k) for k in MATCH_CONTENT if k in content},
        }
    }
    return zlib.compress(json.dumps(keep, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 6)


def _pack_file(path: str) -> bytes | None:
    try:
        with open(path, "rb") as f:
            raw = f.read()
        json.loads(raw)  # enkel geldige JSON bewaren
    except (OSError, ValueError):
        return None
    return zlib.compress(raw, 6)


def _scan(fotmob_dir: Path):
    """(matches, players, leagues) als lijsten van (sleutel, mtime, pad)."""
    matches, players, leagues = [], [], []
    for entry in os.scandir(fotmob_dir):
        if not entry.is_dir():
            continue
        if entry.name == "players":
            for f in os.scandir(entry.path):
                if f.name.endswith(".json") and f.name[:-5].isdigit():
                    players.append(((int(f.name[:-5]),), f.stat().st_mtime, f.path))
            continue
        details = Path(entry.path) / "details.json"
        if details.exists():
            leagues.append(((entry.name,), details.stat().st_mtime, str(details)))
        mdir = Path(entry.path) / "matches"
        if mdir.is_dir():
            for f in os.scandir(mdir):
                if f.name.endswith(".json") and f.name[:-5].isdigit():
                    matches.append(((entry.name, int(f.name[:-5])), f.stat().st_mtime, f.path))
    return matches, players, leagues


def _changed(con, table: str, keys: str, items: list) -> list:
    known = {tuple(r[:-1]): r[-1] for r in con.execute(f"SELECT {keys}, mtime FROM {table}").fetchall()}
    return [it for it in items if abs(known.get(it[0], -1) - it[1]) > 0.5]


def _write(con, table: str, cols: list[str], rows: list) -> None:
    import pandas as pd

    df = pd.DataFrame(rows, columns=cols)
    con.register("_raw_rows", df)
    try:
        con.execute(f"INSERT OR REPLACE INTO {table} SELECT {', '.join(cols)} FROM _raw_rows")
    finally:
        con.unregister("_raw_rows")


def _load(con, pool, table: str, cols: list[str], items: list, packer, log) -> int:
    done = 0
    for start in range(0, len(items), BATCH):
        chunk = items[start : start + BATCH]
        blobs = list(pool.map(packer, [it[2] for it in chunk], chunksize=32))
        rows = [(*it[0], it[1], b) for it, b in zip(chunk, blobs) if b is not None]
        if rows:
            _write(con, table, cols, rows)
        done += len(rows)
        if len(items) > BATCH:
            log(f"   {table}: {min(start + BATCH, len(items)):,}/{len(items):,}")
    return done


def sync(con, fotmob_dir: Path, log=print, workers: int | None = None) -> dict:
    """Nieuwe/gewijzigde JSON-bestanden in de raw_*-tabellen zetten."""
    for ddl in DDL:
        con.execute(ddl)
    matches, players, leagues = _scan(Path(fotmob_dir))
    todo = {
        "raw_league": _changed(con, "raw_league", "league_key", leagues),
        "raw_match": _changed(con, "raw_match", "league_key, match_id", matches),
        "raw_player": _changed(con, "raw_player", "fotmob_id", players),
    }
    log(
        "   ruwe JSON naar de database: "
        + ", ".join(f"{t} {len(v):,} nieuw/gewijzigd" for t, v in todo.items())
    )
    counts = {}
    with ProcessPoolExecutor(max_workers=workers or min(8, os.cpu_count() or 4)) as pool:
        counts["raw_league"] = _load(con, pool, "raw_league", ["league_key", "mtime", "data"], todo["raw_league"], _pack_file, log)
        counts["raw_match"] = _load(
            con, pool, "raw_match", ["league_key", "match_id", "mtime", "data"], todo["raw_match"], _pack_match, log
        )
        counts["raw_player"] = _load(con, pool, "raw_player", ["fotmob_id", "mtime", "data"], todo["raw_player"], _pack_file, log)
    return counts
