"""
Belgisch amateurvoetbal (RBFA-export, zie scripts/rbfa_to_duckdb.py).

Aparte databank (data/rbfa.duckdb): de reeksen, klassementen, wedstrijden
met opstellingen en events, en spelerscijfers per ploeg. Spelers hebben in
de export geen id: hun sleutel is ploeg + naam (speler_key).
"""
from pathlib import Path

import duckdb
import pandas as pd
from fastapi import APIRouter, HTTPException

from app.db import to_records
from app.rbfa_schorsingen import schorsingen

router = APIRouter(prefix="/api/rbfa", tags=["rbfa"])

DB_PATH = Path(__file__).resolve().parent.parent.parent.parent / "data" / "rbfa.duckdb"



# Transfermarkt-koppeling (scripts/rbfa_tm_link.py): geboortedatum e.d. per speler_key.
_TM_COLS = """CAST(tm.geboortedatum AS VARCHAR) AS geboortedatum, date_sub('year', tm.geboortedatum, current_date) AS leeftijd,
                   tm.tm_url, tm.zeker AS tm_zeker"""
_TM_EMPTY = """(SELECT NULL::VARCHAR AS speler_key, NULL::BIGINT AS tm_id, NULL::VARCHAR AS tm_naam,
    NULL::DATE AS geboortedatum, NULL::VARCHAR AS nationaliteit, NULL::VARCHAR AS positie, NULL::INTEGER AS lengte_cm,
    NULL::VARCHAR AS voet, NULL::VARCHAR AS tm_url, NULL::VARCHAR AS methode, NULL::BOOLEAN AS zeker WHERE false)"""


def _tm(con) -> str:
    """Bron voor de TM-koppeling (lege tabel bij een oudere databank zonder koppeling)."""
    ok = con.execute("SELECT count(*) FROM information_schema.tables WHERE table_name = 'rbfa_speler_tm'").fetchone()[0]
    return "rbfa_speler_tm" if ok else _TM_EMPTY


def _con():
    if not DB_PATH.exists():
        raise HTTPException(status_code=404, detail="Nog geen RBFA-data geladen")
    return duckdb.connect(str(DB_PATH), read_only=True)


def _df(con, sql: str, params: list | dict | None = None):
    return con.execute(sql, params or []).df()


def _has(con, table: str) -> bool:
    return bool(con.execute(
        "SELECT count(*) FROM information_schema.tables WHERE table_name = ?", [table]
    ).fetchall()[0][0])


def _t1s(con, match_id: int, gepland: bool, team_ids: list[int]) -> list[dict]:
    """T1 per ploeg voor een wedstrijd (gespeeld: van het wedstrijdblad, gepland: de huidige T1),
    met zijn punten per wedstrijd bij die ploeg."""
    if not _has(con, "rbfa_t1_wedstrijden") or not team_ids:
        return []
    src = (
        "SELECT team_id, t1_huidig AS naam, t1_huidig_key AS trainer_key FROM rbfa_trainer_ploegen "
        "WHERE team_id IN (SELECT unnest($teams::BIGINT[])) AND t1_huidig IS NOT NULL"
        if gepland else
        "SELECT team_id, t1 AS naam, trainer_key FROM rbfa_t1_wedstrijden WHERE match_id = $m"
    )
    df = _df(con, f"""
        WITH t AS ({src}),
        r AS (
            SELECT t.team_id, w.match_id,
                   CASE WHEN t.team_id = w.thuis_team_id THEN w.goals_thuis ELSE w.goals_uit END AS voor,
                   CASE WHEN t.team_id = w.thuis_team_id THEN w.goals_uit ELSE w.goals_thuis END AS tegen
            FROM t JOIN rbfa_t1_wedstrijden x ON x.team_id = t.team_id AND x.trainer_key = t.trainer_key
            JOIN rbfa_wedstrijden w ON w.match_id = x.match_id
            WHERE w.status = 'gespeeld' AND w.goals_thuis IS NOT NULL
        )
        SELECT t.team_id, t.naam, t.trainer_key, count(r.match_id)::INTEGER AS wedstrijden,
               round((3 * count(*) FILTER (WHERE r.voor > r.tegen) + count(*) FILTER (WHERE r.voor = r.tegen))
                     / nullif(count(r.match_id), 0), 2) AS ppw
        FROM t LEFT JOIN r USING (team_id) GROUP BY ALL
    """, {"teams": team_ids} if gepland else {"m": match_id})
    return to_records(df)


def _schorsingen(con, **scope) -> dict:
    r = schorsingen(con, **scope)
    return {
        "drempel": r["drempel"],
        "geschorst": to_records(_iso(r["geschorst"], "kaart_aftrap", "volgende_aftrap")),
        "op_de_rand": to_records(_iso(r["op_de_rand"], "volgende_aftrap")),
    }


def _iso(df, *cols):
    for c in cols:
        if c in df.columns:
            df[c] = df[c].map(lambda v: v.isoformat() if v is not None and v == v else None)
    return df


def _reeks(con, reeks_id: str) -> dict:
    df = _df(con, "SELECT * FROM rbfa_reeksen WHERE reeks_id = ?", [reeks_id])
    if df.empty:
        raise HTTPException(status_code=404, detail="Reeks niet gevonden")
    return to_records(df)[0]


