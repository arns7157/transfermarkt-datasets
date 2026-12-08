"""
Geboortedatums (en spelersinfo) van zoveel mogelijk spelers uit de Belgische
amateurreeksen, van Transfermarkt, zo ver terug als Transfermarkt gaat.

Werkwijze
  1. Competities: de nationale amateurreeksen op de Belgische landenpagina
     (3e niveau en lager, + de niet meer actieve amateurreeksen en hun
     play-offs). Eigen codes toevoegen kan met --extra-codes.
  2. Per competitie: alle seizoenen uit de seizoenskeuzelijst, en per seizoen
     de clubs.
  3. Per club en seizoen: de kernpagina "Gedetailleerde weergave" (plus/1)
     met geboortedatum, nationaliteit, positie, lengte, voet, sinds-datum en
     vorige club.
  4. Clubgeschiedenis (standaard aan): elke gevonden club ook voor alle
     oudere seizoenen in zijn eigen seizoenslijst (tot --min-season, standaard
     2012: wie toen speelde, kan nu nog actief zijn). De
     reekscodes gaan maar tot ~2017 terug; via de clubs gaat het tot de jaren
     '70-'90.

Netjes en hervatbaar
  - 1 aanvraag tegelijk, 3-6 s pauze (--delay), gewone pagina's, geen
    omzeiling van beveiliging: bij HTTP 403/405/429 of een verificatie- /
    captchapagina stopt het script meteen. Wat binnen is, blijft bewaard.
  - Elke pagina wordt (gzip) bewaard in de cache: opnieuw starten gaat verder
    waar het stopte, zonder iets dubbel op te vragen.
  - --max-pages beperkt het aantal nieuwe aanvragen per run.

Uitvoer (data/raw/tm_be_amateur/)
  players.csv  1 rij per speler (Transfermarkt-id): naam, geboortedatum,
               nationaliteit(en), positie, lengte, voet, eerste/laatste
               seizoen en clubs waar we hem zagen.
  squads.csv   1 rij per speler x club x seizoen (rugnummer, sinds, vorige
               club, competitie).
  progress.json  welke clubs/seizoenen al gedaan zijn.

Gebruik
  python scripts/tm_be_amateur_birthdates.py                 # alles
  python scripts/tm_be_amateur_birthdates.py --max-pages 300 # in stukken
  python scripts/tm_be_amateur_birthdates.py --no-club-history --min-season 2015
  python scripts/tm_be_amateur_birthdates.py --only-export   # enkel CSV's opnieuw maken uit de cache
"""
from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import json
import random
import re
import sys
import time
from datetime import date
from pathlib import Path

import requests
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "raw" / "tm_be_amateur"
CACHE = OUT / "cache"
BASE = "https://www.transfermarkt.be"
COUNTRY_PAGE = f"{BASE}/wettbewerbe/national/wettbewerbe/19"  # België

# Generieke browser-identiteit (geen persoonsgegevens).
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    "Accept-Language": "nl-BE,nl;q=0.9,en;q=0.6",
    "Accept": "text/html,application/xhtml+xml",
}
BLOCK_STATUSES = {403, 405, 429}

# Niet-actieve competities die bij het amateurvoetbal horen (naam bevat een van deze woorden).
_AMATEUR_WORDS = re.compile(r"nationale|amateur|division|promotie|provincia", re.I)
_SKIP_WORDS = re.compile(r"\bU\d\d\b|jeugd|elite|pro league|supercup|ligabeker|croky|beker", re.I)

NL_MONTHS = {
    "jan": 1, "feb": 2, "mrt": 3, "maa": 3, "apr": 4, "mei": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "okt": 10, "nov": 11, "dec": 12,
}


class Blocked(Exception):
    pass


# --------------------------------------------------------------------------- ophalen


