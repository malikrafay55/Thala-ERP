import { Table as EmbeddedTable } from "@/shared/ui/table";
import { useState } from "react";
import { Button } from "../../../shared/ui/button";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { DateField } from "../../../shared/ui/DateField";
import { Label } from "../../../shared/ui/label";
import { field, today, val } from "../../../shared/ui/Care";
import { request } from "../../../shared/api/client";
import {
  type Access,
  can,
  edit,
  useRows,
  Output,
  query,
} from "../../../shared/ui/Operations";
import { empty } from "../../../shared/ui/Operations";
import {
  AreaFilter,
  FilterSelect,
  PageHeader,
} from "../../../shared/ui/Filters";
import { Tabs, TabsList, TabsTrigger } from "../../../shared/ui/tabs";
import { labelOf, type Choice } from "../../../shared/ui/vocab";
import {
  formatDate,
  groupText,
  phoneText,
  plural,
} from "../../../shared/format";
import { cn } from "../../../shared/ui/utils";
import type {
  DemandRow,
  DemandChild,
  BloodDonor,
} from "../../../shared/api/generated";

const arrangementStatus: Choice[] = [
  ["pending", "Waiting for a donor"],
  ["donor_committed", "Donor agreed"],
  ["blood_arranged", "Blood arranged"],
];
/** First group with active or upcoming demand, so the board opens where the work is. */
export function busiest(rows: DemandRow[]) {
  const due = (r: DemandRow) =>
    r.overdue + r.today_to_7 + r.day_8_to_14 + r.day_15_to_30;
  return (
    rows.find((r) => due(r) > 0)?.group ??
    rows.find((r) => r.active > 0)?.group ??
    rows[0]?.group ??
    "A+"
  );
}

type Num = Exclude<keyof DemandRow, "group" | "shortage" | "by_day">;
/** Columns of the demand table: field, header, and what the header means. */
const COLUMNS: [Num, string, string][] = [
  ["active", "Children", "Active children with this blood group"],
  ["unscheduled", "Not booked", "Active children with no transfusion booked"],
  ["overdue", "Overdue", "Booked transfusions already past their date"],
  ["today_to_7", "Today to 7 days", "Due from today to 7 days ahead"],
  ["day_8_to_14", "8 to 14 days", "Due 8 to 14 days ahead"],
  ["day_15_to_30", "15 to 30 days", "Due 15 to 30 days ahead"],
  ["gross_bags", "Bags needed", "Bags for every booking in the window"],
  [
    "remaining_bags",
    "Not yet arranged",
    "Bags still needed after blood was arranged",
  ],
  ["ready", "Eligible donors", "Donors who can give today"],
  ["unassigned", "Unassigned", "Eligible donors not yet assigned to a child"],
];

/** Blood demand by group with a Total row. `choose` makes the group cells selectable. */
export function Grid({
  rows,
  choose,
  selected,
}: {
  rows: DemandRow[];
  choose?: (v: string) => void;
  selected?: string;
}) {
  const total = COLUMNS.map(([k]) => rows.reduce((n, r) => n + r[k], 0));
  const cell = "px-2 py-2 text-right tabular-nums";
  return (
    <div className="overflow-x-auto rounded-lg border">
      <EmbeddedTable embedded className="w-full min-w-[760px] text-sm">
        <caption className="sr-only">Blood demand by blood group</caption>
        <thead className="bg-muted/50 text-muted-foreground">
          <tr className="border-b">
            <th scope="col" className="px-3 py-2 text-left font-medium">
              Blood group
            </th>
            {COLUMNS.map(([k, h, hint]) => (
              <th
                key={k}
                scope="col"
                title={hint}
                className="px-2 py-2 text-right align-bottom leading-tight font-medium"
              >
                {h}
              </th>
            ))}
            <th scope="col" className="px-3 py-2 text-left font-medium">
              Cover
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.group}
              className={cn(
                "border-b",
                r.group === selected && "bg-accent text-accent-foreground",
              )}
            >
              <th scope="row" className="px-3 py-1.5 text-left font-semibold">
                {choose ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-pressed={r.group === selected}
                    className="w-14 justify-start font-semibold hover:bg-transparent hover:underline"
                    onClick={() => choose(r.group)}
                  >
                    {groupText(r.group)}
                  </Button>
                ) : (
                  groupText(r.group)
                )}
              </th>
              {COLUMNS.map(([k]) => (
                <td key={k} className={cell}>
                  {r[k]}
                </td>
              ))}
              <td
                className={cn(
                  "px-3 py-2 whitespace-nowrap",
                  r.shortage ? "font-semibold text-danger" : "text-ok",
                )}
              >
                {r.shortage ? "Short of donors" : "Covered"}
              </td>
            </tr>
          ))}
        </tbody>
        {rows.length > 0 && (
          <tfoot className="bg-muted/50 font-semibold">
            <tr>
              <th scope="row" className="px-3 py-2 text-left">
                Total
              </th>
              {total.map((n, i) => (
                <td key={i} className={cell}>
                  {n}
                </td>
              ))}
              <td className="px-3 py-2 whitespace-nowrap">
                {plural(
                  rows.filter((r) => r.shortage).length,
                  "group short",
                  "groups short",
                )}
              </td>
            </tr>
          </tfoot>
        )}
      </EmbeddedTable>
    </div>
  );
}

