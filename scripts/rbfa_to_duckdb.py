"""
RBFA-export (zip met CSV's) -> data/rbfa.duckdb voor de site.

Elke zip in data/rbfa/ (of de zips die je meegeeft) bevat:
    reeksen.csv, klassementen.csv, wedstrijden.csv, match_details.csv,
    events.csv, opstellingen.csv, spelers.csv

Zips worden op naam gesorteerd ingelezen (de datum zit in de naam, bv.
rbfa_alle_reeksen_2026-12-07.zip): een latere zip vervangt alle rijen van
de reeksen die erin zitten, andere reeksen blijven staan. Zo komen lagere
klassen er later gewoon bij met een nieuwe zip.

Een update-zip (zonder reeksen.csv, bv. rbfa_nieuw_2026-12-14.zip) bevat enkel
de recent gespeelde wedstrijden (wedstrijden, match_details, events,
opstellingen) en de volledige klassementen: die wedstrijden worden per
match_id vervangen of toegevoegd, de klassementen per reeks. Zips worden op
de datum in hun naam gesorteerd, bij dezelfde datum eerst de volledige.
De seizoenscijfers per speler worden uit de opstellingen berekend (dat geeft
exact dezelfde cijfers als spelers.csv).

Een trainerzip (met t1_wedstrijdbladen.csv, bv. rbfa_trainers_2026-12-16.zip)
vult de staf per ploeg en de T1 per wedstrijd aan, zie rbfa_trainers.py.

De databank wordt naast de echte opgebouwd en pas op het einde in één keer
vervangen, zodat de API nooit een half gevulde versie ziet.

    python scripts/rbfa_to_duckdb.py              # alle zips in data/rbfa/
    python scripts/rbfa_to_duckdb.py pad/naar.zip # (ook) deze zip
"""
from __future__ import annotations

import os
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parent.parent
ZIP_DIR = ROOT / "data" / "rbfa"
DB_PATH = ROOT / "data" / "rbfa.duckdb"

TABLES = {
    # csv-naam: tabelnaam
    "reeksen": "rbfa_reeksen",
    "klassementen": "rbfa_klassement",
    "wedstrijden": "rbfa_wedstrijden",
    "match_details": "rbfa_match_details",
    "events": "rbfa_events",
    "opstellingen": "rbfa_opstellingen",
    "spelers": "rbfa_spelers",
}


def _read(con, path: Path, name: str):
    # Alles als tekst inlezen en zelf casten: dan breekt een lege kolom in
    # een kleine reeks het type niet.
    return con.sql(
        f"SELECT * FROM read_csv('{path.as_posix()}', header=true, all_varchar=true, encoding='utf-8')"
    ).df().assign(_bron=name)


CLUB_TABLES = {
    # rbfa_clubs.zip: clubinfo + logo per club en per ploeg (sleutel)
    "clubs": ("rbfa_clubs", "club_id"),
    "ploegen": ("rbfa_ploegen", "team_id"),
}


def _upsert(con, table: str, df, key: str, ids: list) -> None:
    con.register("_new", df)
    exists = con.execute(
        "SELECT count(*) FROM information_schema.tables WHERE table_name = ?", [f"raw_{table}"]
    ).fetchone()[0]
    if exists:
        # nieuwe kolommen (bv. logo's in een latere export) toevoegen
        have = {r[0] for r in con.execute(
            "SELECT column_name FROM information_schema.columns WHERE table_name = ?", [f"raw_{table}"]
        ).fetchall()}
        for col in df.columns:
            if col not in have:
                con.execute(f'ALTER TABLE raw_{table} ADD COLUMN "{col}" VARCHAR')
        con.execute(f"DELETE FROM raw_{table} WHERE {key} IN (SELECT unnest(?::VARCHAR[]))", [ids])
        con.execute(f"INSERT INTO raw_{table} BY NAME SELECT * FROM _new")
    else:
        con.execute(f"CREATE TABLE raw_{table} AS SELECT * FROM _new")
    con.unregister("_new")


