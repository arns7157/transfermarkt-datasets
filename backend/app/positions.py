"""
Posities op het veld voor 1 speler: de hoofdpositie volgens Transfermarkt
(sub_position) en waar hij volgens de FotMob-opstellingen écht in de basis
stond (positionId per wedstrijd, tabel lineup_positions).

Alle posities worden op dezelfde 15 plekken gelegd, met coördinaten voor een
veld waarop de ploeg naar boven aanvalt (x 0 = links, 100 = rechts;
y 0 = doel van de tegenstander, 100 = eigen doel).
"""

ROLES = {
    "GK": ("Doelman", 50, 91),
    "LB": ("Linksachter", 15, 72),
    "CB": ("Centrale verdediger", 50, 76),
    "RB": ("Rechtsachter", 85, 72),
    "LWB": ("Linker wingback", 10, 58),
    "DM": ("Verdedigende middenvelder", 50, 62),
    "RWB": ("Rechter wingback", 90, 58),
    "LM": ("Linkermiddenvelder", 15, 45),
    "CM": ("Centrale middenvelder", 50, 49),
    "RM": ("Rechtermiddenvelder", 85, 45),
    "AM": ("Aanvallende middenvelder", 50, 35),
    "LW": ("Linksbuiten", 17, 22),
    "SS": ("Schaduwspits", 50, 23),
    "RW": ("Rechtsbuiten", 83, 22),
    "ST": ("Spits", 50, 11),
}

# FotMob positionId: tientallen = linie (1 = keeper, 3-5 = verdediging/
# wingbacks, 6-7 = middenveld, 8-9 = aanvallend middenveld, 10-11 = voorhoede),
# eenheden = plek van rechts (2) naar links (8). Nagekeken met gekende
# spelers (Hakimi 32 = rechtsachter, Nuno Mendes 38 = linksachter, Saka 83 =
# rechtsbuiten) en de gemiddelde plek per id in alle opstellingen.
_FOTMOB_GROUPS = {
    "GK": [11],
    "RB": [32],
    "LB": [38],
    "CB": [33, 34, 35, 36, 37],
    "RWB": [41, 51, 62],
    "LWB": [49, 59, 68],
    "DM": [53, 54, 55, 56, 57, 64, 65, 66],
    "CM": [63, 67, 73, 74, 75, 76, 77],
    "RM": [71, 72],
    "LM": [78, 79],
    "AM": [84, 85, 86, 95],
    "RW": [82, 83, 92, 102, 103],
    "LW": [87, 88, 98, 107, 108],
    "ST": [104, 105, 106, 114, 115, 116],
}
FOTMOB_ROLE = {pid: role for role, ids in _FOTMOB_GROUPS.items() for pid in ids}

TM_ROLE = {
    "Goalkeeper": "GK",
    "Defender - Centre-Back": "CB",
    "Defender - Right-Back": "RB",
    "Defender - Left-Back": "LB",
    "Midfield - Defensive Midfield": "DM",
    "Midfield - Central Midfield": "CM",
    "Midfield - Attacking Midfield": "AM",
    "Midfield - Right Midfield": "RM",
    "Midfield - Left Midfield": "LM",
    "Attack - Right Winger": "RW",
    "Attack - Left Winger": "LW",
    "Attack - Centre-Forward": "ST",
    "Attack - Second Striker": "SS",
}


def _has_table(con, name: str) -> bool:
    return bool(con.execute(
        "SELECT count(*) FROM information_schema.tables WHERE table_name = ?", [name]
    ).fetchone()[0])


# Breedte van een linie met n spelers: x van de meest rechtse speler (links is gespiegeld).
_LINE_EDGE = {1: 50, 2: 68, 3: 78, 4: 87, 5: 91}