class Fetcher:
    def __init__(self, delay: tuple[float, float], max_pages: int | None):
        self.session = requests.Session()
        self.session.headers.update(HEADERS)
        self.delay = delay
        self.max_pages = max_pages
        self.fetched = 0
        self.cached = 0

    def _path(self, url: str) -> Path:
        return CACHE / (hashlib.md5(url.encode()).hexdigest() + ".html.gz")

    def has(self, url: str) -> bool:
        return self._path(url).exists()

    def get(self, url: str) -> str | None:
        """HTML van de pagina (uit de cache als ze er is). None = niet gevonden."""
        path = self._path(url)
        if path.exists():
            self.cached += 1
            text = gzip.decompress(path.read_bytes()).decode("utf-8")
            return text or None
        if self.max_pages is not None and self.fetched >= self.max_pages:
            raise StopIteration
        time.sleep(random.uniform(*self.delay))
        for attempt in range(3):
            try:
                resp = self.session.get(url, timeout=30)
                break
            except requests.RequestException as e:
                if attempt == 2:
                    print(f"  netwerkfout, overgeslagen: {url} ({e})")
                    return None
                time.sleep(10 * (attempt + 1))
        self.fetched += 1
        body = resp.text
        low = body[:20000].lower()
        if resp.status_code in BLOCK_STATUSES or "awswaf" in low or "captcha" in low or "human verification" in low:
            raise Blocked(f"HTTP {resp.status_code} op {url}")
        if resp.status_code == 404:
            path.write_bytes(gzip.compress(b""))  # onthouden: bestaat niet
            return None
        if resp.status_code != 200:
            print(f"  HTTP {resp.status_code}, overgeslagen: {url}")
            return None
        path.write_bytes(gzip.compress(body.encode("utf-8")))
        return body


# --------------------------------------------------------------------------- parsen


def parse_country_competitions(html: str) -> list[dict]:
    """[{code, name, tier, active}] uit de landenpagina."""
    soup = BeautifulSoup(html, "html.parser")
    out = []
    for i, table in enumerate(soup.select("table.items")):
        tier = None
        for tr in table.select("tbody > tr"):
            tds = tr.find_all("td", recursive=False)
            links = tr.select('a[href*="/startseite/wettbewerb/"]')
            link = links[0] if links else None
            if not link:
                label = tr.get_text(" ", strip=True)
                m = re.match(r"(\d+)", label)
                tier = int(m.group(1)) if m else (1 if "hoogste" in label.lower() else label)
                continue
            code = link["href"].rstrip("/").split("/")[-1]
            # de eerste link is vaak het logo: neem de eerste met tekst of titel
            name = next((t for a in links for t in (a.get_text(" ", strip=True), a.get("title") or "") if t), code)
            out.append({"code": code, "name": name, "tier": tier, "active": i == 0})
    return out


def pick_amateur(comps: list[dict]) -> list[dict]:
    keep = []
    for c in comps:
        if _SKIP_WORDS.search(c["name"]):
            continue
        if isinstance(c["tier"], int) and c["tier"] >= 3:
            keep.append(c)
        elif _AMATEUR_WORDS.search(c["name"]):
            keep.append(c)
    return keep


def parse_seasons(html: str) -> list[int]:
    soup = BeautifulSoup(html, "html.parser")
    sel = soup.select_one('select[name="saison_id"]')
    if not sel:
        return []
    return sorted({int(o["value"]) for o in sel.find_all("option") if o.get("value", "").isdigit()}, reverse=True)


def parse_competition_clubs(html: str) -> dict[int, str]:
    soup = BeautifulSoup(html, "html.parser")
    clubs: dict[int, str] = {}
    for a in soup.select('table.items td.hauptlink a[href*="/verein/"]'):
        m = re.search(r"/verein/(\d+)", a["href"])
        name = a.get_text(strip=True)
        if m and name:
            clubs.setdefault(int(m.group(1)), name)
    return clubs


