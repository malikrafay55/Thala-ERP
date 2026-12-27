// Pure rules behind Home: what is next, how a follow-up reads, the Hb guide and clock times.
// No React here, so tests/home.mjs checks them directly.
import type {
  AlertRow,
  ClinicSettings,
  DemandRow,
  QueueRow,
} from "../../shared/api/generated";
import { clockTime, formatDate, isoToday } from "../../shared/format/date";
import { plural } from "../../shared/format/text";

const DAY = 86_400_000;
const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LONG_DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/** "9:15 am" in Karachi time for a stored UTC stamp; "" when it cannot be read. */
export const clock = clockTime;
/** Whole minutes from a stored stamp to `now`, never below 0. */
export function minutesSince(stamp: string | null | undefined, now: number) {
  const t = stamp ? Date.parse(stamp) : NaN;
  return Number.isNaN(t) ? 0 : Math.max(0, Math.floor((now - t) / 60000));
}
/** Days from `today` to `iso` (both "2026-12-28"); negative when it has passed. */
export const daysTo = (iso: string, today: string) =>
  Math.round((Date.parse(iso) - Date.parse(today)) / DAY);
/** "Wed 30 Dec" (weekday short form, for the grid and the follow-up lines). */
export function shortDay(iso: string) {
  const d = new Date(iso + "T00:00:00Z");
  return (
    SHORT_DAYS[d.getUTCDay()] + " " + formatDate(iso).replace(/ \d{4}$/, "")
  );
}
/** "Monday, 28 Dec 2026", the Home title. */
export function longDay(iso: string) {
  return (
    LONG_DAYS[new Date(iso + "T00:00:00Z").getUTCDay()] + ", " + formatDate(iso)
  );
}
export const weekdayName = (iso: string) =>
  LONG_DAYS[new Date(iso + "T00:00:00Z").getUTCDay()];
/** The ISO day `n` days after `iso`. */
export const addDays = (iso: string, n: number) =>
  new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10);

/**
 * The clinic's Hb guide: the target band when both ends are set and low is under high, else the
 * reference line, else 9. The server's `hb_guide` (administration service) is the same rule, so
 * the month's Hb mix and the queue's marks never disagree.
 */
export function hbGuide(s?: ClinicSettings) {
  const n = (v?: string | null) => {
    const x = v ? Number(v.trim()) : NaN;
    return Number.isFinite(x) && x > 0 ? x : undefined;
  };
  const low = n(s?.hb_target_low_g_dl),
    high = n(s?.hb_target_high_g_dl),
    reference = n(s?.hb_reference_g_dl);
  return low !== undefined && high !== undefined && low < high
    ? { low, high, band: true }
    : { low: reference ?? 9, high: reference ?? 9, band: false };
}
/** Hb at or below this is drawn red everywhere on Home. */
export const SEVERE_HB = 7;
export const hbTone = (v: number, guide: number) =>
  v < SEVERE_HB ? "text-danger" : v < guide ? "text-warn" : "";

/** "8.1" with one decimal place. */
export const hb1 = (v: number) => v.toFixed(1);
/** Grouped digits: "1,950". */
export const grouped = (v: number) =>
  Math.round(v).toLocaleString("en-US", { maximumFractionDigits: 0 });

/** Blood for a booking is ready to start: the bag is arranged, or the committed donor is here. */
export const bloodReady = (r: QueueRow) =>
  r.arrangement_status === "blood_arranged" ||
  (r.arrangement_status === "donor_committed" && !!r.donor_arrived_at);

