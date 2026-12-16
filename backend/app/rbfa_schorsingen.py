"""Verwachte schorsingen in de amateurreeksen (RBFA-kaarten).

Gecontroleerd tegen KBVB-bondsreglement Boek B Titel 11:
- B11.184: amateurkampioenschap eerste elftallen -> 1 speeldag schorsing per reeks van
  GEEL_DREMPEL (3) gele kaarten (3e, 6e, 9e, ...);
- B11.183: tweede gele kaart in 1 wedstrijd -> volgende wedstrijd geschorst;
- B11.180: bij twee gele kaarten in 1 wedstrijd, of geel gevolgd door rechtstreeks rood,
  worden die gele kaarten niet geregistreerd (enkel de uitsluiting telt);
- B11.173/184: geldt voor elke persoon op het wedstrijdblad, dus ook trainers en
  afgevaardigden;
- B11.184 voorbeeld c): gele kaarten van eerste elftallen van dezelfde club worden
  samengeteld; de schorsing geldt voor de ploeg waar de kaart die ze uitlokt viel;
- rode kaart -> minstens de volgende wedstrijd, de duur beslist het comité of een
  minnelijke schikking (B11.174, B11.197-198);
- uitgestelde wedstrijd -> schorsing schuift door naar de volgende gespeelde wedstrijd
  (B11.161/185): we nemen de eerste nog geplande wedstrijd.

Niet in de data: bekerkaarten (apart geregistreerd, B11.179) en transfers (B11.193).
Enkel kaarten uit de laatste gespeelde wedstrijd van de ploeg geven een schorsing
voor haar volgende (geplande) wedstrijd.
"""

GEEL_DREMPEL = 3

_PLAYED = "w.status = 'gespeeld' AND w.goals_thuis IS NOT NULL"

_SQL = f"""
    WITH club AS (
        SELECT team_id, any_value(club_id) AS club_id FROM rbfa_teams GROUP BY team_id
    ), kaarten AS (
        SELECT e.reeks_id, e.team_id, coalesce(c.club_id, e.team_id) AS club_id,
               lower(trim(e.speler)) AS persoon,
               max(e.speler_key) FILTER (WHERE e.speler_key IN (SELECT speler_key FROM rbfa_spelers)) AS speler_key,
               any_value(e.speler) AS speler, e.match_id,
               any_value(w.aftrap) AS aftrap,
               count(*) FILTER (WHERE e.type = 'yellow')::INTEGER AS geel,
               bool_or(e.type = 'yellowred') AS tweede_geel,
               bool_or(e.type = 'red') AS rood
        FROM rbfa_events e JOIN rbfa_wedstrijden w USING (match_id)
        LEFT JOIN club c ON c.team_id = e.team_id
        WHERE e.type IN ('yellow', 'yellowred', 'red') AND {_PLAYED}
          AND coalesce(trim(e.speler), '') <> ''
        GROUP BY ALL
    ), opgeteld AS (
        SELECT *, CASE WHEN tweede_geel OR rood THEN 0 ELSE geel END AS telt,
               sum(CASE WHEN tweede_geel OR rood THEN 0 ELSE geel END) OVER (
                   PARTITION BY club_id, persoon ORDER BY aftrap, match_id ROWS UNBOUNDED PRECEDING
               )::INTEGER AS totaal
        FROM kaarten
    ), ploegwed AS (
        SELECT match_id, aftrap, status, goals_thuis, thuis_team_id AS team_id, uit_team_id AS tegen_id,
               uitploeg AS tegen, true AS thuis
        FROM rbfa_wedstrijden
        UNION ALL
        SELECT match_id, aftrap, status, goals_thuis, uit_team_id, thuis_team_id, thuisploeg, false
        FROM rbfa_wedstrijden
    ), laatste AS (
        SELECT team_id, arg_max(match_id, aftrap) AS match_id, max(aftrap) AS aftrap
        FROM ploegwed WHERE status = 'gespeeld' AND goals_thuis IS NOT NULL GROUP BY team_id
    ), volgende AS (
        SELECT p.team_id, arg_min(p.match_id, p.aftrap) AS match_id, min(p.aftrap) AS aftrap,
               arg_min(p.tegen_id, p.aftrap) AS tegen_id, arg_min(p.tegen, p.aftrap) AS tegen,
               arg_min(p.thuis, p.aftrap) AS thuis
        FROM ploegwed p JOIN laatste l USING (team_id)
        WHERE p.status = 'gepland' AND p.aftrap > l.aftrap
        GROUP BY p.team_id
    ), stand AS (
        -- laatste stand per persoon/club; hoort bij de ploeg van zijn laatste kaart
        SELECT club_id, persoon, arg_max(team_id, (aftrap, match_id)) AS team_id,
               arg_max(totaal, (aftrap, match_id)) AS totaal,
               arg_max(speler, (aftrap, match_id)) AS speler,
               max(speler_key) AS speler_key
        FROM opgeteld GROUP BY ALL
    )
"""


