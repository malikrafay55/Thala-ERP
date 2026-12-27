import { Table as EmbeddedTable } from "@/shared/ui/table";
import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "@/shared/ui/toast";
import { Button } from "../../../shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { PersonAvatar } from "../../../shared/ui/PersonAvatar";
import { ScreenHeader, Notice } from "../../../shared/ui/ScreenHeader";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { field, today, val } from "../../../shared/ui/Care";
import { useEmergency } from "../../../shared/ui/License";
import { request } from "../../../shared/api/client";
import { ConfirmDialog, confirmAction } from "../../../shared/ui/ConfirmDialog";
import type { LeaveDetail } from "../../../shared/ui/leave";
import { useList } from "../../../shared/hooks/useList";
import { formatDate, formatMonth } from "../../../shared/format";
import { cn } from "../../../shared/ui/utils";
import type {
  Attendance,
  AttendanceInput,
  AttendanceSummary,
  PayrollRun,
  PayrollUndo,
  Staff,
} from "../../../shared/api/generated";
import { statusWord } from "./Staff";

/** Day codes in the order a click moves through them. */
export const CODES: { value: string; code: string; word: string }[] = [
  { value: "present", code: "P", word: "Present" },
  { value: "absent", code: "A", word: "Absent" },
  { value: "paid_leave", code: "PL", word: "Paid leave" },
  { value: "half_day", code: "H", word: "Half day" },
  { value: "public_holiday", code: "PH", word: "Public holiday" },
  { value: "weekly_off", code: "Off", word: "Weekly off" },
];
const byValue = Object.fromEntries(CODES.map((c) => [c.value, c]));
const next = (v: string | undefined) =>
  CODES[(CODES.findIndex((c) => c.value === v) + 1) % CODES.length].value;
const STYLE: Record<string, string> = {
  present: "text-muted-foreground",
  absent: "bg-danger-surface font-semibold text-danger",
  paid_leave: "bg-info-surface font-semibold text-info",
  half_day: "bg-warn-surface font-semibold text-warn",
  public_holiday: "font-semibold text-primary",
  weekly_off: "text-muted-foreground",
};
const LEGEND_STYLE: Record<string, string> = {
  present: "font-medium text-foreground",
  absent: "font-semibold text-danger",
  paid_leave: "font-semibold text-info",
  half_day: "font-semibold text-warn",
  public_holiday: "font-semibold text-primary",
  weekly_off: "font-medium text-foreground",
};
const WEEKDAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
const LETTER = ["S", "M", "T", "W", "T", "F", "S"];
const DAY_NAME = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
/** Summary columns, from GET /attendance/summary. */
const TOTALS: {
  code: string;
  word: string;
  key: "present" | "absent" | "paid_leave" | "half_days" | "public_holidays";
}[] = [
  { code: "P", word: "Present", key: "present" },
  { code: "A", word: "Absent", key: "absent" },
  { code: "PL", word: "Paid leave", key: "paid_leave" },
  { code: "H", word: "Half day", key: "half_days" },
  { code: "PH", word: "Public holiday", key: "public_holidays" },
];

function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}
const weekday = (iso: string) => new Date(iso + "T00:00:00Z").getUTCDay();

/**
 * Attendance for one month: a row per person, a box per day. Click a box to move it
 * through P, A, PL, H, PH, Off. The server says whether the month is locked by an
 * approved salary; the grid stays read only until it knows.
 */
