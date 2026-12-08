import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Transfer, Valuation } from "../api";
import { formatDate, formatMoney, sharpImage, transferFeeText } from "../format";
import { useNavigate } from "react-router-dom";
import { useLinkPaths } from "./EntityLinks";
import { LOCALE } from "../i18n";

function formatCompact(value: number): string {
  if (value >= 1_000_000) return `€${(value / 1_000_000).toFixed(0)}m`;
  if (value >= 1_000) return `€${(value / 1_000).toFixed(0)}k`;
  return `€${value}`;
}

const CREST_SIZE = 22;

function TransferDot(props: {
  cx?: number;
  cy?: number;
  payload?: { crest?: string | null; isTransfer?: boolean; club?: string | null };
}) {
  const { cx, cy, payload } = props;
  const navigate = useNavigate();
  const paths = useLinkPaths();
  if (cx == null || cy == null || !payload) return null;
  if (!payload.isTransfer) {
    return <circle cx={cx} cy={cy} r={2.5} fill="var(--accent)" stroke="var(--surface)" strokeWidth={1} />;
  }
  if (!payload.crest) {
    return <circle cx={cx} cy={cy} r={4} fill="var(--accent-text)" stroke="var(--surface)" strokeWidth={1.5} />;
  }
  const clipId = `crest-clip-${Math.round(cx)}-${Math.round(cy)}`;
  const half = CREST_SIZE / 2;
  const to = paths.club({ crestUrl: payload.crest });
  return (
    <g onClick={to ? () => navigate(to) : undefined} style={to ? { cursor: "pointer" } : undefined}>
      <circle cx={cx} cy={cy} r={half + 2} fill="var(--surface)" stroke="var(--accent)" strokeWidth={1.5} />
      <defs>
        <clipPath id={clipId}>
          <circle cx={cx} cy={cy} r={half} />
        </clipPath>
      </defs>
      <image
        href={payload.crest}
        x={cx - half}
        y={cy - half}
        width={CREST_SIZE}
        height={CREST_SIZE}
        clipPath={`url(#${clipId})`}
        preserveAspectRatio="xMidYMid slice"
      >
        <title>{payload.club ?? ""}</title>
      </image>
    </g>
  );
}

const DAY = 86_400_000;

// De transfer die bij een clubwissel in het waardeverloop hoort: de laatste
// transfer (geen einde huur) tussen de vorige waardering en deze (+ 45 dagen
// marge, want Transfermarkt registreert soms iets later).
function findTransfer(transfers: Transfer[], prevDate: string | null, date: string): Transfer | null {
  const from = prevDate ? new Date(prevDate).getTime() - 45 * DAY : -Infinity;
  const to = new Date(date).getTime() + 45 * DAY;
  const hits = transfers
    .filter((t) => t.transfer_type !== "loan_end")
    .filter((t) => {
      const ts = new Date(t.transfer_date).getTime();
      return ts > from && ts <= to;
    })
    .sort((a, b) => b.transfer_date.localeCompare(a.transfer_date));
  return hits[0] ?? null;
}

interface Point {
  date: string;
  fullDate: string;
  value: number;
  club: string | null | undefined;
  crest: string | null;
  isTransfer: boolean;
  transfer: Transfer | null;
}

function ChartTip({ active, payload }: { active?: boolean; payload?: { payload: Point }[] }) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  const t = p.transfer;
  return (
    <div className="chart-tip" style={{ position: "static", display: "block", minWidth: 210 }}>
      <div className="shot-tip-head" style={{ gap: 12 }}>
        <strong>{p.club ?? ""}</strong>
        <span className="muted">{formatDate(p.fullDate)}</span>
      </div>
      <dl className="shot-tip-rows">
        <div>
          <dt>Marktwaarde</dt>
          <dd>{formatMoney(p.value)}</dd>
        </div>
        {t && (
          <>
            <div>
              <dt>{t.transfer_type === "loan" ? "Gehuurd van" : "Gekocht van"}</dt>
              <dd>{t.from_club_name}</dd>
            </div>
            <div>
              <dt>Transferbedrag</dt>
              <dd style={{ fontWeight: 700 }}>{transferFeeText(t.transfer_fee, t.transfer_type)}</dd>
            </div>
            <div>
              <dt>Transferdatum</dt>
              <dd>{formatDate(t.transfer_date)}</dd>
            </div>
          </>
        )}
      </dl>
    </div>
  );
}

export default function MarketValueChart({
  valuations,
  transfers = [],
  source,
}: {
  valuations: Valuation[];
  transfers?: Transfer[];
  source?: "fotmob";
}) {
  if (valuations.length < 2) return null;

  const data: Point[] = valuations.map((v, i) => {
    const isTransfer = i === 0 || v.club_name !== valuations[i - 1].club_name;
    return {
      date: new Date(v.date).toLocaleDateString(LOCALE, { month: "short", year: "numeric" }),
      fullDate: v.date,
      value: v.market_value_in_eur,
      club: v.club_name,
      crest: sharpImage(v.club_crest_url),
      isTransfer,
      transfer: isTransfer && i > 0 ? findTransfer(transfers, valuations[i - 1].date, v.date) : null,
    };
  });

  return (
    <div className="card">
      <h3 style={{ marginBottom: 2 }}>Marktwaarde door de tijd</h3>
      <p className="muted" style={{ fontSize: "0.76rem", marginTop: 0, marginBottom: 8 }}>
        {source === "fotmob" ? (
          <>
            <span className="source-badge fm">FotMob</span> Schattingen zoals getoond op FotMob (geen waardeverloop van
            Transfermarkt) · clublogo = andere club
          </>
        ) : (
          "Clublogo = moment van transfer: beweeg erover voor het transferbedrag, klik voor de club"
        )}
      </p>
      <ResponsiveContainer width="100%" height={240}>
        <AreaChart data={data} margin={{ top: 14, right: 16, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="mvFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.4} />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <XAxis
            dataKey="date"
            tick={{ fill: "var(--text-faint)", fontSize: 10.5 }}
            interval="preserveStartEnd"
            axisLine={{ stroke: "var(--border)" }}
            tickLine={false}
          />
          <YAxis
            tickFormatter={formatCompact}
            tick={{ fill: "var(--text-faint)", fontSize: 10.5 }}
            axisLine={false}
            tickLine={false}
            width={48}
          />
          <Tooltip content={<ChartTip />} />
          <Area
            type="monotone"
            dataKey="value"
            stroke="var(--accent)"
            fill="url(#mvFill)"
            strokeWidth={2}
            dot={<TransferDot />}
            activeDot={{ r: 5 }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
