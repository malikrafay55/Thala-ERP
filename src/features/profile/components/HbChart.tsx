import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatDate } from "../../../shared/format";

export type HbPoint = { date: string; hb: number };

const short = (iso: string) => formatDate(iso).replace(/ \d{4}$/, "");

function Tip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { payload: HbPoint }[];
}) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <div className="rounded-md border bg-popover px-2.5 py-1.5 text-sm text-popover-foreground shadow-sm">
      <div className="font-semibold">{p.hb} g/dL</div>
      <div className="text-muted-foreground">{formatDate(p.date)}</div>
    </div>
  );
}

/**
 * Hb before each transfusion as a line. The dashed line appears only when a clinician
 * has set a reference value in clinic settings (owner decision D12: no line until set).
 */
export function HbChart({
  points,
  reference,
}: {
  points: HbPoint[];
  reference?: number | null;
}) {
  const values = points.map((p) => p.hb);
  if (reference != null) values.push(reference);
  const low = Math.floor(Math.min(...values) - 0.5),
    high = Math.ceil(Math.max(...values) + 0.5);
  return (
    <div
      className="h-[200px] w-full text-muted-foreground"
      role="img"
      aria-label={
        "Hb before each transfusion: " +
        points.map((p) => `${p.hb} on ${formatDate(p.date)}`).join(", ")
      }
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={points}
          margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
        >
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis
            dataKey="date"
            tickFormatter={short}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            fontSize={12}
            tick={{ fill: "var(--muted-foreground)" }}
          />
          <YAxis
            domain={[Math.max(0, low), high]}
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            fontSize={12}
            width={40}
            tick={{ fill: "var(--muted-foreground)" }}
          />
          {reference != null && (
            <ReferenceLine
              y={reference}
              stroke="var(--muted-foreground)"
              strokeDasharray="4 4"
            />
          )}
          <Tooltip
            content={<Tip />}
            cursor={{ stroke: "var(--border)" }}
            isAnimationActive={false}
          />
          <Line
            dataKey="hb"
            type="linear"
            stroke="var(--chart-1)"
            strokeWidth={2}
            dot={{ r: 3, fill: "var(--chart-1)", stroke: "var(--background)" }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