/** What the blood column says: who or where from, and how it stands. */
export function bloodLine(r: QueueRow): {
  main: string;
  sub: string;
  tone: "" | "danger" | "warn" | "muted";
} {
  if (r.performed_on)
    return { main: r.assigned_donor_name ?? "", sub: "Given", tone: "muted" };
  if (r.arrangement_status === "pending")
    return { main: "Not arranged", sub: "", tone: "danger" };
  // Once the visit has started the bag is running, whoever gave it.
  if (r.state === "in_chair")
    return {
      main: r.assigned_donor_name ?? "Blood arranged",
      sub: "Bag running",
      tone: "muted",
    };
  const who = r.assigned_donor_name ?? "Donor";
  if (r.arrangement_status === "blood_arranged")
    return { main: who, sub: "Blood arranged", tone: "muted" };
  // Without blood bank view the donor's name is withheld, so the state is the whole line.
  const here = r.state === "waiting";
  if (!r.assigned_donor_name)
    return r.donor_arrived_at
      ? { main: "Donor is here", sub: "", tone: "muted" }
      : {
          main: "Donor arranged",
          sub: here ? "Not here yet" : "",
          tone: here ? "warn" : "muted",
        };
  if (r.donor_arrived_at)
    return { main: who, sub: "Donor is here", tone: "muted" };
  return {
    main: who,
    sub: here ? "Donor not here yet" : "Donor arranged",
    tone: here ? "warn" : "muted",
  };
}

export type Pick =
  | { kind: "queue"; row: QueueRow; why: "ready" | "longest" | "booked" }
  | { kind: "clinical"; row: QueueRow }
  | { kind: "checkup"; row: AlertRow };

/**
 * Next up for the queue rule (accounts with transfusion edit): the longest-waiting child whose
 * blood is ready, else the longest-waiting child, else the children booked and not here (the clerk
 * picks which one has come in). `rows` are in queue order (waiting by arrival first).
 */
export function queuePick(rows: QueueRow[]): Pick | undefined {
  const waiting = rows.filter((r) => r.state === "waiting");
  const ready = waiting.find(bloodReady);
  if (ready) return { kind: "queue", row: ready, why: "ready" };
  if (waiting[0]) return { kind: "queue", row: waiting[0], why: "longest" };
  const booked = rows.find((r) => r.state === "not_here");
  return booked ? { kind: "queue", row: booked, why: "booked" } : undefined;
}
/**
 * Next up for the clinical rule (accounts with checkup edit): the waiting or booked child with the
 * lowest last pre-transfusion Hb under the guide; else the next checkup due today.
 */
export function clinicalPick(
  rows: QueueRow[],
  guide: number,
  follow: AlertRow[],
): Pick | undefined {
  const low = rows
    .filter(
      (r) =>
        (r.state === "waiting" || r.state === "not_here") &&
        r.hb_recent.length > 0 &&
        r.hb_recent[r.hb_recent.length - 1] < guide,
    )
    .sort(
      (a, b) =>
        a.hb_recent[a.hb_recent.length - 1] -
          b.hb_recent[b.hb_recent.length - 1] || rank(a.state) - rank(b.state),
    )[0];
  if (low) return { kind: "clinical", row: low };
  const checkup = follow.find(
    (x) => x.source.kind === "consultation" && x.bucket === "today",
  );
  return checkup ? { kind: "checkup", row: checkup } : undefined;
}
const rank = (s: string) => (s === "waiting" ? 0 : 1);

/**
 * Kinds of follow-up rows and the one action each offers. A transfusion still to come cannot be
 * recorded: it needs blood arranged, or the parent reminded once it is. A checkup today is the
 * doctor's to start.
 */
export function followAction(
  x: AlertRow,
  can: { arrange?: boolean; checkup?: boolean } = {},
): string {
  switch (x.source.kind) {
    case "transfusion":
      if (x.bucket === "overdue")
        return x.phone ? "Call parent" : "Open profile";
      if (x.arrangement_status === "pending" && can.arrange)
        return "Arrange blood";
      return x.phone ? "Remind parent" : "Open profile";
    case "consultation":
      if (x.bucket === "overdue") return "Book checkup";
      return x.bucket === "today" && can.checkup
        ? "Start checkup"
        : "Open profile";
    case "lab_order":
      return "Enter result";
    case "lab_interval":
      return "Order test";
    case "medicine_due":
      return "Issue medicine";
    default:
      return "Open profile";
  }
}

/** When a follow-up is due, in words: "overdue 8 days", "due today", "due Thu 31 Dec". */
function due(x: AlertRow, today: string, past = "overdue", ahead = "due") {
  if (!x.due_on) return x.bucket === "overdue" ? "missed" : "";
  const d = daysTo(x.due_on, today);
  if (x.bucket === "overdue" && d >= 0) return "missed, not booked again";
  if (d < 0) return past + " " + plural(-d, "day", "days");
  if (d === 0) return ahead + " today";
  if (d === 1) return ahead + " tomorrow";
  return ahead + " " + shortDay(x.due_on);
}

