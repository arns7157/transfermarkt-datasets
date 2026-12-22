"""Trainers (T1/T2/...) van de amateurploegen uit de RBFA-trainerexport.

De zip (bv. rbfa_trainers_2026-12-16.zip) bevat:
    trainers.csv            1 rij per ploeg: T1, T2, T3, keeperstrainer, TVJO, huidige T1
    staf.csv                1 rij per stafpersoon per ploeg
    t1_wedstrijdbladen.csv  per ploeg en T1 (volgens de wedstrijdbladen): aantal
                            wedstrijden, eerste en laatste datum, kaarten

Er staat geen T1 per wedstrijd in, dus die wordt afgeleid: elke gespeelde
wedstrijd van een ploeg gaat naar een T1 wiens periode (eerste-laatste) de
datum bevat. De eerste en laatste wedstrijd van elke T1 liggen vast; de rest
wordt zo verdeeld dat elke T1 precies zijn aantal wedstrijden krijgt
(bipartiete toewijzing). Enkel bij overlappende periodes (bv. een interim
midden in het seizoen) kan een wedstrijd daarbinnen bij de verkeerde T1 staan;
punten per wedstrijd blijven dan nagenoeg juist. Wedstrijden na de export
gaan naar de huidige T1; eerdere wedstrijden zonder T1 op het blad
krijgen geen T1.
"""
from __future__ import annotations

import hashlib

import pandas as pd

TRAINER_TABLES = {
    # csv-naam: (raw-tabel, sleutel)
    "trainers": ("rbfa_trainer_ploegen", "team_id"),
    "staf": ("rbfa_staf", "team_id"),
    "t1_wedstrijdbladen": ("rbfa_t1_bladen", "team_id"),
}


def trainer_key(name: str | None) -> str | None:
    if name is None:
        return None
    return hashlib.md5(" ".join(str(name).lower().split()).encode("utf-8")).hexdigest()[:12]


def _exists(con, table: str) -> bool:
    return bool(con.execute(
        "SELECT count(*) FROM information_schema.tables WHERE table_name = ?", [table]
    ).fetchall()[0][0])


def _assign(matches: list[tuple[int, pd.Timestamp]], t1s: list[dict]) -> dict[int, tuple[str, str]]:
    """matches: [(match_id, datum)] chronologisch; t1s: [{t1, n, eerste, laatste}].
    Geeft {match_id: (t1, bron)}."""
    out: dict[int, tuple[str, str]] = {}
    left = {i: t["n"] for i, t in enumerate(t1s)}
    by_date: dict = {}
    for mid, d in matches:
        by_date.setdefault(d, []).append(mid)
    # 1. eerste/laatste wedstrijd van elke T1 vastleggen (enkel als de datum eenduidig is)
    claims: dict[int, list[int]] = {}
    for i, t in enumerate(t1s):
        for d in {t["eerste"], t["laatste"]}:
            ms = by_date.get(d, [])
            if len(ms) == 1:
                claims.setdefault(ms[0], []).append(i)
    for mid, who in claims.items():
        if len(set(who)) == 1 and left[who[0]] > 0:
            out[mid] = (t1s[who[0]]["t1"], "wedstrijdblad")
            left[who[0]] -= 1
    # 2. de rest: bipartiete toewijzing met capaciteit (Kuhn), kortste periode eerst
    slots = [i for i, n in left.items() for _ in range(n)]
    owner: dict[int, int] = {}  # slot -> match_id

    def cands(d):
        cs = [s for s, i in enumerate(slots) if t1s[i]["eerste"] <= d <= t1s[i]["laatste"]]
        return sorted(cs, key=lambda s: (t1s[slots[s]]["laatste"] - t1s[slots[s]]["eerste"]))

    open_matches = [(mid, d) for mid, d in matches if mid not in out]
    cand = {mid: cands(d) for mid, d in open_matches}

    def try_match(mid, seen):
        for s in cand[mid]:
            if s in seen:
                continue
            seen.add(s)
            if s not in owner or try_match(owner[s], seen):
                owner[s] = mid
                return True
        return False

    for mid, _ in open_matches:
        try_match(mid, set())
    for s, mid in owner.items():
        out[mid] = (t1s[slots[s]]["t1"], "verdeeld")
    return out


