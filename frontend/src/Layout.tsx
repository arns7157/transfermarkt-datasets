import { CalendarCheck, ClipboardList, Flag, Scale, Search, Shield, Siren, Sprout, Trophy } from "lucide-react";
import type { ComponentType } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { useAppScrollRestoration } from "./pageMemory";
import Logo from "./components/Logo";
import { LANG, LANGS, setLang } from "./i18n";

const groups: { label: string; links: { to: string; label: string; icon: ComponentType<{ size?: number }>; end?: boolean }[] }[] = [
  {
    label: "Wedstrijden",
    links: [
      { to: "/", label: "Uitslagen", icon: CalendarCheck, end: true },
      { to: "/amateur", label: "Amateur België", icon: Flag },
    ],
  },
  {
    label: "Spelers",
    links: [
      { to: "/spelers", label: "Spelers zoeken", icon: Search, end: true },
      { to: "/potentie", label: "Potentie", icon: Sprout },
      { to: "/vergelijken", label: "Vergelijken", icon: Scale },
      { to: "/signalen", label: "Signalen", icon: Siren },
    ],
  },
  {
    label: "Data",
    links: [
      { to: "/clubs", label: "Clubs", icon: Shield },
      { to: "/trainers", label: "Trainers", icon: ClipboardList },
      { to: "/competities", label: "Competities", icon: Trophy },
    ],
  },
];

export default function Layout() {
  useAppScrollRestoration();
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <NavLink to="/" className="sidebar-brand" aria-label="MyScout - naar Uitslagen">
          <Logo size={36} />
          <span className="sidebar-brand-text">
            <span className="sidebar-brand-name">
              <span className="sidebar-brand-accent">My</span>Scout
            </span>
            <span className="sidebar-brand-tagline">Scouting intelligence</span>
          </span>
        </NavLink>
        <nav className="sidebar-nav">
          {groups.map((group) => (
            <div key={group.label}>
              <div className="sidebar-section-label">{group.label}</div>
              {group.links.map((l) => {
                const Icon = l.icon;
                return (
                  <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => (isActive ? "active" : "")}>
                    <span className="nav-icon">
                      <Icon size={16} />
                    </span>
                    {l.label}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="sidebar-lang" role="group" aria-label="Taal">
          {LANGS.map((l) => (
            <button
              key={l.key}
              type="button"
              translate="no"
              className={l.key === LANG ? "active" : ""}
              title={l.name}
              aria-pressed={l.key === LANG}
              onClick={() => l.key !== LANG && setLang(l.key)}
            >
              {l.label}
            </button>
          ))}
        </div>
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
