import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

// Geheugen per lijstpagina (filters, sortering, geladen rijen, scrollpositie)
// zolang de app openstaat. Wie een speler opent en dan "terug" doet, komt
// exact terug waar hij was: dezelfde filters, dezelfde rijen, dezelfde hoogte.
// Via de navigatiebalk (een nieuwe navigatie) start de pagina gewoon vers.
// Ook in sessionStorage, zodat het een refresh (en een herladen van de
// ontwikkelserver) overleeft; in het geheugen blijft de snelle kopie.
// Verhoog MEMORY_VERSION als de lijsten nieuwe velden krijgen (bv. "Niveau"):
// anders toont een refresh nog de bewaarde rijen zonder die velden.
const MEMORY_VERSION = 2;
const PREFIX = `myscout:page:v${MEMORY_VERSION}:`;
try {
  for (const key of Object.keys(sessionStorage)) {
    if ((key.startsWith("scoutai:page:") || key.startsWith("halfspace:page:") || key.startsWith("myscout:page:")) && !key.startsWith(PREFIX)) {
      sessionStorage.removeItem(key);
    }
  }
} catch {
  /* geen opslag beschikbaar */
}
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

// ---------------------------------------------------------------------------
// Per stap in de browsergeschiedenis (location.key): elke pagina die je via
// "terug" opnieuw opent, krijgt de toestand van dat moment terug, ook als je
// dezelfde pagina eerder met andere filters bekeek.

/** useState dat bij terug/vooruit (en een refresh) de laatste waarde van deze
 *  geschiedenisstap terugzet. Met key null gedraagt het zich als gewone useState. */
export function usePageState<T>(key: string | null, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const location = useLocation();
  const navType = useNavigationType();
  const storeKey = key ? `entry:${location.key}:${key}` : null;
  const [value, setValue] = useState<T>(() => {
    if (storeKey && navType === "POP") {
      const v = store.get(storeKey);
      if (v !== undefined) return v as T;
    }
    return typeof initial === "function" ? (initial as () => T)() : initial;
  });
  useEffect(() => {
    if (storeKey) store.set(storeKey, value);
  }, [storeKey, value]);
  return [value, setValue];
}

/** Scrollpositie voor de hele app: bewaard per geschiedenisstap. Een nieuwe
 *  pagina begint bovenaan; bij terug/vooruit springt de pagina naar de oude
 *  hoogte zodra de inhoud weer hoog genoeg is (data laadt vaak nog even). */
export function useAppScrollRestoration() {
  const location = useLocation();
  const navType = useNavigationType();
  const prevPath = useRef<string | null>(null);

  useLayoutEffect(() => {
    if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
  }, []);

  useLayoutEffect(() => {
    const key = `scroll:${location.key}`;
    let frame = 0;
    const save = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        store.set(key, window.scrollY);
      });
    };
    window.addEventListener("scroll", save, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", save);
    };
  }, [location.key]);

  useLayoutEffect(() => {
    const samePage = prevPath.current === location.pathname;
    prevPath.current = location.pathname;
    if (navType !== "POP") {
      // enkel filters/zoekparameters veranderd: blijf staan
      if (!samePage) window.scrollTo(0, 0);
      return;
    }
    const y = store.get(`scroll:${location.key}`) as number | undefined;
    if (y == null || y <= 0) return;
    let stopped = false;
    const stop = () => {
      stopped = true;
    };
    const opts = { passive: true } as const;
    window.addEventListener("wheel", stop, opts);
    window.addEventListener("touchstart", stop, opts);
    window.addEventListener("keydown", stop);
    window.addEventListener("mousedown", stop);
    const start = performance.now();
    let frame = 0;
    let settled = 0;
    const tick = () => {
      if (stopped) return;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      window.scrollTo(0, Math.min(y, max));
      // nog even blijven bijsturen: afbeeldingen en late rijen schuiven de hoogte nog
      if (max >= y) settled += 1;
      if (settled > 10 || performance.now() - start > 5000) return;
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
      window.removeEventListener("mousedown", stop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);
}
