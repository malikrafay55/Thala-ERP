import { Children, type ReactNode } from "react";
import { cn } from "./utils";

/**
 * One summary panel for a money screen: an optional header row, two halves side by side on a
 * wide screen (stacked on a narrow one) and an optional full-width part under them.
 */
export function MoneySummary({
  label,
  header,
  footer,
  children,
  ...rest
}: {
  label: string;
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  [data: `data-${string}`]: unknown;
}) {
  const halves = Children.toArray(children);
  return (
    <section
      aria-label={label}
      className="overflow-hidden rounded-lg border bg-card text-card-foreground"
      {...rest}
    >
      {header && <div className="border-b px-5 py-3">{header}</div>}
      <div className="grid lg:grid-cols-2">
        {halves.map((half, i) => (
          <div
            key={i}
            className={cn(
              "min-w-0",
              i > 0 && "border-t lg:border-t-0 lg:border-l",
            )}
          >
            {half}
          </div>
        ))}
      </div>
      {footer && <div className="border-t">{footer}</div>}
    </section>
  );
}

/** One label and figure on a line of a summary statement. */
export function SummaryRow({
  label,
  value,
  strong,
  tone,
}: {
  label: string;
  value: string;
  strong?: boolean;
  tone?: "ok" | "danger";
}) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className={cn(strong && "font-semibold")}>{label}</dt>
      <dd
        className={cn(
          "text-right tabular-nums whitespace-nowrap",
          strong ? "font-semibold" : "font-medium",
          tone === "ok" && "text-ok",
          tone === "danger" && "text-danger",
        )}
      >
        {value}
      </dd>
    </div>
  );
}