/**
 * Each group as one line: bags arranged against bags needed as a bar, ready donors, and one
 * Arrange action that opens the group's children below. Groups with no active child are left out.
 */
export function GroupBars({
  rows,
  choose,
  selected,
}: {
  rows: DemandRow[];
  choose: (v: string) => void;
  selected?: string;
}) {
  const shown = rows
    .filter((r) => r.active > 0)
    .sort(
      (a, b) =>
        Number(b.shortage) - Number(a.shortage) ||
        b.remaining_bags - a.remaining_bags,
    );
  if (!shown.length) return null;
  const max = Math.max(1, ...shown.map((r) => r.gross_bags));
  return (
    <ul
      aria-label="Bags arranged by blood group"
      className="grid gap-0 rounded-lg border bg-card"
    >
      {shown.map((r, i) => {
        const arranged = r.gross_bags - r.remaining_bags;
        const share = (n: number) =>
          (r.gross_bags ? (n / r.gross_bags) * 100 : 0) + "%";
        return (
          <li
            key={r.group}
            className={cn(
              "grid grid-cols-[48px_minmax(0,1fr)_minmax(150px,auto)_112px] items-center gap-4 border-t px-4 py-2.5 first:border-t-0 max-md:grid-cols-[48px_minmax(0,1fr)_96px]",
              r.group === selected && "bg-accent/60",
            )}
          >
            <span className={cn("font-bold", r.shortage && "text-danger")}>
              {groupText(r.group)}
            </span>
            <div className="grid gap-1">
              {/* Arranged bags in teal, the bags still to arrange in red (short of
                  donors) or amber, so a group with nothing arranged still shows. */}
              <div
                className="flex h-2.5 gap-px overflow-hidden rounded bg-off-surface"
                aria-hidden
                style={{ width: (r.gross_bags / max) * 100 + "%" }}
              >
                {arranged > 0 && (
                  <span
                    className="h-full bg-primary"
                    style={{ width: share(arranged) }}
                  />
                )}
                {r.remaining_bags > 0 && (
                  <span
                    className={cn(
                      "h-full flex-1",
                      r.shortage ? "bg-danger/75" : "bg-warn/75",
                    )}
                  />
                )}
              </div>
              <span className="text-caption text-muted-foreground">
                {r.gross_bags
                  ? arranged +
                    " of " +
                    plural(r.gross_bags, "bag", "bags") +
                    " arranged"
                  : "No bags needed in this window"}
              </span>
            </div>
            <span
              className={cn(
                "text-sm max-md:hidden",
                r.shortage
                  ? "font-semibold text-danger"
                  : "text-muted-foreground",
              )}
            >
              {r.shortage
                ? "Short, " + plural(r.ready, "ready donor", "ready donors")
                : plural(r.ready, "ready donor", "ready donors")}
            </span>
            <span className="text-right">
              {r.remaining_bags > 0 ? (
                <Button
                  size="sm"
                  // One filled Arrange on the screen: the group most short of donors.
                  variant={i === 0 && r.shortage ? "default" : "outline"}
                  aria-label={"Arrange " + groupText(r.group)}
                  onClick={() => choose(r.group)}
                >
                  Arrange
                </Button>
              ) : (
                <span className="text-sm text-ok">
                  {r.gross_bags ? "Covered" : ""}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function Board({ p }: { p: Access }) {
  const [area, set] = useState(empty),
    [window, win] = useState("30"),
    [from, a] = useState(today),
    [to, b] = useState(today),
    [support, toggle] = useState(""),
    [picked, pick] = useState(""),
    [id, choose] = useState(""),
    [error, fail] = useState(""),
    [release, ask] = useState<DemandChild>(),
    [bucket, filter] = useState(""),
    [status, select] = useState(""),
    // Also list ready donors of other groups this child can receive (ABO and Rh).
    [wide, widen] = useState(false),
    // A donor of another group needs a note before the commitment is saved.
    [other, chooseOther] = useState<BloodDonor>();
  const f = {
    ...area,
    window,
    ...(window === "custom" ? { from, to } : {}),
    supported_only: String(!!support),
    bucket,
    arrangement_status: status,
  };
  const grid = useRows<DemandRow>("/demand" + query(f)),
    group = picked || busiest(grid.rows),
    base = "/demand/" + encodeURIComponent(group),
    kids = useRows<DemandChild>(
      grid.rows.length ? base + "/children" + query(f) : "",
    ),
    child = kids.rows.find((x) => x.patient_id === id) ?? kids.rows[0];
  const pool = useRows<BloodDonor>(
    can(p, "blood_donors")
      ? base +
          "/donors" +
          query({
            patient_id: child?.patient_id ?? "",
            compatible: wide ? "true" : "",
          })
      : "",
  );
  const write = edit(p, "demand");
  async function arrange(
    x: DemandChild,
    arrangement_status: string,
    assigned_donor_id?: string,
    reason?: string,
  ) {
    try {
      fail("");
      await request(
        "/demand/" + x.transfusion_id + "/arrangement",
        "POST",
        { arrangement_status, assigned_donor_id, reason },
        x.updated_at!,
      );
      ask(undefined);
    } catch (e) {
      if (reason) throw e;
      fail((e as Error).message);
    } finally {
      grid.refresh();
      kids.refresh();
      pool.refresh();
    }
  }
  const sheetFilters = {
    ...Object.fromEntries(Object.entries(area).filter(([, v]) => v)),
    supported_only: !!support,
  };
  return (
    <div className="grid gap-5">
      <PageHeader
        title="Blood demand"
        description="How many bags each blood group needs, and which donors can cover them."
        actions={
          <>
            <Output
              template="weekly"
              label="Weekly sheet"
              filters={sheetFilters}
            />
            <Output
              template="weekly"
              label="Copy weekly summary"
              filters={sheetFilters}
              text
            />
          </>
        }
      />
      <div className="flex flex-wrap items-end gap-3">
        <FilterSelect
          label="Period"
          name="window"
          value={window}
          onChange={win}
          items={[
            ["7", "Next 7 days"],
            ["14", "Next 14 days"],
            ["30", "Next 30 days"],
            ["custom", "Choose dates"],
          ]}
        />
        {window === "custom" && (
          <>
            <div className="grid gap-1.5">
              <Label
                htmlFor="demand-from"
                className="text-sm text-muted-foreground"
              >
                From
              </Label>
              <DateField id="demand-from" value={from} onChange={a} />
            </div>
            <div className="grid gap-1.5">
              <Label
                htmlFor="demand-to"
                className="text-sm text-muted-foreground"
              >
                Through
              </Label>
              <DateField id="demand-to" value={to} onChange={b} />
            </div>
          </>
        )}
        {can(p, "locations") && <AreaFilter value={area} change={set} />}
        <Tabs
          value={support}
          onValueChange={toggle}
          className="max-w-full min-w-0"
        >
          <TabsList aria-label="Children" className="h-auto flex-wrap">
            <TabsTrigger value="" className="px-3">
              All children
            </TabsTrigger>
            <TabsTrigger value="supported" className="px-3">
              Transfusion support only
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      {grid.error}
      <GroupBars
        rows={grid.rows}
        selected={group}
        choose={(g) => {
          pick(g);
          requestAnimationFrame(() =>
            document
              .getElementById("demand-arrangements")
              ?.scrollIntoView({ block: "start" }),
          );
        }}
      />
      <details className="group/numbers">
        <summary className="cursor-pointer text-sm font-medium text-link">
          All numbers by group
        </summary>
        <div className="mt-3">
          <Grid rows={grid.rows} choose={pick} selected={group} />
        </div>
      </details>
      <section
        id="demand-arrangements"
        className="grid scroll-mt-20 gap-4"
        aria-label={groupText(group) + " arrangements"}
      >
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3 border-b pb-3">
          <h2 className="mr-auto text-title font-semibold">
            {groupText(group)} arrangements
          </h2>
          <FilterSelect
            label="Due"
            name="bucket"
            value={bucket}
            onChange={filter}
            all="Whole period"
            items={[
              ["overdue", "Overdue"],
              ["today_to_7", "Today to 7 days"],
              ["day_8_to_14", "8 to 14 days"],
              ["day_15_to_30", "15 to 30 days"],
              ["unscheduled", "Not booked"],
            ]}
          />
          <FilterSelect
            label="Status"
            name="arrangement"
            value={status}
            onChange={select}
            all="Any status"
            items={arrangementStatus}
          />
        </div>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="grid content-start gap-2">
            <h3 className="font-semibold">Children</h3>
            {kids.error}
            {!child && (
              <p className="text-sm text-muted-foreground">
                No {groupText(group)} children need blood in this period.
              </p>
            )}
            <ul className="border-t">
              {kids.rows.map((x) => {
                const donor = x.assigned_donor_id
                  ? (x.assigned_donor_name ?? "a donor")
                  : "";
                return (
                  <li
                    key={x.patient_id}
                    className={cn(
                      "grid gap-2 border-b px-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center",
                      x === child && "bg-accent/60",
                    )}
                  >
                    <div className="min-w-0 text-sm">
                      <button
                        type="button"
                        aria-pressed={x === child}
                        onClick={() => choose(x.patient_id)}
                        className="text-left font-semibold text-foreground hover:underline focus-visible:underline focus-visible:outline-none"
                      >
                        {x.name}{" "}
                        <span className="font-normal text-muted-foreground tabular-nums">
                          {x.reg_no}
                        </span>
                      </button>
                      <div className="text-muted-foreground">{x.area}</div>
                      <div>
                        {x.due_on
                          ? "Due " + formatDate(x.due_on)
                          : "Not booked"}
                        , Hb {x.last_hb ?? "not recorded"},{" "}
                        {plural(x.bags, "bag", "bags")}
                        {x.estimated ? " (estimated)" : ""}
                      </div>
                      <div
                        className={cn(
                          "font-semibold",
                          x.arrangement_status === "blood_arranged"
                            ? "text-ok"
                            : x.arrangement_status === "pending"
                              ? "text-warn"
                              : "text-foreground",
                        )}
                      >
                        {labelOf(arrangementStatus, x.arrangement_status)}
                        {donor && (
                          <span className="font-normal text-muted-foreground">
                            , {donor}
                          </span>
                        )}
                      </div>
                    </div>
                    {write && x.arrangement_status !== "pending" && (
                      <div className="flex flex-wrap justify-end gap-2">
                        {x.arrangement_status === "donor_committed" && (
                          <Button
                            size="sm"
                            onClick={() => arrange(x, "blood_arranged")}
                          >
                            Blood arranged
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => ask(x)}
                        >
                          Release
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="grid content-start gap-2">
            <h3 className="font-semibold">
              Available donors{child && " for " + child.name}
            </h3>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={wide}
                onChange={(e) => widen(e.target.checked)}
              />
              Also show donors of other groups this child can receive
            </label>
            {pool.error}
            {!pool.error && !pool.rows.length && (
              <p className="text-sm text-muted-foreground">
                No {groupText(group)} donors are free. Every eligible donor may
                already be assigned.
              </p>
            )}
            <ul className="border-t">
              {pool.rows.map((x) => (
                <li
                  key={x.id}
                  className="grid gap-2 border-b px-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
                >
                  <div className="min-w-0 text-sm">
                    <div className="font-semibold text-foreground">
                      {x.name}
                    </div>
                    {x.blood_group !== group && (
                      <div className="font-medium text-warn">
                        Blood group {groupText(x.blood_group)}, compatible with{" "}
                        {groupText(group)}
                      </div>
                    )}
                    <div className="tabular-nums">{phoneText(x.phone)}</div>
                    <div className="text-muted-foreground">{x.area}</div>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {write &&
                      child?.transfusion_id &&
                      child.arrangement_status === "pending" && (
                        <Button
                          size="sm"
                          onClick={() =>
                            x.blood_group === group
                              ? arrange(child, "donor_committed", x.id)
                              : chooseOther(x)
                          }
                        >
                          Assign to child
                        </Button>
                      )}
                    <Output
                      template="donor-request"
                      text
                      id={x.id}
                      label="Copy WhatsApp request"
                    />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
      {other && child && (
        <FormSheet
          title="Assign a donor of another group"
          description={
            other.name +
            " is " +
            groupText(other.blood_group) +
            " and " +
            child.name +
            " needs " +
            groupText(group) +
            ". The groups are compatible. Write why this donor is used; the note is kept in the audit log."
          }
          submitLabel="Assign to child"
          close={() => chooseOther(undefined)}
          save={async (f) => {
            await arrange(child, "donor_committed", other.id, val(f, "reason"));
            chooseOther(undefined);
          }}
        >
          {field("reason", "Why this donor is used")}
        </FormSheet>
      )}
      {release && (
        <FormSheet
          title="Release arrangement"
          description={
            release.name +
            ". The donor is freed and the child goes back to waiting for a donor."
          }
          close={() => ask(undefined)}
          save={(f) => arrange(release, "pending", undefined, val(f, "reason"))}
        >
          {field("reason", "Reason")}
        </FormSheet>
      )}
    </div>
  );
}
