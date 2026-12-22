"""Trainers (T1) in het Belgische amateurvoetbal.

Uit de RBFA-trainerexport (scripts/rbfa_trainers.py): de T1 per wedstrijd
(rbfa_t1_wedstrijden, afgeleid uit de wedstrijdbladen) en de staf per ploeg
(rbfa_staf). Sleutel van een trainer = trainer_key (hash van de naam).
"""
from fastapi import APIRouter, HTTPException

from app.db import to_records
from app.routers.rbfa import _PROVINCIE_SQL, _con, _df, _iso

router = APIRouter(prefix="/api/rbfa/trainers", tags=["rbfa"])

# 1 rij per (trainer, wedstrijd) vanuit het standpunt van zijn ploeg
_BASE = """
    WITH tw AS (
        SELECT t.trainer_key, t.t1, t.team_id, w.match_id, w.aftrap, w.reeks_id,
               t.team_id = w.thuis_team_id AS thuis,
               CASE WHEN t.team_id = w.thuis_team_id THEN w.goals_thuis ELSE w.goals_uit END AS voor,
               CASE WHEN t.team_id = w.thuis_team_id THEN w.goals_uit ELSE w.goals_thuis END AS tegen,
               CASE WHEN t.team_id = w.thuis_team_id THEN w.uit_team_id ELSE w.thuis_team_id END AS tegen_id,
               CASE WHEN t.team_id = w.thuis_team_id THEN w.uitploeg ELSE w.thuisploeg END AS tegenstander
        FROM rbfa_t1_wedstrijden t JOIN rbfa_wedstrijden w USING (match_id)
        WHERE w.status = 'gespeeld' AND w.goals_thuis IS NOT NULL
    )
"""

_AGG = """
    count(*)::INTEGER AS wedstrijden,
    count(*) FILTER (WHERE voor > tegen)::INTEGER AS gewonnen,
    count(*) FILTER (WHERE voor = tegen)::INTEGER AS gelijk,
    count(*) FILTER (WHERE voor < tegen)::INTEGER AS verloren,
    round((3 * count(*) FILTER (WHERE voor > tegen) + count(*) FILTER (WHERE voor = tegen)) / count(*), 2) AS ppw,
    round(100 * count(*) FILTER (WHERE voor > tegen) / count(*)) AS winst_pct,
    sum(voor)::INTEGER AS voor, sum(tegen)::INTEGER AS tegen,
    round(avg(voor), 2) AS voor_pw, round(avg(tegen), 2) AS tegen_pw,
    count(*) FILTER (WHERE tegen = 0)::INTEGER AS clean_sheets,
    CAST(min(aftrap) AS VARCHAR) AS eerste, CAST(max(aftrap) AS VARCHAR) AS laatste
"""

_TEAM = """
    (SELECT any_value(naam) FROM rbfa_teams x WHERE x.team_id = {c}) AS ploeg,
    (SELECT any_value(logo_url) FROM rbfa_teams x WHERE x.team_id = {c}) AS logo_url
"""


# Huidige rol volgens de export: T1 op het laatste wedstrijdblad van een ploeg
# (t1_huidig) of een andere functie in de staf (T2, keeperstrainer, ...).
# Per trainer de beste: eerst T1, dan zijn laatste ploeg.
_NU = """
    , rollen AS (
        SELECT t1_huidig_key AS trainer_key, team_id, 'T1' AS functie, 0 AS prio
        FROM rbfa_trainer_ploegen WHERE t1_huidig_key IS NOT NULL
        UNION ALL
        -- de staflijst bevat ook vroegere T1's: als T1 telt enkel het laatste wedstrijdblad
        SELECT trainer_key, team_id, hoofdfunctie, 1 FROM rbfa_staf WHERE hoofdfunctie <> 'T1'
    ), nu AS (
        SELECT r.trainer_key, r.team_id AS nu_team_id, r.functie AS nu_functie,
               (SELECT any_value(naam) FROM rbfa_teams x WHERE x.team_id = r.team_id) AS nu_ploeg,
               (SELECT any_value(logo_url) FROM rbfa_teams x WHERE x.team_id = r.team_id) AS nu_logo
        FROM rollen r JOIN laatste l USING (trainer_key)
        QUALIFY row_number() OVER (PARTITION BY r.trainer_key ORDER BY r.prio, (r.team_id = l.team_id) DESC, r.team_id) = 1
    )
"""

# status: actief (T1 van zijn laatste ploeg), andere_functie (zelfde ploeg, andere rol),
# andere_ploeg (nu bij een andere ploeg), gestopt (geen T1 meer en geen andere functie)
_STATUS = """
    CASE WHEN n.nu_team_id IS NULL THEN 'gestopt'
         WHEN n.nu_team_id <> l.team_id THEN 'andere_ploeg'
         WHEN n.nu_functie = 'T1' THEN 'actief'
         ELSE 'andere_functie' END AS status,
    n.nu_team_id, n.nu_functie, n.nu_ploeg, n.nu_logo
"""


