// Inline SVG pictures for Home: the Hb sparkline, the follow-up date strip and the weekly columns.
import { SEVERE_HB, hb1 } from "./rules";

/** Hb before the last visits, on a fixed 5.5 to 11 g/dL scale so a low value sits visibly low. */
export function Spark({
  values,
  low,
  high,
  band,
}: {
  values: number[];
  low: number;
  high: number;
  band: boolean;
}) {
  const W = 76,
    H = 34,
    lo = 5.5,
    hi = 11;
  if (!values.length)
    return (
      <span className="text-caption text-muted-foreground">No Hb yet</span>
    );
  const x = (i: number) =>
    values.length === 1 ? W - 3 : 3 + (i * (W - 6)) / (values.length - 1);
  const y = (v: number) =>
    H - 2 - ((Math.min(Math.max(v, lo), hi) - lo) / (hi - lo)) * (H - 4);
  const last = values[values.length - 1];
  const tone =
    last < SEVERE_HB
      ? "var(--danger-text)"
      : last < low
        ? "var(--warn-text)"
        : "var(--ok-text)";
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width={W}
      height={H}
      role="img"
      aria-label={
        "Hb before the last " +
        (values.length === 1 ? "visit: " : values.length + " visits: ") +
        values.map(hb1).join(", ") +
        " g/dL"
      }
      className="block shrink-0 overflow-visible"
    >
      {band ? (
        <rect
          x={0}
          y={y(high)}
          width={W}
          height={Math.max(1, y(low) - y(high))}
          className="fill-primary/15"
        />
      ) : (
        <line
          x1={0}
          x2={W}
          y1={y(low)}
          y2={y(low)}
          stroke="var(--primary)"
          strokeOpacity={0.5}
        />
      )}
      <line
        x1={0}
        x2={W}
        y1={y(SEVERE_HB)}
        y2={y(SEVERE_HB)}
        stroke="var(--danger-border)"
        strokeDasharray="2 2"
      />
      {values.length > 1 && (
        <polyline
          points={values
            .map((v, i) => x(i).toFixed(1) + "," + y(v).toFixed(1))
            .join(" ")}
          fill="none"
          stroke="var(--muted-foreground)"
          strokeWidth={1.6}
          strokeLinejoin="round"
        />
      )}
      {values
        .slice(0, -1)
        .map((v, i) =>
          v < SEVERE_HB ? (
            <circle
              key={i}
              cx={x(i)}
              cy={y(v)}
              r={2}
              fill="var(--danger-text)"
            />
          ) : null,
        )}
      <circle cx={x(values.length - 1)} cy={y(last)} r={3.2} fill={tone} />
    </svg>
  );
}

const STRIP = { W: 180, lo: -21, hi: 14 };
const sx = (v: number) =>
  6 +
  ((Math.min(Math.max(v, STRIP.lo), STRIP.hi) - STRIP.lo) /
    (STRIP.hi - STRIP.lo)) *
    (STRIP.W - 12);

/** The strip's axis: three weeks back, today, two weeks ahead. */
export function StripAxis({ from, to }: { from: string; to: string }) {
  return (
    <svg
      viewBox={`0 0 ${STRIP.W} 22`}
      width={STRIP.W}
      height={22}
      aria-hidden
      className="block overflow-visible"
    >
      <text
        x={sx(STRIP.lo)}
        y={14}
        textAnchor="start"
        className="fill-muted-foreground text-[11px]"
      >
        {from}
      </text>
      <text
        x={sx(0)}
        y={14}
        textAnchor="middle"
        className="fill-foreground text-[11px] font-semibold"
      >
        Today
      </text>
      <text
        x={sx(STRIP.hi)}
        y={14}
        textAnchor="end"
        className="fill-muted-foreground text-[11px]"
      >
        {to}
      </text>
    </svg>
  );
}
/** A dot at the due day, with a red line from it to today when it is late; an arrow past 21 days. */
export function Strip({ days, tone }: { days: number; tone: string }) {
  const col =
    tone === "text-danger"
      ? "var(--danger-text)"
      : tone === "text-warn"
        ? "var(--warn-text)"
        : "var(--muted-foreground)";
  const past = days < STRIP.lo;
  return (
    <svg
      viewBox={`0 0 ${STRIP.W} 22`}
      width={STRIP.W}
      height={22}
      aria-hidden
      className="block overflow-visible"
    >
      <line
        x1={6}
        x2={STRIP.W - 6}
        y1={11}
        y2={11}
        stroke="var(--border)"
        strokeWidth={2}
      />
      {[-21, -14, -7, 7, 14].map((t) => (
        <line
          key={t}
          x1={sx(t)}
          x2={sx(t)}
          y1={8}
          y2={14}
          stroke="var(--input)"
        />
      ))}
      <line
        x1={sx(0)}
        x2={sx(0)}
        y1={1}
        y2={21}
        stroke="var(--foreground)"
        strokeWidth={1.5}
      />
      {days < 0 && (
        <line
          x1={sx(days)}
          x2={sx(0)}
          y1={11}
          y2={11}
          stroke={col}
          strokeWidth={3}
        />
      )}
      {past ? (
        <path
          d={`M${sx(STRIP.lo) + 6},5 L${sx(STRIP.lo)},11 L${sx(STRIP.lo) + 6},17`}
          fill="none"
          stroke={col}
          strokeWidth={2}
        />
      ) : (
        <circle cx={sx(days)} cy={11} r={5} fill={col} />
      )}
    </svg>
  );
}

/** Columns of a count per week, this week last in the primary colour. */
export function Weeks({
  weeks,
  labels,
}: {
  weeks: number[];
  labels: string[];
}) {
  const W = 330,
    bw = 26,
    gap = (W - weeks.length * bw) / weeks.length,
    max = Math.max(1, ...weeks);
  return (
    <svg
      viewBox={`0 0 ${W} 130`}
      width="100%"
      role="img"
      aria-label={
        "Transfusions each week: " +
        weeks.map((n, i) => labels[i] + " " + n).join(", ")
      }
      className="block max-w-[420px]"
    >
      {weeks.map((v, i) => {
        const h = (v / max) * 88,
          x = gap / 2 + i * (bw + gap),
          top = 104 - h,
          last = i === weeks.length - 1;
        return (
          <g key={i}>
            <rect
              x={x}
              y={top}
              width={bw}
              height={Math.max(h, 1)}
              rx={3}
              className={
                last
                  ? "fill-primary"
                  : "fill-off-surface stroke-input dark:fill-muted-foreground/40 dark:stroke-none"
              }
            />
            <text
              x={x + bw / 2}
              y={top - 5}
              textAnchor="middle"
              className="fill-foreground text-[11px] font-semibold"
            >
              {v}
            </text>
            <text
              x={x + bw / 2}
              y={120}
              textAnchor="middle"
              className="fill-muted-foreground text-[11px]"
            >
              {labels[i]}
            </text>
          </g>
        );
      })}
      <line x1={0} x2={W} y1={104.5} y2={104.5} stroke="var(--border)" />
    </svg>
  );
}