_MATCH_COLS = """
    w.reeks_id, r.reeks, r.niveau, w.match_id, w.aftrap, w.status,
    w.thuis_team_id, w.thuisploeg, w.uit_team_id, w.uitploeg, w.goals_thuis, w.goals_uit,
    (SELECT t.logo_url FROM rbfa_teams t WHERE t.team_id = w.thuis_team_id LIMIT 1) AS thuis_logo,
    (SELECT t.logo_url FROM rbfa_teams t WHERE t.team_id = w.uit_team_id LIMIT 1) AS uit_logo
"""


@router.get("/reeksen")
def reeksen():
    con = _con()
    try:
        df = _df(con, """
            SELECT r.reeks_id, r.reeks, r.niveau, r.rang, r.regio, r.heeft_wedstrijden,
                   (SELECT count(*) FROM rbfa_teams t WHERE t.reeks_id = r.reeks_id) AS ploegen,
                   (SELECT count(*) FROM rbfa_wedstrijden w WHERE w.reeks_id = r.reeks_id AND w.status = 'gespeeld') AS gespeeld,
                   (SELECT count(*) FROM rbfa_wedstrijden w WHERE w.reeks_id = r.reeks_id) AS wedstrijden,
                   (SELECT max(aftrap) FROM rbfa_wedstrijden w WHERE w.reeks_id = r.reeks_id AND w.status = 'gespeeld') AS laatste,
                   (SELECT t.naam FROM rbfa_klassement k JOIN rbfa_teams t USING (reeks_id, team_id)
                     WHERE k.reeks_id = r.reeks_id ORDER BY k.positie LIMIT 1) AS leider,
                   (SELECT t.logo_url FROM rbfa_klassement k JOIN rbfa_teams t USING (reeks_id, team_id)
                     WHERE k.reeks_id = r.reeks_id ORDER BY k.positie LIMIT 1) AS leider_logo,
                   (SELECT list({'team_id': t.team_id, 'naam': t.naam, 'logo_url': t.logo_url} ORDER BY k.positie NULLS LAST, t.naam)
                      FROM rbfa_teams t LEFT JOIN rbfa_klassement k USING (reeks_id, team_id)
                     WHERE t.reeks_id = r.reeks_id) AS ploegen_lijst
            FROM rbfa_reeksen r
            ORDER BY r.rang, r.regio, r.reeks
        """)
        meta = con.execute("SELECT geladen_op, laatste_wedstrijd FROM rbfa_meta").fetchone()
        df["ploegen_lijst"] = df["ploegen_lijst"].map(lambda v: [dict(x) for x in v] if v is not None else [])
        return {
            "reeksen": to_records(_iso(df, "laatste")),
            "geladen_op": meta[0].isoformat() if meta and meta[0] else None,
            "laatste_wedstrijd": meta[1].isoformat() if meta and meta[1] else None,
        }
    finally:
        con.close()


@router.get("/laatste-uitslagen")
def laatste_uitslagen():
    """Per reeks de wedstrijden van het laatst gespeelde weekend (voor de
    Uitslagen-pagina)."""
    con = _con()
    try:
        df = _df(con, f"""
            WITH last AS (
                SELECT reeks_id, max(aftrap) AS laatste FROM rbfa_wedstrijden WHERE status = 'gespeeld' GROUP BY 1
            )
            SELECT {_MATCH_COLS}, r.rang, r.regio
            FROM rbfa_wedstrijden w JOIN rbfa_reeksen r USING (reeks_id) JOIN last l USING (reeks_id)
            WHERE w.status != 'gepland' AND w.aftrap > l.laatste - INTERVAL 4 DAY AND w.aftrap <= l.laatste
            ORDER BY r.rang, r.regio, w.aftrap, w.match_id
        """)
        out = []
        for rid, g in df.groupby("reeks_id", sort=False):
            first = g.iloc[0]
            out.append({
                "reeks_id": rid, "reeks": first["reeks"], "niveau": first["niveau"],
                "regio": first["regio"], "rang": int(first["rang"]) if first["rang"] == first["rang"] else None,
                "matches": to_records(_iso(g.drop(columns=["rang", "regio"]).copy(), "aftrap")),
            })
        return {"reeksen": out}
    finally:
        con.close()