# provincie uit de reeksnaam (provinciale reeksen) als de club geen postcode heeft
_REEKS_PROVINCIE = """CASE
    WHEN r.reeks ILIKE '%Antw%' THEN 'Antwerpen'
    WHEN r.reeks ILIKE '%Ovl%' OR r.reeks ILIKE '%Oost-Vl%' THEN 'Oost-Vlaanderen'
    WHEN r.reeks ILIKE '%Wvl%' OR r.reeks ILIKE '%West-Vl%' THEN 'West-Vlaanderen'
    WHEN r.reeks ILIKE '%Vl Brab%' OR r.reeks ILIKE '%Vlaams-Brab%' THEN 'Vlaams-Brabant'
    WHEN r.reeks ILIKE '%Limb%' THEN 'Limburg'
    WHEN r.reeks ILIKE '%Henegouwen%' OR r.reeks ILIKE '%Hainaut%' THEN 'Henegouwen'
    WHEN r.reeks ILIKE '%Namen%' OR r.reeks ILIKE '%Namur%' THEN 'Namen'
    WHEN r.reeks ILIKE '%Luik%' OR r.reeks ILIKE '%Li_ge%' THEN 'Luik'
    WHEN r.reeks ILIKE '%Luxemb%' THEN 'Luxemburg'
    WHEN r.reeks ILIKE '%Waals-Brabant/Brussel%' THEN 'Waals-Brabant/Brussel'
END"""


@router.get("")
def trainers():
    """Alle T1's met hun cijfers dit seizoen (huidige of laatste ploeg)."""
    con = _con()
    try:
        df = _df(con, f"""
            {_BASE}
            , per AS (
                SELECT trainer_key, mode(t1) AS naam, arg_max(team_id, aftrap) AS team_id, {_AGG}
                FROM tw GROUP BY trainer_key
            ), laatste AS (SELECT trainer_key, team_id FROM per)
            {_NU}
            , info AS (
                SELECT t.team_id, any_value(t.reeks_id) AS reeks_id,
                       any_value(TRY_CAST(coalesce(NULLIF(c.terrein_postcode, ''), c.postcode) AS INTEGER)) AS pc
                FROM rbfa_teams t LEFT JOIN rbfa_clubs c USING (club_id) GROUP BY 1
            )
            SELECT p.*, {_TEAM.format(c='p.team_id')},
                   r.reeks_id, r.reeks, r.niveau, r.rang, r.regio, coalesce({_PROVINCIE_SQL.replace('pc', 'i.pc')}, {_REEKS_PROVINCIE}) AS provincie,
                   {_STATUS},
                   (SELECT count(DISTINCT team_id) FROM tw WHERE tw.trainer_key = p.trainer_key)::INTEGER AS ploegen
            FROM per p
            JOIN laatste l USING (trainer_key)
            LEFT JOIN nu n USING (trainer_key)
            LEFT JOIN info i ON i.team_id = p.team_id
            LEFT JOIN rbfa_reeksen r ON r.reeks_id = i.reeks_id
            ORDER BY p.ppw DESC, p.wedstrijden DESC
        """)
        return {"trainers": to_records(df)}
    finally:
        con.close()


@router.get("/reeks/{reeks_id}")
def reeks_trainers(reeks_id: str):
    """T1's van de ploegen in een reeks, met hun cijfers bij die ploeg."""
    con = _con()
    try:
        t1 = _df(con, f"""
            {_BASE}
            , teams AS (SELECT team_id FROM rbfa_teams WHERE reeks_id = $r)
            , per AS (
                SELECT trainer_key, team_id, mode(t1) AS naam, {_AGG}
                FROM tw WHERE team_id IN (SELECT team_id FROM teams) GROUP BY trainer_key, team_id
            ), laatste AS (
                SELECT trainer_key, arg_max(team_id, aftrap) AS team_id FROM tw
                WHERE trainer_key IN (SELECT trainer_key FROM per) GROUP BY 1
            )
            {_NU}
            SELECT p.*, {_TEAM.format(c='p.team_id')}, k.positie, {_STATUS},
                   1::INTEGER AS ploegen
            FROM per p
            JOIN laatste l USING (trainer_key)
            LEFT JOIN nu n USING (trainer_key)
            LEFT JOIN rbfa_klassement k ON k.reeks_id = $r AND k.team_id = p.team_id
            ORDER BY p.ppw DESC
        """, {"r": reeks_id})
        return {"trainers": to_records(t1)}
    finally:
        con.close()


