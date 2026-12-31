// The cards on Home. Each one renders only what its data holds; Home decides which cards an
// account sees from its grants.
import { Fragment, useState, type ReactNode } from "react";
import {
  CircleCheck,
  MoreHorizontal,
  Plus,
  TriangleAlert,
  UserPlus,
  Check,
} from "lucide-react";
import type {
  AlertRow,
  Balance,
  CategorySpend,
  DemandRow,
  HomeToday,
  MonthSoFar,
  Pledge,
  PledgeDue,
  QueueRow,
  SetupStep,
} from "../../shared/api/generated";
import {
  formatDate,
  formatMonth,
  isoToday,
  keepDates,
} from "../../shared/format/date";
import { rupees } from "../../shared/format/figures";
import { pledgeOwed, plural, spaceUnits } from "../../shared/format/text";
import { Button } from "../../shared/ui/button";
import { ConfirmDialog } from "../../shared/ui/ConfirmDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../shared/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../shared/ui/dropdown-menu";
import { Input } from "../../shared/ui/input";
import { Skeleton } from "../../shared/ui/skeleton";
import { Textarea } from "../../shared/ui/textarea";
import { cn } from "../../shared/ui/utils";
import { Spark, Strip, StripAxis, Weeks } from "./charts";
import {
  addDays,
  bloodLine,
  clock,
  daysTo,
  firstShort,
  followAction,
  followText,
  followTone,
  groupName,
  hb1,
  hbTone,
  isOffDay,
  minutesSince,
  shortDay,
} from "./rules";

/** A link-styled button: every row and count on Home opens its record through one of these. */
export function Go({
  children,
  onClick,
  className,
  label,
}: {
  children: ReactNode;
  onClick?: () => void;
  className?: string;
  label?: string;
}) {
  if (!onClick) return <span className={className}>{children}</span>;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        "cursor-pointer rounded-sm font-medium whitespace-nowrap text-link underline-offset-3 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        className,
      )}
    >
      {children}
    </button>
  );
}
/** The key a button answers to, as plain muted text after its label. */
export const Key = ({ k, on }: { k: string; on?: boolean }) => (
  <span
    className={cn(
      "text-caption font-normal",
      on ? "text-primary-foreground/85" : "text-muted-foreground",
    )}
  >
    {k}
  </span>
);

export function Card({
  title,
  label,
  count,
  side,
  footer,
  children,
  className,
  busy,
}: {
  title: string;
  label?: string;
  count?: ReactNode;
  side?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  busy?: boolean;
}) {
  return (
    <section
      aria-label={label ?? title}
      aria-busy={busy || undefined}
      className={cn("min-w-0 rounded-lg border bg-card", className)}
    >
      <header className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 px-4 pt-3 pb-2">
        <h2 className="text-lead font-semibold">{title}</h2>
        {count && <span className="text-caption tabular-nums">{count}</span>}
        {side && <span className="ml-auto">{side}</span>}
      </header>
      {children}
      {footer && (
        <footer className="flex items-center gap-4 border-t px-4 py-2.5">
          {footer}
        </footer>
      )}
    </section>
  );
}

const th =
  "border-y px-[5px] py-1.5 text-left text-caption font-medium whitespace-nowrap text-muted-foreground first:pl-4 last:pr-4";
const td = "border-b px-[5px] py-[7px] align-middle first:pl-4 last:pr-4";

/** A further step on a queue row, offered from its More menu. */
export type RowStep = { label: string; run: () => void };

/** When a child came in: "since 9:15 am", or with the day for an earlier one. */
function since(stamp: string | null, today: string, word: string) {
  const day = stamp ? isoToday(Date.parse(stamp)) : today;
  return (
    word +
    " " +
    (day === today ? "" : formatDate(day).replace(/ \d{4}$/, "") + ", ") +
    clock(stamp)
  );
}

/**
 * Today's queue: waiting, in the chair, not here yet, the last two weeks' bookings not here today
 * (collapsed) and done, each with one action and, where there is one, a More menu with the rest.
 */
