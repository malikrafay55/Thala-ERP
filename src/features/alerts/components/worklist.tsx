import { useEffect, useRef, useState, type ReactNode } from "react";
import { request } from "../../../shared/api/client";
import { toast } from "@/shared/ui/toast";
import type { AlertRow } from "../../../shared/api/generated";
import {
  formatDate,
  formatDateTime,
  groupText,
  joinParts,
  phoneText,
  placeName,
  plural,
  spaceUnits,
} from "../../../shared/format";
import { PersonAvatar } from "../../../shared/ui/PersonAvatar";
import { Button } from "../../../shared/ui/button";
import { cn } from "../../../shared/ui/utils";

const DAY = 86_400_000;
const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export type Queue = "transfusion" | "consultation" | "lab" | "stock";
/** Which queue a row belongs to. */
export const queueOf = (x: AlertRow): Queue =>
  x.patient_id
    ? x.source.kind === "lab_order"
      ? "lab"
      : x.source.kind === "consultation"
        ? "consultation"
        : "transfusion"
    : "stock";
/** The id the bell and Today use to point at one row. */
export const targetOf = (x: AlertRow) =>
  "alerts/" + queueOf(x) + "/" + x.source.id;
/** Days from today to the due date; negative when it has passed. */
export const daysFrom = (iso: string, today: string) =>
  Math.round((Date.parse(iso) - Date.parse(today)) / DAY);
/** "Thursday, 24 Dec 2026". */
export const weekday = (iso: string) =>
  WEEKDAYS[new Date(iso + "T00:00:00Z").getUTCDay()] + ", " + formatDate(iso);

/** 0 needs action now, 1 today or running low, 2 coming up, 3 anything a newer server adds. */
export function urgency(x: AlertRow) {
  switch (x.bucket) {
    case "overdue":
    case "expired":
      return 0;
    case "today":
    case "low":
      return 1;
    case "next_7":
    case "expiring":
      return 2;
    default:
      return 3;
  }
}
export const byUrgency = (a: AlertRow, b: AlertRow) =>
  urgency(a) - urgency(b) ||
  (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999") ||
  (a.name ?? a.summary).localeCompare(b.name ?? b.summary);

/** When it is due, in words and colour: red now, amber soon, plain later. */
export function When({ x, today }: { x: AlertRow; today: string }) {
  let text: string,
    tone = "";
  const days = x.due_on ? daysFrom(x.due_on, today) : 0;
  switch (x.bucket) {
    case "overdue":
      tone = "font-semibold text-danger";
      text =
        days < 0
          ? "Overdue " + plural(-days, "day", "days")
          : "Missed, not booked again";
      break;
    case "today":
      tone = "font-semibold text-foreground";
      text = "Due today";
      break;
    case "next_7":
      text = x.due_on ? weekday(x.due_on) : "This week";
      break;
    case "expired":
      tone = "font-semibold text-danger";
      text = "Expired " + formatDate(x.due_on);
      break;
    case "expiring":
      tone = "font-semibold text-warn";
      text = "Expires " + formatDate(x.due_on);
      break;
    case "low":
      tone = x.remaining
        ? "font-semibold text-warn"
        : "font-semibold text-danger";
      text = x.remaining
        ? plural(x.remaining, "left", "left") +
          (x.threshold != null ? ", low at " + x.threshold : "")
        : "Out of stock";
      break;
    default:
      text = x.due_on ? "Due " + formatDate(x.due_on) : "Needs a look";
  }
  return <span className={tone}>{text}</span>;
}

/** The line under When: what is due and where for a child; the batch for stock. */
export function detail(x: AlertRow) {
  if (x.patient_id)
    return joinParts([
      x.label === "Transfusion" ? "" : x.label,
      x.blood_group ? "Blood group " + groupText(x.blood_group) : "",
      placeName(x.place),
    ]);
  if (x.batch_no)
    return joinParts([
      "Batch " + x.batch_no,
      x.remaining != null ? plural(x.remaining, "unit", "units") + " left" : "",
    ]);
  return "";
}

/** Copies the parent's number so staff can dial it on their phone. */
export async function callParent(x: AlertRow) {
  const phone = x.phone ?? "";
  try {
    await navigator.clipboard.writeText(phone);
    toast.success(
      "Copied " + phoneText(phone) + ". Call the parent from your phone.",
    );
  } catch {
    toast("Parent's number: " + phoneText(phone));
  }
}

/** One worklist row: photo, name and reg no; when and what; one action on the right. */
export function WorkRow({
  x,
  today,
  open,
  action,
  menu,
}: {
  x: AlertRow;
  today: string;
  /** Opens the child's profile from the name, when allowed. */
  open?: () => void;
  action?: { label: string; run: () => void };
  /** Further actions (a ⋯ menu) after the main one. */
  menu?: ReactNode;
}) {
  const child = !!x.patient_id;
  // A row of a kind this screen does not know yet shows the server's summary.
  const known = child || !!x.batch_no || x.bucket === "low";
  const raw = (known && x.name) || x.summary;
  // Medicine names carry their strength ("Deferoxamine 500 mg").
  const name = child ? raw : spaceUnits(raw);
  const line = detail(x);
  return (
    <li
      id={targetOf(x)}
      tabIndex={-1}
      className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1.5fr)_11.5rem] items-center gap-x-4 gap-y-1 border-b py-3 outline-none last:border-b-0 focus-visible:bg-accent/60 max-sm:grid-cols-[minmax(0,1fr)_auto]"
    >
      <div className="flex min-w-0 items-center gap-3">
        {child && (
          <PersonAvatar
            name={name}
            mediaId={x.photo_id}
            size="md"
            lazy
            className="max-sm:hidden"
          />
        )}
        <div className="min-w-0">
          {open ? (
            <button
              type="button"
              onClick={open}
              className="max-w-full truncate text-left font-semibold text-foreground hover:underline focus-visible:underline focus-visible:outline-none"
            >
              {name}
            </button>
          ) : (
            <div className="truncate font-semibold text-foreground">{name}</div>
          )}
          <div className="text-sm text-muted-foreground tabular-nums">
            {child ? x.reg_no : "Medicine stock"}
          </div>
        </div>
      </div>
      <div className="min-w-0 text-sm max-sm:row-start-2">
        <When x={x} today={today} />
        {line && <div className="text-muted-foreground">{line}</div>}
        {x.contacts.length > 0 && (
          <div className="text-muted-foreground">
            Parent contacted {formatDateTime(x.contacts[0].contacted_at)}
            {x.contacts[0].notes ? ": " + x.contacts[0].notes : ""}
          </div>
        )}
      </div>
      <div
        className={cn(
          "flex items-center justify-end gap-1 justify-self-end max-sm:row-span-2",
        )}
      >
        {action && (
          <Button variant="outline" size="sm" onClick={action.run}>
            {action.label}
          </Button>
        )}
        {menu}
      </div>
    </li>
  );
}