def formation_spots(formation: str, position_ids: list[int]) -> dict[int, tuple[float, float]]:
    """positionId -> (x, y) op het veld (zelfde assen als ROLES), {} als de
    opstelling niet bij de formatie past. De 11 ids lopen oplopend van keeper
    tot spits; binnen een linie geeft het laatste cijfer de plek van rechts
    naar links. Dat telt bij 5 verdedigers: daar hebben de wingbacks (51, 59)
    een hoger nummer dan de centrale verdedigers (33, 35, 37)."""
    try:
        lines = [int(n) for n in formation.split("-")]
    except ValueError:
        return {}
    ids = sorted(set(position_ids))
    if len(ids) != 11 or sum(lines) != 10 or any(n not in _LINE_EDGE for n in lines):
        return {}
    spots = {ids[0]: (50.0, 91.0)}
    start = 1
    for i, n in enumerate(lines):
        y = 73 - i * (59 / (len(lines) - 1)) if len(lines) > 1 else 45
        edge = _LINE_EDGE[n]
        for k, pid in enumerate(sorted(ids[start:start + n], key=lambda p: p % 10)):
            x = edge - k * (2 * (edge - 50) / (n - 1)) if n > 1 else 50
            spots[pid] = (round(x, 1), round(y, 1))
        start += n
    return spots


def _formations(con, fm_id: int, season_start) -> list[dict]:
    """Formaties waarin de speler startte, met per plek hoe vaak hij er stond."""
    rows = con.execute(
        """
        WITH mine AS (
            SELECT league_key, match_id, team_id, formation, position_id
            FROM lineup_positions WHERE player_id = ? AND formation IS NOT NULL
        ), teams AS (
            SELECT m.league_key, m.match_id, m.formation, m.position_id, list_sort(list(l.position_id)) AS ids
            FROM mine m
            JOIN lineup_positions l USING (league_key, match_id, team_id)
            GROUP BY ALL
        )
        SELECT t.formation, t.position_id, t.ids, count(*) AS starts,
               count(*) FILTER (WHERE g.date >= ?::DATE) AS season_starts
        FROM teams t LEFT JOIN matches g USING (league_key, match_id)
        GROUP BY ALL ORDER BY starts DESC
        """,
        [fm_id, season_start],
    ).fetchall()
    out: dict[str, dict] = {}
    for formation, position_id, ids, starts, season_starts in rows:
        f = out.setdefault(formation, {"formation": formation, "starts": 0, "season_starts": 0, "dots": {}})
        f["starts"] += starts
        f["season_starts"] += season_starts
        spots = formation_spots(formation, ids)
        if not f["dots"]:
            f["dots"] = {xy: {"x": xy[0], "y": xy[1], "starts": 0, "season_starts": 0} for xy in spots.values()}
        dot = f["dots"].get(spots.get(position_id))
        if dot:
            dot["starts"] += starts
            dot["season_starts"] += season_starts
    result = [{**f, "dots": list(f["dots"].values())} for f in out.values()]
    return sorted(result, key=lambda f: (-f["starts"], f["formation"]))


def player_positions(con, sub_position: str | None, fm_id: int | None, season_start) -> dict:
    main = TM_ROLE.get(sub_position or "")
    counts: dict[str, list[int]] = {}
    formations: list[dict] = []
    if fm_id is not None and _has_table(con, "lineup_positions"):
        rows = con.execute(
            """
            SELECT lp.position_id, count(*) AS starts,
                   count(*) FILTER (WHERE m.date >= ?::DATE) AS season_starts
            FROM lineup_positions lp
            LEFT JOIN matches m USING (league_key, match_id)
            WHERE lp.player_id = ?
            GROUP BY lp.position_id
            """,
            [season_start, fm_id],
        ).fetchall()
        for position_id, starts, season_starts in rows:
            role = FOTMOB_ROLE.get(int(position_id))
            if role is None:
                continue
            c = counts.setdefault(role, [0, 0])
            c[0] += starts
            c[1] += season_starts
        formations = _formations(con, fm_id, season_start)

    roles = [
        {
            "code": code,
            "label": label,
            "x": x,
            "y": y,
            "starts": counts.get(code, [0, 0])[0],
            "season_starts": counts.get(code, [0, 0])[1],
            "main": code == main,
        }
        for code, (label, x, y) in ROLES.items()
    ]
    return {
        "main": main,
        "main_label": ROLES[main][0] if main else None,
        "fotmob_linked": fm_id is not None,
        "total_starts": sum(c[0] for c in counts.values()),
        "season_starts": sum(c[1] for c in counts.values()),
        "formations": formations,
        "roles": roles,
    }
