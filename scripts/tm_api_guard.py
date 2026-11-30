"""
Gedeelde API-aanroep voor de ceapi-stappen in monthly_update.yml.

Geeft Transfermarkt een verificatiepagina of weigert het de aanvraag
(403/405/429), dan stoppen we met aanvragen: deze stap start geen nieuwe
aanvragen meer en de volgende stappen slaan zichzelf over (via MARKER).
Wat al opgehaald is, blijft bewaard en wordt gewoon samengevoegd.
"""
import json
from pathlib import Path

import aiohttp

MARKER = Path("data/raw/api_blocked.txt")
BLOCK_STATUSES = {403, 405, 429}


def is_blocked() -> bool:
    return MARKER.exists()


def _mark_blocked(status: int, url: str) -> None:
    if is_blocked():
        return
    MARKER.parent.mkdir(parents=True, exist_ok=True)
    MARKER.write_text(f"HTTP {status} op {url}\n", encoding="utf-8")
    print(
        f"::warning::Transfermarkt blokkeert de aanvragen (HTTP {status}). "
        "Er worden geen nieuwe aanvragen meer gestart; wat al binnen is, blijft bewaard.",
        flush=True,
    )


async def get_json(session, url: str, headers: dict, timeout: int):
    """JSON van de API, of None (fout, geen data, of geblokkeerd)."""
    if is_blocked():
        return None
    try:
        async with session.get(url, headers=headers, timeout=aiohttp.ClientTimeout(total=timeout)) as resp:
            body = await resp.text()
            if resp.status in BLOCK_STATUSES or "Human Verification" in body[:5000]:
                _mark_blocked(resp.status, url)
                return None
            return json.loads(body) if resp.status == 200 else None
    except Exception:
        return None
