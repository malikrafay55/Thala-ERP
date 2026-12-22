import { money } from "../../../shared/ui/Finance";
import { useEmergency } from "../../../shared/ui/License";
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
import { Grid } from "../../demand";
import { Table } from "../../../shared/ui/Operations";

import type { Overview, Report } from "../../../shared/api/generated";
import type {
  LedgerAccount,
  ExpenseCategory,
} from "../../../shared/api/generated";
import { funds, opt } from "../../../shared/ui/Finance";
/** Display names for the support flags counted on the dashboard. */
const supportTitles: Record<string, string> = {
  Medicines: "Free Medicines",
  Labs: "Free Lab Tests",
  Blood: "Transfusion Support",
  Aid: "Financial Assistance",
};
/** Report keys as staff read them. */
export const reportTitles: Record<string, string> = {
  area: "Children by Area",
  "blood-groups": "Children by Blood Group",
  "deserving-families": "Deserving Families",
  "monthly-transfusions": "Monthly Transfusions",
  "monthly-checkups": "Monthly Checkups",
  dispensed: "Medicines Dispensed",
  stock: "Medicine Stock",
  assistance: "Financial Assistance",
  ledger: "Cash Book Ledger",
  categories: "Expense Categories",
  utilization: "Fund Utilization",
  "income-expense": "Income & Expense",
};
export function Dashboard({ p }: { p: Access }) {
  const reports: Record<string, string> = {
    area: "registration",
    "blood-groups": "registration",
    "deserving-families": "registration",
    "monthly-transfusions": "transfusions",
    "monthly-checkups": "consultations",
    dispensed: "medicines",
    stock: "medicines",
    assistance: "aid",
    ledger: "accounting",
    categories: "accounting",
    utilization: "accounting",
    "income-expense": "accounting",
  };
  const emergency = useEmergency();
  const items = emergency
    ? []
    : Object.keys(reports).filter((k) => can(p, reports[k]));
  const [month, period] = useState(today().slice(0, 7)),
    [key, choose] = useState(items[0]),
    [data, set] = useState<Overview>(),
    [report, show] = useState<Report>(),
    [saved, setSaved] = useState(""),
    [error, fail] = useState("");
  const [fund, changeFund] = useState(""),
    [account_id, changeAccount] = useState(""),
    [category_id, changeCategory] = useState("");
  const financial = reports[key] === "accounting",
    accounts = useRows<LedgerAccount>(financial ? "/accounts" : "", true),
    categories = useRows<ExpenseCategory>(
      financial ? "/expense-categories" : "",
      true,
    );
  const params: Record<string, string> = { month };
  if (financial) {
    if (account_id) params.account_id = account_id;
    if (category_id) params.category_id = category_id;
    if (fund && key !== "utilization") params.fund = fund;
  }
  const suffix = query(params);
  useEffect(() => {
    let live = true;
    fail("");
    show(undefined);
    set(undefined);
    const filters = query({ month });
    request<Overview>("/dashboard" + filters)
      .then((r) => {
        if (live) set(r.data);
      })
      .catch((e) => fail(e.message));
    if (key)
      request<Report>("/reports/" + key + suffix)
        .then((r) => {
          if (live) show(r.data);
        })
        .catch((e) => fail(e.message));
    return () => {
      live = false;
    };
  }, [month, key, suffix]);
  const clinical: [string, number | null | undefined][] = data
    ? [
        ["Active Children", data.active],
        ["Overdue Alerts", data.overdue],
        ["Transfusions This Month", data.transfusions],
        ...Object.keys(supportTitles)
          .filter((k) => data.by_support?.[k] != null)
          .map((k): [string, number] => [
            supportTitles[k],
            data.by_support?.[k] ?? 0,
          ]),
      ]
    : [];
  const financialKpis = Object.entries(data?.finance_paisa ?? {}).map(
    ([k, v]): [string, number] => [
      ["Donations", "Expenses"].includes(k) && month
        ? k +
          " (" +
          new Date(month + "-01T12:00:00").toLocaleDateString("en-GB", {
            month: "short",
            year: "numeric",
          }) +
          ")"
        : k,
      v ?? 0,
    ],
  );
  return (
    <>
      <div className="page-head">
        <h1>Management Dashboard</h1>
        <label className="w-56">
          Month
          <input
            type="month"
            value={month}
            onChange={(e) => period(e.target.value)}
          />
        </label>
      </div>
      {saved && <p role="status">Saved {saved}</p>}
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          {clinical.some(([, v]) => v != null) && (
            <section className="kpi-row" aria-labelledby="kpi-clinical">
              <h2 id="kpi-clinical">Clinical & Support</h2>
              <dl className="kpis panel">
                {clinical.map(
                  ([name, v]) =>
                    v != null && (
                      <div key={name} className="kpi">
                        <dt>{name}</dt>
                        <dd>
                          {data.active != null &&
                            name !== "Active Children" && (
                              <meter
                                aria-label={name}
                                min={0}
                                max={Math.max(data.active, v, 1)}
                                value={v}
                              />
                            )}
                          <strong>{v.toLocaleString()}</strong>
                        </dd>
                      </div>
                    ),
                )}
              </dl>
            </section>
          )}
          {financialKpis.length > 0 && (
            <section className="kpi-row" aria-labelledby="kpi-finance">
              <h2 id="kpi-finance">Financial Balances</h2>
              <dl className="kpis panel">
                {financialKpis.map(([name, v]) => (
                  <div key={name} className="kpi">
                    <dt>{name}</dt>
                    <dd>
                      <strong className={v < 0 ? "negative" : undefined}>
                        {money(v)}
                      </strong>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          {data.demand && (
            <>
              <h2 className="section-title">30-Day Blood Demand</h2>
              <Grid rows={data.demand} />
            </>
          )}
        </>
      )}
      {key && (
        <section className="panel p-4">
          <div className="flex flex-wrap gap-3 items-end">
            <Select
              name="report"
              label="Report"
              items={items.map((k): [string, string] => [
                k,
                reportTitles[k] ?? k,
              ])}
              value={key}
              change={choose}
            />
            {financial && (
              <>
                {accounts.error || categories.error}
                <Select
                  name="account_id"
                  label="Account"
                  blank="All accounts"
                  items={accounts.rows.map(opt)}
                  value={account_id}
                  change={changeAccount}
                />
                {key !== "utilization" && (
                  <Select
                    name="fund"
                    label="Fund"
                    blank="All funds"
                    items={funds}
                    value={fund}
                    change={changeFund}
                  />
                )}
                <Select
                  name="category_id"
                  label="Category"
                  blank="All categories"
                  items={categories.rows.map(opt)}
                  value={category_id}
                  change={changeCategory}
                />
              </>
            )}
            <Output
              template="report"
              id={key}
              filters={params}
              label="A4 report"
            />
            <Button
              onClick={() => {
                setSaved("");
                fail("");
                request<string>(
                  "/reports/" +
                    key +
                    "/save" +
                    query({ ...params, format: "csv" }),
                  "POST",
                )
                  .then((r) => setSaved(r.data))
                  .catch((e) => fail(e.message));
              }}
            >
              Download CSV
            </Button>
          </div>
          {report && (
            <>
              <Table r={report} />
              {["blood-groups", "stock", "dispensed"].includes(key) &&
                report.rows.map((r, i) => {
                  const idx = key === "stock" ? 3 : r.length - 1;
                  return (
                    <div key={i}>
                      {r.slice(0, idx).join(", ")}{" "}
                      <meter
                        aria-label={r[0]}
                        max={Math.max(
                          1,
                          ...report.rows.map((x) => Number(x[idx])),
                        )}
                        value={Number(r[idx])}
                      />{" "}
                      {r[idx]}
                    </div>
                  );
                })}
            </>
          )}
        </section>
      )}
    </>
  );
}