def _extract(zpath: Path, tmp: str) -> set[str]:
    """CSV's uit de zip naar tmp, als UTF-8 (de clubexport heeft soms
    Windows-1252-tekens tussen)."""
    found = set()
    with zipfile.ZipFile(zpath) as z:
        for member in z.namelist():
            base = Path(member).name
            if not base.lower().endswith(".csv"):
                continue
            raw = z.read(member)
            try:
                text = raw.decode("utf-8-sig")
            except UnicodeDecodeError:
                text = raw.decode("cp1252")
            (Path(tmp) / base).write_text(text, encoding="utf-8")
            found.add(Path(base).stem)
    return found


def load_zip(con, zpath: Path) -> str:
    """Laadt 1 zip en vervangt de reeksen (of clubs/ploegen) die erin zitten."""
    with tempfile.TemporaryDirectory() as tmp:
        found = _extract(zpath, tmp)
        if "reeksen" not in found and "t1_wedstrijdbladen" in found:
            from rbfa_trainers import TRAINER_TABLES  # trainerexport (T1/T2/... per ploeg)

            parts = []
            for n, (table, key) in TRAINER_TABLES.items():
                if n in found:
                    df = _read(con, Path(tmp) / f"{n}.csv", zpath.name)
                    _upsert(con, table, df, key, list(df[key]))
                    parts.append(f"{len(df)} {n}")
            return ", ".join(parts)
        if "reeksen" not in found and ("clubs" in found or "ploegen" in found):
            parts = []
            for n, (table, key) in CLUB_TABLES.items():
                if n in found:
                    df = _read(con, Path(tmp) / f"{n}.csv", zpath.name)
                    _upsert(con, table, df, key, list(df[key]))
                    parts.append(f"{len(df)} {n}")
            return ", ".join(parts)
        if "reeksen" not in found:
            frames = {n: _read(con, Path(tmp) / f"{n}.csv", zpath.name) for n in UPDATE_TABLES if n in found}
            return load_update(con, zpath, frames)
        missing = [n for n in TABLES if n not in found]
        if missing:
            raise SystemExit(f"{zpath.name}: ontbrekende bestanden {missing}")
        frames = {n: _read(con, Path(tmp) / f"{n}.csv", zpath.name) for n in TABLES}
        # Een volledige reekszip kan ook ploegen.csv (met logo's) bevatten.
        ploegen = _read(con, Path(tmp) / "ploegen.csv", zpath.name) if "ploegen" in found else None

    reeksen = frames["reeksen"]
    # De bestanden zonder reeks_id koppelen via de reeksnaam.
    name_to_id = dict(zip(reeksen["reeks"], reeksen["reeks_id"]))
    for n in ("match_details", "events", "opstellingen", "spelers"):
        df = frames[n]
        if "reeks_id" not in df.columns:
            df["reeks_id"] = df["reeks"].map(name_to_id)
        unknown = df[df["reeks_id"].isna()]["reeks"].unique()
        if len(unknown):
            raise SystemExit(f"{zpath.name}/{n}.csv: onbekende reeks {list(unknown)}")

    ids = list(reeksen["reeks_id"])
    for n, table in TABLES.items():
        _upsert(con, table, frames[n], "reeks_id", ids)
    if ploegen is not None:
        if "reeks_id" not in ploegen.columns:
            ploegen["reeks_id"] = ploegen["reeks"].map(name_to_id)
        _upsert(con, "rbfa_ploegen", ploegen, "team_id", list(ploegen["team_id"]))
        return f"{len(ids)} reeks(en), {len(ploegen)} ploegen"
    return f"{len(ids)} reeks(en)"


UPDATE_TABLES = ("wedstrijden", "match_details", "events", "opstellingen", "klassementen")


