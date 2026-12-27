import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { Box, FlaskConical, Plus, UserPlus } from "lucide-react";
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
  QueueRow,
  SetupStep,
} from "../../shared/api/generated";
import { request } from "../../shared/api/client";
import { formatMonth, isoToday } from "../../shared/format/date";
import { rupees } from "../../shared/format/figures";
import { plural } from "../../shared/format/text";
import { useShortcuts, type Shortcuts } from "../../shared/hooks/useShortcuts";
import { Button } from "../../shared/ui/button";
import { useEmergency } from "../../shared/ui/License";
import { type Access, can, edit } from "../../shared/ui/Operations";
import { ErrorState } from "../../shared/ui/states";
import { cn } from "../../shared/ui/utils";
import type { Screen } from "../../shared/layout/navigation";
import { callParent } from "../alerts/components/worklist";
import {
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
} from "./cards";
import {
  byDue,
  clinicalPick,
  clock,
  firstShort,
  groupName,
  hb1,
  hbGuide,
  longDay,
  minutesSince,
  queuePick,
  shortDay,
  type Pick,
} from "./rules";

/** One read that refreshes after any save and every minute, keeping the last good data. */
function useLive<T>(path: string) {
  const [state, set] = useState<{ path: string; data?: T; error?: string }>();
  const [tick, bump] = useState(0);
  useEffect(() => {
    const again = () => bump((n) => n + 1);
    window.addEventListener("records-changed", again);
    const timer = setInterval(again, 60_000);
    return () => {
      window.removeEventListener("records-changed", again);
      clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    if (!path) return;
    let live = true;
    const lookup = new AbortController();
    request<T>(path, "GET", undefined, undefined, undefined, lookup.signal)
      .then((r) => live && set({ path, data: r.data }))
      .catch((e: Error) => {
        if (live && e.name !== "AbortError")
          set((s) => ({
            path,
            data: s?.path === path ? s.data : undefined,
            error: e.message,
          }));
      });
    return () => {
      live = false;
      lookup.abort();
    };
  }, [path, tick]);
  const mine = state?.path === path ? state : undefined;
  return {
    data: mine?.data,
    error: mine?.data === undefined ? mine?.error : undefined,
    loading: !!path && !mine,
    retry: () => bump((n) => n + 1),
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

  const today = useLive<HomeToday>(queueView ? "/home/today" : "");
  const follow = useLive<FollowUp>(alertsView ? "/home/follow-up" : "");
  const demand = useLive<DemandRow[]>(demandView ? "/demand?window=7" : "");
  const settings = useLive<ClinicSettings>("/clinic-settings");
  const month = useLive<MonthSoFar>("/home/month");
  const setup = useLive<SetupStep[]>("/home/setup");
  const day = today.data?.date ?? isoToday();
  const balances = useLive<Balance[]>(
    moneyView ? "/balances?as_of=" + day : "",
  );
  const overdue = useLive<Pledge[]>(givingView ? "/pledges/overdue" : "");
  const due = useLive<PledgeDue[]>(givingView ? "/pledges/due?days=14" : "");
  const payroll = useLive<PayrollRun[]>(
    can(p, "hr") && accounts ? "/payroll-runs?limit=6" : "",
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
  async function step(r: QueueRow, path: "arrive" | "start") {
    try {
      const t = await request<{ updated_at: string }>(
        "/transfusions/" + r.transfusion_id,
      );
      await request(
        "/transfusions/" + r.transfusion_id + "/" + path,
        "POST",
        {},
        t.data.updated_at,
      );
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    }
  }
  async function act(r: QueueRow) {
    if (r.state === "not_here") {
      if (await step(r, "arrive"))
        toast.success(
          r.name +
            " marked as arrived at " +
            clock(new Date().toISOString()) +
            ".",
        );
    } else if (r.state === "waiting") {
      if (await step(r, "start")) open(r.patient_id, true);
    } else if (r.state === "in_chair") open(r.patient_id, true);
    else open(r.patient_id);
  }
  const palette = () =>
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }),
    );
  const followAct = (x: AlertRow) => {
    if (x.source.kind === "transfusion" && x.bucket === "overdue" && x.phone)
      return void callParent(x);
    if (x.source.kind === "transfusion" && record && x.bucket !== "overdue")
      return open(x.patient_id!, true);
    if (
      x.source.kind === "medicine_due" &&
      x.medicine_id &&
      stockView &&
      profile
    )
      return open(x.patient_id!);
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
          plural(short.bags - short.arranged, "bag", "bags") +
          " short",
        rest:
          "for " +
          shortDay(short.date) +
          ". " +
          plural(short.bags, "bag", "bags") +
          " needed, " +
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
      const action = {
        label: "Mark " + first + " arrived",
        run: () => void act(r),
      };
      nextKey = action.run;
      next = nextCard(
        bigNumber(String(rows.filter((x) => x.state === "not_here").length)),
        "not here yet",
        r.name + " is booked first",
        <>
          Nobody is waiting yet. {r.name} is booked today, group{" "}
          {groupName(r.blood_group)}.{donor}
          {hbPart}
        </>,
        action,
        openRow && <Go onClick={() => openRow(r)}>Open profile</Go>,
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
        (due.data ?? []).slice(0, 2).map((d) => ({
          tone: "warn" as const,
          lead: "Pledge due " + shortDay(d.due_on),
          rest: "from " + d.name + ", " + rupees(d.amount_paisa) + ".",
        })),
      );
    }
  }

  // Header --------------------------------------------------------------------------------------
  const c = today.data?.counts;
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
    sentence = "No transfusions are booked today.";
  else if (c && doctor)
    sentence =
      plural(c.booked, "child", "children") +
      " booked today, " +
      plural(checkupsToday, "checkup", "checkups") +
      ". " +
      (c.waiting === 1
        ? "1 is here and waiting."
        : c.waiting + " are here and waiting.");
  else if (c)
    sentence =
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
    add(
      write("donations") && link("financial_donors"),
      "Record donation",
      "D",
      <Plus aria-hidden />,
      () => go("financial_donors"),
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
          branding: link("backups"),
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
    ) : firstRun || (today.data && today.data.counts.booked === 0) ? (
      <EmptyQueue
        first={firstRun}
        nextDay={today.data?.next_booking}
        register={register}
        importData={link("data")}
        record={record && profile ? palette : undefined}
        list={link("today")}
      />
    ) : (
      today.data && (
        <QueueCard
          today={today.data}
          now={now}
          guide={guide}
          open={openRow}
          act={(r) => void act(r)}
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
            all={link("alerts")}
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

  // First run: the checklist beside an empty queue. Otherwise the queue (or, without one, the
  // balances) beside the blood grid (or stock), then follow-ups beside stock.
  // Accounts work the money rule: their Home leads with balances, not the clinic queue.
  const lead = accounts
    ? (balancesCard ?? queueCard)
    : (queueCard ?? balancesCard);
  const side = bloodCard ?? (lead ? stockCard : null);
  const top = (firstRun ? [setupCard, queueCard] : [lead, side]).filter(
    Boolean,
  );
  const low = firstRun
    ? []
    : [followCard, side === stockCard ? null : stockCard].filter(Boolean);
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
      {!firstRun && next}
      {top.length > 0 && (
        <div
          className={cn(
            "grid items-start gap-4",
            top.length > 1
              ? "grid-cols-[minmax(0,1fr)_344px] @max-[1000px]:grid-cols-1"
              : "grid-cols-1",
          )}
        >
          {top.map((c, i) => (
            <Fragment key={i}>{c}</Fragment>
          ))}
        </div>
      )}
      {low.length > 0 && (
        <div
          className={cn(
            "grid items-start gap-4",
            low.length > 1
              ? "grid-cols-[minmax(0,1fr)_344px] @max-[1000px]:grid-cols-1"
              : "grid-cols-1",
          )}
        >
          {low.map((c, i) => (
            <Fragment key={i}>{c}</Fragment>
          ))}
        </div>
      )}
      {monthCard}
      {!firstRun && setupCard}
    </div>
  );
}

/** "2026-11" for a day in December 2026. */
function previousMonth(iso: string) {
  const y = Number(iso.slice(0, 4)),
    m = Number(iso.slice(5, 7));
  return m === 1 ? y - 1 + "-12" : y + "-" + String(m - 1).padStart(2, "0");
}
