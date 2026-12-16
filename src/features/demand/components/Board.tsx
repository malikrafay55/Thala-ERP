import { useEffect, useState } from "react";
import { Button } from "../../../shared/ui/button";
import { Drawer, field, today, val } from "../../../shared/ui/Care";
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
import type {
  DemandRow,
  DemandChild,
  BloodDonor,
} from "../../../shared/api/generated";
export function Grid({
  rows,
  choose,
}: {
  rows: DemandRow[];
  choose?: (v: string) => void;
}) {
  return (
    <div className="overflow-auto panel my-3">
      <table className="w-full text-sm text-left">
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
            <tr key={r.group}>
              <td className="p-2">
                {choose ? (
                  <Button variant="outline" onClick={() => choose(r.group)}>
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
              <td>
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
    [group, pick] = useState("A+"),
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
  const base = "/demand/" + encodeURIComponent(group),
    grid = useRows<DemandRow>("/demand" + query(f)),
    kids = useRows<DemandChild>(base + "/children" + query(f)),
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
      <h1>Blood demand</h1>
      <div className="flex flex-wrap gap-2 items-end">
        <Select
          label="Window (days)"
          name="window"
          items={["7", "14", "30", "custom"]}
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
        <label>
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
      <Grid rows={grid.rows} choose={pick} />
      <div className="flex flex-wrap gap-3 items-end">
        <h2>{group} arrangements</h2>
        <Select
          name="bucket"
          label="Due"
          blank="Selected window"
          items={[
            "overdue",
            "today_to_7",
            "day_8_to_14",
            "day_15_to_30",
            "unscheduled",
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
          items={["pending", "donor_committed", "blood_arranged"]}
        />
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="grid lg:grid-cols-2 gap-3 mt-4">
        <section className="panel p-4">
          <h3>Children</h3>
          {kids.error}
          {!child && <p>No matches</p>}
          {kids.rows.map((x) => (
            <div className="event" key={x.patient_id}>
              <Button
                variant={x === child ? "default" : "outline"}
                onClick={() => choose(x.patient_id)}
              >
                {x.reg_no} · {x.name}
              </Button>
              <p>
                {x.area} · {x.due_on ?? "Unscheduled"} · Hb {x.last_hb ?? "—"} ·{" "}
                {x.bags} bags {x.estimated ? "(estimated)" : ""}
              </p>
              <strong>{x.arrangement_status.replaceAll("_", " ")}</strong>
              {x.assigned_donor_id && (
                <p>
                  Assigned ·{" "}
                  {
                    directory.rows.find((d) => d.id === x.assigned_donor_id)
                      ?.name
                  }
                </p>
              )}
              {edit(p, "demand") && x.arrangement_status !== "pending" && (
                <>
                  {x.arrangement_status === "donor_committed" && (
                    <Button onClick={() => arrange(x, "blood_arranged")}>
                      Blood arranged
                    </Button>
                  )}
                  <Button variant="ghost" onClick={() => ask(x)}>
                    Release
                  </Button>
                </>
              )}
            </div>
          ))}
        </section>
        <section className="panel p-4">
          <h3>Available donors {child && "near " + child.name}</h3>
          {pool.error}
          {pool.rows.map((x) => (
            <div className="event" key={x.id}>
              <strong>
                {x.name} · {x.phone}
              </strong>
              <p>{x.area}</p>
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
          ))}
        </section>
      </div>
      {release && (
        <Drawer
          title="Release arrangement"
          close={() => ask(undefined)}
          save={(f) => arrange(release, "pending", undefined, val(f, "reason"))}
        >
          {field("reason", "Reason")}
        </Drawer>
      )}
    </>
  );
}
