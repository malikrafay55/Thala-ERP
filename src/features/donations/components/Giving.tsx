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
  FinancialDonor,
  FinancialDonorInput,
  Donation,
  DonationInput,
  Pledge,
  PaymentAccount,
} from "../../../shared/api/generated";
export function Giving({ write }: { write: boolean }) {
  const [id, set] = useState(""),
    [mode, open] = useState(""),
    [year, choose] = useState(today().slice(0, 4)),
    [method, pay] = useState("cash"),
    [q, search] = useState("");
  const donors = useRows<FinancialDonor>("/financial-donors?sort=name", true),
    gifts = useRows<Donation>(
      "/donations" + query({ donor_id: id, sort: "date" }),
      true,
    ),
    due = useRows<Pledge>("/pledges/overdue"),
    accounts = useRows<PaymentAccount>(write ? "/payment-accounts" : "");
  const d = donors.rows.find((x) => x.id === id),
    old = mode === "Edit donor" ? d : undefined;
  function refresh() {
    donors.refresh();
    gifts.refresh();
    due.refresh();
    open("");
  }
  return (
    <>
      <h1>Financial donors</h1>
      {donors.error || gifts.error || due.error || accounts.error}
      <div className="flex gap-3 flex-wrap items-end">
        <label>
          Find donor
          <input
            value={q}
            onChange={(e) => {
              search(e.target.value);
              set("");
            }}
          />
        </label>
        <Select
          label="Donor history"
          name="selected"
          value={id}
          change={set}
          blank="All donations"
          items={donors.rows
            .filter((x) =>
              (x.name + " " + x.phone).toLowerCase().includes(q.toLowerCase()),
            )
            .map(
              (x) => [x.id, x.name + " " + (x.phone ?? "")] as [string, string],
            )}
        />
        {write && (
          <>
            <Button onClick={() => open("Add donor")}>Add donor</Button>
            {d && (
              <>
                <Button onClick={() => open("Edit donor")}>Edit donor</Button>
                <Button
                  onClick={() => {
                    pay("cash");
                    open("Record donation");
                  }}
                >
                  Record donation
                </Button>
              </>
            )}
          </>
        )}
      </div>
      {d && (
        <div className="panel p-4 my-3">
          {d.name} · {d.kind} · {d.phone} {d.email} {d.city} {d.country} ·
          Pledge {money(d.pledge_paisa)} {d.pledge_start} {d.pledge_end}
          <label>
            Statement year
            <input
              type="number"
              min={1900}
              max={9999}
              value={year}
              onChange={(e) => choose(e.target.value)}
            />
          </label>
          <Output
            label="Annual statement"
            id={d.id}
            filters={{ year: Number(year) }}
            template="statement"
          />
        </div>
      )}
      <h2>Overdue pledges · completed months</h2>
      {due.rows.length === 0 && <p>No arrears</p>}
      {due.rows.map((x) => (
        <div key={x.donor_id}>
          <Button
            variant="ghost"
            onClick={() => {
              search("");
              set(x.donor_id);
            }}
          >
            {x.name}
          </Button>{" "}
          · Due {money(x.due_paisa)} · Paid {money(x.paid_paisa)} · Shortfall{" "}
          {money(x.due_paisa - x.paid_paisa)}
        </div>
      ))}
      <h2>Donation history</h2>
      {gifts.rows.map((x) => (
        <div key={x.id} className="event">
          {x.voided ? "VOID · " : ""}
          {x.receipt_no} · {x.donor} · {x.received_on} · {money(x.amount_paisa)}{" "}
          · {x.fund} · {x.method} {x.reference} {x.notes}{" "}
          <Output template="receipt" id={x.id} label="A4 receipt" />
          <Output template="receipt" id={x.id} text label="Copy receipt" />
        </div>
      ))}
      {mode === "Record donation" && d ? (
        <Drawer
          title={"Donation from " + d.name}
          close={() => open("")}
          save={async (f) => {
            await post("/donations", f, {
              donor_id: d.id,
              amount_paisa: paisa(f, "amount"),
              method,
              account_id: val(f, "account_id") || null,
              fund: val(f, "fund"),
              reference: val(f, "reference") || null,
              notes: val(f, "notes") || null,
              received_on: val(f, "received_on"),
            } satisfies DonationInput);
            refresh();
          }}
        >
          {field("received_on", "Received", "date", false, today())}
          {amount(
            "amount",
            method === "in_kind" ? "Estimated value" : "Amount",
          )}
          <Select label="Fund" name="fund" items={funds} />
          <Select
            label="Method"
            name="method"
            items={[
              "cash",
              "bank_transfer",
              "jazzcash",
              "easypaisa",
              "cheque",
              "in_kind",
            ]}
            value={method}
            change={pay}
          />
          {method !== "in_kind" && (
            <Select
              key={method}
              label="Receiving account"
              name="account_id"
              items={accounts.rows
                .filter(
                  (x) => (method === "cash") === (x.kind === "cash_in_hand"),
                )
                .map(opt)}
            />
          )}
          {field("reference", "Reference", "text", true)}
          {field("notes", "Notes", "text", true)}
        </Drawer>
      ) : (
        mode && (
          <Drawer
            title={mode}
            close={() => open("")}
            save={async (f) => {
              const v: FinancialDonorInput = {
                name: val(f, "name"),
                phone: val(f, "phone") || null,
                email: val(f, "email") || null,
                city: val(f, "city") || null,
                country: val(f, "country") || null,
                kind: val(f, "kind"),
                pledge_paisa: paisa(f, "pledge"),
                pledge_start: val(f, "pledge_start") || null,
                pledge_end: val(f, "pledge_end") || null,
              };
              const r = old
                ? await request<FinancialDonor>(
                    "/financial-donors/" + old.id,
                    "PATCH",
                    { ...v, reason: val(f, "reason") },
                    old.updated_at,
                  )
                : await post<FinancialDonor>("/financial-donors", f, v);
              search("");
              set(r.data.id);
              refresh();
            }}
          >
            {field("name", "Donor name", "text", false, old?.name)}
            {(["phone", "email", "city", "country"] as const).map((k) => (
              <div key={k}>
                {field(k, k, k === "email" ? "email" : "text", true, old?.[k])}
              </div>
            ))}
            <Select
              label="Type"
              name="kind"
              items={["one_time", "monthly", "institutional"]}
              initial={old?.kind}
            />
            {amount("pledge", "Monthly pledge", old?.pledge_paisa ?? 0)}
            <p>Monthly donors need a positive pledge and start date.</p>
            {field("pledge_start", "Start", "date", true, old?.pledge_start)}
            {field("pledge_end", "End", "date", true, old?.pledge_end)}
            {old && field("reason", "Change reason")}
          </Drawer>
        )
      )}
    </>
  );
}
