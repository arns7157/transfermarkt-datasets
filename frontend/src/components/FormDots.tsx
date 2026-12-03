import type { FormMatch, FormResult } from "../api";
import { MatchLink } from "./EntityLinks";

const LABEL: Record<FormResult, string> = { W: "Winst", D: "Gelijk", L: "Verlies" };
const SHORT: Record<FormResult, string> = { W: "W", D: "G", L: "V" };

// Vorm: laatste uitslagen (oudste links, meest recente rechts) als gekleurde bolletjes.
// Elk bolletje linkt naar zijn wedstrijd.
export default function FormDots({
  form,
  matches,
  size = "sm",
}: {
  form: FormResult[] | null | undefined;
  matches?: FormMatch[] | null;
  size?: "sm" | "md";
}) {
  if (!form || form.length === 0) return <span className="muted">-</span>;
  return (
    <span className={`form-dots ${size}`} title={`Laatste ${form.length} wedstrijden: ${form.map((r) => LABEL[r]).join(", ")}`}>
      {form.map((r, i) => (
        <MatchLink
          key={i}
          leagueKey={matches?.[i]?.league_key}
          matchId={matches?.[i]?.match_id}
          title={matches?.[i]?.title ?? undefined}
          className={`form-dot form-${r}`}
        >
          {SHORT[r]}
        </MatchLink>
      ))}
    </span>
  );
}