def load_update(con, zpath: Path, frames: dict) -> str:
    """Update-zip: recente wedstrijden per match_id, klassementen per reeks."""
    if "wedstrijden" not in frames:
        raise SystemExit(f"{zpath.name}: geen reeksen.csv en geen wedstrijden.csv")
    if not con.execute("SELECT count(*) FROM information_schema.tables WHERE table_name = 'raw_rbfa_reeksen'").fetchone()[0]:
        raise SystemExit(f"{zpath.name}: update-zip zonder eerdere volledige export")
    name_to_id = dict(con.execute("SELECT reeks, reeks_id FROM raw_rbfa_reeksen").fetchall())
    match_to_id = dict(zip(frames["wedstrijden"]["match_id"], frames["wedstrijden"]["reeks_id"]))
    for n, df in frames.items():
        if "reeks_id" not in df.columns:
            df["reeks_id"] = df["match_id"].map(match_to_id) if "match_id" in df.columns else None
            df["reeks_id"] = df["reeks_id"].fillna(df["reeks"].map(name_to_id))
        unknown = df[df["reeks_id"].isna()]["reeks"].unique()
        if len(unknown):
            raise SystemExit(f"{zpath.name}/{n}.csv: onbekende reeks {list(unknown)}")
    match_ids = list(frames["wedstrijden"]["match_id"].astype(str))
    for n in ("wedstrijden", "match_details", "events", "opstellingen"):
        if n in frames:
            _upsert(con, TABLES[n], frames[n], "match_id", match_ids)
    parts = [f"{len(match_ids)} wedstrijden"]
    if "klassementen" in frames:
        reeks_ids = list(frames["klassementen"]["reeks_id"].unique())
        _upsert(con, TABLES["klassementen"], frames["klassementen"], "reeks_id", reeks_ids)
        parts.append(f"klassementen van {len(reeks_ids)} reeksen")
    return "update: " + ", ".join(parts)


def _zip_order(p: Path):
    """Op de datum in de naam; bij dezelfde datum eerst de volledige export."""
    import re

    m = re.search(r"\d{4}-\d{2}-\d{2}", p.name)
    return (m.group(0) if m else "", "nieuw" in p.name.lower(), p.name)


# Volgorde van de niveaus (1 = hoogste amateurklasse).
_LEVEL_RANK = """CASE any_value(niveau)
    WHEN '1e Afdeling' THEN 1 WHEN '2e Afdeling' THEN 2 WHEN '3e Afdeling' THEN 3
    WHEN '1e Provinciale' THEN 4 WHEN '2e Provinciale' THEN 5 WHEN '3e Provinciale' THEN 6
    WHEN '4e Provinciale' THEN 7 ELSE 9 END"""

_SMALL = {"de", "du", "des", "le", "la", "les", "en", "sur", "sous", "lez", "les", "et", "van", "den", "der", "het", "op"}


def pretty_name(name: str) -> str:
    """'R.U. TUBIZE BRAINE-LE-COMTE A' -> 'R.U. Tubize Braine-le-Comte A'.
    Afkortingen (met punten of max. 3 letters, bv. KFC, SV) blijven staan."""
    out = []
    for i, word in enumerate(name.split()):
        if "." in word or len(word) <= 3 and word.isalpha() and word not in ("DE", "LA", "LE", "DU", "EN"):
            out.append(word)
            continue
        parts = word.split("-")
        fixed = []
        for j, part in enumerate(parts):
            low = part.lower()
            fixed.append(low if (j > 0 or i > 0) and low in _SMALL else low[:1].upper() + low[1:])
        out.append("-".join(fixed))
    return " ".join(out)


def _exists(con, table: str) -> bool:
    return bool(con.execute(
        "SELECT count(*) FROM information_schema.tables WHERE table_name = ?", [table]
    ).fetchone()[0])


def _yes(col: str) -> str:
    return f"(lower(coalesce({col}, '')) IN ('ja', '1', 'true'))"


def _int(col: str) -> str:
    return f"TRY_CAST(NULLIF({col}, '') AS INTEGER)"


def _name(first: str, last: str) -> str:
    # "(n/a)" = onbekende voornaam bij de RBFA.
    return f"trim(concat_ws(' ', NULLIF(NULLIF({first}, '(n/a)'), ''), {last}))"


def _player_key(team: str, last: str, first: str) -> str:
    # Spelers hebben geen id in de export: ploeg + naam is de sleutel.
    return f"substr(md5(concat_ws('|', {team}, lower(trim({last})), lower(trim(coalesce({first}, ''))))), 1, 12)"