def parse_nl_date(text: str) -> str | None:
    """'6 mei 1991 (32)' / '06/05/1991' -> '1991-05-06'."""
    text = text.strip()
    m = re.match(r"(\d{1,2})\s+([a-zé]+)\.?\s+(\d{4})", text, re.I)
    if m:
        month = NL_MONTHS.get(m.group(2).lower()[:3])
        if month:
            try:
                return date(int(m.group(3)), month, int(m.group(1))).isoformat()
            except ValueError:
                return None
    m = re.match(r"(\d{1,2})/(\d{1,2})/(\d{4})", text)
    if m:
        try:
            return date(int(m.group(3)), int(m.group(2)), int(m.group(1))).isoformat()
        except ValueError:
            return None
    return None


def parse_squad(html: str) -> tuple[str | None, list[dict]]:
    """(clubnaam, spelers) uit een kernpagina 'plus/1'."""
    soup = BeautifulSoup(html, "html.parser")
    title = soup.select_one("h1")
    club_name = title.get_text(" ", strip=True) if title else None
    table = soup.select_one("table.items")
    if not table:
        return club_name, []
    headers = [th.get_text(" ", strip=True).lower() for th in table.select("thead th")]

    def col(*words: str) -> int | None:
        for i, h in enumerate(headers):
            if any(w in h for w in words):
                return i
        return None

    i_birth, i_nat, i_height = col("geb", "leeftijd"), col("nat"), col("lengte")
    i_foot, i_since, i_before = col("voet"), col("sinds"), col("daarvoor")
    players = []
    for tr in table.select(":scope > tbody > tr"):
        tds = tr.find_all("td", recursive=False)
        link = tr.select_one('td.hauptlink a[href*="/spieler/"]')
        if not link or len(tds) < 3:
            continue
        m = re.search(r"/spieler/(\d+)", link["href"])
        if not m:
            continue
        inline = tr.select("table.inline-table tr")
        position = inline[1].get_text(" ", strip=True) if len(inline) > 1 else None

        def cell(i: int | None) -> str | None:
            if i is None or i >= len(tds):
                return None
            t = tds[i].get_text(" ", strip=True)
            return t if t and t != "-" else None

        nats = [img.get("title") for img in tds[i_nat].select("img")] if i_nat is not None and i_nat < len(tds) else []
        before = None
        if i_before is not None and i_before < len(tds):
            img = tds[i_before].select_one("img")
            before = img.get("title") or img.get("alt") if img else None
        birth_raw = cell(i_birth)
        height = cell(i_height)
        h = re.match(r"(\d),(\d{2})\s*m", height or "")
        players.append({
            "player_id": int(m.group(1)),
            "name": link.get_text(" ", strip=True),
            "profile_url": BASE + link["href"].split("?")[0],
            "position": position,
            "shirt_number": tds[0].get_text(strip=True) if tds[0].get_text(strip=True) not in ("", "-") else None,
            "date_of_birth": parse_nl_date(birth_raw or ""),
            "birth_raw": birth_raw,
            "nationality": "; ".join(n for n in nats if n) or None,
            "height_cm": int(h.group(1)) * 100 + int(h.group(2)) if h else None,
            "foot": cell(i_foot),
            "joined": parse_nl_date(cell(i_since) or "") or cell(i_since),
            "previous_club": before,
        })
    return club_name, players


# --------------------------------------------------------------------------- werkstroom


def squad_url(club_id: int, season: int) -> str:
    return f"{BASE}/x/kader/verein/{club_id}/saison_id/{season}/plus/1"


def load_progress() -> dict:
    p = OUT / "progress.json"
    if p.exists():
        return json.loads(p.read_text(encoding="utf-8"))
    return {"competitions": {}, "club_seasons": {}, "club_names": {}}


def save_progress(progress: dict) -> None:
    (OUT / "progress.json").write_text(json.dumps(progress, ensure_ascii=False, indent=1), encoding="utf-8")