@router.get("/reeksen/{reeks_id}")
def reeks_detail(reeks_id: str):
    con = _con()
    try:
        reeks = _reeks(con, reeks_id)
        klassement = _df(con, """
            SELECT k.*, t.naam, t.club_id, t.logo_url,
                   (SELECT list(res ORDER BY aftrap DESC)[1:5] FROM (
                        SELECT w.aftrap, CASE
                            WHEN (w.thuis_team_id = k.team_id AND w.goals_thuis > w.goals_uit)
                              OR (w.uit_team_id = k.team_id AND w.goals_uit > w.goals_thuis) THEN 'W'
                            WHEN w.goals_thuis = w.goals_uit THEN 'D' ELSE 'L' END AS res
                        FROM rbfa_wedstrijden w
                        WHERE w.reeks_id = k.reeks_id AND w.status = 'gespeeld'
                          AND k.team_id IN (w.thuis_team_id, w.uit_team_id)
                          AND w.goals_thuis IS NOT NULL)) AS vorm
            FROM rbfa_klassement k JOIN rbfa_teams t USING (reeks_id, team_id)
            WHERE k.reeks_id = ? ORDER BY k.positie
        """, [reeks_id])
        klassement["vorm"] = klassement["vorm"].map(lambda v: [str(x) for x in v] if v is not None and len(v) else [])
        wedstrijden = _df(con, f"""
            SELECT {_MATCH_COLS} FROM rbfa_wedstrijden w JOIN rbfa_reeksen r USING (reeks_id)
            WHERE w.reeks_id = ? ORDER BY w.aftrap, w.match_id
        """, [reeks_id])
        spelers = _df(con, f"""
            SELECT s.*, t.naam AS ploeg, t.logo_url, {_TM_COLS} FROM rbfa_spelers s JOIN rbfa_teams t USING (reeks_id, team_id)
            LEFT JOIN {_tm(con)} tm ON tm.speler_key = s.speler_key
            WHERE s.reeks_id = ? ORDER BY s.doelpunten DESC, s.minuten ASC
        """, [reeks_id])
        ploegen = _df(con, """
            SELECT t.team_id, t.naam, t.logo_url, t.club_id, c.stamnummer, c.gemeente, c.terrein, c.terrein_gemeente,
                   c.jeugdlabel, c.aantal_ploegen, c.website
            FROM rbfa_teams t LEFT JOIN rbfa_clubs c USING (club_id)
            WHERE t.reeks_id = ? ORDER BY t.naam
        """, [reeks_id])
        return {
            "reeks": reeks,
            "ploegen": to_records(ploegen),
            "klassement": to_records(klassement),
            "wedstrijden": to_records(_iso(wedstrijden, "aftrap")),
            "spelers": to_records(spelers),
            "schorsingen": _schorsingen(con, reeks_id=reeks_id),
        }
    finally:
        con.close()


@router.get("/ploegen/{team_id}")
def ploeg(team_id: int):
    con = _con()
    try:
        team = _df(con, """
            SELECT t.*, r.reeks, r.niveau, r.regio, r.rang, r.heeft_wedstrijden, k.positie, k.punten, k.gespeeld, k.gewonnen,
                   k.gelijk, k.verloren, k.voor, k.tegen, k.saldo,
                   (SELECT count(*) FROM rbfa_klassement k2 WHERE k2.reeks_id = t.reeks_id) AS ploegen
            FROM rbfa_teams t JOIN rbfa_reeksen r USING (reeks_id)
            LEFT JOIN rbfa_klassement k USING (reeks_id, team_id)
            WHERE t.team_id = ?
        """, [team_id])
        if team.empty:
            raise HTTPException(status_code=404, detail="Ploeg niet gevonden")
        club = _df(con, "SELECT * FROM rbfa_clubs WHERE club_id = ?", [int(team.iloc[0]["club_id"])])             if team.iloc[0]["club_id"] == team.iloc[0]["club_id"] else None
        wedstrijden = _df(con, f"""
            SELECT {_MATCH_COLS} FROM rbfa_wedstrijden w JOIN rbfa_reeksen r USING (reeks_id)
            WHERE ? IN (w.thuis_team_id, w.uit_team_id) ORDER BY w.aftrap, w.match_id
        """, [team_id])
        spelers = _df(con, f"""
            SELECT s.*, {_TM_COLS} FROM rbfa_spelers s LEFT JOIN {_tm(con)} tm ON tm.speler_key = s.speler_key
            WHERE s.team_id = ? ORDER BY s.minuten DESC, s.speler
        """, [team_id])
        andere = _df(con, """
            SELECT t.team_id, t.naam, t.logo_url, t.reeks_id, r.reeks, r.niveau
            FROM rbfa_teams t JOIN rbfa_reeksen r USING (reeks_id)
            WHERE t.club_id = ? AND t.team_id <> ? ORDER BY r.rang, t.naam
        """, [int(team.iloc[0]["club_id"]) if team.iloc[0]["club_id"] == team.iloc[0]["club_id"] else -1, team_id])
        return {
            "andere_ploegen": to_records(andere),
            "ploeg": to_records(team)[0],
            "club": to_records(club)[0] if club is not None and not club.empty else None,
            "wedstrijden": to_records(_iso(wedstrijden, "aftrap")),
            "spelers": to_records(spelers),
            "schorsingen": _schorsingen(con, team_ids=[team_id]),
            **_staf(con, team_id),
        }
    finally:
        con.close()


