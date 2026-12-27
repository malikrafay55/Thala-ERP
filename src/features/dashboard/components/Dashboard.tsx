import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { request } from "../../../shared/api/client";
import type {
  AlertRow,
  Balance,
  DemandRow,
  ExpenseCategory,
  LedgerAccount,
  Overview,
  Pledge,
  Report,
} from "../../../shared/api/generated";
import {
  formatDate,
  formatMonth,
  groupText,
  isoToday,
  plural,
  spaceUnits,
} from "../../../shared/format";
import { rupees } from "../../../shared/format/figures";
import type { Screen } from "../../../shared/layout/navigation";
import { Button } from "../../../shared/ui/button";
import { useEmergency } from "../../../shared/ui/License";
import {
  type Access,
  can,
  Output,
  query,
  useOne,
  useRows,
} from "../../../shared/ui/Operations";
import { ScreenHeader } from "../../../shared/ui/ScreenHeader";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../shared/ui/select";
import { ErrorState, LoadingRows } from "../../../shared/ui/states";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "../../../shared/ui/table";
import { cn } from "../../../shared/ui/utils";
import { assistanceTypes, fundTypes, tiers } from "../../../shared/ui/vocab";
import { NativeSelect } from "../../../shared/ui/native-select";
import { Balances } from "../../accounting";
import {
  byUrgency,
  queueOf,
  targetOf,
  urgency,
  useAlertRows,
  When,
} from "../../alerts/components/worklist";
import { chartFor, ReportChart } from "./ReportChart";

/** Report keys with the plain names the A4 copy and file names use (dashboard service), and the module whose view right each needs. */
export const REPORTS: [key: string, title: string, module: string][] = [
  ["area", "Children by area", "registration"],
  ["blood-groups", "Children by blood group", "registration"],
  ["deserving-families", "Deserving families", "registration"],
  ["monthly-transfusions", "Monthly transfusions", "transfusions"],
  ["monthly-checkups", "Monthly checkups", "consultations"],
  ["dispensed", "Medicines dispensed", "medicines"],
  ["stock", "Medicine stock", "medicines"],
  ["assistance", "Financial assistance paid", "aid"],
  ["ledger", "Cash book entries", "accounting"],
  ["categories", "Spending by kind", "accounting"],
  ["utilization", "Zakat use", "accounting"],
  ["income-expense", "Income and expense", "accounting"],
];
const MONTHLY = new Set([
  "monthly-transfusions",
  "monthly-checkups",
  "dispensed",
  "assistance",
  "ledger",
  "categories",
  "utilization",
  "income-expense",
]);
const ENTRY_KINDS: Record<string, string> = {
  income: "Money received",
  expense: "Money spent",
  transfer: "Move between accounts",
  noncash: "Donation in kind",
};
/** "Monthly Stipend" to "Monthly stipend": vocabulary labels in sentence case. */
const sentence = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
const lookup = (list: [string, string][], v: string) => {
  const hit = list.find(([k]) => k === v);
  return hit ? sentence(hit[1]) : v;
};
const TOTAL_WORDS = { Income: "Received", Expense: "Spent", Net: "Net" };
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER = /^-?[\d,]+(\.\d+)?$/;

/** A report cell as staff read it: dates as "22 Dec 2026", codes as words. CSV keeps the raw value. */
function cell(column: string, v: string, key: string) {
  if (ISO_DAY.test(v)) return formatDate(v);
  if (column === "Group") return groupText(v);
  if (column === "Strength") return spaceUnits(v);
  if (column === "Fund") return lookup(fundTypes, v);
  if (column === "Tier") return lookup(tiers, v);
  if (column === "Type")
    return key === "assistance"
      ? lookup(assistanceTypes, v)
      : (ENTRY_KINDS[v] ?? v);
  return v;
}

function recentMonths(current: string) {
  const [y, m] = current.split("-").map(Number);
  return Array.from({ length: 24 }, (_, i) =>
    new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7),
  );
}

/** A number in a sentence that opens the screen behind it, when this account may open it. */
function Figure({
  n,
  to,
  go,
  children,
}: {
  n: number;
  to?: Screen;
  go?: (s: Screen) => void;
  children: ReactNode;
}) {
  const text = (
    <>
      <span className="tabular-nums">{n.toLocaleString("en-US")}</span>{" "}
      {children}
    </>
  );
  if (!to || !go || n === 0) return text;
  return (
    <button
      type="button"
      data-figure={to}
      onClick={() => go(to)}
      className="rounded-sm font-medium text-primary underline decoration-primary/30 underline-offset-4 hover:decoration-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {text}
    </button>
  );
}

