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
} from "../../../shared/api/generated";
type Props = { write: boolean };
export function Team({ write }: Props) {
  const list = useRows<Staff>("/staff?sort=name", true),
    [old, select] = useState<Staff>(),
    [open, set] = useState(false),
    [q, search] = useState("");
  return (
    <>
      <h1>Staff directory</h1>
      <label>
        Search staff
        <input value={q} onChange={(e) => search(e.target.value)} />
      </label>
      {list.error}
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
      {list.rows
        .filter((x) =>
          [x.name, x.phone, x.staff_code]
            .join(" ")
            .toLowerCase()
            .includes(q.toLowerCase()),
        )
        .map((x) => (
          <div className="event" key={x.id}>
            <Photo id={x.media_ids.at(-1)} />
            <strong>
              {x.staff_code} · {x.name}
            </strong>{" "}
            · {x.designation} · {x.status} · Joined {x.joined_on} ·{" "}
            {money(x.base_paisa)} · {x.phone} · {x.address} · CNIC {x.cnic}{" "}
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
        <Drawer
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
          <Select
            label="Status"
            name="status"
            items={["active", "resigned"]}
            initial={old?.status}
          />
          {amount("base", "Monthly salary", old?.base_paisa)}
          {old && field("reason", "Reason for edit")}
        </Drawer>
      )}
    </>
  );
}
export function AttendanceGrid({ write }: Props) {
  const [month, choose] = useState(today().slice(0, 7)),
    staff = useRows<Staff>("/staff?sort=name", true),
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
      <h1>Monthly attendance</h1>
      <label>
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
      {list.error || staff.error}
      <p>P · Present / A · Absent / PL · Paid leave / H · Half day</p>
      <div className="overflow-auto max-w-full my-4">
        <table>
          <thead>
            <tr>
              <th>Staff</th>
              {dates.map((x) => (
                <th key={x}>{x.slice(-2)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {staff.rows.map((x) => (
              <tr key={x.id}>
                <th className="sticky left-0 bg-white">
                  {x.name} · {x.status}
                </th>
                {dates.map((work_date) => {
                  const k = x.id + work_date,
                    original = marked.get(k);
                  return (
                    <td key={k}>
                      <select
                        aria-label={x.name + " " + work_date}
                        className="min-w-16"
                        disabled={
                          !write ||
                          busy ||
                          work_date > today() ||
                          work_date < x.joined_on ||
                          (x.status !== "active" && !original)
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
                        <option value="present">P</option>
                        <option value="absent">A</option>
                        <option value="paid_leave">PL</option>
                        <option value="half_day">H</option>
                      </select>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {write && (
        <>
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
        </>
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
            label="Salary sheet"
            items={list.rows.map(
              (x) =>
                [
                  x.id,
                  x.month + " · " + (x.voided ? "Posting voided" : x.status),
                ] as [string, string],
            )}
            value={run.id}
            change={select}
          />
          <h2>
            {run.month} · {run.voided ? "Posting voided" : run.status} · Net{" "}
            {money(items.rows.reduce((n, x) => n + x.net_paisa, 0))}
          </h2>
          <Output
            template="payroll-sheet"
            id={run.id}
            label="A4 salary sheet"
          />
          {items.rows.map((x) => (
            <div className="event" key={x.id}>
              {x.staff_code} · {x.name} · Base {money(x.base_paisa)} + allowance{" "}
              {money(x.allowance_paisa)} − deduction {money(x.deduction_paisa)}{" "}
              − advance {money(x.advance_paisa)} · Net {money(x.net_paisa)}{" "}
              {draft && <Button onClick={() => set(x)}>Adjust salary</Button>}
              <Output template="salary-slip" id={x.id} label="Salary slip" />
            </div>
          ))}
          {draft && (
            <Button
              disabled={!items.rows.length}
              onClick={() => open("approve")}
            >
              Approve and post payroll
            </Button>
          )}
        </>
      )}
      {mode === "draft" && (
        <Drawer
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
            Copies active staff salaries. Adjust leave or advances before
            approval.
          </p>
        </Drawer>
      )}
      {item && (
        <Drawer
          title={"Adjust salary · " + item.name}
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
        </Drawer>
      )}
      {mode === "approve" && run && (
        <Drawer
          title="Approve and post payroll"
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
          <label>
            <input type="checkbox" required /> Confirm {run.month} will be
            frozen and {money(items.rows.reduce((n, x) => n + x.net_paisa, 0))}{" "}
            charged to General on {today()} from{" "}
            {accounts.rows.find((x) => x.id === run.account_id)?.name}.
          </label>
        </Drawer>
      )}
    </>
  );
}