@router.get("/wedstrijden/{match_id}")
def wedstrijd(match_id: int):
    con = _con()
    try:
        m = _df(con, """
            SELECT w.*, r.reeks, r.niveau, r.regio,
                   (SELECT t.logo_url FROM rbfa_teams t WHERE t.team_id = w.thuis_team_id LIMIT 1) AS thuis_logo,
                   (SELECT t.logo_url FROM rbfa_teams t WHERE t.team_id = w.uit_team_id LIMIT 1) AS uit_logo
            FROM rbfa_wedstrijden w JOIN rbfa_reeksen r USING (reeks_id)
            WHERE w.match_id = ?
        """, [match_id])
        if m.empty:
            raise HTTPException(status_code=404, detail="Wedstrijd niet gevonden")
        staff_key = (
            "CASE WHEN speler_key NOT IN (SELECT speler_key FROM rbfa_spelers) THEN (SELECT any_value(s.trainer_key) "
            "FROM rbfa_staf s WHERE s.team_id = e.team_id AND lower(s.naam) = lower(trim(e.speler))) END"
            if _has(con, "rbfa_staf") else "NULL::VARCHAR"
        )
        events = _df(con, f"""
            SELECT minuut, team_id, type, speler,
                   -- enkel een link als de persoon een spelerspagina heeft (kaarten
                   -- voor trainers/afgevaardigden staan niet op het wedstrijdblad)
                   CASE WHEN speler_key IN (SELECT speler_key FROM rbfa_spelers) THEN speler_key END AS speler_key,
                   {staff_key} AS trainer_key
            FROM rbfa_events e WHERE match_id = ?
            ORDER BY minuut, CASE type WHEN 'out' THEN 0 WHEN 'in' THEN 1 ELSE 2 END
        """, [match_id])
        opst = _df(con, """
            SELECT team_id, thuis, rugnummer, speler, speler_key, basis, keeper, kapitein,
                   in_minuut, uit_minuut, minuten, goals, penalties, eigen_goals, geel, rood
            FROM rbfa_opstellingen WHERE match_id = ?
            ORDER BY thuis DESC, basis DESC, keeper DESC, rugnummer
        """, [match_id])
        # geplande wedstrijd: wie is (verwacht) geschorst voor juist deze wedstrijd?
        geschorst, voorbeschouwing = [], None
        if m.iloc[0]["status"] == "gepland":
            teams = [int(x) for x in (m.iloc[0]["thuis_team_id"], m.iloc[0]["uit_team_id"]) if x == x]
            sch = _schorsingen(con, team_ids=teams)
            geschorst = [g for g in sch["geschorst"] if g["volgende_match_id"] == match_id]
            rand = [r for r in sch["op_de_rand"] if r["volgende_match_id"] == match_id]
            voorbeschouwing = _voorbeschouwing(con, m.iloc[0], rand)
        teams = [int(x) for x in (m.iloc[0]["thuis_team_id"], m.iloc[0]["uit_team_id"]) if x == x]
        return {
            "wedstrijd": to_records(_iso(m, "aftrap"))[0],
            "trainers": _t1s(con, match_id, m.iloc[0]["status"] == "gepland", teams),
            "events": to_records(events),
            "opstellingen": to_records(opst),
            "geschorst": geschorst,
            "voorbeschouwing": voorbeschouwing,
        }
    finally:
        con.close()


