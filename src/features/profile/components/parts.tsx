import type { ReactNode } from "react";
import { Check, FileText, TriangleAlert } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../../shared/ui/table";
import { useMedia } from "../../../shared/ui/Attachments";
import { cn } from "../../../shared/ui/utils";
import { formatDate, isoToday, plural } from "../../../shared/format";

const DAY = 86_400_000;
/** Whole days from today (Asia/Karachi) to an ISO day; negative when it has passed. */
export function daysFrom(iso: string, today = isoToday()) {
  return Math.round((Date.parse(iso) - Date.parse(today)) / DAY);
}

/** One fact in the profile header: a small grey label over the value. */
export function Fact({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="text-caption text-muted-foreground">{label}</div>
      <div className="mt-0.5 font-semibold">{children}</div>
    </div>
  );
}

/** A due date in words: overdue in red, due today in colour, later as the date. */
export function DueText({
  date,
  compact = false,
  stopped = false,
}: {
  date: string | null | undefined;
  compact?: boolean;
  stopped?: boolean;
}) {
  if (stopped) return <span className="text-muted-foreground">Stopped</span>;
  if (!date)
    return (
      <span className="font-normal text-muted-foreground">Not booked</span>
    );
  const days = daysFrom(date);
  if (days < 0)
    return (
      <span className="leading-tight">
        <span className="block font-semibold text-danger">
          Overdue {plural(-days, "day", "days")}
        </span>
        {!compact && (
          <span className="block text-sm font-normal text-muted-foreground">
            Was due {formatDate(date)}
          </span>
        )}
      </span>
    );
  if (days === 0)
    return <span className="font-semibold text-warn">Due today</span>;
  return <span>{formatDate(date)}</span>;
}

export function SectionTitle({
  children,
  aside,
  id,
}: {
  children: ReactNode;
  aside?: ReactNode;
  id?: string;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 id={id} className="text-lg font-semibold">
        {children}
      </h2>
      {aside}
    </div>
  );
}

