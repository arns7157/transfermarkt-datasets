#!/usr/bin/env python3
"""
Wekelijkse FotMob-update van MyScout in 1 commando:

  1. ophalen   - scripts/fotmob_update_pages.py (openbare FotMob-pagina's; de
                 API geeft sinds dec. 2026 401). Gewijzigde mappen komen in
                 data/Fotmob/_bijgewerkt.txt.
  2. inlezen   - de live database (data/fotmob.duckdb) wordt gekopieerd naar
                 een werkmap; elke gewijzigde map gaat via
                 fotmob_to_duckdb.refresh_league in die kopie.
  3. aanvullen - fotmob_fallback, _fix_stale_current_clubs, fotmob_fill.apply,
                 fill_market_values en de vlaggen. De trage spelersinfo-stappen
                 (fill_player_info, fix_current_club_from_fotmob: ~40 min) enkel
                 met --full; anders worden die velden overgenomen uit de live db.
                 Daarna gaan nieuwe/gewijzigde JSON-bestanden (wedstrijddetails,
                 spelerspagina's, competities) gecomprimeerd in de raw_*-tabellen
                 (fotmob_raw_to_duckdb.py): de site heeft data/Fotmob niet nodig.
                 Daaruit worden de trainers per wedstrijd bijgewerkt
                 (fotmob_coaches.py -> coach_matches).
  4. omwisselen - reservekopie van de live database, daarna de kopie in de plaats
                 zetten (niet als de live database intussen gewijzigd is).

    python scripts/fotmob_weekly.py                 # alles
    python scripts/fotmob_weekly.py --skip-fetch    # enkel inlezen wat al opgehaald is
    python scripts/fotmob_weekly.py --only NIR_Premiership,Premier_League
    python scripts/fotmob_weekly.py --full          # ook de trage spelersinfo-stappen
    python scripts/fotmob_weekly.py --no-swap       # kopie klaarzetten, niet omwisselen
    python scripts/fotmob_weekly.py --raw-only      # enkel de JSON-bestanden (en trainers) in de database zetten

De backend hoeft niet te stoppen: hij leest de database telkens opnieuw. Lukt
het omwisselen niet (bestand in gebruik), dan blijft de kopie staan en kan je
later --swap-only draaien.
"""
import argparse
import os
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parent
sys.path.insert(0, str(SCRIPTS))
sys.path.insert(0, str(ROOT / "backend"))

LIVE = ROOT / "data" / "fotmob.duckdb"
FOTMOB_DIR = ROOT / "data" / "Fotmob"
DONE_FILE = FOTMOB_DIR / "_bijgewerkt.txt"
WORK_DIR = Path(tempfile.gettempdir()) / "myscout-fotmob"
COPY = WORK_DIR / "fotmob-nieuw.duckdb"
STAMP = WORK_DIR / "fotmob-nieuw.bron-mtime"
BACKUP = WORK_DIR / "fotmob-vorige.duckdb"

# Velden die fill_player_info aanvult; zonder --full nemen we ze over uit de live db.
PLAYER_INFO_FIELDS = {
    "date_of_birth": "nullif(trim(t.date_of_birth), '') IS NULL",
    "foot": "nullif(trim(t.foot), '') IS NULL",
    "height_in_cm": "t.height_in_cm IS NULL OR t.height_in_cm = 0",
    "country_of_citizenship": "nullif(trim(t.country_of_citizenship), '') IS NULL",
    "contract_expiration_date": "coalesce(nullif(trim(t.contract_expiration_date), ''), '-') = '-'",
    "market_value_in_eur": "t.market_value_in_eur IS NULL",
}


def log(msg: str) -> None:
    print(f"[{datetime.now():%H:%M:%S}] {msg}", flush=True)


