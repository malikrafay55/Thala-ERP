import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { Report } from "../../../shared/api/generated";
import { formatDate, groupText, spaceUnits } from "../../../shared/format";

/** One bar per label; `values` holds one number per series. */
export type ChartPoint = { label: string; values: number[] };
export type ChartData = {
  series: string[];
  points: ChartPoint[];
  /** Set when only the largest bars are drawn; the table lists every row. */
  cut?: number;
};

const MAX_BARS = 15;
const COLORS = ["var(--chart-1)", "var(--chart-2)"];

/** "1,234.50" or "12" to a number; anything else to 0. */
const num = (v: string | undefined) => {
  const n = Number((v ?? "").replaceAll(",", ""));
  return Number.isFinite(n) ? n : 0;
};
const joined = (...parts: (string | undefined)[]) =>
  spaceUnits(parts.filter((x) => x && x.trim()).join(" "));

/** Adds rows that share a label (the same category in two funds) into one bar. */
function sum(
  rows: string[][],
  label: (r: string[]) => string,
  values: ((r: string[]) => number)[],
) {
  const out = new Map<string, number[]>();
  for (const r of rows) {
    const key = label(r) || "Not recorded";
    const prev = out.get(key) ?? values.map(() => 0);
    out.set(
      key,
      prev.map((n, i) => n + values[i](r)),
    );
  }
  return [...out].map(([label, values]) => ({ label, values }));
}

/**
 * The bars a report is drawn with, or undefined when a chart would not help (lists of
 * single entries such as the cash book or deserving families). The Total row never
 * becomes a bar.
 */
export function chartFor(key: string, r: Report): ChartData | undefined {
  const rows = r.rows.filter((x) => x[0] !== "Total");
  let data: ChartData | undefined;
  switch (key) {
    case "area":
      data = {
        series: ["Children"],
        points: sum(rows, (x) => x[2], [(x) => num(x[3])]),
      };
      break;
    case "blood-groups":
      data = {
        series: ["Active children"],
        points: rows.map((x) => ({
          label: groupText(x[0]),
          values: [num(x[1])],
        })),
      };
      break;
    case "dispensed":
      data = {
        series: ["Given out"],
        points: sum(rows, (x) => joined(x[0], x[1]), [(x) => num(x[3])]),
      };
      break;
    case "stock":
      data = {
        series: ["Available"],
        points: sum(rows, (x) => joined(x[0], x[1]), [(x) => num(x[3])]),
      };
      break;
    case "monthly-transfusions":
    case "monthly-checkups":
      data = {
        series: [key === "monthly-checkups" ? "Checkups" : "Transfusions"],
        points: sum(rows, (x) => formatDate(x[0]).replace(/ \d{4}$/, ""), [
          () => 1,
        ]),
      };
      break;
    case "assistance":
      data = {
        series: ["PKR"],
        points: sum(rows, (x) => x[2], [(x) => num(x[4])]),
      };
      break;
    case "categories":
      data = {
        series: ["Spent, PKR"],
        points: sum(rows, (x) => x[0], [(x) => num(x[2])]),
      };
      break;
    case "income-expense":
      data = {
        series: ["Received, PKR", "Spent, PKR"],
        points: sum(rows, (x) => x[0], [(x) => num(x[2]), (x) => num(x[3])]),
      };
      break;
  }
  if (!data || !data.points.length) return undefined;
  // Dates stay in order; everything else shows its largest bars when there are many.
  if (data.points.length > MAX_BARS && !key.startsWith("monthly-")) {
    const all = data.points.length;
    data.points = [...data.points]
      .sort((a, b) => b.values[0] - a.values[0])
      .slice(0, MAX_BARS);
    data.cut = all;
  }
  return data;
}

function Tip({
  active,
  payload,
  series,
}: {
  active?: boolean;
  payload?: { payload: ChartPoint }[];
  series: string[];
}) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <div className="rounded-md border bg-popover px-2.5 py-1.5 text-sm text-popover-foreground shadow-sm">
      <div className="font-semibold">{p.label}</div>
      {series.map((s, i) => (
        <div key={s} className="text-muted-foreground tabular-nums">
          {s}: {p.values[i].toLocaleString("en-US")}
        </div>
      ))}
    </div>
  );
}

/** One bar chart in the theme's chart colours, with a text legend when there are two series. */
export function ReportChart({
  data,
  title,
}: {
  data: ChartData;
  title: string;
}) {
  const rows = data.points.map((p) => ({
    label: p.label,
    values: p.values,
    ...Object.fromEntries(p.values.map((v, i) => ["s" + i, v])),
  }));
  const many = rows.length > 8;
  return (
    <figure className="grid gap-2">
      <div
        className="h-[220px] w-full text-muted-foreground"
        role="img"
        aria-label={
          title +
          ": " +
          data.points
            .map(
              (p) =>
                p.label +
                " " +
                p.values.map((v) => v.toLocaleString("en-US")).join(" and "),
            )
            .join(", ")
        }
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={rows}
            margin={{ top: 8, right: 8, left: -8, bottom: many ? 36 : 0 }}
          >
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={false}
              interval={0}
              tickMargin={8}
              fontSize={12}
              angle={many ? -35 : 0}
              textAnchor={many ? "end" : "middle"}
              tick={{ fill: "var(--muted-foreground)" }}
            />
            <YAxis
              allowDecimals={false}
              tickLine={false}
              axisLine={false}
              fontSize={12}
              width={56}
              tickFormatter={(v: number) => v.toLocaleString("en-US")}
              tick={{ fill: "var(--muted-foreground)" }}
            />
            <Tooltip
              content={<Tip series={data.series} />}
              cursor={{ fill: "var(--muted)" }}
              isAnimationActive={false}
            />
            {data.series.map((s, i) => (
              <Bar
                key={s}
                dataKey={"s" + i}
                name={s}
                fill={COLORS[i]}
                radius={[3, 3, 0, 0]}
                maxBarSize={44}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      {(data.series.length > 1 || data.cut) && (
        <figcaption className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
          {data.series.length > 1 &&
            data.series.map((s, i) => (
              <span key={s} className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden
                  className={
                    "inline-block size-2.5 rounded-sm " +
                    (i ? "bg-chart-2" : "bg-chart-1")
                  }
                />
                {s}
              </span>
            ))}
          {data.cut && (
            <span>
              The chart shows the {data.points.length} largest of {data.cut}.
              The table lists them all.
            </span>
          )}
        </figcaption>
      )}
    </figure>
  );
}