export function AttendanceGrid({
  write: allowed,
  superAdmin = false,
  salaries,
}: {
  write: boolean;
  superAdmin?: boolean;
  /** Opens Salaries (from the locked notice). */
  salaries?: () => void;
}) {
  const emergency = useEmergency();
  const now = today();
  const thisMonth = now.slice(0, 7);
  const [month, setMonth] = useState(thisMonth),
    staff = useList<Staff[]>("/staff?sort=name"),
    summary = useList<AttendanceSummary>(
      "/attendance/summary?month=" + month,
      false,
    ),
    marks = useList<Attendance[]>("/attendance?month=" + month, false),
    runs = useList<PayrollRun[]>("/payroll-runs?sort=date"),
    [entries, change] = useState<Record<string, AttendanceInput>>({}),
    [message, tell] = useState(""),
    [busy, setBusy] = useState(false),
    [undoing, setUndoing] = useState(false),
    // The month asked for while marks are unsaved: save or discard them first.
    [switchTo, setSwitchTo] = useState<string>();
  const locked = summary.data?.locked ?? true;
  const write = allowed && !emergency && !!summary.data && !locked;
  const offDay = WEEKDAYS.indexOf(summary.data?.weekly_off_day ?? "sunday");
  const offName = offDay >= 0 ? DAY_NAME[offDay] + "s" : "";
  const dirty = Object.keys(entries).length > 0;
  const changedDays = Object.keys(entries).length;
  // Unsaved marks: leaving the screen or closing Thalas asks first.
  useEffect(() => {
    if (!dirty) return;
    const leave = (e: Event) => {
      e.preventDefault();
      const { retry } = (e as CustomEvent<LeaveDetail>).detail;
      void confirmAction({
        title: "Leave attendance without saving?",
        description: `${changedDays === 1 ? "1 change" : changedDays + " changes"} in ${formatMonth(month)} are not saved. Leaving discards them.`,
        confirmLabel: "Discard and leave",
        cancelLabel: "Stay",
        destructive: true,
      }).then((yes) => {
        if (!yes) return;
        change({});
        retry();
      });
    };
    const unload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("leave-form", leave);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("leave-form", leave);
      window.removeEventListener("beforeunload", unload);
    };
  }, [dirty, changedDays, month]);
  function goMonth(to: string) {
    tell("");
    if (dirty) setSwitchTo(to);
    else setMonth(to);
  }
  const approvedRun = runs.data?.find(
    (r) => r.month === month && r.status === "approved",
  );

  const dates = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return Array.from(
      { length: n },
      (_, i) => month + "-" + String(i + 1).padStart(2, "0"),
    );
  }, [month]);
  const saved = useMemo(
    () => new Map((marks.data ?? []).map((x) => [x.staff_id + x.work_date, x])),
    [marks.data],
  );
  // People shown: everyone except those who had left before this month began.
  const people = useMemo(
    () =>
      (staff.data ?? []).filter(
        (x) =>
          x.joined_on <= dates[dates.length - 1] &&
          (x.status !== "resigned" ||
            (marks.data ?? []).some((m) => m.staff_id === x.id)),
      ),
    [staff.data, marks.data, dates],
  );
  const totals = new Map(
    (summary.data?.rows ?? []).map((r) => [r.staff_id, r]),
  );

  const editable = (x: Staff, d: string) =>
    write &&
    !busy &&
    d <= now &&
    d >= x.joined_on &&
    !(x.status === "resigned" && !saved.has(x.id + d));
  const valueOf = (x: Staff, d: string) =>
    entries[x.id + d]?.status ?? saved.get(x.id + d)?.status;

  function set(x: Staff, d: string, status: string, into = entries) {
    const k = x.id + d,
      original = saved.get(k)?.status,
      out = { ...into };
    if (status === original) delete out[k];
    else out[k] = { staff_id: x.id, work_date: d, status };
    return out;
  }
  function cycle(x: Staff, d: string) {
    if (!editable(x, d)) return;
    change(set(x, d, next(valueOf(x, d))));
    tell("");
  }
  function fill() {
    let out = entries,
      n = 0;
    for (const x of people) {
      if (x.status !== "active") continue;
      for (const d of dates) {
        if (!editable(x, d) || valueOf(x, d)) continue;
        out = set(x, d, weekday(d) === offDay ? "weekly_off" : "present", out);
        n++;
      }
    }
    change(out);
    tell(
      n
        ? `Working days are filled in as present${offName ? ` and ${offName} as weekly off` : ""}. Days already marked were skipped. Check them, then save.`
        : "Every day up to today is already marked.",
    );
  }
  function holiday(d: string) {
    let out = entries,
      n = 0;
    for (const x of people)
      if (editable(x, d)) {
        out = set(x, d, "public_holiday", out);
        n++;
      }
    change(out);
    tell(
      `${formatDate(d)} is marked as a public holiday for ${n} ${n === 1 ? "person" : "people"}. Save to keep it.`,
    );
  }
  async function save() {
    setBusy(true);
    let ok = false;
    try {
      await request("/attendance", "PUT", {
        month,
        entries: Object.values(entries),
      });
      change({});
      marks.refresh();
      summary.refresh();
      tell("Attendance saved");
      ok = true;
      toast.success("Saved", {
        description: `Attendance for ${formatMonth(month)} is saved.`,
      });
    } catch (e) {
      tell((e as Error).message);
    } finally {
      setBusy(false);
    }
    return ok;
  }

  const loadError = staff.error || summary.error || marks.error;
  const description = !summary.data
    ? `${formatMonth(month)} attendance.`
    : locked
      ? `${formatMonth(month)} attendance, as used for salary.`
      : write
        ? "Click a day to change it. Days after today cannot be marked yet."
        : `${formatMonth(month)} attendance. You can view it; ask an administrator to make changes.`;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ScreenHeader
        title="Attendance"
        description={description}
        actions={
          write && (
            <>
              <Button
                variant="outline"
                disabled={busy || !!loadError}
                onClick={fill}
              >
                Fill working days present
              </Button>
              <Button disabled={busy || !dirty} onClick={() => void save()}>
                {busy ? "Saving…" : "Save attendance"}
              </Button>
            </>
          )
        }
      />
      {summary.data?.locked && (
        <Notice
          tone="warn"
          title={
            summary.data.lock_message ??
            `Salary for ${formatMonth(month)} is approved. Undo it to change attendance.`
          }
          action={
            <div className="flex flex-wrap gap-2">
              {salaries && (
                <Button variant="outline" size="sm" onClick={salaries}>
                  Go to salaries
                </Button>
              )}
              {superAdmin && approvedRun && !emergency && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setUndoing(true)}
                >
                  Undo approval
                </Button>
              )}
            </div>
          }
        >
          Attendance is read only while the salary is approved.
        </Notice>
      )}
      {loadError && (
        <p role="alert" className="text-danger">
          {loadError}
        </p>
      )}
      {write && month === thisMonth && marks.data && weekday(now) === offDay ? (
        // The weekly off day is already marked off for everyone; nobody is asked to mark it.
        <p className="text-muted-foreground" data-off-today>
          Today is the weekly off day. Staff who came in can be marked in the
          grid below.
        </p>
      ) : (
        write &&
        month === thisMonth &&
        marks.data && (
          <MarkToday
            day={now}
            people={people.filter((x) => editable(x, now))}
            value={(x) => valueOf(x, now)}
            choose={(x, status) => {
              change((e) => set(x, now, status, e));
              tell("");
            }}
          />
        )
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Previous month"
            disabled={busy}
            onClick={() => goMonth(shiftMonth(month, -1))}
          >
            <ChevronLeft className="size-4" aria-hidden />
          </Button>
          <h2
            className="min-w-40 text-center text-lead font-semibold whitespace-nowrap"
            aria-live="polite"
          >
            {formatMonth(month)}
          </h2>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Next month"
            disabled={busy || month >= thisMonth}
            onClick={() => goMonth(shiftMonth(month, 1))}
          >
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          {CODES.map((c, i) => (
            <span key={c.value} className={cn(i > 0 && "ml-3")}>
              <span className={LEGEND_STYLE[c.value]}>{c.code}</span> {c.word}
            </span>
          ))}
          <span className="ml-3">
            Empty boxes are not marked yet.
            {offName && ` Shaded days are ${offName}.`}
          </span>
        </p>
      </div>
      <div
        className={cn(
          "overflow-x-auto rounded-lg border bg-card",
          locked && summary.data && "opacity-90",
        )}
        role="region"
        aria-label="Attendance grid"
        data-unsaved={dirty ? "true" : undefined}
        tabIndex={0}
      >
        <EmbeddedTable
          embedded
          className="w-full border-collapse text-sm"
          aria-busy={!summary.data || !marks.data || undefined}
        >
          <thead>
            <tr className="bg-muted/50">
              <th
                scope="col"
                className="sticky left-0 z-10 min-w-40 bg-muted px-3 py-2 text-left font-medium text-muted-foreground"
              >
                Staff
              </th>
              {dates.map((d) => {
                const wd = weekday(d),
                  off = wd === offDay,
                  day = Number(d.slice(-2)),
                  canHoliday =
                    write && d <= now && people.some((x) => editable(x, d));
                const label = (
                  <>
                    <span
                      className={cn(
                        "block tabular-nums",
                        !off && d <= now && "font-medium text-foreground/80",
                        d === now &&
                          "font-bold text-foreground underline decoration-2 underline-offset-4",
                      )}
                    >
                      {day}
                    </span>
                    <span className="block text-[0.75rem]">{LETTER[wd]}</span>
                  </>
                );
                return (
                  <th
                    key={d}
                    scope="col"
                    data-date={d}
                    className={cn(
                      "w-[1.5rem] min-w-[1.5rem] px-0 py-1 text-center leading-tight font-normal text-muted-foreground",
                      off && "bg-off-surface",
                    )}
                    title={`${DAY_NAME[wd]} ${formatDate(d)}`}
                  >
                    {canHoliday ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label={`${DAY_NAME[wd]} ${formatDate(d)}, mark the whole day`}
                            className="w-full rounded py-0.5 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                          >
                            {label}
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="center" className="w-60">
                          <DropdownMenuLabel className="font-normal text-muted-foreground">
                            {DAY_NAME[wd]} {formatDate(d)}
                          </DropdownMenuLabel>
                          <DropdownMenuItem onSelect={() => holiday(d)}>
                            Mark as public holiday for everyone
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : (
                      label
                    )}
                  </th>
                );
              })}
              <th
                scope="col"
                className="sticky right-0 z-10 bg-muted px-2 py-2 font-medium text-muted-foreground"
              >
                <span className="sr-only">Saved totals</span>
                <span
                  aria-hidden
                  className="grid grid-cols-5 gap-x-0.5 text-center"
                >
                  {TOTALS.map((t) => (
                    <span key={t.code} title={t.word} className="w-5">
                      {t.code}
                    </span>
                  ))}
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {people.map((x) => {
              const t = totals.get(x.id);
              return (
                <tr
                  key={x.id}
                  className="border-t dark:border-input"
                  data-staff={x.name}
                >
                  <th
                    scope="row"
                    className="sticky left-0 z-10 bg-card px-3 py-1 text-left font-normal"
                  >
                    <div className="flex items-center gap-2.5">
                      <PersonAvatar
                        name={x.name}
                        mediaId={x.media_ids.at(-1)}
                        size="xs"
                        lazy
                      />
                      <div className="min-w-0 leading-tight">
                        <div className="max-w-36 truncate font-medium whitespace-nowrap">
                          {x.name}
                        </div>
                        <div className="max-w-36 truncate text-caption whitespace-nowrap text-muted-foreground">
                          {x.designation}
                          {x.status !== "active" && (
                            <span className="text-warn">
                              , {statusWord(x.status).toLowerCase()}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </th>
                  {dates.map((d) => {
                    const v = valueOf(x, d),
                      c = v ? byValue[v] : undefined,
                      can = editable(x, d),
                      off = weekday(d) === offDay,
                      changed = !!entries[x.id + d],
                      when = `${Number(d.slice(-2))} ${formatMonth(month).split(" ")[0]}`;
                    return (
                      <td
                        key={d}
                        className={cn(
                          "p-0 text-center",
                          off && "bg-off-surface",
                        )}
                      >
                        <button
                          type="button"
                          disabled={!can}
                          onClick={() => cycle(x, d)}
                          data-date={d}
                          aria-label={`${x.name}, ${when}: ${c?.word ?? "Not marked"}`}
                          title={`${x.name}, ${when}: ${c?.word ?? "Not marked"}${!can && d > now ? ", not yet" : ""}${changed ? ", not saved" : ""}`}
                          className={cn(
                            "h-9 w-full text-[0.75rem] tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset enabled:hover:bg-accent disabled:cursor-not-allowed",
                            !v &&
                              can &&
                              !off &&
                              "outline-1 -outline-offset-[7px] outline-input outline-dashed dark:outline-muted-foreground",
                            v && STYLE[v],
                            changed &&
                              "underline decoration-2 underline-offset-2",
                          )}
                        >
                          {c?.code}
                        </button>
                      </td>
                    );
                  })}
                  <td className="sticky right-0 z-10 bg-card px-2 text-right">
                    {t && (
                      <>
                        <span className="sr-only">
                          {TOTALS.map((k) => `${k.word} ${t[k.key]}`).join(
                            ", ",
                          )}
                        </span>
                        <span
                          aria-hidden
                          data-totals
                          className="grid grid-cols-5 gap-x-0.5 text-center tabular-nums"
                        >
                          {TOTALS.map((k) => (
                            <span
                              key={k.code}
                              className={cn(
                                "w-5",
                                t[k.key] === 0 && "text-muted-foreground",
                              )}
                            >
                              {t[k.key]}
                            </span>
                          ))}
                        </span>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </EmbeddedTable>
      </div>
      {staff.data && !people.length && (
        <p className="text-muted-foreground">
          No staff for {formatMonth(month)}. Add staff on the Staff screen to
          mark attendance.
        </p>
      )}
      <p className="text-sm text-muted-foreground" role="status">
        {message ||
          (dirty
            ? "You have changes that are not saved yet. Underlined days are not saved."
            : summary.data?.locked
              ? ""
              : "Totals on the right are the saved days. Click a date at the top to mark the whole day as a public holiday.")}
      </p>
      {write && dirty && (
        <div>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              change({});
              tell("");
            }}
          >
            Discard changes
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={!!switchTo}
        onOpenChange={(o) => !o && setSwitchTo(undefined)}
        title={`Save the changes to ${formatMonth(month)} first?`}
        description={`${changedDays === 1 ? "1 change is" : changedDays + " changes are"} not saved yet. Save them before going to ${switchTo ? formatMonth(switchTo) : "the other month"}, or discard them.`}
        confirmLabel="Save and go on"
        cancelLabel="Stay"
        busy={busy}
        onConfirm={async () => {
          const to = switchTo;
          if (!(await save())) {
            setSwitchTo(undefined);
            return;
          }
          setSwitchTo(undefined);
          if (to) setMonth(to);
        }}
      >
        <Button
          variant="outline"
          className="justify-self-start"
          disabled={busy}
          onClick={() => {
            const to = switchTo;
            change({});
            setSwitchTo(undefined);
            if (to) setMonth(to);
          }}
        >
          Discard changes
        </Button>
      </ConfirmDialog>
      {undoing && approvedRun && (
        <FormSheet
          title={`Undo salary approval for ${formatMonth(month)}`}
          submitLabel="Undo approval"
          close={() => setUndoing(false)}
          save={async (f) => {
            await request(
              "/payroll-runs/" + approvedRun.id + "/undo",
              "POST",
              { reason: val(f, "reason") } satisfies PayrollUndo,
              approvedRun.updated_at,
            );
            setUndoing(false);
            toast.success("Salary approval undone", {
              description: `Attendance for ${formatMonth(month)} can be changed again.`,
            });
            runs.refresh();
            summary.refresh();
          }}
        >
          <p>
            The salary entry in the cash book is cancelled and kept, and
            attendance for {formatMonth(month)} can be changed again. Make a new
            salary draft afterwards.
          </p>
          {field("reason", "Reason")}
        </FormSheet>
      )}
    </div>
  );
}

/** The four marks offered on a normal working day, with their keys. */
const TODAY_CHOICES: { value: string; word: string; key: string }[] = [
  { value: "present", word: "Present", key: "p" },
  { value: "absent", word: "Absent", key: "a" },
  { value: "half_day", word: "Half day", key: "h" },
  { value: "paid_leave", word: "Leave", key: "l" },
];
const TODAY_STYLE: Record<string, string> = {
  present: "border-primary bg-primary text-primary-foreground",
  absent: "border-danger bg-danger-surface text-danger",
  half_day: "border-warn bg-warn-surface text-warn",
  paid_leave: "border-info bg-info-surface text-info",
};

/**
 * Mark today: one row per person who can be marked today, with one large choice of
 * Present, Absent, Half day or Leave. Keys P, A, H and L choose and move to the next
 * person; Up and Down move between people, Left and Right between choices.
 */
export function MarkToday({
  people,
  value,
  choose,
  day,
}: {
  people: Staff[];
  value: (x: Staff) => string | undefined;
  choose: (x: Staff, status: string) => void;
  day: string;
}) {
  const focusRow = (i: number) =>
    document
      .querySelector<HTMLElement>(`[data-today-row="${i}"]`)
      ?.focus({ preventScroll: false });
  if (!people.length) return null;
  const marked = people.filter((x) => value(x)).length;
  return (
    <section
      aria-labelledby="mark-today"
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="mark-today" className="text-lead font-semibold">
          Mark today, {formatDate(day)}
        </h2>
        <p className="text-sm text-muted-foreground">
          {marked} of {people.length} marked. Keys P, A, H and L choose, arrow
          keys move.
        </p>
      </div>
      <div className="divide-y rounded-lg border bg-card dark:divide-input dark:border-input">
        {people.map((x, i) => {
          const v = value(x);
          const pick = (status: string) => {
            choose(x, status);
          };
          return (
            <div
              key={x.id}
              role="radiogroup"
              aria-label={`${x.name}, today`}
              tabIndex={0}
              data-today-row={i}
              data-today-staff={x.name}
              className="flex flex-wrap items-center gap-3 px-4 py-2.5 outline-none focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              onKeyDown={(e) => {
                if (e.ctrlKey || e.altKey || e.metaKey) return;
                const k = e.key.toLowerCase();
                const hit = TODAY_CHOICES.find((c) => c.key === k);
                if (hit) {
                  e.preventDefault();
                  pick(hit.value);
                  focusRow(Math.min(i + 1, people.length - 1));
                } else if (k === "arrowdown" || k === "arrowup") {
                  e.preventDefault();
                  focusRow(
                    Math.max(
                      0,
                      Math.min(
                        people.length - 1,
                        i + (k === "arrowdown" ? 1 : -1),
                      ),
                    ),
                  );
                } else if (k === "arrowright" || k === "arrowleft") {
                  e.preventDefault();
                  const at = TODAY_CHOICES.findIndex((c) => c.value === v);
                  const step = k === "arrowright" ? 1 : -1;
                  const n =
                    at < 0
                      ? step > 0
                        ? 0
                        : TODAY_CHOICES.length - 1
                      : (at + step + TODAY_CHOICES.length) %
                        TODAY_CHOICES.length;
                  pick(TODAY_CHOICES[n].value);
                }
              }}
            >
              <div className="flex min-w-0 flex-1 basis-48 items-center gap-2.5">
                <PersonAvatar
                  name={x.name}
                  mediaId={x.media_ids.at(-1)}
                  size="xs"
                  lazy
                />
                <div className="min-w-0 leading-tight">
                  <div className="truncate font-medium">{x.name}</div>
                  <div className="truncate text-caption text-muted-foreground">
                    {x.designation}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {TODAY_CHOICES.map((c) => {
                  const on = v === c.value;
                  return (
                    <button
                      key={c.value}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      tabIndex={-1}
                      onClick={() => pick(c.value)}
                      className={cn(
                        "h-10 min-w-24 rounded-md border px-4 text-body font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                        on
                          ? TODAY_STYLE[c.value]
                          : "border-input bg-background text-foreground hover:bg-accent dark:border-muted-foreground/50",
                      )}
                    >
                      {c.word}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
