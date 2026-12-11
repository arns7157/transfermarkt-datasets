"""
rbfa_club.py - haal alle data van een club op via de interne RBFA-API.

Gebruik:
  pip install requests
  python rbfa_club.py "harelbeke"             # zoekt de club op naam
  python rbfa_club.py --club-id 1244           # rechtstreeks op club-ID (uit de URL rbfa.be/nl/club/1244)
  python rbfa_club.py --club-id 1244 --spelers "Eerste Elftal,Reserven,U21"

Output (map ./rbfa_<clubnaam>/):
  club.csv          clubinfo (adres, terrein, website, stamnummer, kleuren)
  ploegen.csv       alle ploegen met team-ID
  competities.csv   per ploeg de reeksen waarin ze spelen
  wedstrijden.csv   kalender + uitslagen van alle ploegen (resultaat W/G/V vanuit de club)
  klassementen.csv  algemene rangschikking van elke reeks (lege reeksen zonder punten worden overgeslagen)
  spelers.csv       spelers (wedstrijden, goals) voor de ploegen in --spelers
  staf.csv          trainers/staf van diezelfde ploegen

Spelers worden standaard enkel opgehaald voor 'Eerste Elftal' en 'Reserven'.
Jeugdploegen bestaan grotendeels uit minderjarigen; voeg die enkel toe als je daar een
gegronde reden en toestemming voor hebt.

Opmerkingen:
- Niet-officiële API; respecteer de gebruiksvoorwaarden van de RBFA en hou het rustig
  (het script wacht 1 s tussen calls en wacht langer bij 'Too many requests').
- Een club met ~45 ploegen vraagt ~95 calls, dus reken op ongeveer 2 minuten.
- De sha256-hashes horen bij de huidige versie van rbfa.be. Krijg je
  'PersistedQueryNotFound', haal dan de nieuwe hash uit DevTools (Network -> graphql -> Payload).
"""

import argparse
import csv
import re
import sys
import time
from pathlib import Path

import requests

URL = "https://www.rbfa.be/graphql"
HASHES = {
    "DoSearch": "ab24521d815f3fb7949955fbe2fbf29af563e12d761eb1f0f66a187cff539d53",
    "getClubInfo": "b98f232fe0bb151bdca8d94a36f6c0808e1efa928ace63c26bbc153380c3d1a0",
    "getClubTeams": "79a7fb506ae28a8f7de7711dfa2dc37ac1cc8697798fe92b1ada0fffec2e6f22",
    "getSeriesAndRankingsQuery": "18a00fb0be3d9ac68294cba3c1542b0f48e52a1de5e792a158557f4ce78b9cf1",
    "GetTeamCalendar": "5cc5fac5f4819eb5aba7e1961e46bb61105a99f234141f0f862a344bdc17b164",
    "GetTeamMembers": "4863019471798de92391bfffc92a19c953090bea503bd517bf0572b874b7eb32",
}
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
    "Content-Type": "application/json",
    "Origin": "https://www.rbfa.be",
    "Referer": "https://www.rbfa.be/",
}
STATUS_NL = {"finished": "gespeeld", "planned": "gepland"}

session = requests.Session()
session.headers.update(HEADERS)
# RBFA heeft een rate limit ("Too many requests") rond ~4 calls/seconde.
# 1 seconde tussen calls blijft daar ruim onder.
DELAY = 1.0
MAX_TRIES = 6


def q(operation: str, **variables) -> dict:
    variables.setdefault("language", "nl")
    payload = {
        "operationName": operation,
        "variables": variables,
        "extensions": {"persistedQuery": {"version": 1, "sha256Hash": HASHES[operation]}},
    }
    for attempt in range(1, MAX_TRIES + 1):
        wait = min(60, 5 * 2 ** (attempt - 1))  # 5, 10, 20, 40, 60 s
        try:
            r = session.post(URL, json=payload, timeout=30)
            if r.status_code == 429:
                raise RateLimited()
            r.raise_for_status()
            data = r.json()
            errors = data.get("errors")
            if errors:
                if any("too many requests" in str(e.get("message", "")).lower() for e in errors):
                    raise RateLimited()
                raise RuntimeError(f"{operation}: {errors}")
            time.sleep(DELAY)
            return data["data"]
        except RateLimited:
            if attempt == MAX_TRIES:
                raise RuntimeError(f"{operation}: rate limit blijft aanhouden, probeer later opnieuw")
            print(f"  ! rate limit bij {operation}, {wait}s wachten...", file=sys.stderr)
            time.sleep(wait)
        except requests.RequestException as e:
            if attempt == MAX_TRIES:
                raise
            print(f"  ! {operation} mislukt ({e}), {wait}s wachten...", file=sys.stderr)
            time.sleep(wait)