def fetch(only: str | None, pause: float) -> None:
    cmd = [sys.executable, str(SCRIPTS / "fotmob_update_pages.py"), "--pause", str(pause)]
    if only:
        cmd += ["--only", only]
    log("1/4 ophalen bij FotMob: " + " ".join(cmd[1:]))
    rc = subprocess.call(cmd, cwd=ROOT)
    if rc != 0:
        raise SystemExit(f"ophalen mislukt (exitcode {rc})")


def changed_folders() -> list[str]:
    if not DONE_FILE.exists():
        return []
    return [f for f in DONE_FILE.read_text(encoding="utf-8").split() if f and (FOTMOB_DIR / f).is_dir()]


def copy_player_info_from_live(con) -> None:
    """Zonder fill_player_info: de FotMob-aanvullingen uit de live db terugzetten
    (fotmob_fallback maakt de FotMob-only spelers opnieuw aan en wist die)."""
    con.execute(f"ATTACH '{LIVE.as_posix()}' AS live (READ_ONLY)")
    try:
        cols = {r[0] for r in con.execute(
            "SELECT column_name FROM duckdb_columns() WHERE database_name = 'live' AND table_name = 'tm_players'"
        ).fetchall()}
        if "fotmob_fields" not in cols:
            log("   live db heeft geen fotmob_fields; niets over te nemen")
            return
        con.execute("ALTER TABLE tm_players ADD COLUMN IF NOT EXISTS fotmob_fields VARCHAR")
        counts = {}
        for field, empty in PLAYER_INFO_FIELDS.items():
            extra = ""
            if field == "market_value_in_eur":
                extra = ", market_value_source = o.market_value_source, market_value_date = o.market_value_date"
            counts[field] = con.execute(
                f"""
                UPDATE tm_players t SET {field} = o.{field}{extra},
                    fotmob_fields = concat_ws(',', nullif(t.fotmob_fields, ''), '{field}')
                FROM live.tm_players o
                WHERE o.player_id = t.player_id AND contains(coalesce(o.fotmob_fields, ''), '{field}')
                  AND o.{field} IS NOT NULL AND ({empty})
                """
            ).fetchone()[0]
        con.execute(
            """
            UPDATE tm_players t SET age = o.age FROM live.tm_players o
            WHERE o.player_id = t.player_id AND contains(coalesce(t.fotmob_fields, ''), 'date_of_birth')
              AND t.age IS NULL AND o.age IS NOT NULL
            """
        )
        log("   spelersinfo overgenomen uit live db: " + ", ".join(f"{k} {v:,}" for k, v in counts.items()))
    finally:
        con.execute("DETACH live")


def sync_raw(con) -> None:
    import fotmob_raw_to_duckdb

    counts = fotmob_raw_to_duckdb.sync(con, FOTMOB_DIR, log=log)
    log("   ingelezen: " + ", ".join(f"{t} {n:,}" for t, n in counts.items()))
    import fotmob_coaches

    fotmob_coaches.sync(con, log=log)  # trainers per wedstrijd (uit raw_match)


def copy_live() -> None:
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    if Path(str(LIVE) + ".wal").exists():
        raise SystemExit("live database heeft een open .wal-bestand; stop eerst wat erin schrijft")
    log(f"2/4 live database kopiëren naar {COPY}")
    STAMP.write_text(str(LIVE.stat().st_mtime), encoding="utf-8")
    shutil.copy2(LIVE, COPY)


def raw_only() -> None:
    """Enkel de JSON-bestanden in de raw_*-tabellen zetten (op een kopie)."""
    import duckdb

    copy_live()
    log("3/4 ruwe JSON inlezen")
    con = duckdb.connect(str(COPY))
    try:
        sync_raw(con)
        con.execute("CHECKPOINT")
    finally:
        con.close()