/** A plain list with its heading, a muted count and a link at the foot. */
function ListSection({
  title,
  count,
  more,
  children,
}: {
  title: string;
  count?: string;
  more?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="grid content-start gap-1" aria-label={title}>
      <div className="flex items-baseline gap-3 border-b pb-2">
        <h2 className="text-lead font-semibold text-foreground">{title}</h2>
        {count && (
          <span className="text-sm text-muted-foreground">{count}</span>
        )}
      </div>
      {children}
      {more && <div className="pt-2">{more}</div>}
    </section>
  );
}

const linkClass =
  "rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

/**
 * Management dashboard: one summary sentence whose numbers open their screens, the money in
 * two sentences and a balance table, blood needed and things needing action side by side,
 * then one report at a time with a chart, its table, an A4 copy and a CSV file.
 */
export function Dashboard({
  p,
  allowed = [],
  go,
  open,
}: {
  p: Access;
  /** Screens this account may open; a number links only to one of them. */
  allowed?: Screen[];
  /** Opens a screen; Today can be given the row to point at. */
  go?: (screen: Screen, alert?: string) => void;
  open?: (patient: string) => void;
}) {
  const emergency = useEmergency();
  const today = isoToday();
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const link = (s: Screen) => (allowed.includes(s) ? s : undefined);
  const goTo = go ? (s: Screen) => go(s) : undefined;

  const overview = useOne<Overview>("/dashboard" + query({ month }));
  const alerts = useAlertRows(can(p, "alerts") ? "/alerts" : "");
  const money = !!overview.data?.finance_paisa;
  const balances = useOne<Balance[]>(money ? "/balances?as_of=" + today : "");
  const accounts = useOne<LedgerAccount[]>(money ? "/accounts" : "");
  const pledges = useOne<Pledge[]>(
    money && can(p, "donations") ? "/pledges/overdue" + query({ month }) : "",
  );

  const o = overview.data;
  const rows = useMemo(
    () => [...(alerts.rows ?? [])].sort(byUrgency),
    [alerts.rows],
  );
  const overdue = rows.filter(
    (x) => queueOf(x) === "transfusion" && x.bucket === "overdue",
  ).length;
  const low = rows.filter((x) => x.bucket === "low").length;
  const demand: DemandRow[] | undefined = o?.demand ?? undefined;
  const short = demand?.filter((d) => d.shortage).length ?? 0;
  const needed = demand
    ? demand
        .filter((d) => d.gross_bags > 0)
        .sort(
          (a, b) =>
            Number(b.shortage) - Number(a.shortage) ||
            b.remaining_bags - a.remaining_bags,
        )
    : [];
  const urgent = rows.filter((x) => urgency(x) <= 1);

  const parts: ReactNode[] = [];
  if (alerts.rows) {
    parts.push(
      overdue ? (
        <Figure key="o" n={overdue} to={link("today")} go={goTo}>
          overdue for transfusion
        </Figure>
      ) : (
        "no child overdue for transfusion"
      ),
      low ? (
        <Figure key="l" n={low} to={link("medicines")} go={goTo}>
          {low === 1 ? "medicine low" : "medicines low"}
        </Figure>
      ) : (
        "no medicine low"
      ),
    );
  }
  if (demand)
    parts.push(
      short ? (
        <Figure key="s" n={short} to={link("demand")} go={goTo}>
          {short === 1 ? "blood group short" : "blood groups short"}
        </Figure>
      ) : (
        "every blood group covered"
      ),
    );

  const income = o?.finance_paisa?.["Donations (PKR)"] ?? 0,
    spent = o?.finance_paisa?.["Expenses (PKR)"] ?? 0,
    held = (balances.data ?? []).reduce((n, b) => n + b.balance_paisa, 0),
    late = (pledges.data ?? []).filter((x) => x.due_paisa > x.paid_paisa),
    arrears = late.reduce((n, x) => n + x.due_paisa - x.paid_paisa, 0);

  return (
    <div className="mx-auto grid max-w-6xl gap-8">
      <ScreenHeader
        title="Reports"
        description={"The centre at a glance on " + formatDate(today) + "."}
        actions={
          <Select value={month} onValueChange={setMonth}>
            <SelectTrigger className="w-48" aria-label="Month">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {recentMonths(thisMonth).map((m) => (
                <SelectItem key={m} value={m}>
                  {formatMonth(m)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      {overview.error && (
        <ErrorState
          title="Reports could not be loaded"
          message={String(
            (overview.error.props as { children?: string }).children ?? "",
          )}
          retry={overview.refresh}
        />
      )}
      {!o && !overview.error && (
        <LoadingRows rows={4} label="Loading the dashboard" />
      )}
      {o && (
        <div className="grid max-w-4xl gap-3 text-lead leading-relaxed">
          {(o.active != null || parts.length > 0) && (
            <p data-summary>
              {o.active != null && (
                <>
                  <Figure n={o.active} to={link("patients")} go={goTo}>
                    {o.active === 1 ? "active child" : "active children"}
                  </Figure>
                  .{" "}
                </>
              )}
              {parts.map((x, i) => (
                <span key={i}>
                  {i === 0 && typeof x === "string"
                    ? x.charAt(0).toUpperCase() + x.slice(1)
                    : x}
                  {i < parts.length - 1 ? ", " : "."}
                </span>
              ))}
              {o.transfusions != null && (
                <>
                  {" "}
                  {plural(o.transfusions, "transfusion", "transfusions")} given
                  in {formatMonth(month)}.
                </>
              )}
            </p>
          )}
          {alerts.error && (
            <p role="alert" className="text-sm text-danger">
              Today&apos;s list could not be loaded. {alerts.error}
            </p>
          )}
          {money && (
            <div className="grid gap-1 text-body" data-money-summary>
              {balances.data && (
                <p>
                  The centre holds{" "}
                  <span
                    className={cn(
                      "font-semibold text-foreground",
                      held < 0 && "text-danger",
                    )}
                    data-held
                  >
                    {rupees(held)}
                  </span>{" "}
                  across all accounts today.
                </p>
              )}
              <p>
                In {formatMonth(month)},{" "}
                <span className="font-medium" data-received>
                  {rupees(income)}
                </span>{" "}
                came in and{" "}
                <span className="font-medium" data-spent>
                  {rupees(spent)}
                </span>{" "}
                went out.
                {pledges.data &&
                  (late.length ? (
                    <>
                      {" "}
                      <span className="font-medium text-warn" data-pledges>
                        {late.length === 1
                          ? "1 pledge is"
                          : late.length + " pledges are"}{" "}
                        overdue
                      </span>
                      , {rupees(arrears)} in all.
                    </>
                  ) : (
                    " No pledge is overdue."
                  ))}
              </p>
              {balances.error || accounts.error || pledges.error}
            </div>
          )}
        </div>
      )}
      {money && balances.data && accounts.data && (
        <section className="grid gap-2" aria-label="Balance in each account">
          <h2 className="text-lead font-semibold text-foreground">
            Balance in each account and fund
          </h2>
          <Balances rows={balances.data} day={today} accounts={accounts.data} />
        </section>
      )}
      {o && (demand || alerts.rows) && (
        <div className="grid gap-8 lg:grid-cols-2">
          {demand && (
            <ListSection
              title="Blood needed in the next 30 days"
              count={plural(
                needed.reduce((n, d) => n + d.gross_bags, 0),
                "bag",
                "bags",
              )}
              more={
                link("demand") &&
                go && (
                  <button
                    type="button"
                    className={linkClass}
                    onClick={() => go("demand")}
                  >
                    Open blood demand
                  </button>
                )
              }
            >
              {needed.length ? (
                <ul data-demand-list>
                  {needed.map((d) => (
                    <li
                      key={d.group}
                      className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-baseline gap-3 border-b py-2.5 text-sm last:border-b-0"
                    >
                      <span className="text-base font-semibold text-foreground">
                        {groupText(d.group)}
                      </span>
                      <span className="text-muted-foreground">
                        {plural(d.gross_bags, "bag", "bags")} needed
                        {d.remaining_bags
                          ? ", " + d.remaining_bags + " not yet arranged"
                          : ", all arranged"}
                      </span>
                      <span
                        className={cn(
                          "tabular-nums",
                          d.shortage
                            ? "font-semibold text-danger"
                            : "text-foreground",
                        )}
                      >
                        {d.shortage
                          ? "Short of donors, " + d.ready + " ready"
                          : plural(d.ready, "ready donor", "ready donors")}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="py-3 text-sm text-muted-foreground">
                  No blood is needed in the next 30 days.
                </p>
              )}
            </ListSection>
          )}
          {alerts.rows && (
            <ListSection
              title="Needs action"
              count={plural(urgent.length, "item", "items")}
              more={
                link("today") &&
                go && (
                  <button
                    type="button"
                    className={linkClass}
                    onClick={() => go("today")}
                  >
                    Open today&apos;s list
                  </button>
                )
              }
            >
              {urgent.length ? (
                <ul data-action-list>
                  {urgent.slice(0, 7).map((x: AlertRow) => {
                    const child = !!x.patient_id;
                    const name = x.name || x.summary;
                    const target =
                      child && open && link("patients")
                        ? () => open(x.patient_id!)
                        : link("today") && go
                          ? () => go("today", targetOf(x))
                          : undefined;
                    return (
                      <li
                        key={x.source.kind + x.source.id}
                        className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 border-b py-2.5 text-sm last:border-b-0"
                      >
                        <span className="min-w-0 truncate">
                          {target ? (
                            <button
                              type="button"
                              onClick={target}
                              className="max-w-full truncate text-left font-semibold text-foreground underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-none"
                            >
                              {name}
                            </button>
                          ) : (
                            <span className="font-semibold">{name}</span>
                          )}
                          <span className="text-muted-foreground">
                            {" "}
                            {child ? x.reg_no : "Medicine stock"}
                          </span>
                        </span>
                        <When x={x} today={today} />
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="py-3 text-sm text-muted-foreground">
                  Nothing needs action today.
                </p>
              )}
              {urgent.length > 7 && (
                <p className="pt-1 text-sm text-muted-foreground">
                  {plural(urgent.length - 7, "more item", "more items")} on
                  today&apos;s list.
                </p>
              )}
            </ListSection>
          )}
        </div>
      )}
      {!emergency && <Reports p={p} month={month} key={month} />}
    </div>
  );
}

/** The report switcher: one report with its chart and table, an A4 copy and a CSV file. */
function Reports({ p, month }: { p: Access; month: string }) {
  const items = REPORTS.filter(([, , m]) => can(p, m));
  const [key, choose] = useState(items[0]?.[0] ?? "");
  const [fund, setFund] = useState(""),
    [account_id, setAccount] = useState(""),
    [category_id, setCategory] = useState("");
  const [report, show] = useState<{
    path: string;
    r?: Report;
    error?: string;
  }>();
  const [saving, setSaving] = useState(false);
  const financial = REPORTS.find(([k]) => k === key)?.[2] === "accounting";
  const accounts = useRows<LedgerAccount>(financial ? "/accounts" : "", true),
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
  const path = key ? "/reports/" + key + query(params) : "";
  useEffect(() => {
    if (!path) return;
    let live = true;
    request<Report>(path)
      .then((r) => live && show({ path, r: r.data }))
      .catch((e) => live && show({ path, error: (e as Error).message }));
    return () => {
      live = false;
    };
  }, [path]);
  if (!items.length) return null;
  const current = report?.path === path ? report : undefined;
  const r = current?.r;
  const title = REPORTS.find(([k]) => k === key)?.[1] ?? key;
  const heading = MONTHLY.has(key) ? title + ", " + formatMonth(month) : title;
  const chart = r ? chartFor(key, r) : undefined;
  const last = r?.rows[r.rows.length - 1];
  const total = last?.[0] === "Total" ? last : undefined;
  const body = r ? (total ? r.rows.slice(0, -1) : r.rows) : [];
  const numeric = (j: number) =>
    !!r &&
    r.rows.length > 0 &&
    r.rows.every((x) => !x[j] || NUMBER.test(x[j])) &&
    r.rows.some((x) => x[j]);

  async function download() {
    setSaving(true);
    try {
      const name = (
        await request<string>(
          "/reports/" + key + "/save" + query({ ...params, format: "csv" }),
          "POST",
        )
      ).data;
      toast.success("Saved " + name);
    } catch (e) {
      toast.error("The CSV file was not saved", {
        description: (e as Error).message,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="grid gap-4" aria-label="Report tables">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b pb-3">
        <h2 className="text-title font-semibold text-foreground">
          Report tables
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <Output
            template="report"
            id={key}
            filters={params}
            label="A4 report"
          />
          <Button onClick={download} disabled={saving || !r}>
            <Download className="size-4" aria-hidden />
            Download CSV
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1.5 text-sm text-muted-foreground">
          Report
          <NativeSelect
            name="report"
            value={key}
            onChange={(e) => choose(e.target.value)}
            className="w-72 max-sm:w-full"
          >
            {items.map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </NativeSelect>
        </label>
        {financial && (
          <>
            <label className="grid gap-1.5 text-sm text-muted-foreground">
              Account
              <NativeSelect
                name="account_id"
                value={account_id}
                onChange={(e) => setAccount(e.target.value)}
                className="w-48"
              >
                <option value="">All accounts</option>
                {accounts.rows.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            {key !== "utilization" && (
              <label className="grid gap-1.5 text-sm text-muted-foreground">
                Fund
                <NativeSelect
                  name="fund"
                  value={fund}
                  onChange={(e) => setFund(e.target.value)}
                  className="w-40"
                >
                  <option value="">All funds</option>
                  {fundTypes.map(([v, t]) => (
                    <option key={v} value={v}>
                      {t} fund
                    </option>
                  ))}
                </NativeSelect>
              </label>
            )}
            <label className="grid gap-1.5 text-sm text-muted-foreground">
              Category
              <NativeSelect
                name="category_id"
                value={category_id}
                onChange={(e) => setCategory(e.target.value)}
                className="w-48"
              >
                <option value="">All categories</option>
                {categories.rows.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            {accounts.error || categories.error}
          </>
        )}
      </div>
      {current?.error && (
        <ErrorState
          title="This report could not be loaded"
          message={current.error}
        />
      )}
      {!current && <LoadingRows rows={5} label="Loading the report" />}
      {r && (
        <div className="grid gap-4" data-report={key}>
          <h3 className="text-lead font-semibold text-foreground">{heading}</h3>
          {chart && <ReportChart data={chart} title={heading} />}
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table aria-label={heading}>
              <TableHeader className="bg-muted/50">
                <TableRow className="hover:bg-transparent">
                  {r.columns.map((c, j) => (
                    <TableHead
                      key={c}
                      className={cn(
                        "h-10 px-3 text-sm font-medium text-muted-foreground",
                        numeric(j) && "text-right",
                      )}
                    >
                      {c}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {body.map((line, i) => (
                  <TableRow key={i} className="hover:bg-transparent">
                    {line.map((v, j) => (
                      <TableCell
                        key={j}
                        className={cn(
                          "px-3 py-2 whitespace-normal",
                          numeric(j) && "text-right tabular-nums",
                        )}
                      >
                        {cell(r.columns[j], v, key)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
                {!body.length && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell
                      colSpan={r.columns.length}
                      className="px-3 py-6 text-center text-muted-foreground"
                    >
                      Nothing recorded
                      {MONTHLY.has(key) ? " in " + formatMonth(month) : ""}.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
              {total && (
                <TableFooter className="bg-muted/30">
                  <TableRow className="hover:bg-transparent" data-total>
                    {total.map((v, j) => (
                      <TableCell
                        key={j}
                        className={cn(
                          "px-3 py-2 font-semibold",
                          numeric(j) && "text-right tabular-nums",
                        )}
                      >
                        {v}
                      </TableCell>
                    ))}
                  </TableRow>
                </TableFooter>
              )}
            </Table>
          </div>
          {Object.keys(r.totals_paisa).length > 0 && (
            <p className="text-sm text-muted-foreground" data-report-totals>
              {(["Income", "Expense", "Net"] as const)
                .filter((k) => r.totals_paisa[k] != null)
                .map(
                  (k) => TOTAL_WORDS[k] + " " + rupees(r.totals_paisa[k] ?? 0),
                )
                .join(". ")}
              .
            </p>
          )}
          {!total && MONTHLY.has(key) && key.startsWith("monthly-") && (
            <p className="text-sm text-muted-foreground">
              {plural(
                body.length,
                key === "monthly-checkups" ? "checkup" : "transfusion",
                key === "monthly-checkups" ? "checkups" : "transfusions",
              )}{" "}
              in {formatMonth(month)}.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
