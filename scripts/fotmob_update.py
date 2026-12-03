#!/usr/bin/env python3
"""
Werkt alle bestaande FotMob-competities van het lopende seizoen bij met de
nieuwste wedstrijden, standen en toplijsten (via fotmob_fetch_league.py).
Competities met openstaande wedstrijden komen eerst.

    python scripts/fotmob_update.py            # ophalen
    python scripts/fotmob_update.py --dry-run  # enkel tonen wat er zou gebeuren

Daarna de databank herbouwen: backend stoppen, fotmob_to_duckdb.py en
transfermarkt_to_duckdb.py draaien, backend weer starten.

Stopt als FotMob aanvragen weigert (403/429) of na 3 mislukte competities na
elkaar; wat al opgehaald is, blijft staan en een nieuwe run gaat verder.
"""
import argparse
import json
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FOTMOB_DIR = ROOT / "data" / "Fotmob"
FETCH = ROOT / "scripts" / "fotmob_fetch_league.py"
FINISHED_TOURNAMENTS = {"INTL_World_Cup-2026"}
REFUSED = re.compile(r"HTTP Error (403|429)")


def current_seasons(now: datetime) -> set[str]:
    start = now.year if now.month >= 7 else now.year - 1
    return {f"{start}-{start + 1}", str(now.year)}


def read_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def due_matches(folder: Path, now: datetime) -> int:
    """Wedstrijden die al gespeeld moeten zijn, maar bij ons nog niet afgelopen zijn."""
    n = 0
    for m in (read_json(folder / "fixtures.json") or {}).get("allMatches") or []:
        status = m.get("status") or {}
        if status.get("finished") or status.get("cancelled") or not status.get("utcTime"):
            continue
        try:
            kickoff = datetime.fromisoformat(status["utcTime"].replace("Z", "+00:00"))
        except ValueError:
            continue
        if timedelta(hours=3) < now - kickoff < timedelta(days=45):
            n += 1
    return n


def build_jobs(now: datetime) -> list[dict]:
    jobs = []
    for folder in sorted(FOTMOB_DIR.iterdir()):
        m = re.fullmatch(r"(.+?)-(\d{4}(?:-\d{4})?)", folder.name)
        details = read_json(folder / "details.json") if m else None
        if not details or not details.get("id") or folder.name in FINISHED_TOURNAMENTS:
            continue
        due = due_matches(folder, now)
        if m.group(2) not in current_seasons(now) and not due:
            continue
        key = m.group(1)
        # De fase (Apertura/Clausura) plakt fotmob_fetch_league.py er zelf achter.
        _, _, phase = (details.get("selectedSeason") or "").partition(" - ")
        if phase:
            key = key.removesuffix("_" + phase.strip().replace(" ", "_"))
        country = details.get("country") or ""
        jobs.append({
            "folder": folder.name, "key": key, "id": int(details["id"]),
            "ccode3": "" if country == "INT" else country, "due": due,
        })
    return sorted(jobs, key=lambda j: (j["due"] == 0, j["folder"]))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    jobs = build_jobs(datetime.now(timezone.utc))
    print(f"{len(jobs)} competities, {sum(j['due'] for j in jobs)} openstaande wedstrijden", flush=True)
    if args.dry_run:
        for j in jobs:
            print(j)
        return 0

    failed, in_a_row = [], 0
    for i, j in enumerate(jobs, 1):
        print(f"=== [{i}/{len(jobs)}] {j['folder']} ({j['due']} open) {datetime.now():%H:%M:%S}", flush=True)
        result = subprocess.run(
            [sys.executable, str(FETCH), "--id", str(j["id"]), "--key", j["key"],
             "--ccode3", j["ccode3"], "--only-folder", j["folder"]],
            cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace",
        )
        print(result.stdout.rstrip(), flush=True)
        errors_file = FOTMOB_DIR / j["folder"] / "errors.json"
        match_errors = errors_file.read_text(encoding="utf-8") if result.returncode == 0 and "overgeslagen" not in result.stdout and errors_file.exists() else ""
        if result.returncode:
            failed.append(j["folder"])
            in_a_row += 1
            print("  MISLUKT: " + (result.stderr.strip().splitlines() or ["?"])[-1], flush=True)
        else:
            in_a_row = 0
        if REFUSED.search(result.stderr) or REFUSED.search(match_errors):
            print(f"=== GESTOPT: FotMob weigert aanvragen (bij {j['folder']})", flush=True)
            return 1
        if in_a_row >= 3:
            print("=== GESTOPT: 3 competities na elkaar mislukt", flush=True)
            return 1
    print(f"=== KLAAR {datetime.now():%H:%M:%S}, mislukt: {failed or 'geen'}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
