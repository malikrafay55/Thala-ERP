import { useEffect, useMemo, type ReactNode } from "react";
import { CalendarCheck, UserPlus } from "lucide-react";
import type { AlertRow } from "../../../shared/api/generated";
import { isoToday, plural } from "../../../shared/format";
import { Button } from "../../../shared/ui/button";
import { EmptyState, ErrorState, LoadingRows } from "../../../shared/ui/states";
import { PageHeader } from "../../../shared/ui/Filters";
import { useEmergency } from "../../../shared/ui/License";
import { type Access, can, edit } from "../../../shared/ui/Operations";
import {
  byUrgency,
  callParent,
  queueOf,
  Section,
  useAlertRows,
  weekday,
  WorkRow,
} from "./worklist";

/**
 * Today: the landing worklist. Children overdue, due today and due this week for a
 * transfusion, checkups and lab tests, then medicine running low or expiring. Each row has
 * one action: Call parent when overdue, Record visit when due, View batch for stock.
 */
export function Today({
  p,
  target,
  open,
  stock,
  register,
}: {
  p: Access;
  /** Row to focus, from the bell (alerts/<queue>/<id>). */
  target?: string;
  open: (patient: string, visit?: boolean) => void;
  stock: (medicine?: string, batch?: string, receive?: boolean) => void;
  register?: () => void;
}) {
  const emergency = useEmergency();
  const { rows, error, refresh } = useAlertRows("/alerts");
  const today = isoToday();
  const list = useMemo(() => [...(rows ?? [])].sort(byUrgency), [rows]);
  useEffect(() => {
    if (!target || !list.length) return;
    const el = document.getElementById(target);
    el?.focus();
    el?.scrollIntoView({ block: "center" });
  }, [target, list]);
  const profile = can(p, "profile"),
    record = edit(p, "transfusions") && !emergency,
    receive = edit(p, "medicines") && !emergency;
  const transfusions = list.filter((x) => queueOf(x) === "transfusion");
  const overdue = transfusions.filter((x) => x.bucket === "overdue"),
    dueToday = transfusions.filter((x) => x.bucket === "today"),
    week = transfusions.filter((x) => x.bucket === "next_7"),
    checkups = list.filter((x) => queueOf(x) === "consultation"),
    labs = list.filter((x) => queueOf(x) === "lab"),
    stockRows = list.filter((x) => queueOf(x) === "stock");
  const children = (n: number) => plural(n, "child", "children");

  const childRow = (x: AlertRow) => {
    const id = x.patient_id!;
    const action =
      x.bucket === "overdue" && x.phone
        ? { label: "Call parent", run: () => void callParent(x) }
        : queueOf(x) === "transfusion" && record
          ? { label: "Record visit", run: () => open(id, true) }
          : profile
            ? { label: "Open profile", run: () => open(id) }
            : undefined;
    return (
      <WorkRow
        key={x.source.kind + x.source.id}
        x={x}
        today={today}
        open={profile ? () => open(id) : undefined}
        action={action}
      />
    );
  };
  const stockRow = (x: AlertRow) => (
    <WorkRow
      key={x.source.kind + x.source.id}
      x={x}
      today={today}
      action={
        x.batch_no
          ? {
              label: "View batch",
              run: () => stock(x.medicine_id ?? undefined, x.source.id),
            }
          : receive
            ? {
                label: "Receive stock",
                run: () => stock(x.medicine_id ?? undefined, undefined, true),
              }
            : {
                label: "View stock",
                run: () => stock(x.medicine_id ?? undefined),
              }
      }
    />
  );
  const sections: [string, string, AlertRow[], (x: AlertRow) => ReactNode][] = [
    ["Overdue", children(overdue.length), overdue, childRow],
    ["Due today", children(dueToday.length), dueToday, childRow],
    ["This week", children(week.length), week, childRow],
    [
      "Checkups",
      plural(checkups.length, "checkup", "checkups"),
      checkups,
      childRow,
    ],
    ["Lab tests", plural(labs.length, "test", "tests"), labs, childRow],
    [
      "Low stock and expiring",
      plural(stockRows.length, "item", "items"),
      stockRows,
      stockRow,
    ],
  ];
  const shown = sections.filter(([, , r]) => r.length);
  return (
    <div className="mx-auto grid max-w-5xl gap-8">
      <PageHeader
        title="Today"
        description={weekday(today)}
        actions={
          register &&
          !emergency && (
            <Button onClick={register}>
              <UserPlus className="size-4" aria-hidden />
              Register child
            </Button>
          )
        }
      />
      {error && (
        <ErrorState
          title="Today's list could not be loaded"
          message={error}
          retry={refresh}
        />
      )}
      {!rows && !error && <LoadingRows rows={6} label="Loading today's list" />}
      {rows && !shown.length && (
        <EmptyState icon={CalendarCheck} title="All clear">
          No child is overdue or due this week, and no medicine is running low
          or expiring.
        </EmptyState>
      )}
      {shown.map(([title, count, r, row]) => (
        <Section
          key={title}
          title={title}
          count={count}
          rows={r}
          row={row}
          target={target}
        />
      ))}
    </div>
  );
}
