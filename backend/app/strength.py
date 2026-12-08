"""
Sterkte van de competities volgens de Opta Power Rankings (gemiddeld
Opta-cijfer van alle clubs, 0-100), uit data/competition_strength.json
(aangemaakt door scripts/opta_league_strength.py).

- niveau ("level"): dat Opta-cijfer, bv. Premier League 92.8, Jupiler Pro League 84.0
- weegfactor: hoeveel een prestatie in die competitie waard is t.o.v. een
  competitie van niveau 85 (top-5-niveau). 10 punten lager = ongeveer 2/3.
  Zo telt 10 goals in 2e klasse niet zwaarder dan iets minder in 1e klasse.
"""
import json
import math
from pathlib import Path

from app.db import FOTMOB_DIR

PATH = Path(FOTMOB_DIR).parent / "competition_strength.json"
REFERENCE = 85.0
SCALE = 25.0
UNKNOWN_RATING = 60.0  # competitie zonder Opta-cijfer: voorzichtig laag

_cache: dict = {"mtime": None, "data": {}}


def strengths() -> dict[str, dict]:
    try:
        mtime = PATH.stat().st_mtime
    except OSError:
        return {}
    if _cache["mtime"] != mtime:
        try:
            _cache["data"] = json.loads(PATH.read_text(encoding="utf-8")).get("competitions") or {}
        except (OSError, ValueError):
            _cache["data"] = {}
        _cache["mtime"] = mtime
    return _cache["data"]


def factor_of(rating: float | None) -> float:
    return round(math.exp(((rating if rating is not None else UNKNOWN_RATING) - REFERENCE) / SCALE), 3)


def level(competition_id) -> dict | None:
    s = strengths().get(str(competition_id)) if competition_id else None
    if not s:
        return None
    return {
        "level_rating": s["rating"],
        "level_rank": s["global_rank"],
        "level_league": s["opta_league"],
        "level_factor": factor_of(s["rating"]),
    }


def attach_level(df, column: str = "current_club_domestic_competition_id"):
    """level_rating / level_rank / level_factor per rij (op de competitie van de huidige club)."""
    data = strengths()
    comps = df[column] if column in df.columns else None
    df["level_rating"] = [(data.get(str(c)) or {}).get("rating") for c in comps] if comps is not None else None
    df["level_rank"] = [(data.get(str(c)) or {}).get("global_rank") for c in comps] if comps is not None else None
    df["level_factor"] = [factor_of(r) if r is not None else factor_of(None) for r in df["level_rating"]]
    return df


def values_sql() -> tuple[str, list]:
    """(VALUES-lijst, parameters) om in SQL op niveau te sorteren."""
    data = strengths()
    if not data:
        return "SELECT NULL::VARCHAR AS competition_id, NULL::DOUBLE AS level_rating WHERE false", []
    rows = ", ".join("(?, ?)" for _ in data)
    params: list = []
    for comp, s in data.items():
        params += [comp, float(s["rating"])]
    return f"SELECT * FROM (VALUES {rows}) AS t(competition_id, level_rating)", params