@router.get("/{key}")
def trainer(key: str):
    con = _con()
    try:
        tot = _df(con, f"{_BASE} SELECT mode(t1) AS naam, {_AGG} FROM tw WHERE trainer_key = ?", [key])
        functies = _df(con, f"""
            SELECT s.team_id, s.hoofdfunctie, s.alle_functies, s.naam, {_TEAM.format(c='s.team_id')},
                   r.reeks_id, r.reeks, r.niveau
            FROM rbfa_staf s
            LEFT JOIN (SELECT team_id, any_value(reeks_id) AS reeks_id FROM rbfa_teams GROUP BY 1) t USING (team_id)
            LEFT JOIN rbfa_reeksen r USING (reeks_id)
            WHERE s.trainer_key = ?
            ORDER BY s.hoofdfunctie, ploeg
        """, [key])
        if (tot.empty or not tot.iloc[0]["wedstrijden"]) and functies.empty:
            raise HTTPException(status_code=404, detail="Trainer niet gevonden")
        if tot.empty or not tot.iloc[0]["wedstrijden"]:
            # enkel staflid (bv. T2), geen wedstrijden als T1
            return {"trainer": {"naam": functies.iloc[0]["naam"], "trainer_key": key}, "totaal": None,
                    "thuis": None, "uit": None, "ploegen": [], "functies": to_records(functies),
                    "vorm": [], "wedstrijden": []}
        thuis = _df(con, f"{_BASE} SELECT {_AGG} FROM tw WHERE trainer_key = ? AND thuis", [key])
        uit = _df(con, f"{_BASE} SELECT {_AGG} FROM tw WHERE trainer_key = ? AND NOT thuis", [key])
        ploegen = _df(con, f"""
            {_BASE}
            , per AS (SELECT team_id, {_AGG} FROM tw WHERE trainer_key = $k GROUP BY team_id)
            SELECT p.*, {_TEAM.format(c='p.team_id')}, r.reeks_id, r.reeks, r.niveau,
                   k.positie, (SELECT count(*) FROM rbfa_klassement k2 WHERE k2.reeks_id = r.reeks_id)::INTEGER AS aantal,
                   b.geel, b.rood,
                   tp.t1_huidig_key = $k AS huidig,
                   -- de ploeg onder andere T1's dit seizoen, ter vergelijking
                   (SELECT round((3 * count(*) FILTER (WHERE voor > tegen) + count(*) FILTER (WHERE voor = tegen)) / nullif(count(*), 0), 2)
                    FROM tw o WHERE o.team_id = p.team_id AND o.trainer_key <> $k) AS ppw_anderen,
                   (SELECT count(*) FROM tw o WHERE o.team_id = p.team_id AND o.trainer_key <> $k)::INTEGER AS wed_anderen
            FROM per p
            LEFT JOIN (SELECT team_id, any_value(reeks_id) AS reeks_id FROM rbfa_teams GROUP BY 1) t USING (team_id)
            LEFT JOIN rbfa_reeksen r USING (reeks_id)
            LEFT JOIN rbfa_klassement k ON k.reeks_id = r.reeks_id AND k.team_id = p.team_id
            LEFT JOIN (SELECT team_id, sum(geel)::INTEGER AS geel, sum(rood)::INTEGER AS rood
                       FROM rbfa_t1_bladen WHERE trainer_key = $k GROUP BY 1) b USING (team_id)
            LEFT JOIN rbfa_trainer_ploegen tp USING (team_id)
            ORDER BY p.laatste DESC
        """, {"k": key})
        wed = _df(con, f"""
            {_BASE}
            SELECT tw.match_id, tw.aftrap, tw.team_id, tw.thuis, tw.voor, tw.tegen, tw.tegen_id, tw.tegenstander,
                   CASE WHEN voor > tegen THEN 'W' WHEN voor < tegen THEN 'L' ELSE 'D' END AS uitslag,
                   {_TEAM.format(c='tw.team_id')},
                   (SELECT any_value(logo_url) FROM rbfa_teams x WHERE x.team_id = tw.tegen_id) AS tegen_logo
            FROM tw WHERE trainer_key = ? ORDER BY aftrap DESC
        """, [key])
        st = _df(con, f"""
            {_BASE}
            , laatste AS (SELECT trainer_key, arg_max(team_id, aftrap) AS team_id FROM tw WHERE trainer_key = $k GROUP BY 1)
            {_NU}
            SELECT {_STATUS}, l.team_id AS laatste_team_id
            FROM laatste l LEFT JOIN nu n USING (trainer_key)
        """, {"k": key})
        return {
            "trainer": {"naam": tot.iloc[0]["naam"], "trainer_key": key, **(to_records(st)[0] if not st.empty else {})},
            "totaal": to_records(tot)[0],
            "thuis": to_records(thuis)[0] if thuis.iloc[0]["wedstrijden"] else None,
            "uit": to_records(uit)[0] if uit.iloc[0]["wedstrijden"] else None,
            "ploegen": to_records(ploegen),
            "functies": to_records(functies),
            "vorm": list(wed["uitslag"].head(5)),
            "wedstrijden": to_records(_iso(wed, "aftrap")),
        }
    finally:
        con.close()