def build(con) -> None:
    """Bouwt rbfa_trainer_ploegen, rbfa_staf, rbfa_t1_bladen en rbfa_t1_wedstrijden
    (uit de raw_-tabellen); zonder trainerexport lege tabellen."""
    if not _exists(con, "raw_rbfa_t1_bladen"):
        con.execute("CREATE TABLE rbfa_t1_wedstrijden (match_id BIGINT, team_id BIGINT, t1 VARCHAR, trainer_key VARCHAR, bron VARCHAR)")
        con.execute("CREATE TABLE rbfa_staf (team_id BIGINT, club_id BIGINT, naam VARCHAR, trainer_key VARCHAR, hoofdfunctie VARCHAR, alle_functies VARCHAR)")
        con.execute("CREATE TABLE rbfa_trainer_ploegen (team_id BIGINT, t1_huidig VARCHAR, t1_huidig_key VARCHAR)")
        return
    con.create_function("trainer_key", trainer_key, ["VARCHAR"], "VARCHAR", null_handling="special")
    con.execute("""
        CREATE TABLE rbfa_trainer_ploegen AS
        SELECT TRY_CAST(team_id AS BIGINT) AS team_id, TRY_CAST(club_id AS BIGINT) AS club_id,
               NULLIF(t1, '') AS t1, NULLIF(t2, '') AS t2, NULLIF(t3, '') AS t3,
               NULLIF(keeperstrainer, '') AS keeperstrainer, NULLIF(tvjo, '') AS tvjo,
               NULLIF(t1_huidig, '') AS t1_huidig, trainer_key(NULLIF(t1_huidig, '')) AS t1_huidig_key,
               NULLIF(t1_bron, '') AS t1_bron,
               TRY_CAST(t1_wissels_dit_seizoen AS INTEGER) AS t1_wissels
        FROM raw_rbfa_trainer_ploegen
    """)
    con.execute("""
        CREATE TABLE rbfa_staf AS
        SELECT TRY_CAST(team_id AS BIGINT) AS team_id, TRY_CAST(club_id AS BIGINT) AS club_id,
               trim(coalesce(voornaam, '') || ' ' || coalesce(achternaam, '')) AS naam,
               trainer_key(trim(coalesce(voornaam, '') || ' ' || coalesce(achternaam, ''))) AS trainer_key,
               voornaam, achternaam, hoofdfunctie, alle_functies, opgehaald
        FROM raw_rbfa_staf
    """)
    con.execute("""
        CREATE TABLE rbfa_t1_bladen AS
        SELECT TRY_CAST(team_id AS BIGINT) AS team_id, t1, trainer_key(t1) AS trainer_key,
               TRY_CAST(wedstrijden AS INTEGER) AS wedstrijden,
               TRY_CAST(eerste AS DATE) AS eerste, TRY_CAST(laatste AS DATE) AS laatste,
               TRY_CAST(geel AS INTEGER) AS geel, TRY_CAST(rood AS INTEGER) AS rood
        FROM raw_rbfa_t1_bladen WHERE coalesce(t1, '') <> ''
    """)
    pw = con.execute("""
        SELECT match_id, aftrap::DATE AS d, thuis_team_id AS team_id FROM rbfa_wedstrijden
        WHERE status = 'gespeeld' AND goals_thuis IS NOT NULL
        UNION ALL
        SELECT match_id, aftrap::DATE, uit_team_id FROM rbfa_wedstrijden
        WHERE status = 'gespeeld' AND goals_thuis IS NOT NULL
        ORDER BY team_id, d, match_id
    """).df()
    bl = con.execute("SELECT * FROM rbfa_t1_bladen").df()
    huidig = dict(con.execute(
        "SELECT team_id, t1_huidig FROM rbfa_trainer_ploegen WHERE t1_huidig IS NOT NULL AND t1_bron = 'wedstrijdblad'"
    ).fetchall())
    # wedstrijden na de export (datum in staf.csv) gaan naar de huidige T1;
    # eerdere wedstrijden zonder T1 op het blad blijven zonder T1
    export = con.execute("SELECT max(TRY_CAST(opgehaald AS DATE)) FROM rbfa_staf").fetchall()[0][0]
    rows = []
    t1_by_team = {tid: g for tid, g in bl.groupby("team_id")}
    for tid, g in pw.groupby("team_id"):
        b = t1_by_team.get(tid)
        if b is None:
            continue
        t1s = [
            {"t1": r.t1, "n": int(r.wedstrijden), "eerste": r.eerste.date() if hasattr(r.eerste, "date") else r.eerste,
             "laatste": r.laatste.date() if hasattr(r.laatste, "date") else r.laatste}
            for r in b.itertuples()
        ]
        ms = [(int(r.match_id), r.d.date() if hasattr(r.d, "date") else r.d) for r in g.itertuples()]
        res = _assign([m for m in ms if export is None or m[1] <= export], t1s)
        for mid, d in ms:
            if mid in res:
                rows.append((mid, int(tid), res[mid][0], res[mid][1]))
            elif export is not None and d > export and tid in huidig:
                rows.append((mid, int(tid), huidig[tid], "na export"))
    df = pd.DataFrame(rows, columns=["match_id", "team_id", "t1", "bron"])
    df["trainer_key"] = [trainer_key(n) for n in df["t1"]]
    con.register("_t1w", df)
    con.execute("CREATE TABLE rbfa_t1_wedstrijden AS SELECT * FROM _t1w")
    con.unregister("_t1w")