def build_tables(con) -> None:
    has_clubs = _exists(con, "raw_rbfa_clubs")
    has_ploegen = _exists(con, "raw_rbfa_ploegen")
    # Reeksen: die met wedstrijdgegevens + die enkel uit de clubexport
    # (ploegen.csv) gekend zijn - die laatste nog zonder wedstrijden.
    extra_reeksen = ""
    if has_ploegen:
        extra_reeksen = """
        UNION ALL
        SELECT DISTINCT reeks_id, reeks, niveau, NULL::INTEGER, regio, _bron, false
        FROM raw_rbfa_ploegen p
        WHERE NULLIF(reeks_id, '') IS NOT NULL
          AND reeks_id NOT IN (SELECT reeks_id FROM raw_rbfa_reeksen)
        """
    con.execute(f"""
        CREATE TABLE rbfa_reeksen AS
        WITH r AS (
            SELECT reeks_id, reeks, niveau, {_int('rang')} AS rang, regio, _bron AS bron, true AS heeft_wedstrijden
            FROM raw_rbfa_reeksen
            {extra_reeksen}
        )
        SELECT reeks_id, any_value(reeks) AS reeks, any_value(niveau) AS niveau,
               coalesce(any_value(rang), {_LEVEL_RANK}) AS rang,
               any_value(regio) AS regio, any_value(bron) AS bron, bool_or(heeft_wedstrijden) AS heeft_wedstrijden
        FROM r GROUP BY reeks_id
    """)
    # Ploegnamen uit de wedstrijden (gewone schrijfwijze); het klassement en
    # de clubexport staan in hoofdletters (die maken we hieronder leesbaar).
    logo = "NULL::VARCHAR"
    if has_ploegen or has_clubs:
        logo = "coalesce(" + ", ".join(
            (["(SELECT NULLIF(p.logo_url, '') FROM raw_rbfa_ploegen p WHERE p.team_id = k.team_id LIMIT 1)"] if has_ploegen else [])
            + (["(SELECT NULLIF(c.logo_url, '') FROM raw_rbfa_clubs c WHERE c.club_id = k.club_id LIMIT 1)"] if has_clubs else [])
        ) + ")"
    extra_teams = ""
    if has_ploegen:
        extra_teams = """
            UNION ALL
            SELECT reeks_id, team_id, club_id, ploeg FROM raw_rbfa_ploegen
            WHERE NULLIF(reeks_id, '') IS NOT NULL
              AND (reeks_id, team_id) NOT IN (SELECT (reeks_id, team_id) FROM raw_rbfa_klassement)
        """
    con.execute(f"""
        CREATE TABLE rbfa_teams AS
        WITH names AS (
            SELECT reeks_id, TRY_CAST(thuis_team_id AS BIGINT) AS team_id, thuisploeg AS naam FROM raw_rbfa_wedstrijden
            UNION ALL
            SELECT reeks_id, TRY_CAST(uit_team_id AS BIGINT), uitploeg FROM raw_rbfa_wedstrijden
        ), best AS (
            SELECT reeks_id, team_id, naam, count(*) AS n FROM names WHERE team_id IS NOT NULL GROUP BY ALL
        ), k AS (
            SELECT reeks_id, team_id, club_id, ploeg FROM raw_rbfa_klassement
            {extra_teams}
        )
        SELECT k.reeks_id, TRY_CAST(k.team_id AS BIGINT) AS team_id, TRY_CAST(k.club_id AS BIGINT) AS club_id,
               {logo} AS logo_url,
               coalesce(
                   (SELECT naam FROM best b WHERE b.team_id = TRY_CAST(k.team_id AS BIGINT) AND b.reeks_id = k.reeks_id
                    ORDER BY n DESC, naam LIMIT 1),
                   k.ploeg
               ) AS naam
        FROM k
    """)
    # Namen in hoofdletters ("K.F.C. HOUTVENNE A") leesbaar maken.
    shouting = con.execute("SELECT DISTINCT naam FROM rbfa_teams WHERE naam = upper(naam) AND naam <> lower(naam)").fetchall()
    for (old,) in shouting:
        con.execute("UPDATE rbfa_teams SET naam = ? WHERE naam = ?", [pretty_name(old), old])
    con.execute(f"""
        CREATE TABLE rbfa_klassement AS
        SELECT reeks_id, {_int('positie')} AS positie, TRY_CAST(team_id AS BIGINT) AS team_id,
               {_int('punten')} AS punten, {_int('gespeeld')} AS gespeeld, {_int('gewonnen')} AS gewonnen,
               {_int('gelijk')} AS gelijk, {_int('verloren')} AS verloren, {_int('voor')} AS voor,
               {_int('tegen')} AS tegen, {_int('saldo')} AS saldo
        FROM raw_rbfa_klassement
    """)
    con.execute(f"""
        CREATE TABLE rbfa_wedstrijden AS
        SELECT w.reeks_id, TRY_CAST(w.match_id AS BIGINT) AS match_id, TRY_CAST(w.aftrap AS TIMESTAMP) AS aftrap,
               w.status, TRY_CAST(w.thuis_team_id AS BIGINT) AS thuis_team_id, w.thuisploeg,
               TRY_CAST(w.uit_team_id AS BIGINT) AS uit_team_id, w.uitploeg,
               {_int('w.goals_thuis')} AS goals_thuis, {_int('w.goals_uit')} AS goals_uit,
               NULLIF(w.scheidsrechter, '') AS scheidsrechter,
               NULLIF(d.assistent_1, '') AS assistent_1, NULLIF(d.assistent_2, '') AS assistent_2,
               NULLIF(d.terrein, '') AS terrein, NULLIF(d.gemeente, '') AS gemeente,
               {_yes('d.kunstgras')} AS kunstgras,
               {_yes('d.opstelling_beschikbaar')} AS opstelling_beschikbaar
        FROM raw_rbfa_wedstrijden w
        LEFT JOIN raw_rbfa_match_details d ON d.match_id = w.match_id AND d.reeks_id = w.reeks_id
    """)
    con.execute(f"""
        CREATE TABLE rbfa_events AS
        SELECT reeks_id, TRY_CAST(match_id AS BIGINT) AS match_id, {_int('minuut')} AS minuut,
               TRY_CAST(team_id AS BIGINT) AS team_id, type,
               {_name('voornaam', 'achternaam')} AS speler,
               {_player_key('team_id', 'achternaam', 'voornaam')} AS speler_key
        FROM raw_rbfa_events
    """)
    con.execute(f"""
        CREATE TABLE rbfa_opstellingen AS
        SELECT reeks_id, TRY_CAST(match_id AS BIGINT) AS match_id, TRY_CAST(team_id AS BIGINT) AS team_id,
               thuis_uit = 'thuis' AS thuis, {_int('rugnummer')} AS rugnummer,
               {_name('voornaam', 'achternaam')} AS speler,
               {_player_key('team_id', 'achternaam', 'voornaam')} AS speler_key,
               {_yes('basis')} AS basis, {_yes('keeper')} AS keeper, {_yes('kapitein')} AS kapitein,
               {_int('in_minuut')} AS in_minuut, {_int('uit_minuut')} AS uit_minuut, {_int('minuten')} AS minuten,
               {_int('goals')} AS goals, {_int('penalties')} AS penalties, {_int('eigen_goals')} AS eigen_goals,
               {_int('geel')} AS geel, {_int('rood')} AS rood
        FROM raw_rbfa_opstellingen
    """)
    # De export rekent invalminuten als 90 - invalminuut (zonder blessuretijd): wie in de 90e minuut
    # of later invalt krijgt 0 minuten en telt dan niet als gespeeld. Zo'n invaller krijgt 1 minuut.
    con.execute("""
        UPDATE rbfa_opstellingen SET minuten = 1
        WHERE NOT basis AND in_minuut IS NOT NULL AND coalesce(minuten, 0) = 0
    """)
    # Seizoenscijfers per speler uit de opstellingen (gelijk aan spelers.csv, en blijft
    # kloppen met update-zips die enkel nieuwe wedstrijden bevatten).
    con.execute("""
        CREATE TABLE rbfa_spelers AS
        SELECT reeks_id, team_id, any_value(speler) AS speler, speler_key,
               count(*)::INTEGER AS op_wedstrijdblad,
               (count(*) FILTER (WHERE basis) + count(*) FILTER (WHERE NOT basis AND in_minuut IS NOT NULL))::INTEGER AS gespeeld,
               count(*) FILTER (WHERE basis)::INTEGER AS basis,
               count(*) FILTER (WHERE NOT basis AND in_minuut IS NOT NULL)::INTEGER AS ingevallen,
               sum(coalesce(minuten, 0))::INTEGER AS minuten,
               sum(coalesce(goals, 0) + coalesce(penalties, 0))::INTEGER AS doelpunten,
               sum(coalesce(penalties, 0))::INTEGER AS penalties,
               sum(coalesce(eigen_goals, 0))::INTEGER AS eigen_goals,
               sum(coalesce(geel, 0))::INTEGER AS geel, sum(coalesce(rood, 0))::INTEGER AS rood,
               count(*) FILTER (WHERE keeper)::INTEGER AS keeper,
               count(*) FILTER (WHERE kapitein)::INTEGER AS kapitein
        FROM rbfa_opstellingen
        GROUP BY reeks_id, team_id, speler_key
    """)
    clubcols = "club_id, club, stamnummer, reeks_eerste_ploeg, niveau, regio, niveaus_club, disciplines, jeugdlabel, jeugdlabel_sterren, straat, postcode, gemeente, terrein, terrein_adres, terrein_postcode, terrein_gemeente, website, taal, kleuren_thuis, kleuren_uit, aantal_ploegen, jeugdploegen, vrouwenploegen, g_voetbal_ploegen, logo_url"
    if has_clubs:
        cols = [c.strip() for c in clubcols.split(",")]
        have = {r[0] for r in con.execute("SELECT column_name FROM information_schema.columns WHERE table_name = 'raw_rbfa_clubs'").fetchall()}
        sel = ", ".join(
            (f"TRY_CAST(club_id AS BIGINT) AS club_id" if c == "club_id"
             else f"TRY_CAST(NULLIF({c}, '') AS INTEGER) AS {c}" if c in ("aantal_ploegen", "jeugdploegen", "vrouwenploegen", "g_voetbal_ploegen", "jeugdlabel_sterren")
             else f"NULLIF(NULLIF({c}, ''), 'niet vermeld') AS {c}") if c in have else f"NULL AS {c}"
            for c in cols
        )
        con.execute(f"CREATE TABLE rbfa_clubs AS SELECT {sel} FROM raw_rbfa_clubs")
    else:
        con.execute(f"CREATE TABLE rbfa_clubs AS SELECT * FROM (SELECT NULL::BIGINT AS club_id) WHERE false")
    con.execute("""
        CREATE TABLE rbfa_meta AS
        SELECT localtimestamp AS geladen_op, (SELECT max(aftrap) FROM rbfa_wedstrijden WHERE status = 'gespeeld') AS laatste_wedstrijd
    """)


