import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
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

/** Hb under this is severe and drawn red, as on Home's sparkline. */
const SEVERE_HB = 7;

/**
 * A reading's dot, coloured as on Home: red under 7 g/dL, amber below the clinic's guide when
 * one is set, the line colour otherwise.
 */
function Dot({
  cx,
  cy,
  payload,
  under,
}: {
  cx?: number;
  cy?: number;
  payload?: HbPoint;
  under?: number | null;
}) {
  if (cx == null || cy == null || !payload) return null;
  const severe = payload.hb < SEVERE_HB;
  const low = severe || (under != null && payload.hb < under);
  return (
    <circle
      cx={cx}
      cy={cy}
      r={low ? 4 : 3}
      fill={
        severe
          ? "var(--danger-text)"
          : low
            ? "var(--warn-text)"
            : "var(--chart-1)"
      }
      stroke="var(--background)"
      strokeWidth={1.5}
    />
  );
}

/**
 * Hb before each transfusion as a line. The shaded target band, or the dashed reference line
 * when only that is set, appears only once a clinician has set it in clinic settings (owner
 * decision D12: no line until set). Readings under 7 g/dL are red dots and readings below the
 * band (or the line) amber, matching Home.
 */
export function HbChart({
  points,
  reference,
  band,
}: {
  points: HbPoint[];
  reference?: number | null;
  band?: [number, number] | null;
}) {
  const values = points.map((p) => p.hb);
  if (reference != null) values.push(reference);
  if (band) values.push(...band);
  const under = band ? band[0] : reference;
  const low = Math.floor(Math.min(...values) - 0.5);
  // The top gridline sits at least half a g/dL above the highest reading and guide, so the
  // guide line or band never merges with the chart's top edge.
  const guideTop = band ? band[1] : (reference ?? -Infinity);
  let high = Math.ceil(Math.max(...values) + 0.5);
  if (high - guideTop < 0.5) high += 1;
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
          {band && (
            <ReferenceArea
              y1={band[0]}
              y2={band[1]}
              fill="var(--primary)"
              fillOpacity={0.1}
              stroke="none"
              ifOverflow="extendDomain"
            />
          )}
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
            dot={(d: {
              cx?: number;
              cy?: number;
              payload?: HbPoint;
              index?: number;
            }) => (
              <Dot
                key={d.index}
                cx={d.cx}
                cy={d.cy}
                payload={d.payload}
                under={under}
              />
            )}
            activeDot={{ r: 5, stroke: "var(--background)" }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
