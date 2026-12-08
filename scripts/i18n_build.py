#!/usr/bin/env python3
"""
Bouwt de woordenboeken van de site (frontend/src/locales/fr.json en en.json)
uit frontend/src/locales/vertalingen.tsv.

Formaat: 1 regel per tekst, tab-gescheiden:  Nederlands <TAB> Frans <TAB> Engels
{0}, {1} ... zijn plaatshouders: "{0} wedstrijden" vertaalt ook "12 wedstrijden".
Bij dubbele sleutels wint de laatste regel.

    python scripts/i18n_build.py
"""
import json
import re
from pathlib import Path

LOCALES = Path(__file__).resolve().parent.parent / "frontend" / "src" / "locales"


def main() -> None:
    fr, en = {}, {}
    for n, line in enumerate((LOCALES / "vertalingen.tsv").read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        parts = line.split("\t")
        if len(parts) != 3:
            print(f"regel {n} overgeslagen (geen 3 kolommen): {line[:80]}")
            continue
        nl = re.sub(r"\s+", " ", parts[0]).strip()
        if parts[1].strip():
            fr[nl] = parts[1]
        if parts[2].strip():
            en[nl] = parts[2]
    for name, d in (("fr", fr), ("en", en)):
        (LOCALES / f"{name}.json").write_text(json.dumps(dict(sorted(d.items())), ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"fr: {len(fr)} teksten, en: {len(en)} teksten")


if __name__ == "__main__":
    main()