def load(folders: list[str], full: bool) -> None:
    import duckdb
    import fotmob_fallback
    import fotmob_fill
    import fotmob_to_duckdb as ftd
    from transfermarkt_to_duckdb import _fill_missing_flags, _fix_stale_current_clubs

    copy_live()

    for i, folder in enumerate(folders, 1):
        log(f"   [{i}/{len(folders)}] {folder}")
        try:
            ftd.refresh_league(folder, COPY)
        except BaseException as exc:  # refresh_league gebruikt SystemExit voor een ontbrekende map
            if isinstance(exc, KeyboardInterrupt):
                raise
            log(f"   FOUT bij {folder}: {exc!r}")

    log("3/4 aanvullen" + (" (volledig)" if full else ""))
    con = duckdb.connect(str(COPY))
    try:
        fotmob_fallback.apply(con)
        _fix_stale_current_clubs(con)
        fotmob_fill.apply(con)
        fotmob_fill.fill_market_values(con)
        if full:
            fotmob_fill.fill_player_info(con)
            fotmob_fill.fix_current_club_from_fotmob(con)
        else:
            copy_player_info_from_live(con)
        _fill_missing_flags(con)
        sync_raw(con)
        last = con.execute("SELECT max(date) FROM matches WHERE finished").fetchone()[0]
        log(f"   laatste afgelopen wedstrijd in de database: {last}")
        con.execute("CHECKPOINT")
    finally:
        con.close()


def swap() -> None:
    if not COPY.exists():
        raise SystemExit(f"geen kopie gevonden: {COPY}")
    if Path(str(COPY) + ".wal").exists() or Path(str(LIVE) + ".wal").exists():
        raise SystemExit("open .wal-bestand gevonden; niet omgewisseld")
    if STAMP.exists() and abs(float(STAMP.read_text(encoding="utf-8")) - LIVE.stat().st_mtime) > 1:
        raise SystemExit("de live database is gewijzigd sinds de kopie gemaakt werd; niet omgewisseld "
                         "(draai opnieuw met --skip-fetch)")
    log(f"4/4 reservekopie naar {BACKUP}")
    shutil.copy2(LIVE, BACKUP)
    os.utime(COPY)
    for attempt in range(1, 61):
        try:
            os.replace(COPY, LIVE)
            break
        except PermissionError:
            time.sleep(1)
    else:
        raise SystemExit(f"omwisselen lukt niet (bestand in gebruik); later opnieuw: "
                         f"python scripts/fotmob_weekly.py --swap-only")
    STAMP.unlink(missing_ok=True)
    log(f"   omgewisseld (poging {attempt}); nieuwe database {LIVE.stat().st_size / 1e6:,.0f} MB")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--skip-fetch", action="store_true", help="niet ophalen, enkel _bijgewerkt.txt inlezen")
    ap.add_argument("--only", help="enkel deze competities ophalen (sleutel zonder seizoen, kommagescheiden)")
    ap.add_argument("--pause", type=float, default=0.0, help="pauze tussen FotMob-pagina's (s)")
    ap.add_argument("--full", action="store_true", help="ook fill_player_info en fix_current_club_from_fotmob (~40 min)")
    ap.add_argument("--no-swap", action="store_true", help="de kopie niet in de plaats van de live db zetten")
    ap.add_argument("--swap-only", action="store_true", help="enkel een eerder klaargezette kopie omwisselen")
    ap.add_argument("--raw-only", action="store_true", help="enkel de JSON-bestanden in de database zetten")
    args = ap.parse_args()
    t0 = time.time()

    if args.swap_only:
        swap()
        return 0
    if args.raw_only:
        raw_only()
        if not args.no_swap:
            swap()
        log(f"KLAAR in {(time.time() - t0) / 60:.0f} min")
        return 0
    if not args.skip_fetch:
        fetch(args.only, args.pause)
    folders = changed_folders()
    if not folders and not args.full:
        log("geen gewijzigde competities; niets in te lezen")
        return 0
    log(f"{len(folders)} gewijzigde competities in te lezen")
    load(folders, args.full)
    if args.no_swap:
        log(f"kopie klaar in {COPY}; omwisselen met --swap-only")
    else:
        swap()
    log(f"KLAAR in {(time.time() - t0) / 60:.0f} min")
    return 0


if __name__ == "__main__":
    sys.exit(main())
