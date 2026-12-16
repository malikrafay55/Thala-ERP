import { useEmergency } from "../../../shared/ui/License";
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
import { Grid } from "../../demand";
import { Table } from "../../../shared/ui/Operations";
import { csv } from "../../../shared/api/client";
import type { Overview, Report } from "../../../shared/api/generated";
import type {
  LedgerAccount,
  ExpenseCategory,
} from "../../../shared/api/generated";
import { funds, opt } from "../../../shared/ui/Finance";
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
  return (
    <>
      <h1>Management dashboard</h1>
      <label>
        Month
        <input
          type="month"
          value={month}
          onChange={(e) => period(e.target.value)}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <div className="flex gap-3 flex-wrap my-4">
            {Object.entries({
              "Active children": data.active,
              "Overdue alerts": data.overdue,
              "Monthly transfusions": data.transfusions,
              ...data.by_support,
              ...data.finance,
            }).map(
              ([name, v]) =>
                v != null && (
                  <div key={name} className="panel p-4">
                    {name}
                    <h2>{v}</h2>
                    {!name.includes("PKR") && data.active != null && (
                      <meter
                        aria-label={name}
                        min={0}
                        max={Math.max(data.active, v, 1)}
                        value={v}
                      />
                    )}
                  </div>
                ),
            )}
          </div>
          {data.demand && (
            <>
              <h2>30-day blood demand</h2>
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
              items={items}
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
              onClick={() =>
                csv(
                  "/reports/" + key + query({ ...params, format: "csv" }),
                  key + "-" + month + ".csv",
                ).catch((e) => fail(e.message))
              }
            >
              Download CSV
            </Button>
          </div>
          {report && (
            <>
              <Table r={report} />
              {["area", "blood-groups", "stock", "dispensed"].includes(key) &&
                report.rows.map((r, i) => {
                  const idx = key === "stock" ? 3 : r.length - 1;
                  return (
                    <div key={i}>
                      {r.slice(0, idx).join(" · ")}{" "}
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
