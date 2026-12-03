"""
Huidige beschikbaarheid van spelers: geblesseerd of geschorst.

Twee bronnen, gecombineerd:
- Transfermarkt (tm_injuries): de blessurehistoriek. Een blessure telt als
  "nu" als ze gestart is, nog niet afgelopen is (until_date in de toekomst,
  of onbekend en recent gestart) en de speler sindsdien niet meer speelde.
- FotMob (unavailable_players): de afwezigenlijst bij de opstelling van de
  laatste wedstrijd van zijn ploeg - vaak actueler, met verwachte terugkeer
  ("Early December 2026"), maar zonder naam van de blessure en enkel voor
  een deel van de competities. Telt enkel als die wedstrijd recent is en de
  speler daarna niet meer speelde.
"""
import re

from app.db import DB_PATH
from app.routers.fotmob import _club_team_map, _has_table, _normalize

FOTMOB_MAX_AGE_DAYS = 21
TM_OPEN_ENDED_MAX_AGE_DAYS = 120

_RETURN_WORDS = {"Early": "begin", "Mid": "midden", "Late": "eind"}
_MONTHS = {
    "January": "januari", "February": "februari", "March": "maart", "April": "april", "May": "mei",
    "June": "juni", "July": "juli", "August": "augustus", "September": "september", "October": "oktober",
    "November": "november", "December": "december",
}
_RETURN_PHRASES = {
    "Day to day": "dag tot dag",
    "Doubtful": "twijfelachtig",
    "Unknown": "onbekend",
    "Out for season": "rest van het seizoen",
    "Back in training": "terug in training",
    "A few days": "enkele dagen",
    "About a week": "ongeveer een week",
    "About 1-2 weeks": "ongeveer 1-2 weken",
    "A few weeks": "enkele weken",
    "About a month": "ongeveer een maand",
    "A few months": "enkele maanden",
}


def translate_return(text):
    """FotMob's verwachte terugkeer in het Nederlands."""
    if not isinstance(text, str) or not text:
        return None
    if text in _RETURN_PHRASES:
        return _RETURN_PHRASES[text]
    m = re.match(r"^(Early|Mid|Late) (\w+) (\d{4})$", text)
    if m and m.group(2) in _MONTHS:
        return f"{_RETURN_WORDS[m.group(1)]} {_MONTHS[m.group(2)]} {m.group(3)}"
    return text


# Per ploeg: de afwezigenlijst van de laatste wedstrijd die er een heeft,
# enkel als die recent is, zonder spelers die nadien nog speelden.
_FOTMOB_SQL = f"""
WITH lists AS (
    SELECT lt.league_key, lt.match_id, lt.team_id, m.date,
           row_number() OVER (PARTITION BY lt.team_id ORDER BY m.date DESC) AS rn
    FROM lineup_teams lt JOIN matches m USING (league_key, match_id)
    WHERE lt.has_unavailable_list
), latest AS (
    SELECT * FROM lists WHERE rn = 1 AND date >= current_date - {FOTMOB_MAX_AGE_DAYS}
), absent AS (
    SELECT u.*, l.date AS list_date
    FROM unavailable_players u JOIN latest l USING (league_key, match_id, team_id)
    WHERE u.type IN ('injury', 'suspension')
), played_after AS (
    SELECT DISTINCT a.player_id
    FROM absent a
    JOIN player_match_stats s ON s.player_id = a.player_id AND s.stat_name = 'Minutes played' AND s.value > 0
    JOIN matches m ON m.league_key = s.league_key AND m.match_id = s.match_id AND m.date > a.list_date
)
SELECT a.team_id, a.player_id, a.player_name, a.type, a.expected_return, a.expected_return_date,
       a.list_date, a.last_updated
FROM absent a WHERE a.player_id NOT IN (SELECT player_id FROM played_after)
"""

_cache: dict = {"mtime": None, "by_fm_id": {}, "by_team": {}}


