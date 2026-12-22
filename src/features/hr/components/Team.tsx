import { useEffect, useState } from "react";
import { Button } from "../../../shared/ui/button";
import { ChoiceField } from "../../../shared/ui/Fields";
import { labelOf, staffStatus } from "../../../shared/ui/vocab";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { field, today, val } from "../../../shared/ui/Care";
import { request, all } from "../../../shared/api/client";
import {
  type Access,
  can,
  edit,
  useRows,
  useOne,
  Output,
  Area,
  groups,
  query,
  Select,
} from "../../../shared/ui/Operations";

import {
  money,
  paisa,
  amount,
  funds,
  opt,
  post,
  Photo,
} from "../../../shared/ui/Finance";

import type {
  Staff,
  StaffInput,
  Attendance,
  AttendanceInput,
  PaymentAccount,
  PayrollRun,
  PayrollItem,
  Adjustment,
  AttendanceSummary,
  PayrollUndo,
} from "../../../shared/api/generated";
const marks: [string, string][] = [
  ["present", "P"],
  ["absent", "A"],
  ["paid_leave", "PL"],
  ["half_day", "H"],
  ["public_holiday", "PH"],
  ["weekly_off", "OFF"],
];
type Props = { write: boolean };
export function Team({ write }: Props) {
  const list = useRows<Staff>("/staff?sort=name", true),
    [old, select] = useState<Staff>(),
    [open, set] = useState(false),
    [q, search] = useState("");
  return (
    <>
      <h1>Staff Directory</h1>
      <div className="toolbar">
        <label className="grow">
          Search staff
          <input
            type="search"
            value={q}
            placeholder="Name, phone or staff code"
            onChange={(e) => search(e.target.value)}
          />
        </label>
        {write && (
          <Button
            onClick={() => {
              select(undefined);
              set(true);
            }}
          >
            Add staff
          </Button>
        )}
      </div>
      {list.error}
      {list.rows
        .filter((x) =>
          [x.name, x.phone, x.staff_code]
            .join(" ")
            .toLowerCase()
            .includes(q.toLowerCase()),
        )
        .map((x) => (
          <div className="event flex items-center gap-4" key={x.id}>
            <Photo id={x.media_ids.at(-1)} />
            <div>
              <strong>
                <span className="reg">{x.staff_code}</span> {x.name}
              </strong>{" "}
              <span className={"status status-" + x.status}>
                {labelOf(staffStatus, x.status)}
              </span>
              <br />
              {x.designation}, joined {x.joined_on}, {money(x.base_paisa)} per
              month
              <br />
              {x.phone.replace(/^(\d{4})(\d{7})$/, "$1-$2")}, {x.address}, CNIC{" "}
              {x.cnic.replace(/^(\d{5})(\d{7})(\d)$/, "$1-$2-$3")}
            </div>{" "}
            {write && (
              <Button
                variant="outline"
                onClick={() => {
                  select(x);
                  set(true);
                }}
              >
                Edit staff
              </Button>
            )}
          </div>
        ))}
      {open && (
        <FormSheet
          title={old ? "Edit staff" : "Add staff"}
          close={() => set(false)}
          purpose="staff_photo"
          save={async (f, media_ids) => {
            const v: StaffInput = {
              name: val(f, "name"),
              phone: val(f, "phone"),
              cnic: val(f, "cnic").replaceAll("-", ""),
              address: val(f, "address"),
              designation: val(f, "designation"),
              joined_on: val(f, "joined_on"),
              status: val(f, "status"),
              base_paisa: paisa(f, "base"),
              media_ids,
            };
            if (old)
              await request(
                "/staff/" + old.id,
                "PATCH",
                { ...v, reason: val(f, "reason") },
                old.updated_at,
              );
            else await post("/staff", f, v);
            list.refresh();
            set(false);
          }}
        >
          {field("name", "Full name", "text", false, old?.name)}
          {field("cnic", "CNIC (13 digits)", "text", false, old?.cnic)}
          {field("phone", "Phone", "tel", false, old?.phone)}
          {field("address", "Address", "text", false, old?.address)}
          {field("designation", "Designation", "text", false, old?.designation)}
          {field(
            "joined_on",
            "Joined",
            "date",
            false,
            old?.joined_on ?? today(),
          )}
          <ChoiceField
            label="Staff Status"
            name="status"
            items={staffStatus}
            value={old?.status ?? "active"}
          />
          {amount("base", "Monthly salary", old?.base_paisa)}
          {old && field("reason", "Reason for edit")}
        </FormSheet>
      )}
    </>
  );
}
export function AttendanceGrid({ write: allowed }: Props) {
  const [month, choose] = useState(today().slice(0, 7)),
    staff = useRows<Staff>("/staff?sort=name", true),
    // The server says whether the month is locked; the grid stays read-only until it knows.
    summary = useOne<AttendanceSummary>(
      month ? "/attendance/summary?month=" + month : "",
    ),
    locked = summary.data?.locked ?? true,
    write = allowed && !!summary.data && !locked,
    list = useRows<Attendance>(month ? "/attendance?month=" + month : ""),
    [entries, change] = useState<Record<string, AttendanceInput>>({}),
    [message, tell] = useState(""),
    [busy, set] = useState(false);
  const dates = Array.from(
    {
      length: new Date(
        Number(month.slice(0, 4)),
        Number(month.slice(5)),
        0,
      ).getDate(),
    },
    (_, i) => month + "-" + String(i + 1).padStart(2, "0"),
  );
  const marked = new Map(
    list.rows.map((x) => [x.staff_id + x.work_date, x.status]),
  );
  return (
    <>
      <h1>Monthly Attendance</h1>
      {summary.data?.lock_message && (
        <p role="status">{summary.data.lock_message}</p>
      )}
      {summary.error}
      <div className="toolbar">
        <label className="w-56">
          Month
          <input
            type="month"
            max={today().slice(0, 7)}
            value={month}
            disabled={!!Object.keys(entries).length || busy}
            onChange={(e) => {
              choose(e.target.value);
              tell("");
            }}
          />
        </label>
        {write && (
          <Button
            disabled={busy || !!list.error || !!staff.error}
            onClick={() => {
              const next = { ...entries };
              for (const x of staff.rows)
                for (const work_date of dates) {
                  const k = x.id + work_date;
                  if (
                    x.status === "active" &&
                    work_date >= x.joined_on &&
                    work_date <= today() &&
                    new Date(work_date).getUTCDay() !== 0 &&
                    !marked.has(k) &&
                    !next[k]
                  )
                    next[k] = { staff_id: x.id, work_date, status: "present" };
                }
              change(next);
              tell(
                "Review working days before saving. Sundays and existing marks were skipped.",
              );
            }}
          >
            Fill Working Days Present
          </Button>
        )}
        <p className="legend-text">
          P Present, A Absent, PL Paid leave, H Half day, PH Public holiday, OFF
          Weekly off
        </p>
      </div>
      {list.error || staff.error}
      <div
        className="attendance-wrap"
        role="region"
        aria-label="Attendance grid"
        tabIndex={0}
      >
        <table className="attendance">
          <thead>
            <tr>
              <th scope="col" className="staff-col">
                Staff
              </th>
              {dates.map((x) => (
                <th scope="col" key={x} className="day">
                  {x.slice(-2)}
                  <br />
                  {
                    ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][
                      new Date(x).getUTCDay()
                    ]
                  }
                </th>
              ))}
              <th>Saved totals</th>
            </tr>
          </thead>
          <tbody>
            {staff.rows.map((x) => (
              <tr key={x.id}>
                <th scope="row" className="staff-col">
                  {x.name}
                  <small>{labelOf(staffStatus, x.status)}</small>
                </th>
                {dates.map((work_date) => {
                  const k = x.id + work_date,
                    original = marked.get(k);
                  return (
                    <td
                      key={k}
                      className={
                        new Date(work_date).getUTCDay() === 0
                          ? "day sunday"
                          : "day"
                      }
                    >
                      <select
                        aria-label={x.name + " " + work_date}
                        disabled={
                          !write ||
                          busy ||
                          work_date > today() ||
                          work_date < x.joined_on ||
                          (x.status === "resigned" && !original)
                        }
                        value={entries[k]?.status ?? original ?? ""}
                        onChange={(e) => {
                          const status = e.target.value,
                            next = { ...entries };
                          if (!status || status === original) delete next[k];
                          else next[k] = { staff_id: x.id, work_date, status };
                          change(next);
                          tell("");
                        }}
                      >
                        <option value="" disabled={!!original}>
                          –
                        </option>
                        {marks.map(([v, t]) => (
                          <option key={v} value={v}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </td>
                  );
                })}
                <td className="whitespace-nowrap">
                  {(() => {
                    const r = summary.data?.rows.find(
                      (y) => y.staff_id === x.id,
                    );
                    return r
                      ? [
                          "Present " + r.present,
                          "Absent " + r.absent,
                          "Paid leave " + r.paid_leave,
                          "Half day " + r.half_days,
                          "Holiday " + r.public_holidays,
                          "Off " + r.weekly_off,
                          "Not marked " + r.unmarked_working_days,
                        ].join(", ")
                      : "";
                  })()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!staff.rows.length && (
        <p className="muted mt-3">
          No staff yet. Add staff in the Staff Directory to mark attendance.
        </p>
      )}
      {write && (
        <div className="actions mt-4">
          <Button
            disabled={busy || !Object.keys(entries).length}
            onClick={async () => {
              set(true);
              try {
                await request("/attendance", "PUT", {
                  month,
                  entries: Object.values(entries),
                });
                change({});
                list.refresh();
                summary.refresh();
                tell("Attendance saved");
              } catch (e) {
                tell((e as Error).message);
              } finally {
                set(false);
              }
            }}
          >
            Save attendance
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => change({})}>
            Discard changes
          </Button>
        </div>
      )}
      <span role="status">{message}</span>
    </>
  );
}
export function Payroll({ write }: Props) {
  const list = useRows<PayrollRun>("/payroll-runs?sort=date", true),
    accounts = useRows<PaymentAccount>(write ? "/payment-accounts" : ""),
    [id, select] = useState(""),
    [mode, open] = useState(""),
    [item, set] = useState<PayrollItem>();
  const run = list.rows.find((x) => x.id === id) ?? list.rows[0],
    items = useRows<PayrollItem>(
      run ? "/payroll-runs/" + run.id + "/items" : "",
    ),
    draft = write && run?.status === "draft";
  function refresh() {
    list.refresh();
    items.refresh();
    open("");
    set(undefined);
  }
  return (
    <>
      <h1>Payroll</h1>
      {list.error || accounts.error || items.error}
      {write && <Button onClick={() => open("draft")}>Create draft</Button>}
      {run && (
        <>
          <Select
            name="run"
            label="Payroll month"
            items={list.rows.map(
              (x) =>
                [
                  x.id,
                  x.month +
                    " (" +
                    (x.voided ? "posting voided" : x.status) +
                    ")",
                ] as [string, string],
            )}
            value={run.id}
            change={select}
          />
          <h2>
            {run.month} ({run.voided ? "posting voided" : run.status}), Net{" "}
            {money(items.rows.reduce((n, x) => n + x.net_paisa, 0))}
          </h2>
          <Output
            template="payroll-sheet"
            id={run.id}
            label="A4 salary sheet"
          />
          <div className="overflow-auto">
            <table>
              <thead>
                <tr>
                  {[
                    "Staff Code",
                    "Name",
                    "Base",
                    "Allowance",
                    "Deduction",
                    "Advance",
                    "Net",
                    "Actions",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.rows.map((x) => (
                  <tr key={x.id}>
                    <td>{x.staff_code}</td>
                    <td>
                      {x.name}
                      {draft &&
                        (x.absent_days > 0 ||
                          x.half_days > 0 ||
                          x.possible_partial_month) && (
                          <p>
                            Check pay for{" "}
                            {[
                              x.absent_days > 0 &&
                                x.absent_days +
                                  (x.absent_days === 1
                                    ? " absent day"
                                    : " absent days"),
                              x.half_days > 0 &&
                                x.half_days +
                                  (x.half_days === 1
                                    ? " half day"
                                    : " half days"),
                              x.possible_partial_month &&
                                "possible partial month",
                            ]
                              .filter(Boolean)
                              .join(" and ")}
                            . Pay stays the same unless adjusted.
                          </p>
                        )}
                    </td>
                    {[
                      x.base_paisa,
                      x.allowance_paisa,
                      x.deduction_paisa,
                      x.advance_paisa,
                      x.net_paisa,
                    ].map((v, i) => (
                      <td className="whitespace-nowrap" key={i}>
                        {money(v)}
                      </td>
                    ))}
                    <td>
                      {draft && (
                        <Button onClick={() => set(x)}>Adjust salary</Button>
                      )}
                      <Output
                        template="salary-slip"
                        id={x.id}
                        label="Salary slip"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {draft && (
            <Button
              disabled={!items.rows.length}
              onClick={() => open("approve")}
            >
              Approve and post payroll
            </Button>
          )}
          {write && run.status === "approved" && (
            <Button variant="outline" onClick={() => open("undo")}>
              Undo approval
            </Button>
          )}
        </>
      )}
      {mode === "draft" && (
        <FormSheet
          title="Create draft"
          close={() => open("")}
          save={async (f) => {
            const r = await post<PayrollRun>("/payroll-runs", f, {
              month: val(f, "month"),
              account_id: val(f, "account_id"),
            });
            select(r.data.id);
            refresh();
          }}
        >
          {field("month", "Salary month", "month", false, today().slice(0, 7))}
          <Select
            label="Payment account"
            name="account_id"
            items={accounts.rows.map(opt)}
          />
          <p>
            Copies salaries of staff who are active or on leave. Adjust leave or
            advances before approval.
          </p>
        </FormSheet>
      )}
      {item && (
        <FormSheet
          title={"Adjust Salary for " + item.name}
          close={() => set(undefined)}
          save={async (f) => {
            await request(
              "/payroll-items/" + item.id,
              "PATCH",
              {
                allowance_paisa: paisa(f, "allowance"),
                deduction_paisa: paisa(f, "deduction"),
                advance_paisa: paisa(f, "advance"),
              } satisfies Adjustment,
              item.updated_at,
            );
            refresh();
          }}
        >
          {amount("allowance", "Allowance", item.allowance_paisa)}
          {amount("deduction", "Deduction", item.deduction_paisa)}
          {amount("advance", "Advance", item.advance_paisa)}
        </FormSheet>
      )}
      {mode === "undo" && run && (
        <FormSheet
          title="Undo salary approval"
          submitLabel="Undo approval"
          close={() => open("")}
          save={async (f) => {
            await request(
              "/payroll-runs/" + run.id + "/undo",
              "POST",
              { reason: val(f, "reason") } satisfies PayrollUndo,
              run.updated_at,
            );
            select("");
            refresh();
          }}
        >
          <p>
            The salary entry in the cash book is cancelled and kept, and
            attendance for {run.month} can be changed again. Only a Super Admin
            can do this.
          </p>
          {field("reason", "Reason")}
        </FormSheet>
      )}
      {mode === "approve" && run && (
        <FormSheet
          title="Approve and post payroll"
          submitLabel="Approve & Post Payroll"
          close={() => open("")}
          save={async () => {
            await request(
              "/payroll-runs/" + run.id + "/approve",
              "POST",
              { confirmation: true },
              run.updated_at,
            );
            refresh();
          }}
        >
          <label className="flex! gap-2 items-center">
            <input className="w-auto!" type="checkbox" required /> Confirm{" "}
            payroll and attendance for {run.month} will be locked and{" "}
            {money(items.rows.reduce((n, x) => n + x.net_paisa, 0))} charged to
            General on {today()} from{" "}
            {accounts.rows.find((x) => x.id === run.account_id)?.name}.
          </label>
        </FormSheet>
      )}
    </>
  );
}
