import { Scale, Search, Shield, Siren, Sprout, Trophy } from "lucide-react";
import type { ComponentType } from "react";
import { NavLink, Outlet } from "react-router-dom";
import Logo from "./components/Logo";

const groups: { label: string; links: { to: string; label: string; icon: ComponentType<{ size?: number }>; end?: boolean }[] }[] = [
  {
    label: "Spelers",
    links: [
      { to: "/", label: "Spelers zoeken", icon: Search, end: true },
      { to: "/potentie", label: "Potentie", icon: Sprout },
      { to: "/vergelijken", label: "Vergelijken", icon: Scale },
      { to: "/signalen", label: "Signalen", icon: Siren },
    ],
  },
  {
    label: "Data",
    links: [
      { to: "/clubs", label: "Clubs", icon: Shield },
      { to: "/competities", label: "Competities", icon: Trophy },
    ],
  },
];

export default function Layout() {
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <NavLink to="/" className="sidebar-brand" aria-label="ScoutAI - naar Spelers zoeken">
          <Logo size={36} />
          <span className="sidebar-brand-text">
            <span className="sidebar-brand-name">
              Scout<span className="sidebar-brand-accent">AI</span>
            </span>
            <span className="sidebar-brand-tagline">Scouting &amp; spelersdata</span>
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
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