def _scope(alias: str, reeks_id: str | None, team_ids: list[int] | None) -> tuple[str, list]:
    if reeks_id:
        return f"{alias}.reeks_id = ?", [reeks_id]
    if team_ids:
        return f"{alias}.team_id IN (SELECT unnest(?::BIGINT[]))", [team_ids]
    return "true", []


def schorsingen(con, reeks_id: str | None = None, team_ids: list[int] | None = None) -> dict:
    """{'geschorst': [...], 'op_de_rand': [...]} voor een reeks of een paar ploegen."""
    where, params = _scope("o", reeks_id, team_ids)
    geschorst = con.execute(
        f"""
        {_SQL}
        SELECT o.reeks_id, o.team_id, t.naam AS ploeg, t.logo_url, o.speler_key, o.speler,
               CASE WHEN o.rood THEN 'rood' WHEN o.tweede_geel THEN 'tweede geel' ELSE 'geel' END AS reden,
               o.totaal AS gele_kaarten, o.match_id AS kaart_match_id, o.aftrap AS kaart_aftrap,
               v.match_id AS volgende_match_id, v.aftrap AS volgende_aftrap, v.tegen_id, v.tegen, v.thuis
        FROM opgeteld o
        JOIN laatste l ON l.team_id = o.team_id AND l.match_id = o.match_id
        LEFT JOIN volgende v ON v.team_id = o.team_id
        LEFT JOIN rbfa_teams t ON t.team_id = o.team_id AND t.reeks_id = o.reeks_id
        WHERE {where}
          AND (o.rood OR o.tweede_geel OR (o.telt > 0 AND o.totaal // {GEEL_DREMPEL} > (o.totaal - o.telt) // {GEEL_DREMPEL}))
        ORDER BY t.naam, o.speler
        """,
        params,
    ).df()
    where2, params2 = _scope("t", reeks_id, team_ids)
    rand = con.execute(
        f"""
        {_SQL}
        SELECT t.reeks_id, s.team_id, t.naam AS ploeg, t.logo_url, s.speler_key, s.speler,
               s.totaal AS gele_kaarten,
               v.match_id AS volgende_match_id, v.aftrap AS volgende_aftrap, v.tegen
        FROM stand s
        JOIN rbfa_teams t ON t.team_id = s.team_id
        LEFT JOIN volgende v ON v.team_id = s.team_id
        WHERE {where2} AND s.totaal % {GEEL_DREMPEL} = {GEEL_DREMPEL - 1}
          AND (s.club_id, s.persoon) NOT IN (
              SELECT (o.club_id, o.persoon) FROM opgeteld o
              JOIN laatste l ON l.team_id = o.team_id AND l.match_id = o.match_id
              WHERE o.rood OR o.tweede_geel)
        ORDER BY t.naam, s.speler
        """,
        params2,
    ).df()
    return {"drempel": GEEL_DREMPEL, "geschorst": geschorst, "op_de_rand": rand}