class RateLimited(Exception):
    pass


def search_club(name: str) -> list[dict]:
    d = q("DoSearch", first=10, offset=0, filter={"query": name, "type": "club"},
          channel="belgianfootball", location="BE")
    return d["search"]["results"]


def write_csv(path: Path, rows: list[dict]) -> None:
    if not rows:
        return
    with path.open("w", newline="", encoding="utf-8-sig") as f:  # utf-8-sig: opent correct in Excel
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    print(f"  {path.name}: {len(rows)} rijen")


def main() -> None:
    ap = argparse.ArgumentParser(description="RBFA clubdata ophalen")
    ap.add_argument("naam", nargs="?", help="clubnaam om te zoeken (bv. harelbeke)")
    ap.add_argument("--club-id", help="RBFA club-ID (uit de URL)")
    ap.add_argument("--spelers", default="Eerste Elftal,Reserven",
                    help="komma-gescheiden ploegnamen waarvoor spelers/staf opgehaald worden")
    ap.add_argument("--out", help="outputmap")
    args = ap.parse_args()

    club_id = args.club_id
    if not club_id:
        if not args.naam:
            ap.error("geef een clubnaam of --club-id")
        results = search_club(args.naam)
        if not results:
            sys.exit(f"Geen club gevonden voor '{args.naam}'")
        if len(results) > 1:
            print("Gevonden clubs:")
            for r in results:
                print(f"  {r['id']:>6}  {r['clubName']} (stamnr {r['registrationNumber']})")
            print(f"-> eerste genomen. Gebruik --club-id voor een andere.")
        club_id = results[0]["id"]

    info = q("getClubInfo", clubId=club_id)["clubInfo"]
    club_name = info["name"]
    out = Path(args.out or f"rbfa_{re.sub(r'[^A-Za-z0-9]+', '_', club_name).strip('_').lower()}")
    out.mkdir(exist_ok=True)
    print(f"Club: {club_name} (ID {club_id}) -> {out}/")

    addr, venue = info.get("address") or {}, info.get("venue") or {}
    kit = next((k for k in info.get("kits") or [] if k.get("kitNumber") == "First"), None)
    write_csv(out / "club.csv", [{
        "club_id": club_id,
        "naam": club_name,
        "stamnummer": info.get("registrationNumber"),
        "adres": f"{addr.get('streetName', '')}, {addr.get('postalCode', '')} {addr.get('localityName', '')}",
        "terrein": (venue.get("name") or "").strip(),
        "terrein_adres": f"{venue.get('streetName', '')}, {venue.get('postalCode', '')} {venue.get('localityName', '')}",
        "website": info.get("website"),
        "niveau": ", ".join((info.get("sportLevel") or {}).get("level") or []),
        "kleuren_thuis": ", ".join(f"{g['type']}: {g['primaryColour']}" for g in (kit or {}).get("garments", [])),
    }])

    teams = q("getClubTeams", clubId=club_id)["clubTeams"]
    write_csv(out / "ploegen.csv",
              [{"team_id": t["id"], "ploeg": t["name"], "discipline": t.get("discipline")} for t in teams])

    player_teams = {s.strip().lower() for s in args.spelers.split(",") if s.strip()}
    # prefix-match: "Eerste Elftal" vangt ook "Eerste Elftal A", "Eerste Elftal B", ...
    def wants_players(name: str) -> bool:
        return any(name.lower().startswith(p) for p in player_teams)

    unknown = {p for p in player_teams if not any(t["name"].lower().startswith(p) for t in teams)}
    if unknown:
        print(f"  ! ploeg(en) niet gevonden voor --spelers: {', '.join(sorted(unknown))}")
        print(f"    beschikbare ploegen: {', '.join(t['name'] for t in teams)}")
    team_ids = {t["id"] for t in teams}
    comps, matches, rankings, players, staff = [], [], [], [], []
    seen_rankings = set()

    for i, t in enumerate(teams, 1):
        tid, tname = t["id"], t["name"]
        print(f"[{i}/{len(teams)}] {tname}")

        # Kalender + uitslagen
        for m in q("GetTeamCalendar", teamId=tid, sortByDate="asc")["teamCalendar"] or []:
            o = m.get("outcome") or {}
            home, away = m.get("homeTeam") or {}, m.get("awayTeam") or {}
            is_home = home.get("id") == tid
            hg, ag = o.get("homeTeamGoals"), o.get("awayTeamGoals")
            res = ""
            if m.get("state") == "finished" and hg is not None and ag is not None:
                f, a = (hg, ag) if is_home else (ag, hg)
                res = "W" if f > a else "V" if f < a else "G"
            matches.append({
                "ploeg": tname, "team_id": tid, "match_id": m["id"],
                "aftrap": m.get("startTime"), "status": STATUS_NL.get(m.get("state"), m.get("state")),
                "competitie": (m.get("series") or {}).get("name"), "competitie_id": (m.get("series") or {}).get("id"),
                "thuisploeg": home.get("name"), "uitploeg": away.get("name"),
                "goals_thuis": hg, "goals_uit": ag,
                "pen_thuis": o.get("homeTeamPenaltiesScored"), "pen_uit": o.get("awayTeamPenaltiesScored"),
                "thuis_uit": "thuis" if is_home else "uit", "resultaat": res,
            })

        # Reeksen + klassementen
        sr = q("getSeriesAndRankingsQuery", teamId=tid)["teamSeriesAndRankings"] or {}
        for s in sr.get("series") or []:
            comps.append({"ploeg": tname, "team_id": tid, "competitie": s["name"], "competitie_id": s["serieId"]})
        for rk in sr.get("rankings") or []:
            if not (rk.get("visibility") or {}).get("showRanking") or rk["id"] in seen_rankings:
                continue
            general = next((r for r in rk.get("rankings") or [] if r.get("type") == "generalRanking"), None)
            if not general or not any(x.get("matchesPlayed") for x in general["teams"]):
                continue
            seen_rankings.add(rk["id"])
            for x in general["teams"]:
                rankings.append({
                    "ploeg": tname, "competitie": re.sub(r"^Voetbal : (Voetbal Vlaanderen - )?", "", rk["name"]),
                    "competitie_id": rk["id"], "positie": x["position"], "club": x["name"],
                    "punten": x["points"], "gespeeld": x["matchesPlayed"], "gewonnen": x["matchesWon"],
                    "gelijk": x["matchesDrawn"], "verloren": x["matchesLost"],
                    "voor": x["goalsFor"], "tegen": x["goalsAgainst"], "saldo": x["goalDifference"],
                    "eigen_ploeg": "ja" if x.get("teamId") in team_ids else "",
                })

        # Spelers + staf (enkel gekozen ploegen)
        if wants_players(tname):
            mem = q("GetTeamMembers", teamId=tid)["teamMembers"] or {}
            for p in mem.get("players") or []:
                st = p.get("statistics") or {}
                players.append({"ploeg": tname, "achternaam": p.get("lastName"), "voornaam": p.get("firstName"),
                                "wedstrijden": st.get("numberOfMatches"), "doelpunten": st.get("numberOfGoals")})
            for s in mem.get("staff") or []:
                staff.append({"ploeg": tname, "achternaam": s.get("lastName"), "voornaam": s.get("firstName"),
                              "functie": ", ".join(s.get("function") or [])})

    print("Wegschrijven:")
    write_csv(out / "competities.csv", comps)
    write_csv(out / "wedstrijden.csv", matches)
    write_csv(out / "klassementen.csv", rankings)
    write_csv(out / "spelers.csv", players)
    write_csv(out / "staf.csv", staff)
    print("Klaar.")


if __name__ == "__main__":
    main()
