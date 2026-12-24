import { Input } from "@/shared/ui/input";
import type { Profile } from "../api/generated";
import { DateField } from "./DateField";
export type Props = {
  p: Profile;
  add: boolean;
  close: () => void;
  saved: () => Promise<void>;
};
export const today = () =>
  new Date(Date.now() + 18000000).toISOString().slice(0, 10);
export const val = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
export const num = (f: FormData, k: string) =>
  val(f, k) ? Number(val(f, k)) : null;
export function field(
  name: string,
  label: string,
  type = "text",
  optional = false,
  value?: string | number | null,
) {
  if (type === "date")
    return (
      <label>
        {label}
        <DateField
          name={name}
          required={!optional}
          defaultValue={value == null ? "" : String(value)}
          className="mt-1.5"
        />
      </label>
    );
  return (
    <label>
      {label}
      <Input
        name={name}
        type={type}
        dir={type === "text" ? "auto" : undefined}
        autoComplete={type === "password" ? "off" : undefined}
        required={!optional}
        step={type === "number" ? "any" : undefined}
        defaultValue={value ?? ""}
      />
    </label>
  );
}
export function Trend({
  title,
  points,
}: {
  title: string;
  points: [string, number | null][];
}) {
  const data = points
    .filter((d): d is [string, number] => d[1] !== null)
    .sort(([a], [b]) => a.localeCompare(b));
  if (!data.length) return null;
  const values = data.map((x) => x[1]),
    low = Math.min(...values),
    high = Math.max(...values),
    start = Date.parse(data[0][0]),
    span = Date.parse(data[data.length - 1][0]) - start;
  const coords = data.map(([date, n], i) => [
    18 +
      324 *
        (span
          ? (Date.parse(date) - start) / span
          : i / Math.max(1, data.length - 1)),
    high === low ? 48 : 80 - (60 * (n - low)) / (high - low),
  ]);
  return (
    <figure className="max-w-md my-3">
      <figcaption className="font-semibold">{title}</figcaption>
      <svg viewBox="0 0 360 96" role="img" aria-label={title}>
        <path d="M10 84H350" stroke="var(--border)" />
        <polyline
          fill="none"
          stroke="var(--chart-1)"
          strokeWidth="2"
          points={coords.map((c) => c.join(",")).join(" ")}
        />
        {coords.map(([x, y], i) => (
          <g key={i}>
            <circle cx={x} cy={y} r="3.5" fill="var(--chart-1)">
              <title>{data[i].join(", ")}</title>
            </circle>
            {(coords.length <= 5 || i === 0 || i === coords.length - 1) && (
              <text x={x} y={y - 8} textAnchor="middle" fontSize="11">
                {values[i]}
              </text>
            )}
          </g>
        ))}
      </svg>
      <div className="flex justify-between text-xs">
        <span>{data[0][0]}</span>
        {data.length > 1 && data[data.length - 1][0]}
      </div>
    </figure>
  );
}
