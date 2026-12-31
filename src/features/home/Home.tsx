import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Box, CalendarCheck, FlaskConical, Plus, UserPlus } from "lucide-react";
import { toast } from "sonner";
import type {
  AlertRow,
  Balance,
  ClinicSettings,
  DemandRow,
  FollowUp,
  HomeToday,
  MonthSoFar,
  PayrollRun,
  Pledge,
  PledgeDue,
  Profile,
  QueueRow,
  SetupStep,
  Stage,
  Transfusion,
} from "../../shared/api/generated";
import { ApiError, request } from "../../shared/api/client";
import { formatDate, formatMonth, isoToday } from "../../shared/format/date";
import { donorCheck } from "../../shared/format/clinicDay";
import { rupees } from "../../shared/format/figures";
import { plural } from "../../shared/format/text";
import { useShortcuts, type Shortcuts } from "../../shared/hooks/useShortcuts";
import { Button } from "../../shared/ui/button";
import { useEmergency } from "../../shared/ui/License";
import { type Access, can, edit } from "../../shared/ui/Operations";
import { recordToast } from "../../shared/ui/recordToast";
import { ErrorState } from "../../shared/ui/states";
import { cn } from "../../shared/ui/utils";
import type { Screen } from "../../shared/layout/navigation";
import { callParent } from "../alerts/components/worklist";
import { quick, useQuick } from "../actions/QuickActions";
import { profile as loadProfile } from "../profile/api";
import {
  EditDueDate,
  RecordVisit,
} from "../transfusions/components/RecordVisit";
import {
  ArrivePicker,
  BalancesCard,
  BloodCard,
  Blockers,
  type Blocker,
  EmptyQueue,
  FollowCard,
  Go,
  HomeSkeleton,
  Key,
  MonthCard,
  QueueCard,
  SetupCard,
  StockCard,
  owedText,
  UndoDialog,
} from "./cards";
import {
  byDue,
  clinicalPick,
  clock,
  firstShort,
  followAction,
  groupName,
  hb1,
  hbGuide,
  isOffDay,
  longDay,
  minutesSince,
  queuePick,
  recount,
  shortDay,
  stateOf,
  weekdayName,
  type Pick,
} from "./rules";
import { afterHours, EndOfDay } from "./EndOfDay";
import { freshness } from "./fresh";

/**
 * One read that keeps the last good data. A `live` read refreshes soon after any save (several
 * saves in a row cause one refresh) and every minute; the rest refresh every five minutes, and a
 * save from Home that changes one of them (Record visit and the month) calls its `retry`.
 */
function useLive<T>(path: string, live = true) {
  const [state, set] = useState<{ path: string; data?: T; error?: string }>();
  const [tick, bump] = useState(0);
  const [fresh] = useState(freshness);
  useEffect(() => {
    const again = () => bump((n) => n + 1);
    let soon: ReturnType<typeof setTimeout> | undefined;
    const changed = () => {
      clearTimeout(soon);
      soon = setTimeout(again, 300);
    };
    if (live) window.addEventListener("records-changed", changed);
    const timer = setInterval(again, live ? 60_000 : 300_000);
    return () => {
      window.removeEventListener("records-changed", changed);
      clearInterval(timer);
      clearTimeout(soon);
    };
  }, [live]);
  useEffect(() => {
    if (!path) return;
    let on = true;
    const lookup = new AbortController();
    const current = fresh.start();
    request<T>(path, "GET", undefined, undefined, undefined, lookup.signal)
      // A read that started before a change shown with `mutate` is older than the screen; the
      // refresh after that change brings the server's answer.
      .then((r) => on && current() && set({ path, data: r.data }))
      .catch((e: Error) => {
        if (on && e.name !== "AbortError")
          set((s) => ({
            path,
            data: s?.path === path ? s.data : undefined,
            error: e.message,
          }));
      });
    return () => {
      on = false;
      lookup.abort();
    };
  }, [path, tick, fresh]);
  const mine = state?.path === path ? state : undefined;
  return {
    data: mine?.data,
    error: mine?.data === undefined ? mine?.error : undefined,
    loading: !!path && !mine,
    retry: () => bump((n) => n + 1),
    /** Shows a change at once, before the next read confirms it. */
    mutate: (f: (d: T) => T) => {
      fresh.mark();
      set((s) => (s?.path === path && s.data ? { ...s, data: f(s.data) } : s));
    },
  };
}
const HIDE_SETUP = "thalas:home:setup-hidden";

/**
 * Home: the clinic morning on one screen. Each card shows only with view rights on its module,
 * so reception, doctors and accounts each see their own Home from their grants, not a role switch.
 */