def _voorbeschouwing(con, w, op_de_rand: list[dict]) -> dict:
    """Preview van een geplande wedstrijd: stand, vorm, thuis/uit, topschutters,
    onderlinge duels en de scheidsrechter."""
    aftrap = w["aftrap"]
    logos = dict(con.execute("SELECT team_id, any_value(logo_url) FROM rbfa_teams GROUP BY 1").fetchall())
    ploegen = []
    for team_id, thuis in ((w["thuis_team_id"], True), (w["uit_team_id"], False)):
        if team_id != team_id:
            continue
        team_id = int(team_id)
        stand = _df(con, """
            SELECT k.positie, k.punten, k.gespeeld, k.gewonnen, k.gelijk, k.verloren, k.voor, k.tegen, k.saldo,
                   (SELECT count(*) FROM rbfa_klassement k2 WHERE k2.reeks_id = k.reeks_id) AS ploegen
            FROM rbfa_klassement k WHERE k.reeks_id = ? AND k.team_id = ?
        """, [w["reeks_id"], team_id])
        gespeeld = _df(con, """
            SELECT match_id, aftrap, thuis_team_id = $t AS thuis,
                   CASE WHEN thuis_team_id = $t THEN uit_team_id ELSE thuis_team_id END AS tegen_id,
                   CASE WHEN thuis_team_id = $t THEN uitploeg ELSE thuisploeg END AS tegen,
                   CASE WHEN thuis_team_id = $t THEN goals_thuis ELSE goals_uit END AS voor,
                   CASE WHEN thuis_team_id = $t THEN goals_uit ELSE goals_thuis END AS tegen_goals
            FROM rbfa_wedstrijden
            WHERE $t IN (thuis_team_id, uit_team_id) AND status = 'gespeeld' AND goals_thuis IS NOT NULL
              AND aftrap < $a
            ORDER BY aftrap DESC
        """, {"t": team_id, "a": aftrap})
        gespeeld = gespeeld.assign(
            uitslag=["W" if v > t else "L" if v < t else "D" for v, t in zip(gespeeld["voor"], gespeeld["tegen_goals"])]
        ) if not gespeeld.empty else gespeeld.assign(uitslag=[])
        vorm = gespeeld.head(5).copy()
        vorm["tegen_logo"] = [logos.get(int(x)) if x == x else None for x in vorm["tegen_id"]]
        zelfde = gespeeld[gespeeld["thuis"] == thuis]
        def _record(df):
            return {
                "gespeeld": int(len(df)),
                "gewonnen": int((df["uitslag"] == "W").sum()),
                "gelijk": int((df["uitslag"] == "D").sum()),
                "verloren": int((df["uitslag"] == "L").sum()),
                "voor": int(df["voor"].sum()) if len(df) else 0,
                "tegen": int(df["tegen_goals"].sum()) if len(df) else 0,
                "punten": int(3 * (df["uitslag"] == "W").sum() + (df["uitslag"] == "D").sum()),
            }
        schutters = _df(con, """
            SELECT speler_key, speler, sum(doelpunten)::INTEGER AS doelpunten, sum(gespeeld)::INTEGER AS gespeeld
            FROM rbfa_spelers WHERE team_id = ? AND doelpunten > 0
            GROUP BY ALL ORDER BY doelpunten DESC, speler LIMIT 3
        """, [team_id])
        kaarten = con.execute("""
            SELECT count(*) FILTER (WHERE type = 'yellow'), count(*) FILTER (WHERE type IN ('red', 'yellowred'))
            FROM rbfa_events WHERE team_id = ? AND type IN ('yellow', 'red', 'yellowred')
        """, [team_id]).fetchall()[0]
        ploegen.append({
            "team_id": team_id,
            "thuis": thuis,
            "stand": to_records(stand)[0] if not stand.empty else None,
            "vorm": to_records(_iso(vorm, "aftrap")),
            "thuis_uit": _record(zelfde),
            "laatste5": _record(gespeeld.head(5)),
            "topschutters": to_records(schutters),
            "geel": int(kaarten[0]),
            "rood": int(kaarten[1]),
        })
    onderling = _df(con, f"""
        SELECT {_MATCH_COLS} FROM rbfa_wedstrijden w JOIN rbfa_reeksen r USING (reeks_id)
        WHERE w.status = 'gespeeld' AND w.goals_thuis IS NOT NULL AND w.aftrap < $a
          AND ((w.thuis_team_id = $h AND w.uit_team_id = $u) OR (w.thuis_team_id = $u AND w.uit_team_id = $h))
        ORDER BY w.aftrap DESC
    """, {"a": aftrap, "h": int(w["thuis_team_id"]), "u": int(w["uit_team_id"])})
    scheids = None
    if w["scheidsrechter"]:
        r = con.execute("""
            WITH m AS (
                SELECT match_id, goals_thuis, goals_uit FROM rbfa_wedstrijden
                WHERE scheidsrechter = ? AND status = 'gespeeld' AND goals_thuis IS NOT NULL
            )
            SELECT count(*),
                   (SELECT count(*) FROM rbfa_events e WHERE e.match_id IN (SELECT match_id FROM m) AND e.type = 'yellow'),
                   (SELECT count(*) FROM rbfa_events e WHERE e.match_id IN (SELECT match_id FROM m) AND e.type IN ('red', 'yellowred')),
                   count(*) FILTER (WHERE goals_thuis > goals_uit),
                   avg(goals_thuis + goals_uit)
            FROM m
        """, [str(w["scheidsrechter"])]).fetchall()[0]
        if r[0]:
            scheids = {
                "naam": w["scheidsrechter"], "wedstrijden": int(r[0]),
                "geel_per_match": round(r[1] / r[0], 2), "rood_per_match": round(r[2] / r[0], 2),
                "thuiszeges_pct": round(100 * r[3] / r[0]), "goals_per_match": round(float(r[4]), 2),
            }
    return {
        "ploegen": ploegen,
        "onderling": to_records(_iso(onderling, "aftrap")),
        "op_de_rand": op_de_rand,
        "scheidsrechter": scheids,
    }


def _staf(con, team_id: int) -> dict:
    """Staf van een ploeg en de T1's dit seizoen (met punten per wedstrijd)."""
    if not _has(con, "rbfa_staf"):
        return {"staf": [], "t1_historiek": []}
    staf = _df(con, """
        SELECT naam, trainer_key, hoofdfunctie, alle_functies,
               trainer_key IN (SELECT trainer_key FROM rbfa_t1_wedstrijden) AS heeft_pagina
        FROM rbfa_staf WHERE team_id = ?
        ORDER BY CASE hoofdfunctie WHEN 'T1' THEN 1 WHEN 'T2' THEN 2 WHEN 'T3' THEN 3 ELSE 9 END, hoofdfunctie, naam
    """, [team_id])
    hist = _df(con, """
        WITH r AS (
            SELECT x.t1, x.trainer_key, w.aftrap,
                   CASE WHEN x.team_id = w.thuis_team_id THEN w.goals_thuis ELSE w.goals_uit END AS voor,
                   CASE WHEN x.team_id = w.thuis_team_id THEN w.goals_uit ELSE w.goals_thuis END AS tegen
            FROM rbfa_t1_wedstrijden x JOIN rbfa_wedstrijden w USING (match_id)
            WHERE x.team_id = ? AND w.status = 'gespeeld' AND w.goals_thuis IS NOT NULL
        )
        SELECT mode(t1) AS naam, trainer_key, count(*)::INTEGER AS wedstrijden,
               count(*) FILTER (WHERE voor > tegen)::INTEGER AS gewonnen,
               count(*) FILTER (WHERE voor = tegen)::INTEGER AS gelijk,
               count(*) FILTER (WHERE voor < tegen)::INTEGER AS verloren,
               round((3 * count(*) FILTER (WHERE voor > tegen) + count(*) FILTER (WHERE voor = tegen)) / count(*), 2) AS ppw,
               CAST(min(aftrap) AS VARCHAR) AS eerste, CAST(max(aftrap) AS VARCHAR) AS laatste
        FROM r GROUP BY trainer_key ORDER BY laatste DESC
    """, [team_id])
    return {"staf": to_records(staf), "t1_historiek": to_records(hist)}