/** The "What is due" line of a follow-up row: what, when, and the one fact that matters. */
export function followText(x: AlertRow, today: string): string {
  const label = x.label ?? "";
  switch (x.source.kind) {
    case "transfusion": {
      const last = x.contacts?.[0]?.contacted_at;
      return [
        "Transfusion " + due(x, today),
        x.last_hb != null ? "Hb " + hb1(x.last_hb) : "",
        last ? "called " + formatDate(last).replace(/ \d{4}$/, "") : "",
      ]
        .filter(Boolean)
        .join(", ");
    }
    case "consultation": {
      const [what, doctor] = label.split(" with ");
      return (
        (what || "Checkup") +
        " " +
        due(x, today).replace(/^due /, "") +
        (doctor ? ", " + doctor : "")
      );
    }
    case "lab_order":
      return label.replace(/^Lab test: /, "") + " " + due(x, today);
    case "lab_interval":
      return (
        label.replace(/ test$/, "") +
        " " +
        due(x, today) +
        (x.last_result != null ? ", last " + grouped(x.last_result) : "")
      );
    case "medicine_due":
      return (
        label.replace(/ runs out$/, "") +
        " " +
        due(x, today, "ran out", "runs out").replace(
          /^ran out (\d+ days?)$/,
          "ran out $1 ago",
        )
      );
    default:
      return label || x.summary;
  }
}
/** Red when overdue, amber within 3 days, plain later. */
export function followTone(x: AlertRow, today: string) {
  if (x.bucket === "overdue") return "text-danger";
  const d = x.due_on ? daysTo(x.due_on, today) : 0;
  return d <= 3 ? "text-warn" : "text-muted-foreground";
}
/** Follow-up order: most overdue first, then soonest due. */
export const byDue = (a: AlertRow, b: AlertRow) =>
  (a.bucket === "overdue" ? 0 : 1) - (b.bucket === "overdue" ? 0 : 1) ||
  (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999") ||
  (a.name ?? "").localeCompare(b.name ?? "");

/**
 * The first day a group runs short: bags still to arrange from today through that day, more
 * than the ready donors of the group. `short` is how many bags the ready donors cannot cover.
 */
export function firstShort(rows: DemandRow[]) {
  for (const r of rows) {
    if (!r.shortage) continue;
    let open = 0;
    for (const d of r.by_day) {
      open += Math.max(0, d.bags - d.arranged);
      if (open > r.ready)
        return {
          group: r.group,
          date: d.date,
          open,
          ready: r.ready,
          short: open - r.ready,
        };
    }
  }
  return undefined;
}

/** Shown for a blood group in text: "B−" with a real minus sign. */
export const groupName = (g: string) => g.replace("-", "\u2212");

/** Whether `iso` is the clinic's weekly off day ("sunday" and so on; "none" or unset is never). */
export function isOffDay(iso: string, off?: string | null) {
  return (
    !!off &&
    off !== "none" &&
    LONG_DAYS[new Date(iso + "T00:00:00Z").getUTCDay()].toLowerCase() === off
  );
}

/** Where a booking stands after a step, by the times the server returned (as /home/today does). */
export function stateOf(r: QueueRow, today: string): string {
  const on = (t: string | null | undefined) => !!t && isoDay(t) >= today;
  if (r.performed_on) return "done";
  if (on(r.started_at) && on(r.arrived_at)) return "in_chair";
  if (on(r.arrived_at)) return "waiting";
  return (r.due_on ?? today) < today ? "overdue" : "not_here";
}
/** The clinic day (Karachi) of a stored UTC stamp, "2026-12-28". */
const isoDay = (stamp: string) => {
  const t = Date.parse(stamp);
  return Number.isNaN(t) ? "" : isoToday(t);
};
/** The queue's counts from its rows; `booked` (bookings due today) does not change with a step. */
export function recount(rows: QueueRow[], booked: number) {
  const n = (s: string) => rows.filter((r) => r.state === s).length;
  return {
    booked,
    waiting: n("waiting"),
    in_chair: n("in_chair"),
    not_here: n("not_here"),
    overdue: n("overdue"),
    done: n("done"),
  };
}