export function Home({
  p,
  superAdmin,
  allowed,
  go,
  open,
  stock,
  register,
}: {
  p: Access;
  superAdmin: boolean;
  allowed: Screen[];
  go: (s: Screen) => void;
  open: (patient: string, visit?: boolean) => void;
  stock: (medicine?: string, batch?: string, receive?: boolean) => void;
  register?: () => void;
}) {
  const emergency = useEmergency();
  const write = (m: string) => edit(p, m) && !emergency;
  const queueView = can(p, "transfusions"),
    alertsView = can(p, "alerts"),
    demandView = can(p, "demand"),
    stockView = can(p, "medicines"),
    moneyView = can(p, "accounting"),
    givingView = can(p, "donations"),
    profile = can(p, "profile");
  const record = write("transfusions"),
    doctor = write("consultations") && !record,
    accounts = write("accounting") && !record && !write("consultations");
  const link = (s: Screen) => (allowed.includes(s) ? () => go(s) : undefined);
  const desk = useQuick();

  const today = useLive<HomeToday>(queueView ? "/home/today" : "");
  const follow = useLive<FollowUp>(alertsView ? "/home/follow-up" : "");
  const demand = useLive<DemandRow[]>(demandView ? "/demand?window=7" : "");
  const settings = useLive<ClinicSettings>("/clinic-settings", false);
  const month = useLive<MonthSoFar>("/home/month", false);
  const setup = useLive<SetupStep[]>("/home/setup", false);
  const day = today.data?.date ?? isoToday();
  const balances = useLive<Balance[]>(
    moneyView ? "/balances?as_of=" + day : "",
    false,
  );
  const overdue = useLive<Pledge[]>(
    givingView ? "/pledges/overdue" : "",
    false,
  );
  const due = useLive<PledgeDue[]>(
    givingView ? "/pledges/due?days=14" : "",
    false,
  );
  const payroll = useLive<PayrollRun[]>(
    can(p, "hr") && accounts ? "/payroll-runs?limit=6" : "",
    false,
  );

  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const [hidden, hide] = useState(
    () => localStorage.getItem(HIDE_SETUP) === "1",
  );

  const guide = hbGuide(settings.data);
  const rows = today.data?.rows ?? [];
  const followRows = useMemo(() => {
    const all = (follow.data?.rows ?? []).filter(
      (x) =>
        x.patient_id &&
        // Today's bookings are on the queue already.
        !(queueView && x.source.kind === "transfusion" && x.bucket === "today"),
    );
    // A doctor's list leaves the transfusion calls to reception.
    const mine = doctor
      ? all.filter((x) =>
          [
            "lab_order",
            "consultation",
            "medicine_due",
            "lab_interval",
          ].includes(x.source.kind),
        )
      : all;
    return mine.sort(byDue);
  }, [follow.data, doctor, queueView]);
  const stockRows = (follow.data?.rows ?? []).filter(
    (x) => !x.patient_id && ["low", "expiring", "expired"].includes(x.bucket),
  );
  const steps = setup.data ?? [];
  const noChild = steps.some((s) => s.step === "child" && !s.done);
  const openSteps = steps.some((s) => !s.done);
  const firstRun = noChild && (superAdmin || steps.length > 0);
  const showSetup =
    steps.length > 0 && (firstRun || (superAdmin && openSteps && !hidden));

  // Actions -----------------------------------------------------------------------------------
  const openRow = profile ? (r: QueueRow) => open(r.patient_id) : undefined;
  const findDonor = link("demand");
  const arrange = write("demand");
  // A step already on its way: a second tap or Alt+N waits for it instead of sending another.
  const inFlight = useRef(new Set<string>());
  const [pending, setPending] = useState<string[]>([]);
  // Move to today and mark arrived on its way: a second tap waits for it (review loop 3 #4).
  const movingEarly = useRef(new Set<string>());
  const [picking, setPicking] = useState(false);
  // Bookings for the next 7 days, read when the picker opens (review loop 2 #11).
  const early = useLive<QueueRow[]>(picking ? "/home/early" : "", false);
  const [undo, setUndo] = useState<{ id: string; step: Undo }>();
  const [recording, setRecording] = useState<Profile>();
  const [moving, setMoving] = useState<Transfusion>();
  // Close the day: opened from its button, or shown by itself from 4 pm (Karachi).
  const [closing, setClosing] = useState(false);
  const rowOf = (id: string) =>
    today.data?.rows.find((x) => x.transfusion_id === id);

  /** Sends one clinic-day step at the revision the row on screen holds, and shows it at once. */
  async function step(
    r: QueueRow,
    path: "arrive" | "start" | "donor-arrived",
    body: Stage = {},
    quiet = false,
  ) {
    const id = r.transfusion_id;
    if (inFlight.current.has(id)) return undefined;
    inFlight.current.add(id);
    setPending((p) => [...p, id]);
    try {
      const t = (
        await request<Transfusion>(
          "/transfusions/" + id + "/" + path,
          "POST",
          body,
          r.updated_at,
        )
      ).data;
      today.mutate((d) => {
        const rows = d.rows.map((x) => {
          if (x.transfusion_id !== id) return x;
          const next = {
            ...x,
            arrived_at: t.arrived_at,
            started_at: t.started_at,
            donor_arrived_at: x.assigned_donor_name
              ? t.donor_arrived_at
              : x.donor_arrived_at,
            updated_at: t.updated_at,
          };
          return { ...next, state: stateOf(next, d.date) };
        });
        return { ...d, rows, counts: recount(rows, d.counts.booked) };
      });
      return t;
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      if (quiet) today.retry();
      else if (code === "CONFLICT" || code === "STALE_VERSION") {
        toast.error(
          "Someone already updated " + r.name + ". Home now shows the latest.",
        );
        today.retry();
      } else toast.error((e as Error).message);
      return undefined;
    } finally {
      inFlight.current.delete(id);
      setPending((p) => p.filter((x) => x !== id));
    }
  }
  async function arrive(r: QueueRow, also?: string, quiet = false) {
    const t = await step(r, "arrive", {}, quiet);
    if (t)
      toast.success(
        r.name + " marked as arrived at " + clock(t.arrived_at) + ".",
        {
          description: also || undefined,
          action: {
            label: "Undo",
            onClick: () => setUndo({ id: r.transfusion_id, step: "arrive" }),
          },
        },
      );
    return t;
  }
  /** A child booked for a later day walks in: the booking moves to today, then the child is marked
   * arrived. Moving it keeps nothing from another day, so it starts afresh. A committed donor stays
   * committed (the clinic owner's choice), so the toast asks staff to check they can come today. */
  async function arriveEarly(r: QueueRow) {
    const id = r.transfusion_id;
    if (inFlight.current.has(id) || movingEarly.current.has(id)) return;
    movingEarly.current.add(id);
    setPending((p) => [...p, id]);
    try {
      let moved: Transfusion;
      try {
        moved = (
          await request<Transfusion>(
            "/transfusions/" + id,
            "PATCH",
            {
              due_on: day,
              reason: "Came early, booked for " + formatDate(r.due_on ?? day),
            },
            r.updated_at,
          )
        ).data;
      } catch (e) {
        const code = e instanceof ApiError ? e.code : undefined;
        toast.error(
          code === "CONFLICT" || code === "STALE_VERSION"
            ? "Someone already updated " +
                r.name +
                ". Home now shows the latest."
            : (e as Error).message,
        );
        today.retry();
        return;
      }
      const check = donorCheck(r, day);
      setPending((p) => p.filter((x) => x !== id));
      const t = await arrive(
        { ...r, due_on: day, updated_at: moved.updated_at, state: "not_here" },
        check,
        true,
      );
      if (!t)
        toast.info(
          "Moved to today. Mark " + r.name + " arrived from the queue.",
          check ? { description: check } : undefined,
        );
      today.retry();
    } finally {
      movingEarly.current.delete(id);
      setPending((p) => p.filter((x) => x !== id));
    }
  }
  /** Record visit over Home, linked to the booking, with its donor and amount filled in. */
  async function recordVisit(r: QueueRow) {
    if (!profile) return open(r.patient_id, true);
    try {
      setRecording((await loadProfile(r.patient_id)).data);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  async function act(r: QueueRow) {
    if (inFlight.current.has(r.transfusion_id)) return;
    if (r.state === "not_here" || r.state === "overdue") await arrive(r);
    else if (r.state === "waiting") {
      if (await step(r, "start")) await recordVisit(r);
    } else if (r.state === "in_chair") await recordVisit(r);
    else open(r.patient_id);
  }
  /** The More menu of a queue row: undo the last step, and the donor's arrival. */
  const rowSteps = (r: QueueRow) => {
    const out: { label: string; run: () => void }[] = [];
    const ask = (s: Undo) => () => setUndo({ id: r.transfusion_id, step: s });
    if (record && r.state === "waiting")
      out.push({ label: "Undo arrival", run: ask("arrive") });
    if (record && r.state === "in_chair")
      out.push({ label: "Undo start", run: ask("start") });
    // The donor's name shows only with blood bank view, which the donor step needs too.
    if (
      arrange &&
      r.state !== "done" &&
      r.arrangement_status === "donor_committed" &&
      r.assigned_donor_name
    )
      out.push(
        r.donor_arrived_at
          ? { label: "Undo donor arrival", run: ask("donor-arrived") }
          : {
              label: "Donor arrived",
              run: () =>
                void step(r, "donor-arrived").then(
                  (t) =>
                    t &&
                    toast.success(
                      r.assigned_donor_name + " is here for " + r.name + ".",
                    ),
                ),
            },
      );
    // Medicines go home with the child once they are here, most often after the visit.
    if (desk.medicines && r.state !== "not_here" && r.state !== "overdue")
      out.push({
        label: "Issue usual medicines",
        run: () => quick({ kind: "issue-medicines", patient: r.patient_id }),
      });
    return out;
  };
  const palette = () =>
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }),
    );
  const followAct = (x: AlertRow) => {
    const action = followAction(x, { arrange, checkup: doctor });
    if (action === "Call parent" || action === "Remind parent")
      return void callParent(x);
    if (action === "Arrange blood" && findDonor) return findDonor();
    if (action === "Issue medicine" && desk.medicines)
      return quick({ kind: "issue-medicines", patient: x.patient_id! });
    open(x.patient_id!);
  };

  // Next up -----------------------------------------------------------------------------------
  const pick: Pick | undefined = doctor
    ? clinicalPick(rows, guide.low, follow.data?.rows ?? [])
    : record
      ? queuePick(rows)
      : write("consultations")
        ? clinicalPick(rows, guide.low, follow.data?.rows ?? [])
        : undefined;
  const pendingToday = rows.filter(
    (r) => r.state !== "done" && r.arrangement_status === "pending",
  );
  const short = firstShort(demand.data ?? []);
  const blockers: Blocker[] = [];
  if (!doctor) {
    for (const r of pendingToday.slice(0, short ? 1 : 2))
      blockers.push({
        tone: "danger",
        lead: r.name + " has no blood arranged",
        rest: "and is booked today, group " + groupName(r.blood_group) + ".",
        action: findDonor && { label: "Find a donor", run: findDonor },
      });
    if (short)
      blockers.push({
        tone: "danger",
        lead:
          groupName(short.group) +
          " is " +
          plural(short.short, "bag", "bags") +
          " short",
        rest:
          "by " +
          shortDay(short.date) +
          ". " +
          plural(short.open, "bag", "bags") +
          " still to arrange, " +
          plural(short.ready, "ready donor", "ready donors") +
          ".",
        action: findDonor && {
          label: "Find " + groupName(short.group) + " donors",
          run: findDonor,
        },
      });
  } else {
    const lab = followRows.find(
      (x) =>
        x.bucket === "overdue" &&
        (x.source.kind === "lab_interval" || x.source.kind === "lab_order"),
    );
    if (lab)
      blockers.push({
        tone: "danger",
        lead: (lab.label ?? "Lab test").replace(/^Lab test: /, "") + " overdue",
        rest: "for " + lab.name + ".",
        action: { label: "Order test", run: () => open(lab.patient_id!) },
      });
    const checkups = followRows.filter(
      (x) => x.source.kind === "consultation" && x.bucket === "today",
    );
    if (checkups.length)
      blockers.push({
        tone: "warn",
        lead: plural(checkups.length, "checkup", "checkups") + " booked today",
        rest: "starting with " + checkups[0].name + ".",
        action: link("alerts") && {
          label: "Open checkups",
          run: link("alerts")!,
        },
      });
  }

  const unapproved = (payroll.data ?? []).find(
    (r) => r.status !== "approved" && r.month >= previousMonth(day),
  );
  const latePledges = (overdue.data ?? []).filter(
    (x) => x.due_paisa > x.paid_paisa,
  );

  let next: ReactNode = null;
  let nextKey: (() => void) | undefined;
  const nextCard = (
    big: ReactNode,
    caption: string,
    who: string,
    why: ReactNode,
    action: { label: string; run: () => void } | undefined,
    second: ReactNode,
    title: string,
    items: Blocker[],
  ) => (
    <section
      aria-label="Next up"
      className="grid min-w-0 grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] rounded-lg border-2 border-primary bg-card max-lg:grid-cols-1"
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-[18px] gap-y-1 px-[18px] pt-3.5 pb-4">
        <div className="row-span-3 border-r pr-[18px] text-center">
          {big}
          <span className="text-caption text-muted-foreground">{caption}</span>
        </div>
        <h2 className="text-display leading-tight font-[650] text-balance">
          {who}
        </h2>
        <p className="text-muted-foreground">{why}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-3.5">
          {action && (
            <Button
              size="lg"
              className="h-[42px] px-[18px] text-lead font-semibold"
              onClick={action.run}
              aria-keyshortcuts="Alt+N"
            >
              {action.label} <Key k="Alt+N" on />
            </Button>
          )}
          {second}
        </div>
      </div>
      {items.length > 0 ? (
        <Blockers title={title} items={items.slice(0, 2)} />
      ) : (
        <div className="grid content-center border-l px-[18px] py-3 text-muted-foreground max-lg:border-t max-lg:border-l-0">
          Nothing is holding up today's transfusions.
        </div>
      )}
    </section>
  );
  const bigNumber = (v: string, tone = "") => (
    <b
      className={cn(
        "block text-[40px] leading-none font-extrabold tracking-tight tabular-nums",
        tone,
      )}
    >
      {v}
    </b>
  );
  if (pick?.kind === "queue") {
    const r = pick.row,
      first = r.name.split(" ")[0];
    const last = r.hb_recent[r.hb_recent.length - 1];
    const hbPart =
      last != null ? (
        <>
          {" "}
          Last Hb{" "}
          <b className={last < guide.low ? "text-danger" : "text-foreground"}>
            {hb1(last)}
          </b>
          {last < guide.low ? ", below the guide of " + guide.low + "." : "."}
        </>
      ) : null;
    const donor =
      r.assigned_donor_name && r.donor_arrived_at ? (
        <>
          {" "}
          Donor{" "}
          <b className="text-foreground">{r.assigned_donor_name} is here</b>.
        </>
      ) : r.arrangement_status === "blood_arranged" ? (
        <> Blood is arranged.</>
      ) : r.arrangement_status === "pending" ? (
        <>
          {" "}
          <b className="text-danger">No blood arranged yet.</b>
        </>
      ) : r.assigned_donor_name ? (
        <> Donor {r.assigned_donor_name} is not here yet.</>
      ) : null;
    if (r.state === "waiting") {
      const m = minutesSince(r.arrived_at, now);
      const action = {
        label: "Start " + first + "'s visit",
        run: () => void act(r),
      };
      nextKey = action.run;
      next = nextCard(
        bigNumber(String(m), m >= 45 ? "text-warn" : ""),
        "min waiting",
        r.name + " is next",
        <>
          Here since {clock(r.arrived_at)}
          {pick.why === "ready" &&
          rows.filter((x) => x.state === "waiting")[0] === r
            ? ", the longest wait."
            : "."}
          {donor}
          {hbPart}
        </>,
        action,
        openRow && <Go onClick={() => openRow(r)}>Open profile</Go>,
        "Fix before it holds up a transfusion",
        blockers,
      );
    } else {
      // Nobody is waiting: the clerk says which child has come in, rather than Home guessing.
      const notHere = rows.filter((x) => x.state === "not_here");
      const action = {
        label: "Mark a child arrived",
        run: () => setPicking(true),
      };
      nextKey = action.run;
      next = nextCard(
        bigNumber(String(notHere.length)),
        "not here yet",
        "Nobody is waiting yet",
        <>
          {notHere.length === 1
            ? r.name +
              " is booked today, group " +
              groupName(r.blood_group) +
              "."
            : plural(notHere.length, "child is", "children are") +
              " booked today and not here yet, " +
              r.name +
              " first."}
          {notHere.length === 1 && donor}
          {notHere.length === 1 && hbPart}
        </>,
        action,
        openRow && notHere.length === 1 && (
          <Go onClick={() => openRow(r)}>Open profile</Go>
        ),
        "Fix before it holds up a transfusion",
        blockers,
      );
    }
  } else if (pick?.kind === "clinical") {
    const r = pick.row,
      first = r.name.split(" ")[0];
    const v = r.hb_recent,
      last = v[v.length - 1];
    const action = profile
      ? { label: "Open " + first + "'s chart", run: () => open(r.patient_id) }
      : undefined;
    nextKey = action?.run;
    next = nextCard(
      bigNumber(hb1(last), last < 7 ? "text-danger" : "text-warn"),
      "Hb at last visit",
      r.name + " needs your review first",
      <>
        Hb before transfusion{" "}
        {v.length > 1 ? (
          <>
            {v[0] > last ? "has fallen" : "has gone"} from{" "}
            <b className="text-foreground">
              {hb1(v[0])} to {hb1(last)}
            </b>{" "}
            over {v.length} visits
          </>
        ) : (
          <>
            was <b className="text-foreground">{hb1(last)}</b>
          </>
        )}
        , below the guide of {guide.low}.
        {r.state === "waiting" &&
          " Waiting " + minutesSince(r.arrived_at, now) + " min."}
      </>,
      action,
      null,
      "Also for you today",
      blockers,
    );
  } else if (pick?.kind === "checkup") {
    const x = pick.row;
    const action = profile
      ? {
          label: "Open " + (x.name ?? "").split(" ")[0] + "'s chart",
          run: () => open(x.patient_id!),
        }
      : undefined;
    nextKey = action?.run;
    next = nextCard(
      bigNumber(
        String(
          followRows.filter(
            (f) => f.source.kind === "consultation" && f.bucket === "today",
          ).length,
        ),
      ),
      "checkups today",
      x.name + " has a checkup today",
      <>{x.label}.</>,
      action,
      null,
      "Also for you today",
      blockers,
    );
  } else if (accounts && (unapproved || latePledges.length)) {
    if (unapproved) {
      const action = link("payroll") && {
        label: "Review salaries",
        run: link("payroll")!,
      };
      nextKey = action?.run;
      next = nextCard(
        <b className="block text-title leading-tight font-extrabold">
          Not approved
        </b>,
        "salaries",
        formatMonth(unapproved.month).split(" ")[0] + " salaries need approval",
        <>
          <b className="text-foreground">{rupees(unapproved.total_paisa)}</b>{" "}
          for {plural(unapproved.staff_count, "staff member", "staff")}.
        </>,
        action,
        link("attendance") && (
          <Go onClick={link("attendance")}>Open attendance</Go>
        ),
        "Also for you today",
        latePledges.slice(0, 2).map((x) => ({
          tone: "danger" as const,
          lead: "Pledge overdue",
          rest:
            "from " +
            x.name +
            ", " +
            rupees(x.due_paisa - x.paid_paisa) +
            " unpaid.",
          action: link("financial_donors") && {
            label: "Open pledge",
            run: link("financial_donors")!,
          },
        })),
      );
    } else {
      const x = latePledges[0];
      const action = link("financial_donors") && {
        label: "Open pledges",
        run: link("financial_donors")!,
      };
      nextKey = action?.run;
      next = nextCard(
        bigNumber(String(latePledges.length), "text-danger"),
        latePledges.length === 1 ? "pledge overdue" : "pledges overdue",
        "Pledge from " + x.name + " is overdue",
        <>
          <b className="text-foreground">
            {rupees(x.due_paisa - x.paid_paisa)}
          </b>{" "}
          is unpaid.
        </>,
        action,
        null,
        "Also for you today",
        (due.data ?? [])
          .filter((d) => !latePledges.some((x) => x.donor_id === d.donor_id))
          .slice(0, 2)
          .map((d) => ({
            tone: "warn" as const,
            lead: "Pledge due " + shortDay(d.due_on),
            rest: "from " + d.name + ", " + owedText(d) + ".",
          })),
      );
    }
  }

  // Header --------------------------------------------------------------------------------------
  const c = today.data?.counts;
  const offToday = isOffDay(day, settings.data?.weekly_off);
  const held = (balances.data ?? []).reduce((n, b) => n + b.balance_paisa, 0);
  const accountsHeld = new Set((balances.data ?? []).map((b) => b.account))
    .size;
  const checkupsToday = followRows.filter(
    (x) => x.source.kind === "consultation" && x.bucket === "today",
  ).length;
  let sentence: string;
  if (firstRun)
    sentence =
      "Welcome. A few steps and the centre is ready for its first transfusion day.";
  else if (accounts && balances.data) {
    const needs = [
      unapproved ? "Salaries" : "",
      latePledges.length
        ? latePledges.length === 1
          ? "one pledge"
          : latePledges.length + " pledges"
        : "",
    ].filter(Boolean);
    sentence =
      rupees(held) +
      " held across " +
      plural(accountsHeld, "account", "accounts") +
      "." +
      (needs.length
        ? " " +
          needs.join(" and ") +
          (needs.length === 1 && needs[0] === "one pledge"
            ? " needs"
            : " need") +
          " you this week."
        : "");
  } else if (c && c.booked === 0)
    sentence = offToday
      ? weekdayName(day) + " is the weekly off day. No transfusions are booked."
      : "No transfusions are booked today.";
  else if (c && doctor)
    sentence =
      (offToday ? weekdayName(day) + " is the weekly off day. " : "") +
      plural(c.booked, "child", "children") +
      " booked today, " +
      plural(checkupsToday, "checkup", "checkups") +
      ". " +
      (c.waiting === 1
        ? "1 is here and waiting."
        : c.waiting + " are here and waiting.");
  else if (c)
    sentence =
      (offToday ? weekdayName(day) + " is the weekly off day. " : "") +
      plural(c.booked, "child", "children") +
      " booked for transfusion today. " +
      (c.waiting === 1 ? "1 is waiting" : c.waiting + " are waiting") +
      ", " +
      c.not_here +
      " not here yet.";
  else if (balances.data)
    sentence =
      rupees(held) +
      " held across " +
      plural(accountsHeld, "account", "accounts") +
      "." +
      (unapproved ? " Salaries need approval." : "");
  else sentence = "What needs doing today.";

  const buttons: {
    label: string;
    key: string;
    icon: ReactNode;
    run: () => void;
    primary?: boolean;
  }[] = [];
  const add = (
    ok: unknown,
    label: string,
    key: string,
    icon: ReactNode,
    run: () => void,
    primary = false,
  ) => {
    if (ok) buttons.push({ label, key, icon, run, primary });
  };
  if (accounts) {
    add(desk.donation, "Receive donation", "D", <Plus aria-hidden />, () =>
      quick({ kind: "receive-donation" }),
    );
    add(
      write("accounting") && link("cash_book"),
      "New voucher",
      "V",
      <Plus aria-hidden />,
      () => go("cash_book"),
      true,
    );
  } else if (doctor) {
    add(
      write("labs") && profile,
      "Enter lab result",
      "L",
      <FlaskConical aria-hidden />,
      palette,
    );
    add(
      record && profile,
      "Record visit",
      "R",
      <Plus aria-hidden />,
      palette,
      true,
    );
  } else {
    add(register, "Register child", "C", <UserPlus aria-hidden />, () =>
      register?.(),
    );
    add(
      write("medicines") && !firstRun && !(record && !stockView),
      "Receive stock",
      "S",
      <Box aria-hidden />,
      () => stock(undefined, undefined, true),
    );
    add(
      record && profile,
      "Record visit",
      "R",
      <Plus aria-hidden />,
      palette,
      !firstRun,
    );
  }
  const notCome = rows.filter((r) => r.state === "not_here");
  add(
    record && !firstRun && !accounts && !!c && c.booked > 0,
    "Close the day",
    "E",
    <CalendarCheck aria-hidden />,
    () => setClosing(true),
  );
  const endCard = queueView &&
    !firstRun &&
    !!c &&
    c.booked > 0 &&
    (closing || (afterHours(now) && notCome.length > 0)) && (
      <EndOfDay
        rows={notCome}
        day={day}
        off={settings.data?.weekly_off}
        canAct={record}
        open={openRow}
        changed={() => today.retry()}
        close={closing ? () => setClosing(false) : undefined}
      />
    );
  const keys: Shortcuts = { N: nextKey };
  for (const b of buttons) keys[b.key] = b.run;
  useShortcuts(keys);

  // Loading -------------------------------------------------------------------------------------
  const loading =
    setup.loading ||
    (queueView && today.loading) ||
    (!queueView && moneyView && balances.loading);
  if (loading) return <HomeSkeleton />;

  const setupCard = showSetup && (
    <SetupCard
      steps={steps}
      act={(s) =>
        ({
          branding: superAdmin ? link("clinic") : undefined,
          backup: link("backups"),
          clinic: link("clinic"),
          staff: link("users"),
          medicines: link("medicines"),
          child: register,
        })[s]
      }
      hide={
        !firstRun
          ? () => {
              localStorage.setItem(HIDE_SETUP, "1");
              hide(true);
            }
          : undefined
      }
    />
  );
  const queueCard = queueView ? (
    today.error ? (
      <ErrorState
        title="Today's queue could not be loaded"
        message={today.error}
        retry={today.retry}
      />
    ) : firstRun ||
      (today.data && !today.data.rows.some((r) => r.state !== "overdue")) ? (
      <EmptyQueue
        first={firstRun}
        nextDay={today.data?.next_booking}
        register={register}
        importData={link("data")}
        record={record && profile ? palette : undefined}
        list={link("today")}
        late={{
          count: rows.filter((r) => r.state === "overdue").length,
          mark: record ? () => setPicking(true) : undefined,
        }}
      />
    ) : (
      today.data && (
        <QueueCard
          today={today.data}
          now={now}
          guide={guide}
          open={openRow}
          act={(r) => void act(r)}
          steps={rowSteps}
          busy={(r) => pending.includes(r.transfusion_id)}
          canAct={record}
          listAll={link("today")}
          findDonor={findDonor}
        />
      )
    )
  ) : null;
  const bloodCard =
    demandView && !firstRun ? (
      demand.error ? (
        <ErrorState
          title="Blood for the week could not be loaded"
          message={demand.error}
          retry={demand.retry}
        />
      ) : (
        demand.data && (
          <BloodCard
            rows={demand.data}
            today={day}
            off={settings.data?.weekly_off}
            working={!!c && c.booked > 0}
            open={link("demand") && (() => go("demand"))}
          />
        )
      )
    ) : null;
  const followCard =
    alertsView && !firstRun && !accounts ? (
      follow.error ? (
        <ErrorState
          title="Follow-ups could not be loaded"
          message={follow.error}
          retry={follow.retry}
        />
      ) : (
        follow.data && (
          <FollowCard
            rows={followRows}
            today={day}
            open={profile ? (x) => open(x.patient_id!) : undefined}
            act={followAct}
            can={{ arrange, checkup: doctor }}
            all={link("alerts")}
            leftOut={
              superAdmin || write("administration") ? follow.data.left_out : 0
            }
          />
        )
      )
    ) : null;
  const stockCard =
    stockView && alertsView && !firstRun && follow.data ? (
      <StockCard
        rows={stockRows}
        today={day}
        receive={
          write("medicines")
            ? (x) => stock(x.medicine_id ?? undefined, undefined, true)
            : undefined
        }
        batch={(x) => stock(x.medicine_id ?? undefined, x.source.id)}
        all={link("medicines")}
      />
    ) : null;
  const balancesCard =
    moneyView && givingView && accounts && balances.data ? (
      <BalancesCard
        balances={balances.data}
        overdue={latePledges}
        due={due.data ?? []}
        today={day}
        open={link("cash_book")}
        receive={
          desk.donation ? () => quick({ kind: "receive-donation" }) : undefined
        }
      />
    ) : null;
  const monthCard =
    month.data && !firstRun ? (
      <MonthCard
        month={month.data}
        guide={guide}
        spending={!month.data.hb_mix || accounts}
        money={
          moneyView && balances.data
            ? { held, accounts: accountsHeld, late: latePledges.length }
            : undefined
        }
        reports={link("dashboard")}
        pledges={link("financial_donors")}
      />
    ) : null;

  // First run: the checklist beside an empty queue. Otherwise two columns that stack their own
  // cards, so a tall card on one side leaves no hole on the other: the queue (or, without one,
  // the balances) above follow-ups, and the blood grid (or stock) above stock. Below 1000 px
  // they become one column in the order queue, blood, follow-ups, stock.
  // Accounts work the money rule: their Home leads with balances, not the clinic queue.
  const lead = accounts
    ? (balancesCard ?? queueCard)
    : (queueCard ?? balancesCard);
  const side = bloodCard ?? (lead ? stockCard : null);
  const columns: [ReactNode, string][][] = firstRun
    ? [[[setupCard, ""]], [[queueCard, ""]]]
    : [
        [
          [lead, "order-1"],
          [followCard, "order-3"],
        ],
        [
          [side, "order-2"],
          [side === stockCard ? null : stockCard, "order-4"],
        ],
      ];
  const [left, right] = columns.map((col) => col.filter(([c]) => c));
  const pair = left.length > 0 && right.length > 0;
  const column = (items: [ReactNode, string][]) => (
    <div className="grid min-w-0 content-start gap-4 @max-[1000px]:contents">
      {items.map(([card, order], i) => (
        <div key={i} className={cn("min-w-0", order)}>
          {card}
        </div>
      ))}
    </div>
  );
  return (
    <div className="@container grid w-full gap-4">
      <div className="flex flex-wrap items-center gap-4">
        <div className="min-w-0 flex-1 basis-[20rem]">
          <h1 className="text-title leading-tight font-semibold">
            {longDay(day)}
          </h1>
          <p className="mt-0.5 text-muted-foreground">{sentence}</p>
        </div>
        {buttons.length > 0 && (
          <div className="ml-auto flex flex-wrap gap-2">
            {buttons.map((b) => (
              <Button
                key={b.key}
                variant={b.primary ? "default" : "outline"}
                onClick={b.run}
                aria-keyshortcuts={"Alt+" + b.key}
              >
                {b.icon}
                {b.label} <Key k={"Alt+" + b.key} on={b.primary} />
              </Button>
            ))}
          </div>
        )}
      </div>
      {endCard}
      {!firstRun && next}
      {(left.length > 0 || right.length > 0) && (
        <div
          className={cn(
            "items-start gap-4",
            pair
              ? "grid grid-cols-[minmax(0,1fr)_344px] @max-[1000px]:flex @max-[1000px]:flex-col @max-[1000px]:items-stretch"
              : "grid grid-cols-1",
          )}
        >
          {column(left)}
          {column(right)}
        </div>
      )}
      {monthCard}
      {!firstRun && setupCard}
      {picking && (
        <ArrivePicker
          rows={rows.filter(
            (r) => r.state === "not_here" || r.state === "overdue",
          )}
          early={early.data ?? []}
          close={() => setPicking(false)}
          mark={(r) => {
            setPicking(false);
            void arrive(r);
          }}
          moveAndMark={(r) => {
            setPicking(false);
            void arriveEarly(r);
          }}
        />
      )}
      {undo &&
        (() => {
          const r = rowOf(undo.id);
          if (!r) return null;
          const what = {
            arrive: [
              "Undo " + r.name + "'s arrival?",
              "Undo arrival",
              "arrival",
            ],
            start: [
              "Undo the start of " + r.name + "'s visit?",
              "Undo start",
              "start",
            ],
            "donor-arrived": [
              "Undo the donor's arrival for " + r.name + "?",
              "Undo donor arrival",
              "donor's arrival",
            ],
          }[undo.step];
          return (
            <UndoDialog
              title={what[0]}
              confirm={what[1]}
              close={() => setUndo(undefined)}
              run={async (reason) => {
                const latest = rowOf(undo.id) ?? r;
                const t = await step(latest, undo.step, { undo: true, reason });
                if (t)
                  toast.success(
                    "The " + what[2] + " is undone for " + r.name + ".",
                  );
                return !!t;
              }}
            />
          );
        })()}
      {recording && (
        <RecordVisit
          p={recording}
          close={() => setRecording(undefined)}
          changed={async () => {
            setRecording((await loadProfile(recording.patient.id)).data);
            today.retry();
          }}
          saved={async (next) => {
            const who = recording.patient;
            setRecording(undefined);
            today.retry();
            month.retry();
            // The booking the visit made, so a wrong date is one press from Edit due date.
            const fresh = next
              ? (await loadProfile(who.id).catch(() => undefined))?.data
              : undefined;
            const booked = (fresh?.transfusions ?? []).find(
              (t) => !t.performed_on && !t.cancelled_at && t.due_on === next,
            );
            recordToast(
              "Saved",
              booked
                ? `${who.full_name}'s visit is recorded. Next transfusion booked for ${formatDate(next)}.`
                : `${who.full_name}'s visit is recorded.`,
              booked && { label: "Change", run: () => setMoving(booked) },
            );
          }}
        />
      )}
      {moving && (
        <EditDueDate
          booking={moving}
          close={() => setMoving(undefined)}
          saved={async () => {
            setMoving(undefined);
            today.retry();
          }}
        />
      )}
    </div>
  );
}

/** Which step an undo takes back. */
type Undo = "arrive" | "start" | "donor-arrived";

/** "2026-11" for a day in December 2026. */
function previousMonth(iso: string) {
  const y = Number(iso.slice(0, 4)),
    m = Number(iso.slice(5, 7));
  return m === 1 ? y - 1 + "-12" : y + "-" + String(m - 1).padStart(2, "0");
}