def _fotmob_absences(con):
    mtime = DB_PATH.stat().st_mtime
    if _cache["mtime"] != mtime:
        by_fm_id, by_team = {}, {}
        if _has_table(con, "unavailable_players"):
            for team_id, fm_id, name, kind, ret, ret_date, list_date, updated in con.execute(_FOTMOB_SQL).fetchall():
                entry = {
                    "fm_id": int(fm_id),
                    "name": name,
                    "type": kind,
                    "expected_return": translate_return(ret),
                    "expected_return_date": (ret_date or "")[:10] or None,
                    "updated": str(updated or list_date)[:10],
                }
                by_fm_id[int(fm_id)] = entry
                by_team.setdefault(int(team_id), []).append(entry)
        _cache.update(mtime=mtime, by_fm_id=by_fm_id, by_team=by_team)
    return _cache["by_fm_id"], _cache["by_team"]


_TM_SQL = f"""
SELECT i.player_id, i.injury, i.from_date, i.until_date
FROM tm_injuries i
WHERE i.player_id IN ({{ph}})
  AND i.from_date <= current_date
  AND (i.until_date >= current_date
       OR (i.until_date IS NULL AND i.from_date >= current_date - {TM_OPEN_ENDED_MAX_AGE_DAYS}))
  AND NOT EXISTS (
      SELECT 1 FROM tm_appearances a
      WHERE a.player_id = i.player_id AND a.date > i.from_date AND a.minutes_played > 0
  )
QUALIFY row_number() OVER (PARTITION BY i.player_id ORDER BY i.from_date DESC) = 1
"""


def _tm_injuries(con, player_ids):
    if not player_ids:
        return {}
    ph = ",".join("?" for _ in player_ids)
    rows = con.execute(_TM_SQL.format(ph=ph), list(player_ids)).fetchall()
    return {
        int(pid): {"injury": injury, "from_date": str(f)[:10] if f else None, "until_date": str(u)[:10] if u else None}
        for pid, injury, f, u in rows
    }


def _status(tm, fm):
    if not tm and not fm:
        return None
    suspended = fm is not None and fm["type"] == "suspension" and not tm
    return {
        "status": "suspended" if suspended else "injured",
        "injury": tm["injury"] if tm else None,
        "since": tm["from_date"] if tm else None,
        "until": tm["until_date"] if tm else None,
        "expected_return": fm["expected_return"] if fm else None,
        "fotmob_updated": fm["updated"] if fm else None,
        "sources": [s for s, v in (("transfermarkt", tm), ("fotmob", fm)) if v],
    }


def _name_match(entries, name, last_name):
    """FotMob-afwezige bij dezelfde ploeg met dezelfde (familie)naam - enkel
    bij precies 1 kandidaat, zelfde voorzichtige regel als _match_player()."""
    full = _normalize(name or "")
    last = _normalize(last_name or "").split()[-1] if last_name else ""
    for key, value in ((lambda e: _normalize(e["name"]), full), (lambda e: (_normalize(e["name"]).split() or [""])[-1], last)):
        if not value:
            continue
        hits = [e for e in entries if key(e) == value]
        if len(hits) == 1:
            return hits[0]
    return None


def player_status(con, player_id: int, fm_id: int | None) -> dict | None:
    """Status voor 1 speler (detailpagina); fm_id uit _resolve_player()."""
    by_fm_id, _ = _fotmob_absences(con)
    fm = by_fm_id.get(int(fm_id)) if fm_id is not None else None
    return _status(_tm_injuries(con, [int(player_id)]).get(int(player_id)), fm)


def attach_status(con, rows):
    """Kolom "availability" voor een lijst spelers (zoekresultaten, kern)."""
    rows["availability"] = None
    if rows.empty or "player_id" not in rows.columns:
        return rows
    ids = [int(x) for x in rows["player_id"].dropna().unique()]
    tm = _tm_injuries(con, ids)
    _, by_team = _fotmob_absences(con)
    team_map = _club_team_map(con) if by_team else {}
    statuses = []
    for r in rows.to_dict("records"):
        fm = None
        club = r.get("current_club_id")
        team = team_map.get(int(club)) if club is not None and club == club else None
        if team in by_team:
            fm = _name_match(by_team[team], r.get("name"), r.get("last_name"))
        statuses.append(_status(tm.get(int(r["player_id"])), fm))
    rows["availability"] = statuses
    return rows
