import { useEffect, useState } from "react";
import { Button } from "../../../shared/ui/button";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { field, today, val } from "../../../shared/ui/Care";
import { request, all } from "../../../shared/api/client";
import {
  type Access,
  can,
  edit,
  useRows,
  Output,
  Area,
  groups,
  query,
  Select,
} from "../../../shared/ui/Operations";
import { empty } from "../../../shared/ui/Operations";
import { labelOf, type Choice } from "../../../shared/ui/vocab";
const arrangementStatus: Choice[] = [
  ["pending", "Pending"],
  ["donor_committed", "Donor Committed"],
  ["blood_arranged", "Blood Arranged"],
];
import type {
  DemandRow,
  DemandChild,
  BloodDonor,
} from "../../../shared/api/generated";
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
export function Grid({
  rows,
  choose,
  selected,
}: {
  rows: DemandRow[];
  choose?: (v: string) => void;
  selected?: string;
}) {
  return (
    <div className="overflow-auto panel my-3">
      <table className="data demand-grid">
        <thead>
          <tr>
            {[
              "Group",
              "Active",
              "Unscheduled",
              "Overdue",
              "0–7",
              "8–14",
              "15–30",
              "Gross bags",
              "Remaining",
              "Ready",
              "Unassigned",
              "Risk",
            ].map((x) => (
              <th className="p-2" key={x}>
                {x}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.group}
              className={r.group === selected ? "selected" : undefined}
              aria-selected={choose ? r.group === selected : undefined}
            >
              <td className="p-2">
                {choose ? (
                  <Button
                    variant={r.group === selected ? "default" : "outline"}
                    aria-pressed={r.group === selected}
                    onClick={() => choose(r.group)}
                  >
                    {r.group}
                  </Button>
                ) : (
                  r.group
                )}
              </td>
              {[
                r.active,
                r.unscheduled,
                r.overdue,
                r.today_to_7,
                r.day_8_to_14,
                r.day_15_to_30,
                r.gross_bags,
                r.remaining_bags,
                r.ready,
                r.unassigned,
              ].map((n, i) => (
                <td className="p-2" key={i}>
                  {n}
                </td>
              ))}
              <td className="p-2">
                <span className={"badge " + (r.shortage ? "warning" : "")}>
                  {r.shortage ? "Shortage" : "Covered"}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Board({ p }: { p: Access }) {
  const [area, set] = useState(empty),
    [window, win] = useState("30"),
    [from, a] = useState(today),
    [to, b] = useState(today),
    [support, toggle] = useState(false),
    [picked, pick] = useState(""),
    [id, choose] = useState(""),
    [error, fail] = useState(""),
    [release, ask] = useState<DemandChild>(),
    [bucket, filter] = useState(""),
    [status, select] = useState("");
  const f = {
    ...area,
    window,
    ...(window === "custom" ? { from, to } : {}),
    supported_only: String(support),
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
  const directory = useRows<BloodDonor>(
    can(p, "blood_donors") ? "/blood-donors" : "",
    true,
  );
  const pool = useRows<BloodDonor>(
    can(p, "blood_donors")
      ? base + "/donors" + query({ patient_id: child?.patient_id ?? "" })
      : "",
  );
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
  return (
    <>
      <h1>Blood Demand</h1>
      <div className="flex flex-wrap gap-2 items-end">
        <Select
          label="Window"
          name="window"
          items={[
            ["7", "Next 7 days"],
            ["14", "Next 14 days"],
            ["30", "Next 30 days"],
            ["custom", "Custom dates"],
          ]}
          value={window}
          change={win}
        />
        {window === "custom" && (
          <>
            <label>
              From
              <input
                type="date"
                value={from}
                onChange={(e) => a(e.target.value)}
              />
            </label>
            <label>
              Through
              <input
                type="date"
                value={to}
                onChange={(e) => b(e.target.value)}
              />
            </label>
          </>
        )}
        {can(p, "locations") && <Area value={area} change={set} />}
        <label className="check">
          <input
            type="checkbox"
            checked={support}
            onChange={(e) => toggle(e.target.checked)}
          />
          Transfusion-supported only
        </label>
        <Output
          template="weekly"
          label="Weekly sheet"
          filters={{
            ...Object.fromEntries(Object.entries(area).filter(([, v]) => v)),
            supported_only: support,
          }}
        />
        <Output
          template="weekly"
          label="Copy weekly summary"
          filters={{
            ...Object.fromEntries(Object.entries(area).filter(([, v]) => v)),
            supported_only: support,
          }}
          text
        />
      </div>
      {grid.error}
      <Grid rows={grid.rows} choose={pick} selected={group} />
      <div className="flex flex-wrap gap-3 items-end">
        <h2>{group} Arrangements</h2>
        <Select
          name="bucket"
          label="Due"
          blank="Selected window"
          items={[
            ["overdue", "Overdue"],
            ["today_to_7", "Today to 7 days"],
            ["day_8_to_14", "8 to 14 days"],
            ["day_15_to_30", "15 to 30 days"],
            ["unscheduled", "Unscheduled"],
          ]}
          value={bucket}
          change={filter}
        />
        <Select
          name="arrangement"
          label="Status"
          blank="All"
          value={status}
          change={select}
          items={arrangementStatus}
        />
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="grid lg:grid-cols-2 gap-3 mt-4">
        <section className="panel p-4">
          <h3>Children</h3>
          {kids.error}
          {!child && (
            <p className="empty-state">
              No children in this group need blood in the selected window.
            </p>
          )}
          {kids.rows.map((x) => (
            <div className="event" key={x.patient_id}>
              <Button
                variant={x === child ? "default" : "outline"}
                onClick={() => choose(x.patient_id)}
              >
                {x.name} ({x.reg_no})
              </Button>
              <p>{x.area}</p>
              <p>
                Due {x.due_on ?? "unscheduled"}, Hb{" "}
                {x.last_hb ?? "not recorded"}, {x.bags}{" "}
                {x.bags === 1 ? "bag" : "bags"}
                {x.estimated ? " (estimated)" : ""}
              </p>
              <strong>
                {labelOf(arrangementStatus, x.arrangement_status)}
              </strong>
              {x.assigned_donor_id && (
                <p>
                  Assigned to{" "}
                  {directory.rows.find((d) => d.id === x.assigned_donor_id)
                    ?.name ?? "a donor"}
                </p>
              )}
              {edit(p, "demand") && x.arrangement_status !== "pending" && (
                <>
                  {x.arrangement_status === "donor_committed" && (
                    <Button onClick={() => arrange(x, "blood_arranged")}>
                      Blood arranged
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    className="ml-2"
                    onClick={() => ask(x)}
                  >
                    Release
                  </Button>
                </>
              )}
            </div>
          ))}
        </section>
        <section className="panel p-4">
          <h3>Available Donors{child && " for " + child.name}</h3>
          {pool.error}
          {!pool.error && !pool.rows.length && (
            <p className="muted">
              No available {group} donors. All eligible donors may already be
              assigned.
            </p>
          )}
          {pool.rows.map((x) => (
            <div className="event" key={x.id}>
              <strong>{x.name}</strong>
              <p>{x.phone}</p>
              <p>{x.area}</p>
              <div className="actions">
                {edit(p, "demand") &&
                  child?.transfusion_id &&
                  child.arrangement_status === "pending" && (
                    <Button
                      onClick={() => arrange(child, "donor_committed", x.id)}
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
            </div>
          ))}
        </section>
      </div>
      {release && (
        <FormSheet
          title="Release arrangement"
          close={() => ask(undefined)}
          save={(f) => arrange(release, "pending", undefined, val(f, "reason"))}
        >
          {field("reason", "Reason")}
        </FormSheet>
      )}
    </>
  );
}