/** Rows a worklist draws before "Show all": enough for a morning, quick on a large clinic. */
export const FIRST_ROWS = 50;

/**
 * The first FIRST_ROWS rows, or all of them once asked for. The bell's target row is always
 * drawn: a target further down shows the whole list. `reset` starts capped again (a new filter).
 */
export function useCapped<T>(
  rows: T[],
  id: (x: T) => string,
  target?: string,
  reset = "",
) {
  const [openFor, setOpenFor] = useState<string>();
  const asked = openFor === reset;
  const wanted =
    !!target &&
    rows.length > FIRST_ROWS &&
    rows.slice(FIRST_ROWS).some((x) => id(x) === target);
  const all = asked || wanted || rows.length <= FIRST_ROWS;
  return {
    shown: all ? rows : rows.slice(0, FIRST_ROWS),
    hidden: all ? 0 : rows.length - FIRST_ROWS,
    showAll: () => setOpenFor(reset),
  };
}

/**
 * "Show all 812": draws the rest of a capped list and moves focus to the first row it
 * added, so keyboard users carry on where the list used to end.
 */
export function ShowAll({
  total,
  hidden,
  showAll,
  firstAdded,
  label,
}: {
  total: number;
  hidden: number;
  showAll: () => void;
  /** Element id of the first row drawn by the press. */
  firstAdded?: string;
  label: string;
}) {
  const pressed = useRef(false);
  useEffect(() => {
    if (hidden || !pressed.current) return;
    pressed.current = false;
    if (firstAdded) document.getElementById(firstAdded)?.focus();
  }, [hidden, firstAdded]);
  if (!hidden) return null;
  return (
    <div className="pt-2">
      <Button
        variant="outline"
        size="sm"
        aria-label={`Show all ${total} in ${label}`}
        onClick={() => {
          pressed.current = true;
          showAll();
        }}
      >
        Show all {total}
      </Button>
    </div>
  );
}

/**
 * A worklist section: heading, how many in plain muted text, then the first FIRST_ROWS rows
 * and "Show all N" for the rest. The bell's target row is drawn even when further down.
 */
export function Section({
  title,
  count,
  rows,
  row,
  target,
}: {
  title: string;
  count: string;
  rows: AlertRow[];
  row: (x: AlertRow) => ReactNode;
  /** Row the bell points at (alerts/<queue>/<id>). */
  target?: string;
}) {
  const { shown, hidden, showAll } = useCapped(rows, targetOf, target);
  return (
    <section className="grid gap-1" aria-label={title}>
      <div className="flex items-baseline gap-3 border-b pb-2">
        <h2 className="text-lead font-semibold text-foreground">{title}</h2>
        <span className="text-sm text-muted-foreground">{count}</span>
      </div>
      <ul>{shown.map(row)}</ul>
      <ShowAll
        total={rows.length}
        hidden={hidden}
        showAll={showAll}
        firstAdded={rows[FIRST_ROWS] ? targetOf(rows[FIRST_ROWS]) : undefined}
        label={title}
      />
    </section>
  );
}

/** The alert rows for a filter; `rows` stays undefined while the first load runs. */
export function useAlertRows(path: string) {
  const [state, set] = useState<{
    path: string;
    rows?: AlertRow[];
    error?: string;
  }>();
  const [tick, bump] = useState(0);
  useEffect(() => {
    let live = true;
    const lookup = new AbortController();
    request<AlertRow[]>(
      path,
      "GET",
      undefined,
      undefined,
      undefined,
      lookup.signal,
    )
      .then((r) => live && set({ path, rows: r.data }))
      .catch((e) => live && set({ path, error: (e as Error).message }));
    return () => {
      live = false;
      lookup.abort();
    };
  }, [path, tick]);
  useEffect(() => {
    const changed = () => bump((n) => n + 1);
    window.addEventListener("records-changed", changed);
    return () => window.removeEventListener("records-changed", changed);
  }, []);
  const current = state?.path === path ? state : undefined;
  return {
    rows: current?.rows,
    error: current?.error,
    refresh: () => bump((n) => n + 1),
  };
}
