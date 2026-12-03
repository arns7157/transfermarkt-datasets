#!/usr/bin/env python3
"""
Haalt een VORIG seizoen van 1 FotMob-competitie op, in exact dezelfde
mappenstructuur als scripts/fotmob_fetch_league.py (huidig seizoen), zodat
scripts/fotmob_to_duckdb.py het zonder aanpassing inleest:

    data/Fotmob/<KEY>-<seizoen>/
        league.json details.json fixtures.json table.json overview.json
        seasons.json transfers.json errors.json
        matches/<matchId>.json

De API van FotMob schermt oudere seizoenen af (401); de openbare pagina's
(competitie en wedstrijd) bevatten dezelfde gegevens. Rustig: 1 pagina per
keer. Bij een weigering of een onverwachte pagina stopt het script meteen -
nooit omzeilen. Al opgehaalde wedstrijden worden overgeslagen.

    python scripts/fotmob_fetch_past_season.py --id 40 --key First_Division_A --season 2025-2026
"""
import argparse
import gzip
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FOTMOB_DIR = ROOT / "data" / "Fotmob"
HEADERS = {"User-Agent": "Mozilla/5.0", "Accept": "text/html", "Accept-Encoding": "gzip"}
NEXT_DATA = re.compile(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', re.S)
# Delen van de wedstrijdpagina die we niet gebruiken (onderlinge duels e.d.).
DROP_CONTENT = ("h2h", "buzz", "superlive", "liveticker", "highlightStories")


class Stop(Exception):
    """FotMob weigert of toont een andere pagina: niet verder gaan."""


def page_props(url: str) -> dict:
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=30) as resp:
            raw = resp.read()
    except urllib.error.HTTPError as e:
        if e.code in (401, 403, 429):
            raise Stop(f"HTTP {e.code}: {url}") from e
        raise
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    m = NEXT_DATA.search(raw.decode("utf-8", "replace"))
    props = (json.loads(m.group(1)).get("props") or {}).get("pageProps") if m else None
    if not isinstance(props, dict):
        raise Stop(f"onverwachte pagina (controlepagina?): {url}")
    return props


def write(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


def stored_finished(path: Path) -> bool:
    try:
        return bool(json.loads(path.read_text(encoding="utf-8")).get("finished"))
    except (OSError, ValueError):
        return False


def fetch_season(league_id: int, key: str, season: str, pause: float = 0.0, limit: int = 0) -> dict:
    """Haalt 1 vorig seizoen op. Geeft {"folder", "fetched", "skipped", "errors", "status"};
    status "ok", "other_season" (FotMob toont een ander seizoen) of "stopped" (weigering)."""
    # season mag een fase bevatten, zoals FotMob het toont: "2025-2026 - Clausura"
    season = season.replace("/", "-")
    try:
        league = page_props(f"https://www.fotmob.com/leagues/{league_id}/overview/x?season={urllib.parse.quote(season)}")
    except Stop as e:
        print(f"GESTOPT: {e}", flush=True)
        return {"status": "stopped", "folder": None, "fetched": 0, "skipped": 0, "errors": 0}
    details = league.get("details") or {}
    shown = str(details.get("selectedSeason") or "").replace("/", "-")
    if (shown if " - " in season else shown.split(" - ")[0]) != season:
        print(f"  FotMob toont seizoen {shown!r}, niet {season} - overgeslagen", flush=True)
        return {"status": "other_season", "folder": None, "fetched": 0, "skipped": 0, "errors": 0}
    base, _, phase = shown.partition(" - ")
    if phase:  # Apertura/Clausura hoort bij de naam (zoals fotmob_fetch_league.py)
        key = f"{key}_{phase.strip().replace(' ', '_')}"
    out_dir = FOTMOB_DIR / f"{key}-{base}"
    print(f"{details.get('name')} ({shown}) -> {out_dir.name}", flush=True)
    write(out_dir / "league.json", league)
    for name in ("details", "fixtures", "table", "overview", "seasons", "transfers"):
        write(out_dir / f"{name}.json", league.get(name))
    (out_dir / "stats" / "players").mkdir(parents=True, exist_ok=True)
    (out_dir / "stats" / "teams").mkdir(parents=True, exist_ok=True)

    finished = [m for m in (league.get("fixtures") or {}).get("allMatches") or [] if (m.get("status") or {}).get("finished")]
    if limit:
        finished = finished[:limit]
    errors, fetched, skipped = [], 0, 0
    status = "ok"
    try:
        for i, m in enumerate(finished, 1):
            path = out_dir / "matches" / f"{m['id']}.json"
            if path.exists() and stored_finished(path):
                skipped += 1
                continue
            if fetched and pause > 0:
                time.sleep(pause)
            try:
                props = page_props(f"https://www.fotmob.com/match/{m['id']}")
            except Stop:
                raise
            except Exception as exc:  # 1 wedstrijd mislukt: noteren en verder
                errors.append({"matchId": m["id"], "error": str(exc)})
                if len(errors) >= 5:
                    raise Stop("5 fouten")
                continue
            content = props.get("content")
            if not isinstance(content, dict) or str((props.get("general") or {}).get("matchId")) != str(m["id"]):
                raise Stop(f"wedstrijd {m['id']}: pagina zonder wedstrijdgegevens")
            payload = {k: props.get(k) for k in ("general", "header", "nav", "ongoing", "hasPendingVAR", "content", "seo")}
            payload["content"] = {k: v for k, v in content.items() if k not in DROP_CONTENT}
            match_status = (payload.get("header") or {}).get("status") or {}
            write(path, {
                "route": "match_page",
                "path": f"/match/{m['id']}",
                "params": {"matchId": str(m["id"])},
                "matchId": str(m["id"]),
                "useCache": False,
                "started": match_status.get("started"),
                "finished": match_status.get("finished"),
                "status": match_status,
                "payload": payload,
            })
            fetched += 1
            if i % 100 == 0:
                print(f"  wedstrijden {i}/{len(finished)} {datetime.now():%H:%M:%S}", flush=True)
    except Stop as e:
        print(f"GESTOPT: {e}", flush=True)
        status = "stopped"
    write(out_dir / "errors.json", errors)
    print(f"  {fetched} opgehaald, {skipped} al aanwezig, {len(errors)} fouten", flush=True)
    return {"status": status, "folder": out_dir.name, "fetched": fetched, "skipped": skipped, "errors": len(errors)}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--id", type=int, required=True, help="FotMob-competitie-id (zie details.json)")
    parser.add_argument("--key", required=True, help="Mapnaam zonder seizoen, bv. First_Division_A")
    parser.add_argument("--season", required=True, help="Seizoen zoals FotMob het toont, bv. 2025-2026 of 2025")
    parser.add_argument("--pause", type=float, default=0.0, help="seconden tussen 2 pagina's")
    parser.add_argument("--limit", type=int, default=0, help="hoogstens zoveel wedstrijden (test)")
    args = parser.parse_args()
    result = fetch_season(args.id, args.key, args.season, args.pause, args.limit)
    return 0 if result["status"] == "ok" else 1


if __name__ == "__main__":
    sys.exit(main())