def _current_season(con) -> int:
    """Startjaar van het RBFA-seizoen (Transfermarkt-telling: 2026 = 2026/27)."""
    d = con.execute("SELECT min(aftrap) FROM rbfa_wedstrijden").fetchone()[0]
    if d is None:
        return 0
    return d.year if d.month >= 7 else d.year - 1


def _merge_current_season(con, sp, log, historiek: list[dict]) -> tuple[list[dict], str | None]:
    """Het lopende seizoen komt uit de RBFA (echte wedstrijdbladen), niet uit Transfermarkt:
    die loopt bij amateurs vaak achter met transfers. Een TM-club die dit seizoen niet
    overeenkomt met de RBFA-ploeg valt weg en wordt als opmerking teruggegeven."""
    season = _current_season(con)
    club_id = con.execute("SELECT club_id FROM rbfa_teams WHERE team_id = ?", [int(sp["team_id"])]).fetchone()
    club_id = club_id[0] if club_id else None
    rbfa_teams_of_club = {r[0] for r in con.execute(
        "SELECT team_id FROM rbfa_teams WHERE club_id = ?", [club_id]).fetchall()} if club_id is not None else set()
    current_tm = [h for h in historiek if h["seizoen"] == season]
    stale = [h["club"] for h in current_tm if h.get("rbfa_team_id") not in rbfa_teams_of_club]
    nrs = [int(n) for n in log["rugnummer"].dropna()] if "rugnummer" in log else []
    rbfa_row = {
        "seizoen": season, "club": sp["ploeg"], "tm_club_id": None, "competitie": None,
        "reeks": sp["reeks"], "rang": None, "rugnummer": max(set(nrs), key=nrs.count) if nrs else None,
        "vorige_club": None, "rbfa_team_id": int(sp["team_id"]), "logo_url": sp["logo_url"],
        "bron": "rbfa", "reeks_id": sp["reeks_id"], "regio": sp["regio"],
    }
    rest = [{**h, "bron": "transfermarkt"} for h in historiek if h["seizoen"] != season]
    return [rbfa_row, *rest], (" / ".join(stale) if stale else None)


@router.get("/spelers/{speler_key}")
def speler(speler_key: str):
    con = _con()
    try:
        s = _df(con, f"""
            SELECT s.*, t.naam AS ploeg, t.logo_url, r.reeks, r.niveau, r.regio, {_TM_COLS},
                   tm.tm_id, tm.tm_naam, tm.nationaliteit, tm.positie AS tm_positie, tm.lengte_cm, tm.voet, tm.methode AS tm_methode
            FROM rbfa_spelers s
            JOIN rbfa_teams t USING (reeks_id, team_id) JOIN rbfa_reeksen r USING (reeks_id)
            LEFT JOIN {_tm(con)} tm ON tm.speler_key = s.speler_key
            WHERE s.speler_key = ?
        """, [speler_key])
        if s.empty:
            raise HTTPException(status_code=404, detail="Speler niet gevonden")
        log = _df(con, """
            SELECT o.match_id, w.aftrap, w.status, w.thuis_team_id, w.thuisploeg, w.uit_team_id, w.uitploeg,
                   w.goals_thuis, w.goals_uit, o.thuis,
                   (SELECT t.logo_url FROM rbfa_teams t WHERE t.team_id = w.thuis_team_id LIMIT 1) AS thuis_logo,
                   (SELECT t.logo_url FROM rbfa_teams t WHERE t.team_id = w.uit_team_id LIMIT 1) AS uit_logo, o.rugnummer, o.basis, o.keeper, o.kapitein,
                   o.in_minuut, o.uit_minuut, o.minuten, o.goals, o.penalties, o.eigen_goals, o.geel, o.rood
            FROM rbfa_opstellingen o JOIN rbfa_wedstrijden w USING (match_id)
            WHERE o.speler_key = ? ORDER BY w.aftrap DESC
        """, [speler_key])
        # loopbaan uit de Transfermarkt-kernen (enkel voor gekoppelde spelers)
        historiek = []
        tm_id = s.iloc[0]["tm_id"]
        tm_id = None if pd.isna(tm_id) else int(tm_id)  # leeg (NA/NaN) bij spelers zonder koppeling
        has_hist = con.execute(
            "SELECT count(*) FROM information_schema.tables WHERE table_name = 'rbfa_tm_historiek'"
        ).fetchone()[0]
        if has_hist and tm_id is not None:
            historiek = to_records(_df(con, """
                SELECT h.seizoen, h.club, h.tm_club_id, h.competitie, h.reeks, h.rang, h.rugnummer, h.vorige_club,
                       h.rbfa_team_id,
                       coalesce((SELECT t.logo_url FROM rbfa_teams t WHERE t.team_id = h.rbfa_team_id),
                                'https://tmssl.akamaized.net/images/wappen/head/' || h.tm_club_id || '.png') AS logo_url
                FROM rbfa_tm_historiek h WHERE h.tm_id = ?
                ORDER BY h.seizoen DESC, h.rang NULLS LAST, h.club
            """, [int(tm_id)]))
        tm_afwijkend = None
        if historiek:
            historiek, tm_afwijkend = _merge_current_season(con, s.iloc[0], log, historiek)
        # gespeelde wedstrijden van zijn ploeg waarin hij niet op het wedstrijdblad stond (voor het seizoensverloop)
        zonder = _df(con, """
            SELECT w.match_id, w.aftrap, w.thuis_team_id, w.thuisploeg, w.uit_team_id, w.uitploeg, w.goals_thuis, w.goals_uit
            FROM rbfa_wedstrijden w
            WHERE ? IN (w.thuis_team_id, w.uit_team_id) AND w.status = 'gespeeld' AND w.goals_thuis IS NOT NULL
              AND w.match_id NOT IN (SELECT match_id FROM rbfa_opstellingen WHERE speler_key = ?)
            ORDER BY w.aftrap
        """, [int(s.iloc[0]["team_id"]), speler_key])
        return {"speler": to_records(s)[0], "wedstrijden": to_records(_iso(log, "aftrap")),
                "niet_in_selectie": to_records(_iso(zonder, "aftrap")),
                "historiek": historiek, "tm_afwijkend": tm_afwijkend}
    finally:
        con.close()


