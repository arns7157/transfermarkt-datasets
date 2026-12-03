"""
Welke wedstrijden tellen mee als "A-ploeg / clubvoetbal" in de lijsten
(Spelers zoeken, Potentie): competitie, beker, play-offs en Europese/
continentale clubtoernooien. Jeugd (Primavera, U19-ligas, UEFA Youth League,
Premier League 2, ...) en nationale ploegen (Nations League, kwalificaties,
vriendschappelijke interlands, U21/U19-kwalificaties) tellen niet mee - die
gaven een vertekend beeld (bv. Johannes Moser: 7 "wedstrijden", waarvan maar
2 bij FC Liefering).
"""

# tm_competitions.tier-waarden voor jeugd- en reservecompetities.
YOUTH_TIERS = (
    "Youth league",
    "Domestic Youth Cup",
    "International Youth Cup",
    "National Youth Super Cup",
    "Reserve league",
)

# Interlands en jeugdtoernooien die niet in tm_competitions staan.
NATIONAL_AND_YOUTH_IDS = (
    "FS",  # vriendschappelijke interlands
    "UNLA", "UNLB", "UNLC", "UNLD",  # UEFA Nations League
    "CNLA", "CNLB", "CNLC",  # CONCACAF Nations League
    "FIWC",  # WK
    "AFCQ", "ACEQ", "AC2Q", "ACHQ",  # Azië Cup-kwalificaties
    "U21Q", "U19Q", "U17Q",  # jeugd-EK-kwalificaties
    "21EU", "19EU", "17EU",  # jeugd-EK's
    "SU20",  # Zuid-Amerikaans U20
    "19YL",  # UEFA Youth League
)


def senior_club_sql(appearance_alias: str = "a", competition_alias: str = "co") -> str:
    """SQL-voorwaarde (de competitietabel moet als LEFT JOIN beschikbaar zijn)."""
    tiers = ", ".join(f"'{t}'" for t in YOUTH_TIERS)
    ids = ", ".join(f"'{i}'" for i in NATIONAL_AND_YOUTH_IDS)
    cid = f"{appearance_alias}.competition_id"
    return (
        f"(coalesce({competition_alias}.tier, '') NOT IN ({tiers})"
        f" AND {cid} NOT IN ({ids})"
        f" AND NOT regexp_matches({cid}, '^(WMQ|EMQ)'))"
    )

