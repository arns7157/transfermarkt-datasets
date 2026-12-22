#!/usr/bin/env python3
"""
Welke competities hebben op Transfermarkt nieuwe marktwaarden sinds onze
laatste scrape? Per competitie 1 gewone competitiepagina: de marktwaarde per
club daar vergelijken met tm_clubs in data/fotmob.duckdb. Bij een
marktwaarde-update verandert bijna elke club; een transfer verandert er maar
een paar.

Beleefd: 1 pagina per competitie, pauze ertussen, geen herhaalpogingen; bij
een blokkade (403/429/...) stopt het script meteen.

    python scripts/tm_mw_check.py                         # enkel tonen
    python scripts/tm_mw_check.py --write mw_update_dec2  # gewijzigde aan die batch toevoegen
"""
import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parent.parent
COMP_DIR = ROOT / "data" / "competitions"
DB = ROOT / "data" / "fotmob.duckdb"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
# Geen eigen marktwaarde-update: Europese bekers en landenploegen.
SKIP_FILES = {"continental_cups.json", "national_teams.json"}
CHANGED_SHARE = 0.5  # vanaf dit deel gewijzigde clubs: een update


def value_eur(text: str | None) -> float | None:
    m = re.search(r"([\d.,]+)\s*(bn|b|m|k|th\.)?", (text or "").lower().replace("€", ""))
    if not m:
        return None
    n = float(m.group(1).replace(",", ""))
    return n * {"bn": 1e9, "b": 1e9, "m": 1e6, "k": 1e3, "th.": 1e3}.get(m.group(2) or "", 1)


def competitions() -> dict[str, dict]:
    comps = {}
    for f in sorted(COMP_DIR.glob("*.json")):
        if f.name in SKIP_FILES or f.name.startswith("mw_update"):
            continue
        for line in f.read_text(encoding="utf-8").splitlines():
            if line.strip():
                c = json.loads(line)
                comps.setdefault(c["country_code"], c)
    return comps


def page_values(href: str) -> dict[int, float]:
    req = urllib.request.Request(f"https://www.transfermarkt.com{href}", headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        s = r.read().decode("utf-8", "replace")
    t = s[s.find('id="yw1"'):]
    t = t[: t.find("</table>")]
    out = {}
    for tr in re.findall(r'<tr class="(?:odd|even)">(.*?)</tr>', t, re.S):
        cid = re.search(r"/verein/(\d+)", tr)
        vals = re.findall(r"<a[^>]*>(€[^<]+)</a>", tr)
        if cid and vals:
            out[int(cid.group(1))] = value_eur(vals[-1])
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pause", type=float, default=4.0)
    ap.add_argument("--only", help="enkel deze codes (kommagescheiden)")
    ap.add_argument("--write", help="gewijzigde competities in data/competitions/<naam>.json zetten")
    args = ap.parse_args()

    comps = competitions()
    if args.only:
        comps = {k: v for k, v in comps.items() if k in args.only.split(",")}
    con = duckdb.connect(str(DB), read_only=True)
    ours = {}
    for cid, comp, val in con.execute("SELECT club_id, domestic_competition_id, total_market_value FROM tm_clubs").fetchall():
        ours.setdefault(comp, {})[int(cid)] = value_eur(val)
    con.close()

    updated = []
    print(f"{len(comps)} competities, pauze {args.pause}s")
    for i, (code, c) in enumerate(comps.items(), 1):
        if i > 1:
            time.sleep(args.pause)
        try:
            live = page_values(c["href"])
        except urllib.error.HTTPError as e:
            print(f"STOP: HTTP {e.code} bij {code} - geen verdere verzoeken")
            break
        except (urllib.error.URLError, TimeoutError) as e:
            print(f"STOP: {e} bij {code}")
            break
        known = ours.get(code, {})
        pairs = [(known[k], v) for k, v in live.items() if k in known and known[k] and v]
        changed = sum(1 for a, b in pairs if abs(a - b) / a > 0.005)
        share = changed / len(pairs) if pairs else None
        verdict = "nieuw" if share is not None and share >= CHANGED_SHARE else ("?" if share is None else "")
        if verdict == "nieuw":
            updated.append(c)
        print(f"[{i:3d}/{len(comps)}] {code:6s} {c['country_name'][:18]:18s} {changed:3d}/{len(pairs):3d} clubs gewijzigd  {verdict}", flush=True)

    print(f"\nNieuwe marktwaarden ({len(updated)}): " + " ".join(c["country_code"] for c in updated))
    if args.write and updated:
        path = COMP_DIR / f"{args.write}.json"
        have = {json.loads(l)["country_code"] for l in path.read_text(encoding="utf-8").splitlines() if l.strip()} if path.exists() else set()
        new = [c for c in updated if c["country_code"] not in have]
        with path.open("a", encoding="utf-8") as f:
            for c in new:
                f.write(json.dumps(c, ensure_ascii=False) + "\n")
        print(f"{len(new)} toegevoegd aan {path.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