@router.get("/zoek")
def zoek(q: str):
    q = q.strip()
    if len(q) < 2:
        return {"spelers": [], "ploegen": []}
    con = _con()
    try:
        like = f"%{q.lower()}%"
        spelers = _df(con, """
            SELECT s.speler_key, s.speler, t.naam AS ploeg, t.logo_url, s.team_id, r.reeks, s.gespeeld, s.doelpunten
            FROM rbfa_spelers s JOIN rbfa_teams t USING (reeks_id, team_id) JOIN rbfa_reeksen r USING (reeks_id)
            WHERE lower(strip_accents(s.speler)) LIKE strip_accents(?) ORDER BY s.minuten DESC LIMIT 20
        """, [like])
        ploegen = _df(con, """
            SELECT t.team_id, t.naam, t.logo_url, r.reeks FROM rbfa_teams t JOIN rbfa_reeksen r USING (reeks_id)
            WHERE lower(strip_accents(t.naam)) LIKE strip_accents(?) ORDER BY t.naam LIMIT 10
        """, [like])
        return {"spelers": to_records(spelers), "ploegen": to_records(ploegen)}
    finally:
        con.close()


# Provincie uit de postcode (terrein, anders het clubadres).
_PROVINCIE_SQL = """
CASE
    WHEN pc BETWEEN 1000 AND 1299 THEN 'Brussel'
    WHEN pc BETWEEN 1300 AND 1499 THEN 'Waals-Brabant'
    WHEN pc BETWEEN 1500 AND 1999 OR pc BETWEEN 3000 AND 3499 THEN 'Vlaams-Brabant'
    WHEN pc BETWEEN 2000 AND 2999 THEN 'Antwerpen'
    WHEN pc BETWEEN 3500 AND 3999 THEN 'Limburg'
    WHEN pc BETWEEN 4000 AND 4999 THEN 'Luik'
    WHEN pc BETWEEN 5000 AND 5999 THEN 'Namen'
    WHEN pc BETWEEN 6000 AND 6599 OR pc BETWEEN 7000 AND 7999 THEN 'Henegouwen'
    WHEN pc BETWEEN 6600 AND 6999 THEN 'Luxemburg'
    WHEN pc BETWEEN 8000 AND 8999 THEN 'West-Vlaanderen'
    WHEN pc BETWEEN 9000 AND 9999 THEN 'Oost-Vlaanderen'
END
"""


@router.get("/ploegen")
def ploegen_lijst():
    """Alle ploegen met club- en reeksinfo, voor de sorteerbare ploegenlijst."""
    con = _con()
    try:
        df = _df(con, f"""
            WITH t AS (
                SELECT t.team_id, t.naam, t.logo_url, t.club_id, t.reeks_id, r.reeks, r.niveau, r.rang, r.regio,
                       r.heeft_wedstrijden, k.positie, k.punten, k.gespeeld,
                       (SELECT count(*) FROM rbfa_teams t2 WHERE t2.reeks_id = t.reeks_id) AS ploegen_in_reeks,
                       c.stamnummer, c.gemeente, c.postcode, c.terrein, c.terrein_gemeente, c.terrein_postcode,
                       c.jeugdlabel, c.jeugdlabel_sterren, c.aantal_ploegen, c.jeugdploegen, c.vrouwenploegen,
                       c.g_voetbal_ploegen, c.taal, c.website,
                       TRY_CAST(coalesce(NULLIF(c.terrein_postcode, ''), c.postcode) AS INTEGER) AS pc
                FROM rbfa_teams t
                JOIN rbfa_reeksen r USING (reeks_id)
                LEFT JOIN rbfa_klassement k USING (reeks_id, team_id)
                LEFT JOIN rbfa_clubs c USING (club_id)
            )
            SELECT * EXCLUDE (pc), {_PROVINCIE_SQL} AS provincie FROM t
            ORDER BY rang, naam
        """)
        return {"ploegen": to_records(df)}
    finally:
        con.close()