export function QueueCard({
  today,
  now,
  guide,
  open,
  act,
  steps,
  busy,
  listAll,
  findDonor,
  canAct,
}: {
  today: HomeToday;
  now: number;
  guide: { low: number; high: number; band: boolean };
  open?: (r: QueueRow) => void;
  act: (r: QueueRow) => void;
  /** The further steps of a row (undo, donor arrived). */
  steps?: (r: QueueRow) => RowStep[];
  /** Rows with a step on its way to the server: their buttons wait. */
  busy?: (r: QueueRow) => boolean;
  listAll?: () => void;
  findDonor?: () => void;
  canAct: boolean;
}) {
  const [all, setAll] = useState(false);
  const [late, setLate] = useState(false);
  const { counts, rows } = today;
  const waiting = rows.filter((r) => r.state === "waiting"),
    chair = rows.filter((r) => r.state === "in_chair"),
    notHere = rows.filter((r) => r.state === "not_here"),
    overdue = rows.filter((r) => r.state === "overdue"),
    done = rows.filter((r) => r.state === "done");
  const shownNotHere = all ? notHere : notHere.slice(0, 3);
  const total = Math.max(
    1,
    counts.done + counts.in_chair + counts.waiting + counts.not_here,
  );
  const pc = (n: number) => (n / total) * 100 + "%";
  const group = (name: string, n: number, note?: ReactNode) => (
    <tr>
      <td
        colSpan={6}
        className="border-b bg-muted px-4 py-1 text-caption font-semibold text-muted-foreground"
      >
        {name}{" "}
        <span className="font-normal">
          {n}
          {note && <>, {note}</>}
        </span>
      </td>
    </tr>
  );
  const row = (r: QueueRow, first = false) => {
    const blood = bloodLine(r);
    const last = r.hb_recent[r.hb_recent.length - 1];
    const label =
      r.state === "waiting"
        ? "Start visit"
        : r.state === "in_chair"
          ? "Finish visit"
          : r.state === "not_here" || r.state === "overdue"
            ? "Mark arrived"
            : "View";
    let wait: ReactNode;
    if (r.state === "waiting" || r.state === "in_chair") {
      const from = r.state === "waiting" ? r.arrived_at : r.started_at;
      const m = minutesSince(from, now);
      wait = (
        <>
          <b
            className={cn(
              "block text-lead leading-tight font-bold tabular-nums",
              r.state === "in_chair" ? "text-info" : m >= 45 && "text-warn",
            )}
          >
            {m} min
          </b>
          <small className="text-caption text-muted-foreground">
            {since(from, today.date, r.state === "waiting" ? "since" : "from")}
          </small>
        </>
      );
    } else
      wait = (
        <small
          className={cn(
            "text-caption",
            r.state === "overdue" ? "text-danger" : "text-muted-foreground",
          )}
        >
          {r.state === "done"
            ? "Done"
            : r.state === "overdue" && r.due_on
              ? "Due " + shortDay(r.due_on)
              : "Booked"}
        </small>
      );
    const more = steps?.(r) ?? [];
    const waits = busy?.(r) ?? false;
    const village = r.place.split(", ")[0];
    return (
      <tr
        key={r.transfusion_id}
        className={cn(first && "bg-info-surface/70")}
        data-state={r.state}
      >
        <td className={cn(td, "whitespace-nowrap")}>{wait}</td>
        <td className={td}>
          <Go
            onClick={open ? () => open(r) : undefined}
            className="block max-w-[12rem] truncate text-left font-semibold text-foreground"
            label={"Open " + r.name + "'s profile"}
          >
            {r.name}
          </Go>
          <small
            className="block text-caption whitespace-nowrap text-muted-foreground"
            title={r.reg_no + ", " + village}
          >
            {r.reg_no}
          </small>
        </td>
        <td className={cn(td, "font-bold")}>{groupName(r.blood_group)}</td>
        <td className={td}>
          <div className="flex items-center gap-2">
            <Spark values={r.hb_recent} {...guide} />
            {last != null && (
              <span
                className={cn(
                  "min-w-[2.2em] font-bold tabular-nums",
                  hbTone(last, guide.low),
                )}
              >
                {hb1(last)}
              </span>
            )}
          </div>
        </td>
        <td className={cn(td, "leading-snug")}>
          <span
            className={cn(
              "block max-w-[10rem] truncate",
              blood.tone === "danger" && "font-semibold text-danger",
            )}
            title={blood.main}
          >
            {blood.main}
          </span>
          {blood.sub && (
            <small
              className={cn(
                "block text-caption whitespace-nowrap",
                blood.tone === "warn" ? "text-warn" : "text-muted-foreground",
              )}
            >
              {blood.sub}
            </small>
          )}
          {blood.tone === "danger" && findDonor && (
            <Go onClick={findDonor} className="block text-caption">
              Find a donor
            </Go>
          )}
        </td>
        <td className={cn(td, "text-right whitespace-nowrap")}>
          <div className="inline-flex items-center gap-1">
            {(canAct || r.state === "done") && (
              <Button
                size="sm"
                variant={first ? "default" : "outline"}
                className="h-[30px] px-2.5 text-caption"
                onClick={() => act(r)}
                disabled={waits}
                aria-label={label + ", " + r.name}
              >
                {label}
              </Button>
            )}
            {more.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={waits}
                    aria-label={"More for " + r.name}
                  >
                    <MoreHorizontal className="size-4" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  {more.map((m) => (
                    <DropdownMenuItem key={m.label} onSelect={m.run}>
                      {m.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </td>
      </tr>
    );
  };
  const more = notHere.length - shownNotHere.length;
  return (
    <Card
      title="Today's queue"
      count={
        <span className="text-muted-foreground">
          {[
            counts.done + " done",
            counts.in_chair + " in the chair",
            counts.waiting + " waiting",
            counts.not_here + " not here yet",
          ].join(", ")}
        </span>
      }
      side={listAll && <Go onClick={listAll}>Open today's list</Go>}
    >
      <div
        aria-hidden
        className="mx-4 mb-1 flex h-2 gap-0.5 overflow-hidden rounded bg-off-surface"
      >
        <span style={{ width: pc(counts.done) }} className="bg-ok" />
        <span style={{ width: pc(counts.in_chair) }} className="bg-info" />
        <span style={{ width: pc(counts.waiting) }} className="bg-warn" />
      </div>
      <div className="mx-4 mb-2 flex flex-wrap gap-4 text-caption text-muted-foreground">
        {[
          ["Done", "bg-ok"],
          ["In the chair", "bg-info"],
          ["Waiting", "bg-warn"],
          ["Not here", "bg-off-surface ring-1 ring-input ring-inset"],
        ].map(([n, c]) => (
          <span key={n} className="inline-flex items-center gap-1.5">
            <i className={cn("inline-block size-2.5 rounded-xs", c)} />
            {n}
          </span>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>Wait</th>
              <th className={th}>Child</th>
              <th className={th}>Group</th>
              <th className={th}>Hb, last 6 visits</th>
              <th className={th}>Blood</th>
              <th className={th}>
                <span className="sr-only">Action</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {waiting.length > 0 &&
              group("Waiting", waiting.length, "in order of arrival")}
            {waiting.map((r, i) => row(r, i === 0))}
            {chair.length > 0 && group("In the chair", chair.length)}
            {chair.map((r) => row(r))}
            {notHere.length > 0 && group("Not here yet", notHere.length)}
            {shownNotHere.map((r) =>
              row(r, !waiting.length && r === notHere[0]),
            )}
            {(more > 0 || (!all && done.length > 0)) && (
              <tr>
                <td
                  colSpan={6}
                  className="border-b px-4 py-2 text-caption text-muted-foreground"
                >
                  {[
                    more > 0 ? more + " more not here yet" : "",
                    done.length ? done.length + " done today" : "",
                  ]
                    .filter(Boolean)
                    .join(", ") + "."}
                  <Go onClick={() => setAll(true)} className="ml-3">
                    {"Show all " +
                      (notHere.length +
                        done.length +
                        waiting.length +
                        chair.length)}
                  </Go>
                </td>
              </tr>
            )}
            {all && done.length > 0 && group("Done", done.length)}
            {all && done.map((r) => row(r))}
            {overdue.length > 0 &&
              group(
                "Booked earlier, not here",
                overdue.length,
                <Go onClick={() => setLate((v) => !v)}>
                  {late ? "Hide" : "Show"}
                </Go>,
              )}
            {late && overdue.map((r) => row(r))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** Picks the child who has just come in, from those booked and not here yet. */
export function ArrivePicker({
  rows,
  early = [],
  mark,
  moveAndMark,
  close,
}: {
  rows: QueueRow[];
  /** Bookings for the next 7 days: a child who walks in early (review loop 2 #11). */
  early?: QueueRow[];
  mark: (r: QueueRow) => void;
  moveAndMark?: (r: QueueRow) => void;
  close: () => void;
}) {
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase();
  const match = (r: QueueRow) =>
    !words ||
    (r.name + " " + r.reg_no + " " + r.place).toLowerCase().includes(words);
  const hits = rows.filter(match);
  const soon = moveAndMark ? early.filter(match) : [];
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Who has arrived?</DialogTitle>
          <DialogDescription>
            Choose the child at the desk. Bookings from the last two weeks are
            listed after today's.
          </DialogDescription>
        </DialogHeader>
        <Input
          aria-label="Find a child by name, registration number or village"
          placeholder="Name, registration number or village"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && hits.length === 1 && soon.length === 0) {
              e.preventDefault();
              mark(hits[0]);
            }
          }}
        />
        <ul className="max-h-80 overflow-y-auto" aria-label="Children not here">
          {hits.map((r) => (
            <li key={r.transfusion_id} className="border-b last:border-b-0">
              <button
                type="button"
                onClick={() => mark(r)}
                className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 rounded-sm px-1 py-2 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span className="min-w-0">
                  <b className="block truncate">{r.name}</b>
                  <small className="text-caption text-muted-foreground">
                    {r.reg_no + ", " + r.place.split(", ")[0]}
                  </small>
                </span>
                <span className="text-caption text-muted-foreground">
                  {groupName(r.blood_group)}
                  {r.state === "overdue" && r.due_on
                    ? ", due " + shortDay(r.due_on)
                    : ""}
                </span>
              </button>
            </li>
          ))}
          {hits.length === 0 && soon.length === 0 && (
            <li className="py-3 text-muted-foreground">
              No child booked here matches. A child without a booking can be
              recorded with Record visit.
            </li>
          )}
          {soon.length > 0 && (
            <li className="grid gap-0.5 pt-3 pb-1">
              <span className="text-caption font-semibold text-muted-foreground">
                Booked for later this week
              </span>
              <span className="text-caption text-muted-foreground">
                Choosing one moves the booking to today and marks the child
                arrived.
              </span>
            </li>
          )}
          {soon.map((r) => (
            <li key={r.transfusion_id} className="border-b last:border-b-0">
              <button
                type="button"
                onClick={() => moveAndMark?.(r)}
                className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 rounded-sm px-1 py-2 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span className="min-w-0">
                  <b className="block truncate">{r.name}</b>
                  <small className="text-caption text-muted-foreground">
                    {r.reg_no + ", " + r.place.split(", ")[0]}
                  </small>
                </span>
                <span className="text-caption text-muted-foreground">
                  {groupName(r.blood_group) +
                    ", booked for " +
                    shortDay(r.due_on ?? "")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

/** Undo of a clinic-day step: the reason is kept in the history. */
export function UndoDialog({
  title,
  confirm,
  close,
  run,
}: {
  title: string;
  confirm: string;
  close: () => void;
  run: (reason: string) => Promise<boolean>;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && close()}
      title={title}
      description="Say why, for the child's history."
      confirmLabel={confirm}
      cancelLabel="Keep it"
      busy={busy}
      ready={!!reason.trim()}
      onConfirm={async () => {
        if (!reason.trim()) return;
        setBusy(true);
        const ok = await run(reason.trim());
        setBusy(false);
        if (ok) close();
      }}
    >
      <label className="grid gap-1.5 text-sm font-medium">
        Reason
        <Textarea
          value={reason}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Marked the wrong child"
        />
      </label>
    </ConfirmDialog>
  );
}

/** "See Tuesday's list" within the coming week, "See the list for Mon 4 Jan" after it. */
function listFor(iso: string) {
  const d = new Date(iso + "T00:00:00Z");
  const days = (d.getTime() - Date.parse(isoToday() + "T00:00:00Z")) / 86400000;
  return days > 0 && days < 7
    ? "See " +
        d.toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" }) +
        "'s list"
    : "See the list for " + shortDay(iso);
}

/** Nobody booked today, or no child registered yet. */
export function EmptyQueue({
  first,
  nextDay,
  register,
  importData,
  record,
  list,
  late,
}: {
  first: boolean;
  nextDay?: { date: string; count: number } | null;
  register?: () => void;
  importData?: () => void;
  record?: () => void;
  list?: () => void;
  /** Bookings of the last two weeks not here: one can still be marked arrived. */
  late?: { count: number; mark?: () => void };
}) {
  return (
    <Card title="Today's queue">
      <div className="grid justify-items-start gap-1.5 px-6 pt-7 pb-8">
        <div className="mb-1 grid size-10 place-items-center rounded-[10px] bg-muted">
          {first ? (
            <UserPlus
              className="size-[22px] text-muted-foreground"
              aria-hidden
            />
          ) : (
            <CircleCheck className="size-[22px] text-ok" aria-hidden />
          )}
        </div>
        <h3 className="text-lead font-semibold">
          {first ? "No children registered yet" : "Nobody is booked for today"}
        </h3>
        <p className="max-w-[52ch] text-muted-foreground">
          {first
            ? "Once children are registered and booked, today's arrivals and who is next show here."
            : (nextDay
                ? "The next booking day is " +
                  shortDay(nextDay.date) +
                  " " +
                  nextDay.date.slice(0, 4) +
                  " with " +
                  plural(nextDay.count, "child", "children") +
                  ". "
                : "No later bookings yet. ") +
              "A child who walks in can still be recorded."}
        </p>
        {!first && late && late.count > 0 && (
          <p className="max-w-[52ch] text-muted-foreground">
            {plural(late.count, "booking", "bookings")} from the last two weeks{" "}
            {late.count === 1 ? "is" : "are"} still open.{" "}
            {late.mark && <Go onClick={late.mark}>Mark a child arrived</Go>}
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-2">
          {first ? (
            <>
              {register && (
                <Button variant="outline" onClick={register}>
                  <UserPlus aria-hidden />
                  Register child <Key k="Alt+C" />
                </Button>
              )}
              {importData && (
                <Go onClick={importData}>Import from spreadsheet</Go>
              )}
            </>
          ) : (
            <>
              {record && (
                <Button onClick={record}>
                  <Plus aria-hidden />
                  Record a walk-in visit <Key k="Alt+R" on />
                </Button>
              )}
              {nextDay && list && (
                <Go onClick={list}>{listFor(nextDay.date)}</Go>
              )}
            </>
          )}
        </div>
      </div>
    </Card>
  );
}

/** Bags needed each day by blood group for 7 days, coloured by how far they are arranged. */
export function BloodCard({
  rows,
  today,
  off,
  working,
  open,
}: {
  rows: DemandRow[];
  today: string;
  off?: string | null;
  /** Children are booked today: an off day that is worked is not drawn as off. */
  working?: boolean;
  open?: (group?: string) => void;
}) {
  const shown = rows.filter((r) => r.by_day.some((d) => d.bags > 0));
  shown.sort((a, b) => Number(b.shortage) - Number(a.shortage));
  const days = rows[0]?.by_day.map((d) => d.date) ?? [];
  const isOff = (iso: string) =>
    isOffDay(iso, off) && !(iso === today && working);
  const need = shown.reduce(
      (n, r) => n + r.by_day.reduce((m, d) => m + d.bags, 0),
      0,
    ),
    have = shown.reduce(
      (n, r) => n + r.by_day.reduce((m, d) => m + d.arranged, 0),
      0,
    );
  const short = firstShort(shown);
  return (
    <Card
      title="Blood for the next 7 days"
      footer={open && <Go onClick={() => open()}>Open blood demand</Go>}
    >
      <p className="-mt-1 mx-4 mb-2 text-caption text-muted-foreground">
        Bags needed each day by group. Today is{" "}
        {shortDay(today).replace(/ \w+$/, "")}.
      </p>
      {shown.length === 0 ? (
        <p className="mx-4 mb-3">No blood is needed in the next 7 days.</p>
      ) : (
        <>
          <div
            className="grid grid-cols-[34px_repeat(7,minmax(0,1fr))_auto] items-center gap-x-[2px] gap-y-[3px] px-4 pt-0.5 pb-2.5"
            role="table"
            aria-label="Bags needed and arranged by group and day"
          >
            <span />
            {days.map((d) => (
              <span
                key={d}
                role="columnheader"
                className={cn(
                  "min-w-0 pb-0.5 text-center text-caption leading-tight whitespace-nowrap text-muted-foreground",
                  d === today &&
                    "text-link shadow-[inset_0_-2px_0_var(--primary)]",
                )}
              >
                <b
                  className={cn(
                    "block text-caption font-semibold",
                    d === today ? "text-link" : "text-foreground",
                  )}
                >
                  {shortDay(d).split(" ")[0]}
                </b>
                {Number(d.slice(8))}
              </span>
            ))}
            <span
              role="columnheader"
              className="pl-1.5 text-right text-caption whitespace-nowrap text-muted-foreground"
            >
              Arranged
            </span>
            {shown.map((r) => {
              const n = r.by_day.reduce((m, d) => m + d.bags, 0),
                a = r.by_day.reduce((m, d) => m + d.arranged, 0);
              return (
                <div key={r.group} role="row" className="contents">
                  <span
                    role="rowheader"
                    className={cn("font-bold", r.shortage && "text-danger")}
                  >
                    {groupName(r.group)}
                  </span>
                  {r.by_day.map((d) => {
                    const cls =
                      d.bags === 0
                        ? isOff(d.date)
                          ? "bg-off-surface text-caption font-normal text-muted-foreground"
                          : ""
                        : d.arranged >= d.bags
                          ? "bg-primary/12 text-foreground dark:bg-primary/16"
                          : r.shortage
                            ? "bg-danger-surface font-extrabold text-danger ring-[1.5px] ring-danger ring-inset"
                            : "bg-warn-surface text-warn ring-1 ring-warn-border ring-inset";
                    const text =
                      d.bags > 0 ? String(d.bags) : isOff(d.date) ? "Off" : "";
                    const name =
                      groupName(r.group) +
                      " " +
                      shortDay(d.date) +
                      (d.bags
                        ? ", " + d.bags + " needed, " + d.arranged + " arranged"
                        : isOff(d.date)
                          ? ", weekly off"
                          : ", none needed");
                    return d.bags > 0 && open ? (
                      <button
                        key={d.date}
                        type="button"
                        role="cell"
                        title={name}
                        aria-label={name}
                        onClick={() => open(r.group)}
                        className={cn(
                          "grid h-[30px] cursor-pointer place-items-center rounded font-semibold tabular-nums focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                          cls,
                        )}
                      >
                        {text}
                      </button>
                    ) : (
                      <span
                        key={d.date}
                        role="cell"
                        title={name}
                        aria-label={name}
                        className={cn(
                          "grid h-[30px] place-items-center rounded font-semibold tabular-nums",
                          cls,
                        )}
                      >
                        {text}
                      </span>
                    );
                  })}
                  <span
                    role="cell"
                    className="pl-1.5 text-right text-caption leading-tight whitespace-nowrap tabular-nums"
                  >
                    <b
                      className={cn(
                        "text-body",
                        a < n && (r.shortage ? "text-danger" : "text-warn"),
                      )}
                    >
                      {a} of {n}
                    </b>
                    <br />
                    <span className="text-muted-foreground">
                      {r.ready} ready
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-3.5 px-4 pb-2.5 text-caption text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block size-3 rounded-[3px] bg-primary/12 dark:bg-primary/16" />
              Arranged
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block size-3 rounded-[3px] bg-warn-surface ring-1 ring-warn-border ring-inset" />
              Not yet
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block size-3 rounded-[3px] bg-danger-surface ring-[1.5px] ring-danger ring-inset" />
              Short of donors
            </span>
          </div>
          <p className="mx-4 mb-3">
            {have} of {plural(need, "bag", "bags")} arranged.
            {short && (
              <>
                <br />
                <b className="text-danger">
                  {groupName(short.group)} is short on {shortDay(short.date)}.
                </b>
              </>
            )}
          </p>
        </>
      )}
    </Card>
  );
}

/** Every kind of due item, most overdue first, each with a date strip and one action. */
export function FollowCard({
  rows,
  today,
  open,
  act,
  can,
  all,
  leftOut = 0,
}: {
  rows: AlertRow[];
  today: string;
  open?: (x: AlertRow) => void;
  act: (x: AlertRow) => void;
  /** Records with an unreadable date that Follow up left out; shown to a manager only. */
  leftOut?: number;
  /** What this account may do, which decides each row's action. */
  can?: { arrange?: boolean; checkup?: boolean };
  all?: () => void;
}) {
  const over = rows.filter((r) => r.bucket === "overdue").length;
  const shown = rows.slice(0, 8);
  return (
    <Card
      title="Follow up"
      count={
        rows.length ? (
          <>
            {over > 0 && <b className="text-danger">{over} overdue</b>}
            <span className="text-muted-foreground">
              {(over ? ", " : "") +
                (rows.length - over) +
                " due in the next 7 days"}
            </span>
          </>
        ) : undefined
      }
      side={all && <Go onClick={all}>Open all follow-ups</Go>}
    >
      {rows.length === 0 ? (
        <p className="mx-4 mb-4 text-muted-foreground">
          Nothing is overdue or due in the next 7 days.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full table-fixed border-collapse">
            <colgroup>
              <col className="w-[150px]" />
              <col />
              <col className="w-[196px]" />
              <col className="w-[132px]" />
            </colgroup>
            <thead>
              <tr>
                <th className={th}>Child</th>
                <th className={th}>What is due</th>
                <th className={cn(th, "pt-0.5 pb-0")}>
                  <StripAxis
                    from={formatDate(addDays(today, -21)).replace(
                      / \d{4}$/,
                      "",
                    )}
                    to={formatDate(addDays(today, 14)).replace(/ \d{4}$/, "")}
                  />
                </th>
                <th className={th}>
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((x) => {
                const tone = followTone(x, today);
                const days = x.due_on ? daysTo(x.due_on, today) : 0;
                // Each short part keeps its words together ("Hb 8.0", "Dr Saima Rafiq"); the line
                // breaks between parts. A long part ("Deferasirox 360 mg runs out Tue 29 Dec")
                // wraps between words but keeps a number with its unit.
                const parts = followText(x, today)
                  .split(", ")
                  .map((t) => t.replace(/(\d) (?=[A-Za-z×µ])/g, "$1\u00a0"));
                return (
                  <tr key={x.source.kind + x.source.id}>
                    <td className={cn(td, "py-2 leading-snug break-words")}>
                      <Go
                        onClick={open ? () => open(x) : undefined}
                        className="text-left font-semibold whitespace-normal text-foreground"
                        label={"Open " + (x.name ?? "") + "'s profile"}
                      >
                        {x.name}
                      </Go>
                    </td>
                    <td
                      className={cn(td, "py-2 text-caption leading-snug", tone)}
                    >
                      {parts.map((t, i) => (
                        <Fragment key={i}>
                          <span
                            className={cn(
                              t.length <= 24 && "whitespace-nowrap",
                            )}
                          >
                            {t}
                            {i < parts.length - 1 ? "," : ""}
                          </span>
                          {i < parts.length - 1 ? " " : ""}
                        </Fragment>
                      ))}
                    </td>
                    <td className={cn(td, "py-2")}>
                      <Strip days={days} tone={tone} />
                    </td>
                    <td className={cn(td, "py-2 text-right")}>
                      <Go onClick={() => act(x)}>{followAction(x, can)}</Go>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length > shown.length && all && (
            <p className="px-4 py-2 text-caption text-muted-foreground">
              {rows.length - shown.length} more.{" "}
              <Go onClick={all}>Open all follow-ups</Go>
            </p>
          )}
        </div>
      )}
      {leftOut > 0 && (
        <p className="px-4 pb-3 text-caption text-muted-foreground">
          {plural(leftOut, "record is", "records are")} left out because a date
          on {leftOut === 1 ? "it" : "them"} cannot be read. Correct the date on
          the child's file or medicine issue to bring{" "}
          {leftOut === 1 ? "it" : "them"} back.
        </p>
      )}
    </Card>
  );
}

/** Low and expiring stock, the item running out soonest first. */
export function StockCard({
  rows,
  today,
  receive,
  batch,
  all,
}: {
  rows: AlertRow[];
  today: string;
  receive?: (x: AlertRow) => void;
  batch: (x: AlertRow) => void;
  all?: () => void;
}) {
  const items = rows
    .map((x) => {
      const days =
        x.bucket === "low"
          ? (x.days_cover ?? (x.remaining ? null : 0))
          : x.due_on
            ? daysTo(x.due_on, today)
            : null;
      return { x, days };
    })
    .sort(
      (a, b) =>
        (a.days ?? 9999) - (b.days ?? 9999) ||
        (a.x.name ?? "").localeCompare(b.x.name ?? ""),
    );
  const low = rows.filter((x) => x.bucket === "low").length;
  return (
    <Card
      title="Stock to act on"
      count={low ? <b className="text-danger">{low} low</b> : undefined}
      footer={all && <Go onClick={all}>Open stock</Go>}
    >
      {items.length === 0 ? (
        <p className="mx-4 mb-3 text-muted-foreground">
          No medicine is low or close to expiry.
        </p>
      ) : (
        <ul className="px-4">
          {items.slice(0, 4).map(({ x, days }) => {
            const isLow = x.bucket === "low";
            const tone =
              x.bucket === "expired" || (isLow && (days ?? 99) <= 14)
                ? "danger"
                : "warn";
            const left = x.remaining ?? 0,
              mark = x.threshold ?? 0,
              scale = Math.max(left, mark, 1) * 2.5;
            return (
              <li
                key={x.source.kind + x.source.id}
                className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 border-t py-[11px] first:border-t-0 first:pt-1"
              >
                <div className="row-span-3">
                  <b
                    className={cn(
                      "block text-title leading-none font-extrabold tabular-nums",
                      tone === "danger" ? "text-danger" : "text-warn",
                    )}
                  >
                    {days == null ? "" : Math.max(0, days)}
                  </b>
                  <span className="text-caption text-muted-foreground">
                    {days == null
                      ? "no recent use"
                      : isLow
                        ? "days left"
                        : x.bucket === "expired"
                          ? "expired"
                          : "days to expiry"}
                  </span>
                </div>
                <div className="font-semibold">{spaceUnits(x.name)}</div>
                <div
                  className="relative h-2 rounded bg-off-surface"
                  aria-hidden
                >
                  <span
                    className={cn(
                      "absolute inset-y-0 left-0 rounded",
                      tone === "danger" ? "bg-danger" : "bg-warn",
                    )}
                    style={{ width: (isLow ? (left / scale) * 100 : 30) + "%" }}
                  />
                  {isLow && (
                    <i
                      className="absolute -top-[3px] h-3.5 w-0.5 bg-foreground"
                      style={{ left: (mark / scale) * 100 + "%" }}
                    />
                  )}
                </div>
                <div className="flex items-baseline justify-between gap-2.5 text-caption">
                  <span
                    className={tone === "danger" ? "text-danger" : "text-warn"}
                  >
                    {isLow
                      ? left + " left, low at " + mark
                      : "Batch " +
                        x.batch_no +
                        ", " +
                        left +
                        " left, " +
                        (x.bucket === "expired" ? "expired " : "expires ") +
                        formatDate(x.due_on)}
                  </span>
                  {isLow && receive ? (
                    <Go onClick={() => receive(x)}>Receive stock</Go>
                  ) : !isLow ? (
                    <Go onClick={() => batch(x)}>View batch</Go>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** The month in words: transfusions by week, then Hb or spending, then children or money. */
export function MonthCard({
  month,
  guide,
  money,
  spending,
  reports,
  pledges,
}: {
  month: MonthSoFar;
  guide: { low: number; high: number; band: boolean };
  money?: {
    held: number;
    accounts: number;
    late: number;
    open?: () => void;
  };
  spending: boolean;
  reports?: () => void;
  pledges?: () => void;
}) {
  const name = formatMonth(month.month).split(" ")[0];
  const prev = formatMonth(
    month.month.slice(0, 5) +
      String(((Number(month.month.slice(5)) + 10) % 12) + 1).padStart(2, "0"),
  ).split(" ")[0];
  const n = month.transfusions,
    before = month.transfusions_prev_to_date;
  const diff = n != null && before != null ? n - before : undefined;
  const weeks = month.weekly ?? [];
  // "2 Nov", then only the day until the month changes: "9", "16", ..., "7 Dec", "14".
  const labels = weeks.map((w, i) =>
    i === weeks.length - 1
      ? "This wk"
      : i === 0 ||
          w.week_start.slice(5, 7) !== weeks[i - 1].week_start.slice(5, 7)
        ? formatDate(w.week_start).replace(/ \d{4}$/, "")
        : String(Number(w.week_start.slice(8))),
  );
  const mix = month.hb_mix;
  const hist: [string, number, string][] = mix
    ? [
        ["Under 7", mix.under_7, "bg-danger"],
        ["7 to 8", mix.from_7_to_8, "bg-warn"],
        ...(mix.guide_low > 8
          ? [
              [
                "8 to " + hb1(mix.guide_low).replace(/\.0$/, ""),
                mix.from_8_to_guide,
                "bg-warn",
              ] as [string, number, string],
            ]
          : []),
        [
          hb1(mix.guide_low).replace(/\.0$/, "") + " and over",
          mix.guide_and_over,
          "bg-ok",
        ],
      ]
    : [];
  const hmax = Math.max(1, ...hist.map((h) => h[1]));
  const spend: CategorySpend[] = (month.spend_by_category ?? []).slice(0, 5);
  const smax = Math.max(1, ...spend.map((s) => s.amount_paisa));
  const col = "px-[18px] pt-1 pb-4 min-w-0";
  const showMiddle = spending ? month.spend_by_category != null : !!mix;
  return (
    <Card
      title={name + " so far"}
      side={reports && <Go onClick={reports}>Open reports</Go>}
    >
      <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,0.9fr)] max-lg:grid-cols-1 [&>div+div]:border-l max-lg:[&>div+div]:border-t max-lg:[&>div+div]:border-l-0">
        {n != null && (
          <div className={col}>
            <p className="mb-1.5">
              <span className="text-[34px] leading-none font-extrabold tabular-nums">
                {n}
              </span>{" "}
              {n === 1 ? "transfusion" : "transfusions"} given
              {diff != null && diff !== 0 && (
                <>
                  ,{" "}
                  <b className={diff > 0 ? "text-ok" : "text-warn"}>
                    {Math.abs(diff)} {diff > 0 ? "more" : "fewer"}
                  </b>{" "}
                  than by this date in {prev}
                </>
              )}
              {diff === 0 && <>, the same as by this date in {prev}</>}.
            </p>
            {weeks.length > 0 && (
              <Weeks weeks={weeks.map((w) => w.count)} labels={labels} />
            )}
            <p className="text-caption text-muted-foreground">
              Transfusions each week, Monday to Sunday.
            </p>
          </div>
        )}
        {showMiddle && (
          <div className={col}>
            {spending ? (
              <>
                <h3 className="mb-1.5 font-semibold">
                  Spent this month by head
                </h3>
                <p className="mb-2.5 text-caption text-muted-foreground">
                  {rupees(month.spent_paisa ?? 0)} so far this month.
                </p>
                {spend.length === 0 ? (
                  <p className="text-muted-foreground">Nothing spent yet.</p>
                ) : (
                  <div className="grid grid-cols-[96px_minmax(0,1fr)_96px] items-center gap-x-2.5 gap-y-[9px]">
                    {spend.map((s) => (
                      <SpendRow key={s.category} s={s} max={smax} />
                    ))}
                  </div>
                )}
              </>
            ) : (
              mix && (
                <>
                  <h3 className="mb-1.5 font-semibold">
                    Hb before transfusion, latest per child
                  </h3>
                  <p className="mb-2.5 text-caption text-muted-foreground">
                    {month.active != null
                      ? plural(
                          month.active,
                          "active child",
                          "active children",
                        ) + ". "
                      : ""}
                    {guide.band
                      ? "Guide " + guide.low + " to " + guide.high + " g/dL."
                      : "Guide " + guide.low + " g/dL."}
                  </p>
                  <div className="grid grid-cols-[76px_minmax(0,1fr)_32px] items-center gap-x-2.5 gap-y-[9px]">
                    {hist.map(([l, v, c]) => (
                      <HistRow key={l} label={l} n={v} max={hmax} tone={c} />
                    ))}
                  </div>
                </>
              )
            )}
          </div>
        )}
        <div className={col}>
          {money ? (
            <>
              <h3 className="mb-1.5 font-semibold">Money</h3>
              <ul>
                <Line
                  l={
                    "Held across " +
                    plural(money.accounts, "account", "accounts")
                  }
                  v={rupees(money.held)}
                />
                {month.donations_paisa != null && (
                  <Line
                    l="Donations this month"
                    v={rupees(month.donations_paisa)}
                  />
                )}
                {month.spent_paisa != null && (
                  <Line l="Spent this month" v={rupees(month.spent_paisa)} />
                )}
                {money.late > 0 && (
                  <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-2.5 border-t py-[7px]">
                    <span className="text-danger">
                      {plural(money.late, "pledge", "pledges")} overdue
                    </span>
                    {pledges && <Go onClick={pledges}>Open</Go>}
                  </li>
                )}
              </ul>
            </>
          ) : (
            <>
              <h3 className="mb-1.5 font-semibold">Children</h3>
              <ul>
                {month.active != null && (
                  <Line l="Active" v={String(month.active)} />
                )}
                {month.registered != null && (
                  <Line
                    l="Registered this month"
                    v={String(month.registered)}
                  />
                )}
                {month.checkups != null && (
                  <Line l="Checkups done" v={String(month.checkups)} />
                )}
                {month.lab_tests != null && (
                  <Line l="Lab tests done" v={String(month.lab_tests)} />
                )}
              </ul>
            </>
          )}
        </div>
      </div>
    </Card>
  );
}
function Line({ l, v }: { l: string; v: string }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-2.5 border-t py-[7px] first:border-t-0">
      <span>{l}</span>
      <b className="tabular-nums">{v}</b>
    </li>
  );
}
function HistRow({
  label,
  n,
  max,
  tone,
}: {
  label: string;
  n: number;
  max: number;
  tone: string;
}) {
  return (
    <>
      <span className="text-caption">{label}</span>
      <span
        className={cn("h-3.5 rounded-[3px]", tone)}
        style={{ width: (n / max) * 100 + "%" }}
        aria-hidden
      />
      <span className="text-right font-semibold tabular-nums">{n}</span>
    </>
  );
}
function SpendRow({ s, max }: { s: CategorySpend; max: number }) {
  return (
    <>
      <span className="truncate text-caption">{s.category}</span>
      <span
        className="h-3.5 rounded-[3px] bg-primary"
        style={{ width: (s.amount_paisa / max) * 100 + "%" }}
        aria-hidden
      />
      <span className="text-right text-caption font-semibold tabular-nums">
        {rupees(s.amount_paisa)}
      </span>
    </>
  );
}

/** Balances by account with bars, then pledges overdue and due soon. */
export function BalancesCard({
  balances,
  overdue,
  due,
  today,
  open,
  receive,
}: {
  balances: Balance[];
  overdue: Pledge[];
  due: PledgeDue[];
  today: string;
  open?: () => void;
  /** Opens Receive donation. */
  receive?: () => void;
}) {
  const byAccount = new Map<string, number>();
  for (const b of balances)
    byAccount.set(b.account, (byAccount.get(b.account) ?? 0) + b.balance_paisa);
  const list = [...byAccount].sort((a, b) => b[1] - a[1]);
  const total = list.reduce((n, [, v]) => n + v, 0);
  const max = Math.max(1, ...list.map(([, v]) => Math.abs(v)));
  const lateIds = new Set(overdue.map((p) => p.donor_id));
  const upcoming = due.filter((p) => !lateIds.has(p.donor_id));
  return (
    <Card
      title="Balances"
      count={
        <span className="text-muted-foreground">{rupees(total)} in all</span>
      }
      side={
        (open || receive) && (
          <span className="flex items-center gap-4">
            {receive && <Go onClick={receive}>Receive donation</Go>}
            {open && <Go onClick={open}>Open cash book</Go>}
          </span>
        )
      }
    >
      <div className="grid grid-cols-[170px_minmax(0,1fr)_110px] items-center gap-x-3.5 gap-y-3 px-4 pt-1.5 pb-4">
        {list.map(([name, v]) => (
          <div key={name} className="contents">
            <span className="truncate">{name}</span>
            <span
              className={cn(
                "h-3.5 rounded-[3px]",
                v < 0 ? "bg-danger" : "bg-primary",
              )}
              style={{ width: (Math.abs(v) / max) * 100 + "%" }}
              aria-hidden
            />
            <b
              className={cn("text-right tabular-nums", v < 0 && "text-danger")}
            >
              {rupees(v)}
            </b>
          </div>
        ))}
      </div>
      {(overdue.length > 0 || upcoming.length > 0) && (
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>Pledges due</th>
              <th className={th}>Due</th>
              <th className={cn(th, "text-right")}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {overdue.map((p) => (
              <tr key={"o" + p.donor_id}>
                <td className={td}>
                  <b>{p.name}</b>
                </td>
                <td className={cn(td, "font-semibold text-danger")}>Overdue</td>
                <td className={cn(td, "text-right tabular-nums")}>
                  {rupees(p.due_paisa - p.paid_paisa)}
                </td>
              </tr>
            ))}
            {upcoming.map((p) => (
              <tr key={"d" + p.donor_id}>
                <td className={td}>
                  <b>{p.name}</b>
                </td>
                <td
                  className={cn(
                    td,
                    daysTo(p.due_on, today) <= 3
                      ? "text-warn"
                      : "text-muted-foreground",
                  )}
                >
                  {"Due " + shortDay(p.due_on)}
                </td>
                <td className={cn(td, "text-right tabular-nums")}>
                  {owedText(p)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

/** What a pledge donor owes on the due date: one month's amount, or the total and the months when
 * more than one month is open (review loop 2 #3). */
export function owedText(p: PledgeDue): string {
  const o = pledgeOwed(p);
  return rupees(o.paisa) + (o.months > 1 ? " for " + o.months + " months" : "");
}

const STEPS: Record<string, { title: string; detail: string; action: string }> =
  {
    admin: {
      title: "Create the main admin account",
      detail: "The Super Admin signs in first and sets up the rest.",
      action: "",
    },
    branding: {
      title: "Set up the centre's name and logo",
      detail:
        "Choose how the centre appears at sign-in, on receipts and reports in Clinic settings.",
      action: "Edit name and logo",
    },
    backup: {
      title: "Turn on daily backup",
      detail:
        "Choose a USB drive or folder. Without it, a broken laptop loses every record.",
      action: "Set up backup",
    },
    clinic: {
      title: "Set the Hb guide and weekly off day",
      detail: "Used for the red and amber Hb marks and the blood plan.",
      action: "Open clinic settings",
    },
    staff: {
      title: "Add staff accounts",
      detail: "Reception, doctor and accounts each see their own Home.",
      action: "Add staff",
    },
    medicines: {
      title: "Add medicines and their low marks",
      detail: "So Home can warn before chelation runs out.",
      action: "Add medicines",
    },
    child: {
      title: "Register the first child",
      detail: "Or bring in the old register from a spreadsheet.",
      action: "Register child",
    },
  };
/**
 * The setup checklist: the open steps, each with one action and the next one tinted. Done steps
 * fold into one line with Show all, so a nearly finished list stays short.
 */
export function SetupCard({
  steps,
  act,
  hide,
}: {
  steps: SetupStep[];
  act: (step: string) => (() => void) | undefined;
  hide?: () => void;
}) {
  const [all, setAll] = useState(false);
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done)?.step;
  const listed = all ? steps : steps.filter((s) => !s.done);
  return (
    <Card
      title="Set up the centre"
      count={
        <b className="text-ok">
          {done} of {steps.length} done
        </b>
      }
      side={hide && <Go onClick={hide}>Hide setup</Go>}
    >
      <div
        aria-hidden
        className="mx-4 mb-2.5 flex h-2 overflow-hidden rounded bg-off-surface"
      >
        <span
          className="bg-ok"
          style={{ width: (done / Math.max(1, steps.length)) * 100 + "%" }}
        />
      </div>
      <ol className="px-4 pb-1.5">
        {listed.map((s) => {
          const i = steps.indexOf(s);
          const info = STEPS[s.step] ?? {
            title: s.step,
            detail: "",
            action: "",
          };
          const run = s.done ? undefined : act(s.step);
          const current = s.step === next;
          return (
            <li
              key={s.step}
              aria-current={current ? "step" : undefined}
              className={cn(
                "grid grid-cols-[30px_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-0.5 border-t py-[11px] first:border-t-0",
                current && "-mx-4 bg-info-surface/70 px-4",
              )}
            >
              <span
                className={cn(
                  "row-span-2 grid size-7 place-items-center rounded-full border-[1.5px] text-caption font-semibold",
                  s.done
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-input",
                )}
              >
                {s.done ? (
                  <Check
                    className="size-3.5"
                    strokeWidth={3}
                    aria-label="Done"
                  />
                ) : (
                  i + 1
                )}
              </span>
              <span
                className={cn(
                  "font-semibold",
                  s.done && "font-medium text-muted-foreground",
                )}
              >
                {info.title}
              </span>
              {!s.done && (
                <span className="col-start-2 text-caption text-muted-foreground">
                  {info.detail}
                </span>
              )}
              <span className="col-start-3 row-span-2 row-start-1">
                {s.done ? (
                  <span className="text-caption font-semibold text-ok">
                    Done
                  </span>
                ) : run && info.action ? (
                  current ? (
                    <Button size="sm" onClick={run}>
                      {info.action}
                    </Button>
                  ) : (
                    <Go onClick={run}>{info.action}</Go>
                  )
                ) : (
                  <span className="text-caption text-muted-foreground">
                    Ask the Super Admin
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      {done > 0 && (
        <p className="border-t px-4 py-2.5 text-caption text-muted-foreground">
          {all
            ? "Every step is listed."
            : plural(done, "step is done", "steps are done") + "."}{" "}
          <Go onClick={() => setAll((v) => !v)}>
            {all ? "Show open steps only" : "Show all steps"}
          </Go>
        </p>
      )}
    </Card>
  );
}

/** One "Also for you" line of Next up: a warning in words and the action that fixes it. */
export type Blocker = {
  tone: "danger" | "warn";
  lead: string;
  rest: string;
  action?: { label: string; run: () => void };
};
export function Blockers({
  title,
  items,
}: {
  title: string;
  items: Blocker[];
}) {
  return (
    <div className="grid content-start border-l px-[18px] py-3 max-lg:border-t max-lg:border-l-0">
      <h3 className="mb-1 font-semibold">{title}</h3>
      {items.map((b, i) => (
        <div
          key={i}
          className="grid grid-cols-[18px_minmax(0,1fr)_auto] items-start gap-2.5 border-t py-2 first-of-type:border-t-0"
        >
          <TriangleAlert
            className={cn(
              "mt-0.5 size-[18px]",
              b.tone === "danger" ? "text-danger" : "text-warn",
            )}
            aria-hidden
          />
          <div>
            <b className={b.tone === "danger" ? "text-danger" : "text-warn"}>
              {keepDates(b.lead)}
            </b>{" "}
            {keepDates(b.rest)}
          </div>
          {b.action && <Go onClick={b.action.run}>{b.action.label}</Go>}
        </div>
      ))}
    </div>
  );
}

/** The loading picture: real headings, grey blocks in the shape of what is coming. */
export function HomeSkeleton() {
  const sk = (c: string) => (
    <Skeleton className={cn("motion-reduce:animate-none", c)} />
  );
  return (
    <div role="status" className="@container grid w-full gap-4">
      <span className="sr-only">Loading Home</span>
      <div className="flex items-center gap-4">
        <div className="grid gap-2">
          {sk("h-6 w-60")}
          {sk("h-3.5 w-[420px] max-w-full")}
        </div>
        <div className="ml-auto flex gap-2 max-md:hidden">
          {sk("h-[34px] w-[150px]")}
          {sk("h-[34px] w-[140px]")}
          {sk("h-[34px] w-[140px]")}
        </div>
      </div>
      <section
        aria-busy
        className="grid grid-cols-[80px_1fr_1fr] items-center gap-[18px] rounded-lg border bg-card p-[18px]"
      >
        {sk("h-12 w-16")}
        <div className="grid gap-2.5">
          {sk("h-[22px] w-[70%]")}
          {sk("h-3.5 w-[90%]")}
          {sk("h-[38px] w-[180px]")}
        </div>
        <div className="grid gap-3">
          {sk("h-3.5 w-[85%]")}
          {sk("h-3.5 w-[75%]")}
        </div>
      </section>
      <div className="grid grid-cols-[minmax(0,1fr)_344px] items-start gap-4 @max-[1000px]:grid-cols-1">
        <Card
          title="Today's queue"
          busy
          count={
            <span className="text-muted-foreground">
              Loading today's bookings
            </span>
          }
        >
          <div className="mx-4 mb-2.5">{sk("h-2 w-full")}</div>
          {Array.from({ length: 7 }, (_, i) => (
            <div
              key={i}
              className="grid grid-cols-[56px_1.4fr_40px_1fr_1fr_96px] items-center gap-3.5 border-t px-4 py-[11px]"
            >
              {sk("h-3.5 w-11")}
              <div className="grid gap-1.5">
                {sk("h-3.5 w-[70%]")}
                {sk("h-2.5 w-[45%]")}
              </div>
              {sk("h-3.5 w-7")}
              {sk("h-[22px] w-full")}
              {sk("h-3.5 w-[80%]")}
              {sk("h-7 w-[86px]")}
            </div>
          ))}
        </Card>
        <Card title="Blood for the next 7 days" busy>
          <div className="grid grid-cols-8 gap-1 px-4 pt-1 pb-4">
            {Array.from({ length: 48 }, (_, i) => (
              <span key={i}>{sk("h-7 w-full")}</span>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
