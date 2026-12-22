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
  usePages,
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
export function Ledger({ p, superAdmin }: { p: Access; superAdmin: boolean }) {
  const [date, set] = useState(today()),
    [fund, choose] = useState(""),
    [account_id, account] = useState(""),
    [transfer, move] = useState(false),
    [add, open] = useState(false),
    [item, select] = useState<Voucher>(),
    [bill, show] = useState("");
  const list = usePages<Voucher>(
      "/vouchers" + query({ fund, account_id, to: date, sort: "date" }),
    ),
    balances = useRows<Balance>("/balances" + query({ as_of: date })),
    accounts = useRows<LedgerAccount>("/accounts", true),
    categories = useRows<ExpenseCategory>("/expense-categories", true);
  function refresh() {
    list.refresh();
    balances.refresh();
    open(false);
    move(false);
    select(undefined);
  }
  const sum = (id?: string, f?: string) =>
    balances.rows
      .filter((b) => (!id || b.account_id === id) && (!f || b.fund === f))
      .reduce((n, b) => n + b.balance_paisa, 0);
  const columns = ["general", "sadaqah", "zakat", undefined];
  const cells = (id?: string) =>
    columns.map((f) => {
      const n = sum(id, f);
      return (
        <td className={n ? "" : "muted"} key={f ?? "all"}>
          {money(n)}
        </td>
      );
    });
  const options: [string, string][] = funds.map((x) => [
    x,
    x[0].toUpperCase() + x.slice(1),
  ]);
  return (
    <>
      <h1>Cash Book</h1>
      {balances.rows.some((b) => b.balance_paisa < 0) && (
        <section role="status" className="panel p-3">
          <strong>Negative balances to review as of {date}</strong>
          <ul>
            {balances.rows
              .filter((b) => b.balance_paisa < 0)
              .map((b) => (
                <li key={b.account_id + b.fund}>
                  {b.account}, {b.fund} fund: {money(b.balance_paisa)}
                </li>
              ))}
          </ul>
        </section>
      )}
      <div className="metrics">
        {[undefined, "zakat", "sadaqah", "general"].map((f, i) => (
          <div key={i}>
            {
              ["Total Available", "Zakat Fund", "Sadaqah Fund", "General Fund"][
                i
              ]
            }
            <strong>{money(sum(undefined, f))}</strong>
            {i === 1 && <small>Eligible patient care only</small>}
          </div>
        ))}
      </div>
      <div className="scroll-table matrix">
        <table>
          <thead>
            <tr>
              <th>Account</th>
              <th>General</th>
              <th>Sadaqah</th>
              <th>Zakat</th>
              <th>Account Total</th>
            </tr>
          </thead>
          <tbody>
            {accounts.rows.map((a) => (
              <tr key={a.id}>
                <th>{a.name}</th>
                {cells(a.id)}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>Fund Totals</th>
              {cells()}
            </tr>
          </tfoot>
        </table>
      </div>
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
          items={options}
          blank="All funds"
          value={fund}
          change={choose}
        />
        {edit(p, "accounting") && (
          <>
            <Button onClick={() => open(true)}>Add expense</Button>
            <Button variant="outline" onClick={() => move(true)}>
              Transfer between accounts
            </Button>
          </>
        )}
      </div>
      {list.error || balances.error || accounts.error || categories.error}
      {transfer && (
        <FormSheet
          title="Transfer between accounts"
          close={() => move(false)}
          save={async (f) => {
            await post("/accounting/transfers", f, {
              transfer_date: val(f, "transfer_date"),
              from_account_id: val(f, "from_account_id"),
              to_account_id: val(f, "to_account_id"),
              fund_type: val(f, "fund_type"),
              amount_pkr: val(f, "amount"),
              notes: val(f, "notes") || null,
            });
            refresh();
          }}
        >
          {field("transfer_date", "Transfer date", "date", false, today())}
          <Select
            label="From account"
            name="from_account_id"
            items={accounts.rows.map(opt)}
          />
          <Select
            label="To account"
            name="to_account_id"
            items={accounts.rows.map(opt)}
          />
          <Select label="Fund" name="fund_type" items={options} />
          {amount("amount", "Transfer")}
          {field("notes", "Notes", "text", true)}
        </FormSheet>
      )}
      <h2>Voucher History</h2>
      <div className="scroll-table">
        <table>
          <thead>
            <tr>
              {[
                "Date",
                "Voucher #",
                "Type",
                "Party & Description",
                "Account",
                "Fund",
                "Amount",
                "Actions",
              ].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.rows.map((x) => (
              <tr key={x.id} className={x.void_reason ? "voided muted" : ""}>
                <td>{x.posted_on}</td>
                <td className="font-mono">{x.voucher_no}</td>
                <td>
                  <span className={"badge capitalize " + x.kind}>
                    {x.kind.split("_")[0]}
                  </span>
                </td>
                <td>
                  {[x.payee, x.category, x.notes].filter(Boolean).join(", ")}
                </td>
                <td>{x.account ?? "In kind"}</td>
                <td>
                  <span className={"badge capitalize " + x.fund}>{x.fund}</span>
                </td>
                <td className={"text-right whitespace-nowrap " + x.kind}>
                  {["expense", "transfer_out"].includes(x.kind)
                    ? "− "
                    : x.kind === "noncash"
                      ? ""
                      : "+ "}
                  {money(x.amount_paisa)}
                </td>
                <td>
                  {x.void_reason ? (
                    <strong>
                      {" "}
                      Voided: {x.void_reason}{" "}
                      {x.voided_at && new Date(x.voided_at).toLocaleString()}
                    </strong>
                  ) : x.payroll_id ? (
                    <span>Linked to payroll, locked</span>
                  ) : (
                    p.accounting === "full_void" &&
                    (!x.kind.startsWith("transfer_") || superAdmin) && (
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
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.more}
      {add && (
        <FormSheet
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
          <Select label="Fund" name="fund" items={options} />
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
        </FormSheet>
      )}
      {item && (
        <FormSheet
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
          {item.aid_id && (
            <p role="alert">
              This will also mark the linked patient financial aid payment as
              void.
            </p>
          )}
          {field("reason", "Reason for void")}
        </FormSheet>
      )}
    </>
  );
}
