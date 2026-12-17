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
  Voucher,
  Balance,
  ExpenseCategory,
  LedgerAccount,
  VoucherInput,
} from "../../../shared/api/generated";
export function Ledger({ p }: { p: Access }) {
  const [date, set] = useState(today()),
    [fund, choose] = useState(""),
    [account_id, account] = useState(""),
    [add, open] = useState(false),
    [item, select] = useState<Voucher>(),
    [bill, show] = useState("");
  const list = useRows<Voucher>(
      "/vouchers" + query({ fund, account_id, to: date, sort: "date" }),
      true,
    ),
    balances = useRows<Balance>("/balances" + query({ as_of: date })),
    accounts = useRows<LedgerAccount>("/accounts", true),
    categories = useRows<ExpenseCategory>("/expense-categories", true);
  function refresh() {
    list.refresh();
    balances.refresh();
    open(false);
    select(undefined);
  }
  return (
    <>
      <h1>Cash book</h1>
      <div className="flex gap-3 items-end flex-wrap">
        <label>
          As of
          <input
            type="date"
            value={date}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <Select
          label="Filter account"
          name="account_filter"
          items={accounts.rows.map(opt)}
          blank="All accounts"
          value={account_id}
          change={account}
        />
        <Select
          label="Filter fund"
          name="fund_filter"
          items={funds}
          blank="All funds"
          value={fund}
          change={choose}
        />
        {edit(p, "accounting") && (
          <Button onClick={() => open(true)}>Add expense</Button>
        )}
      </div>
      {list.error || balances.error || accounts.error || categories.error}
      <div className="flex flex-wrap gap-3 my-4">
        {balances.rows
          .filter(
            (x) =>
              (!fund || x.fund === fund) &&
              (!account_id || x.account_id === account_id),
          )
          .map((x) => (
            <div key={x.account_id + x.fund} className="panel p-3">
              {x.account}, {x.fund} fund
              <h2>{money(x.balance_paisa)}</h2>
            </div>
          ))}
      </div>
      <h2>Voucher history</h2>
      {list.rows.map((x) => (
        <div className="event" key={x.id}>
          <strong>
            {x.voucher_no}: {x.kind}, {money(x.amount_paisa)}
          </strong>{" "}
          on {x.posted_on}, {x.account ?? "In kind"}, {x.fund} fund
          {x.category ? ", " + x.category : ""}{" "}
          {x.payee} {x.notes}{" "}
          {x.donation_id ? "Donation" : x.aid_id ? "Patient aid" : ""}
          {x.void_reason ? (
            <strong>
              {" "}
              Voided: {x.void_reason} ({x.voided_at})
            </strong>
          ) : (
            p.accounting === "full_void" && (
              <Button variant="outline" onClick={() => select(x)}>
                Void
              </Button>
            )
          )}
          {x.media_ids.map((id, i) => (
            <div key={id}>
              <Button
                variant="outline"
                onClick={() => show(id === bill ? "" : id)}
              >
                Bill {i + 1}
              </Button>
              {bill === id && <Photo bill id={id} />}
            </div>
          ))}
        </div>
      ))}
      {add && (
        <Drawer
          title="Add expense"
          close={() => open(false)}
          purpose="bill"
          save={async (f, media_ids) => {
            await post("/vouchers", f, {
              posted_on: val(f, "posted_on"),
              account_id: val(f, "account_id"),
              fund: val(f, "fund"),
              category_id: val(f, "category_id"),
              payee: val(f, "payee"),
              notes: val(f, "notes") || null,
              amount_paisa: paisa(f, "amount"),
              media_ids,
            } satisfies VoucherInput);
            refresh();
          }}
        >
          {field("posted_on", "Paid on", "date", false, today())}
          {amount("amount", "Expense")}
          {field("payee", "Payee")}
          <Select
            label="Account"
            name="account_id"
            items={accounts.rows.map(opt)}
          />
          <Select label="Fund" name="fund" items={funds} />
          <Select
            label="Category"
            name="category_id"
            items={categories.rows.map(
              (x) =>
                [x.id, x.name + (x.zakat_allowed ? "" : " (No Zakat)")] as [
                  string,
                  string,
                ],
            )}
          />
          {field("notes", "Notes", "text", true)}
        </Drawer>
      )}
      {item && (
        <Drawer
          title={"Void " + item.voucher_no + ", " + money(item.amount_paisa)}
          close={() => select(undefined)}
          save={async (f) => {
            await request(
              "/vouchers/" + item.id + "/void",
              "POST",
              { reason: val(f, "reason") },
              item.updated_at,
            );
            refresh();
          }}
        >
          <p>
            This permanently reverses the posting and preserves its history.
          </p>
          {field("reason", "Reason for void")}
        </Drawer>
      )}
    </>
  );
}
