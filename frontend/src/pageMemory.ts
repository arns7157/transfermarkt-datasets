import { useEffect, useLayoutEffect, useRef } from "react";
import { useNavigationType } from "react-router-dom";

// Geheugen per lijstpagina (filters, sortering, geladen rijen, scrollpositie)
// zolang de app openstaat. Wie een speler opent en dan "terug" doet, komt
// exact terug waar hij was: dezelfde filters, dezelfde rijen, dezelfde hoogte.
// Via de navigatiebalk (een nieuwe navigatie) start de pagina gewoon vers.
// Ook in sessionStorage, zodat het een refresh (en een herladen van de
// ontwikkelserver) overleeft; in het geheugen blijft de snelle kopie.
const PREFIX = "scoutai:page:";
const memoryStore = new Map<string, unknown>();
const store = {
  get(key: string): unknown {
    if (memoryStore.has(key)) return memoryStore.get(key);
    try {
      const raw = sessionStorage.getItem(PREFIX + key);
      if (raw) {
        const value = JSON.parse(raw);
        memoryStore.set(key, value);
        return value;
      }
    } catch {
      /* geen opslag beschikbaar: enkel het geheugen */
    }
    return undefined;
  },
  set(key: string, value: unknown) {
    memoryStore.set(key, value);
    try {
      sessionStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch {
      /* te groot of geen opslag: het geheugen volstaat binnen de app */
    }
  },
};

// De opgeslagen toestand, maar enkel bij terug/vooruit (POP); anders null.
export function useRemembered<T>(key: string): T | null {
  const navType = useNavigationType();
  const first = useRef<T | null | undefined>(undefined);
  if (first.current === undefined) {
    first.current = navType === "POP" ? ((store.get(key) as T | undefined) ?? null) : null;
  }
  return first.current;
}

// Houdt de laatste toestand bij, zodat die bij het verlaten van de pagina klaarstaat.
export function useRemember<T extends object>(key: string, value: T) {
  useEffect(() => {
    const prev = (store.get(key) as Record<string, unknown> | undefined) ?? {};
    store.set(key, { ...prev, ...value });
    // enkel opnieuw opslaan als een van de waarden echt veranderde
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ...Object.values(value)]);
}

// Bewaart de scrollpositie bij het verlaten en zet ze terug bij "terug"
// zodra de rijen weer op het scherm staan (ready).
export function useScrollMemory(key: string, ready: boolean) {
  const navType = useNavigationType();
  const scrollKey = `${key}:scroll`;
  const target = useRef<number | null>(navType === "POP" ? ((store.get(scrollKey) as number | undefined) ?? null) : null);

  // Layout-effect: de listener moet weg zijn vóór de volgende pagina naar
  // boven scrollt, anders overschrijft die de bewaarde positie met 0.
  useLayoutEffect(() => {
    let frame = 0;
    const save = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        store.set(scrollKey, window.scrollY);
      });
    };
    window.addEventListener("scroll", save, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", save);
    };
  }, [scrollKey]);

  useLayoutEffect(() => {
    if (!ready || target.current == null) return;
    const y = target.current;
    target.current = null;
    window.scrollTo(0, y);
    // Afbeeldingen/lettertypes kunnen de hoogte nog net verschuiven.
    requestAnimationFrame(() => window.scrollTo(0, y));
  }, [ready]);
}

// Een nieuwe pagina (klik op een link) begint bovenaan; terug/vooruit niet.
export function useScrollTopOnPush(dep: unknown) {
  const navType = useNavigationType();
  useLayoutEffect(() => {
    if (navType !== "POP") window.scrollTo(0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dep]);
}
