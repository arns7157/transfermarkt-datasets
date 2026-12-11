"""Ruwe FotMob-JSON (wedstrijddetails, spelerspagina's, competitiegegevens).

Komt uit de raw_*-tabellen in data/fotmob.duckdb (gecomprimeerd, gevuld door
scripts/fotmob_raw_to_duckdb.py via fotmob_weekly.py), zodat de site de losse
bestanden in data/Fotmob niet nodig heeft. Staat iets (nog) niet in de
database, dan wordt het bestand gelezen als dat er is.
"""

import json
import zlib

import duckdb

from app.db import DB_PATH, FOTMOB_DIR, get_connection

_league_cache: dict = {"mtime": None, "data": {}}


def _from_db(sql: str, params: list, con=None) -> dict | None:
    own = con is None
    try:
        if own:
            con = get_connection()
        row = con.execute(sql, params).fetchone()
    except duckdb.CatalogException:  # tabel bestaat (nog) niet
        return None
    finally:
        if own and con is not None:
            con.close()
    if not row or row[0] is None:
        return None
    try:
        return json.loads(zlib.decompress(row[0]))
    except (zlib.error, ValueError):
        return None


def _from_file(path) -> dict | None:
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def load_match(league_key: str, match_id: int, con=None) -> dict | None:
    """{"payload": {"general", "header", "content"}} van 1 wedstrijd."""
    data = _from_db("SELECT data FROM raw_match WHERE league_key = ? AND match_id = ?", [league_key, int(match_id)], con)
    if data is None:
        data = _from_file(FOTMOB_DIR / league_key / "matches" / f"{int(match_id)}.json")
    return data


def load_player(fotmob_id, con=None) -> dict | None:
    """Volledige FotMob-spelerspagina."""
    try:
        fm = int(fotmob_id)
    except (TypeError, ValueError):
        return None
    data = _from_db("SELECT data FROM raw_player WHERE fotmob_id = ?", [fm], con)
    if data is None:
        data = _from_file(FOTMOB_DIR / "players" / f"{fm}.json")
    return data


def load_league(league_key: str, con=None) -> dict:
    """details.json van een competitie ({} als onbekend); gecachet per databaseversie."""
    mtime = DB_PATH.stat().st_mtime
    if _league_cache["mtime"] != mtime:
        _league_cache.update(mtime=mtime, data={})
    cache = _league_cache["data"]
    if league_key not in cache:
        data = _from_db("SELECT data FROM raw_league WHERE league_key = ?", [league_key], con)
        if data is None:
            data = _from_file(FOTMOB_DIR / league_key / "details.json")
        cache[league_key] = data or {}
    return cache[league_key]