def main(argv: list[str]) -> None:
    zips = sorted(ZIP_DIR.glob("*.zip")) if ZIP_DIR.exists() else []
    for a in argv:
        p = Path(a).resolve()
        if p not in zips:
            zips.append(p)
    zips.sort(key=_zip_order)
    if not zips:
        raise SystemExit(f"Geen zips gevonden in {ZIP_DIR}")

    tmp_db = DB_PATH.with_suffix(".tmp.duckdb")
    tmp_db.unlink(missing_ok=True)
    con = duckdb.connect(str(tmp_db))
    try:
        for z in zips:
            print(f"{z.name}: {load_zip(con, z)}")
        build_tables(con)
        from rbfa_trainers import build as build_trainers  # T1 per wedstrijd

        build_trainers(con)
        from rbfa_tm_link import link  # geboortedata e.d. uit Transfermarkt (data/raw/tm_be_amateur)
        link(con)
        for t in ("rbfa_reeksen", "rbfa_teams", "rbfa_wedstrijden", "rbfa_opstellingen", "rbfa_spelers", "rbfa_staf", "rbfa_t1_wedstrijden"):
            print(f"  {t}: {con.execute(f'SELECT count(*) FROM {t}').fetchone()[0]}")
    finally:
        con.close()
    os.replace(tmp_db, DB_PATH)
    print(f"-> {DB_PATH}")


if __name__ == "__main__":
    main(sys.argv[1:])