_PLAYER_SORTS = {
    "speler": "speler",
    "ploeg": "ploeg",
    "niveau": "rang",
    "provincie": "provincie",
    "gespeeld": "gespeeld",
    "basis": "basis",
    "minuten": "minuten",
    "speeltijd": "speeltijd_pct",
    "doelpunten": "doelpunten",
    "per90": "goals_per90",
    "minpergoal": "min_per_goal",
    "geel": "geel",
    "rood": "rood",
    "stand": "positie",
    "leeftijd": "leeftijd",
}


@router.get("/spelerslijst")
def spelerslijst(
    q: str = "",
    niveau: str = "",
    regio: str = "",
    provincie: str = "",
    reeks_id: str = "",
    rol: str = "",
    min_minuten: int = 0,
    min_leeftijd: int = 0,
    max_leeftijd: int = 0,
    sort: str = "doelpunten:desc",
    limit: int = 50,
    offset: int = 0,
):
    """Alle amateurspelers (seizoenscijfers per ploeg) met filters, sortering
    en paginering - de amateurversie van Spelers zoeken."""
    from app.db import order_by_sql

    limit = max(1, min(limit, 5000))
    where, params = ["1=1"], []
    if q.strip():
        where.append("(lower(strip_accents(speler)) LIKE strip_accents(?) OR lower(strip_accents(ploeg)) LIKE strip_accents(?))")
        like = f"%{q.strip().lower()}%"
        params += [like, like]
    for col, val in (("niveau", niveau), ("regio", regio), ("provincie", provincie), ("reeks_id", reeks_id)):
        if val:
            where.append(f"{col} = ?")
            params.append(val)
    if rol == "keeper":
        where.append("keeper > 0 AND keeper * 2 >= gespeeld")
    elif rol == "veld":
        where.append("NOT (keeper > 0 AND keeper * 2 >= gespeeld)")
    elif rol == "kapitein":
        where.append("kapitein > 0")
    if min_minuten > 0:
        where.append("minuten >= ?")
        params.append(min_minuten)
    if min_leeftijd > 0:
        where.append("leeftijd >= ?")
        params.append(min_leeftijd)
    if max_leeftijd > 0:
        where.append("leeftijd <= ?")
        params.append(max_leeftijd)
    order = order_by_sql(sort, "desc", _PLAYER_SORTS)
    base = f"""
        WITH s AS (
            SELECT s.speler_key, s.speler, s.team_id, t.naam AS ploeg, t.logo_url, s.reeks_id, r.reeks, r.niveau, r.rang,
                   r.regio, k.positie,
                   coalesce(s.gespeeld, 0) AS gespeeld, coalesce(s.basis, 0) AS basis,
                   coalesce(s.ingevallen, 0) AS ingevallen, coalesce(s.minuten, 0) AS minuten,
                   coalesce(s.doelpunten, 0) AS doelpunten, coalesce(s.penalties, 0) AS penalties,
                   coalesce(s.geel, 0) AS geel, coalesce(s.rood, 0) AS rood,
                   coalesce(s.keeper, 0) AS keeper, coalesce(s.kapitein, 0) AS kapitein,
                   CASE WHEN s.minuten >= 270 THEN s.doelpunten * 90.0 / s.minuten END AS goals_per90,
                   CASE WHEN s.doelpunten > 0 THEN s.minuten * 1.0 / s.doelpunten END AS min_per_goal,
                   CASE WHEN k.gespeeld > 0 THEN least(100.0, s.minuten * 100.0 / (k.gespeeld * 90)) END AS speeltijd_pct,
                   TRY_CAST(coalesce(NULLIF(c.terrein_postcode, ''), c.postcode) AS INTEGER) AS pc,
                   {_TM_COLS}
            FROM rbfa_spelers s
            JOIN rbfa_teams t USING (reeks_id, team_id)
            LEFT JOIN {{tm}} tm ON tm.speler_key = s.speler_key
            JOIN rbfa_reeksen r USING (reeks_id)
            LEFT JOIN rbfa_klassement k USING (reeks_id, team_id)
            LEFT JOIN rbfa_clubs c ON c.club_id = t.club_id
        ), p AS (SELECT * EXCLUDE (pc), {_PROVINCIE_SQL} AS provincie FROM s)
        SELECT * FROM p WHERE {' AND '.join(where)}
    """
    con = _con()
    try:
        base = base.replace("{tm}", _tm(con))
        total = con.execute(f"SELECT count(*) FROM ({base})", params).fetchone()[0]
        df = _df(con, f"{base} ORDER BY {order}, speler LIMIT ? OFFSET ?", params + [limit, offset])
        return {"total": total, "spelers": to_records(df)}
    finally:
        con.close()
