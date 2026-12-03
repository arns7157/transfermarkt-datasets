import { useEffect, useRef, type ReactNode } from "react";

// Tabel-wrapper waarvan de kolomkoppen bovenaan blijven staan tijdens het
// scrollen van de pagina. "position: sticky" werkt niet omdat .table-wrap
// horizontaal scrollt (overflow-x), dus de koppen worden met een transform
// meegeschoven zolang de tabel in beeld is.
export default function StickyTable({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const wrap = ref.current;
    if (!wrap) return;
    let frame = 0;
    let last = -1;

    const update = () => {
      frame = 0;
      const thead = wrap.querySelector("thead");
      if (!thead) return;
      const rect = wrap.getBoundingClientRect();
      const head = thead.getBoundingClientRect().height;
      const offset = Math.round(Math.max(0, Math.min(-rect.top, rect.height - head * 2)));
      if (offset === last) return;
      last = offset;
      thead.style.transform = offset ? `translateY(${offset}px)` : "";
      thead.classList.toggle("is-stuck", offset > 0);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    // Sorteren terwijl je naar beneden gescrold bent: terug naar de eerste rij.
    const onClick = (e: MouseEvent) => {
      if (last > 0 && (e.target as HTMLElement).closest(".sort-header")) wrap.scrollIntoView({ block: "start" });
    };

    update();
    wrap.addEventListener("click", onClick);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // Rijen die bijladen veranderen de hoogte van de tabel.
    const observer = new ResizeObserver(schedule);
    observer.observe(wrap);
    return () => {
      cancelAnimationFrame(frame);
      wrap.removeEventListener("click", onClick);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer.disconnect();
    };
  }, []);

  return (
    <div className="table-wrap sticky-table" ref={ref}>
      {children}
    </div>
  );
}