def crawl(args, fetcher: Fetcher, progress: dict) -> None:
    html = fetcher.get(COUNTRY_PAGE)
    comps = pick_amateur(parse_country_competitions(html or ""))
    for code in args.extra_codes:
        if code not in {c["code"] for c in comps}:
            comps.append({"code": code, "name": code, "tier": None, "active": None})
    print(f"{len(comps)} amateurcompetities: " + ", ".join(f"{c['code']} ({c['name']})" for c in comps))

    # 1+2: seizoenen en clubs per competitie
    for c in comps:
        code = c["code"]
        first = fetcher.get(f"{BASE}/x/startseite/wettbewerb/{code}")
        seasons = [s for s in parse_seasons(first or "") if s >= args.min_season]
        entry = progress["competitions"].setdefault(code, {"name": c["name"], "tier": c["tier"], "seasons": {}})
        entry.update(name=c["name"], tier=c["tier"])
        print(f"\n{code} {c['name']}: {len(seasons)} seizoenen ({seasons[-1] if seasons else '-'} - {seasons[0] if seasons else '-'})")
        for season in seasons:
            if str(season) in entry["seasons"]:
                continue
            page = fetcher.get(f"{BASE}/x/startseite/wettbewerb/{code}/saison_id/{season}")
            clubs = parse_competition_clubs(page or "")
            entry["seasons"][str(season)] = sorted(clubs)
            for cid, name in clubs.items():
                progress["club_names"].setdefault(str(cid), name)
                progress["club_seasons"].setdefault(str(cid), {}).setdefault(str(season), code)
            print(f"  {season}: {len(clubs)} clubs")
        save_progress(progress)

    # 4: clubgeschiedenis - oudere seizoenen uit de seizoenslijst van de club
    if args.club_history:
        print("\nClubgeschiedenis ophalen (seizoenslijst per club)...")
        for cid in list(progress["club_seasons"]):
            known = progress["club_seasons"][cid]
            latest = max(int(s) for s in known)
            page = fetcher.get(squad_url(int(cid), latest))
            for s in parse_seasons(page or ""):
                if s >= args.min_season:
                    known.setdefault(str(s), "")  # "" = via clubgeschiedenis, competitie onbekend
        save_progress(progress)

    # 3: kernen
    todo = [(cid, s) for cid, ss in progress["club_seasons"].items() for s in ss]
    todo.sort(key=lambda x: -int(x[1]))  # recentste eerst: daar zitten de huidige spelers
    left = sum(1 for cid, s in todo if not fetcher.has(squad_url(int(cid), int(s))))
    print(f"\n{len(todo)} kernen (club x seizoen), waarvan {left} nog op te halen.")
    for n, (cid, s) in enumerate(todo, 1):
        url = squad_url(int(cid), int(s))
        if fetcher.has(url):
            continue
        fetcher.get(url)
        if fetcher.fetched % 25 == 0:
            print(f"  {fetcher.fetched} nieuwe pagina's ({n}/{len(todo)} kernen)", flush=True)
            save_progress(progress)
    save_progress(progress)