/** A plain bordered table for the profile tabs. `right` holds column indexes to right-align. */
export function SimpleTable({
  head,
  rows,
  right = [],
  empty,
  label,
  rowKeys,
  rowClass,
}: {
  head: ReactNode[];
  rows: ReactNode[][];
  right?: number[];
  empty?: ReactNode;
  label?: string;
  rowKeys?: string[];
  rowClass?: (i: number) => string | undefined;
}) {
  if (!rows.length && empty)
    return (
      <p className="rounded-lg border border-dashed px-4 py-6 text-center text-muted-foreground">
        {empty}
      </p>
    );
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table aria-label={label}>
        <TableHeader className="bg-muted/50">
          <TableRow className="hover:bg-transparent">
            {head.map((h, i) => (
              <TableHead
                key={i}
                className={cn(
                  "h-10 px-4 text-sm font-medium text-muted-foreground",
                  right.includes(i) && "text-right",
                )}
              >
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={rowKeys?.[i] ?? i} className={rowClass?.(i)}>
              {r.map((c, j) => (
                <TableCell
                  key={j}
                  className={cn(
                    "px-4 py-2.5 text-body whitespace-normal",
                    right.includes(j) && "text-right",
                  )}
                >
                  {c}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** Label and value pairs in two columns. Empty values read "Not recorded". */
export function Dl({
  items,
  className,
}: {
  items: [string, ReactNode][];
  className?: string;
}) {
  return (
    <dl
      className={cn(
        "grid grid-cols-[minmax(9rem,auto)_1fr] gap-x-6 gap-y-2 text-body",
        className,
      )}
    >
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="min-w-0 break-words">
            {v === null || v === undefined || v === "" ? (
              <span className="text-muted-foreground">Not recorded</span>
            ) : (
              v
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Allergy values that mean the parent said there are none. */
const NONE = ["none", "nil", "n/a", "no known allergies"];
export type AllergyState =
  | { kind: "allergy"; text: string }
  | { kind: "none-known" }
  | { kind: "not-recorded" };
export function allergyState(allergies?: string | null): AllergyState {
  const t = allergies?.trim() ?? "";
  if (!t) return { kind: "not-recorded" };
  if (NONE.includes(t.toLowerCase())) return { kind: "none-known" };
  return { kind: "allergy", text: t };
}
/** "Hep B" from the server's warnings reads "Hep B positive". */
export function infectionWarnings(warnings: string[]) {
  return warnings
    .filter((w) => !w.startsWith("Allergies:"))
    .map((w) => w + " positive");
}

/**
 * Allergies (and positive infection tests) above everything else on the profile and in
 * Record visit. Red when there is an allergy, a quiet line when the parent said none,
 * amber "Not recorded" with an Add action when nobody asked yet.
 */
export function AllergyNotice({
  allergies,
  warnings = [],
  action,
  className,
}: {
  allergies?: string | null;
  warnings?: string[];
  action?: ReactNode;
  className?: string;
}) {
  const s = allergyState(allergies);
  const infections = infectionWarnings(warnings);
  const extra =
    infections.length > 0 ? (
      <p className="font-semibold text-danger">{infections.join(", ")}</p>
    ) : null;
  if (s.kind === "allergy" || infections.length)
    return (
      <div
        role="note"
        aria-label="Allergies and warnings"
        className={cn(
          "flex items-start gap-2.5 rounded-md border border-danger-border bg-danger-surface px-3 py-2.5",
          className,
        )}
      >
        <TriangleAlert
          className="mt-0.5 size-[18px] shrink-0 text-danger"
          aria-hidden
        />
        <div className="min-w-0 text-body">
          {s.kind === "allergy" && (
            <p>
              <span className="font-semibold text-danger">Allergy:</span>{" "}
              {s.text}
            </p>
          )}
          {s.kind === "none-known" && <p>No known allergies</p>}
          {s.kind === "not-recorded" && (
            <p>
              <span className="font-semibold text-warn">Allergies:</span> Not
              recorded
            </p>
          )}
          {extra}
        </div>
      </div>
    );
  if (s.kind === "none-known")
    return (
      <p className={cn("flex items-center gap-2 text-body", className)}>
        <Check className="size-4 text-ok" aria-hidden />
        No known allergies
      </p>
    );
  return (
    <div
      role="note"
      aria-label="Allergies"
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-warn-border bg-warn-surface px-3 py-2 text-body",
        className,
      )}
    >
      <span>
        <span className="font-semibold text-warn">
          Allergies: Not recorded.
        </span>{" "}
        Ask the parent and add them before the next transfusion.
      </span>
      {action}
    </div>
  );
}

/** Small framed thumbnail of a stored file that opens it in the viewer. */
export function ThumbButton({
  mediaId,
  mime,
  label,
  onClick,
}: {
  mediaId: string;
  mime: string;
  label: string;
  onClick: () => void;
}) {
  const image = mime.startsWith("image/");
  const m = useMedia(image ? mediaId : undefined);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={label}
      title={label}
      className="relative inline-flex h-10 w-8 shrink-0 items-center justify-center overflow-hidden rounded-sm border border-image-border bg-image-backdrop outline-none transition-shadow hover:ring-2 hover:ring-ring/40 focus-visible:ring-2 focus-visible:ring-ring"
    >
      {image && m?.url ? (
        <img src={m.url} alt="" className="size-full object-cover object-top" />
      ) : (
        <FileText className="size-4 text-muted-foreground" aria-hidden />
      )}
    </button>
  );
}

/** "11 years 8 months" from the server's age in months. */
export function ageText(months: number) {
  const y = Math.floor(months / 12),
    m = months % 12;
  if (y === 0) return plural(m, "month", "months");
  return (
    plural(y, "year", "years") + (m ? " " + plural(m, "month", "months") : "")
  );
}

/** Native text box styled like the shadcn Input, for forms outside the 0.1.6 styles. */
export const controlClass =
  "block h-9 w-full min-w-0 rounded-md border border-input bg-card px-3 text-body text-foreground shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30";
/** Native select with the same look; keeps keyboard and form behaviour of the platform. */
export const selectClass = controlClass + " pr-8";
export const textareaClass =
  "block min-h-16 w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 text-body text-foreground shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30";
