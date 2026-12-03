import type { ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

// "← Terug": echt terug in de geschiedenis (zodat de lijst met dezelfde
// filters en op dezelfde hoogte terugkomt), en naar de opgegeven pagina als
// je rechtstreeks op deze pagina binnenkwam (bv. via een gedeelde link).
export default function BackLink({ fallback, children }: { fallback: string; children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const hasHistory = location.key !== "default";
  return (
    <Link
      className="back-link"
      to={fallback}
      onClick={(e) => {
        if (!hasHistory || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigate(-1);
      }}
    >
      &larr; {children}
    </Link>
  );
}