def export(progress: dict, fetcher: Fetcher) -> None:
    """players.csv + squads.csv uit de cache."""
    players: dict[int, dict] = {}
    squad_rows = []
    for cid, seasons in progress["club_seasons"].items():
        for s, code in seasons.items():
            url = squad_url(int(cid), int(s))
            if not fetcher.has(url):
                continue
            html = fetcher.get(url)
            if not html:
                continue
            club_name, plist = parse_squad(html)
            club_name = progress["club_names"].get(cid) or club_name
            for p in plist:
                squad_rows.append({
                    "player_id": p["player_id"], "club_id": int(cid), "club": club_name, "season": int(s),
                    "competition": code or None, "shirt_number": p["shirt_number"], "joined": p["joined"],
                    "previous_club": p["previous_club"],
                })
                cur = players.get(p["player_id"])
                if cur is None:
                    cur = players[p["player_id"]] = {
                        **{k: p[k] for k in ("player_id", "name", "profile_url", "position", "date_of_birth",
                                             "birth_raw", "nationality", "height_cm", "foot")},
                        "first_season": int(s), "last_season": int(s), "clubs": set(),
                    }
                # meest recente seizoen wint voor naam/positie/lengte, maar vul lege velden aan
                if int(s) >= cur["last_season"]:
                    for k in ("name", "position", "height_cm", "foot", "nationality"):
                        if p[k]:
                            cur[k] = p[k]
                for k in ("date_of_birth", "birth_raw", "height_cm", "foot", "nationality", "position"):
                    if not cur[k] and p[k]:
                        cur[k] = p[k]
                cur["first_season"] = min(cur["first_season"], int(s))
                cur["last_season"] = max(cur["last_season"], int(s))
                cur["clubs"].add(club_name or cid)

    OUT.mkdir(parents=True, exist_ok=True)
    with open(OUT / "players.csv", "w", newline="", encoding="utf-8") as f:
        fields = ["player_id", "name", "date_of_birth", "birth_raw", "nationality", "position", "height_cm", "foot",
                  "first_season", "last_season", "clubs", "profile_url"]
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        for p in sorted(players.values(), key=lambda x: x["name"]):
            w.writerow({**{k: p.get(k) for k in fields}, "clubs": " | ".join(sorted(p["clubs"]))})
    with open(OUT / "squads.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(squad_rows[0].keys()) if squad_rows else ["player_id"])
        w.writeheader()
        w.writerows(sorted(squad_rows, key=lambda r: (-r["season"], r["club_id"], str(r["shirt_number"]))))
    with_dob = sum(1 for p in players.values() if p["date_of_birth"])
    print(f"\nExport: {len(players)} spelers, waarvan {with_dob} met geboortedatum; {len(squad_rows)} kernregels.")
    print(f"-> {OUT / 'players.csv'}\n-> {OUT / 'squads.csv'}")


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--min-season", type=int, default=2012,
                    help="oudste seizoen (startjaar), standaard 2012: spelers die nu nog actief kunnen zijn")
    ap.add_argument("--no-club-history", dest="club_history", action="store_false",
                    help="enkel seizoenen waarin de club in een amateurreeks stond (geen oudere clubseizoenen)")
    ap.add_argument("--extra-codes", nargs="*", default=[], help="extra Transfermarkt-competitiecodes")
    ap.add_argument("--max-pages", type=int, default=None, help="max. aantal nieuwe aanvragen in deze run")
    ap.add_argument("--delay", type=float, nargs=2, default=(3.0, 6.0), metavar=("MIN", "MAX"),
                    help="pauze tussen aanvragen in seconden (standaard 3 6)")
    ap.add_argument("--only-export", action="store_true", help="niets ophalen, enkel de CSV's uit de cache maken")
    args = ap.parse_args(argv)
    if args.delay[0] < 2:
        ap.error("--delay: minimum 2 seconden tussen aanvragen")

    CACHE.mkdir(parents=True, exist_ok=True)
    fetcher = Fetcher(tuple(args.delay), 0 if args.only_export else args.max_pages)
    progress = load_progress()
    status = 0
    if not args.only_export:
        try:
            crawl(args, fetcher, progress)
            print("\nKlaar met ophalen.")
        except StopIteration:
            print(f"\n--max-pages bereikt ({fetcher.fetched} nieuwe pagina's). Start opnieuw om verder te gaan.")
        except Blocked as e:
            print(f"\nTransfermarkt weigert de aanvragen ({e}). Gestopt; probeer later opnieuw "
                  "(wat al binnen is, blijft in de cache).")
            status = 2
        except KeyboardInterrupt:
            print("\nOnderbroken. Start opnieuw om verder te gaan.")
            status = 130
        finally:
            save_progress(progress)
    print(f"Nieuw opgehaald: {fetcher.fetched}, uit de cache: {fetcher.cached}.")
    fetcher.max_pages = 0  # export leest enkel uit de cache
    export(progress, fetcher)
    return status


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
