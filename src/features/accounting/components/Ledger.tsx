import { NativeSelect as FormSelect } from "@/shared/ui/native-select";
import { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { FileText, MoreHorizontal, Plus } from "lucide-react";
import { toast } from "sonner";
import { recordToast } from "../../../shared/ui/recordToast";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import { Label } from "../../../shared/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../shared/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../shared/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../../shared/ui/table";
import { DataTable } from "../../../shared/ui/DataTable";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { ImageViewer, type ViewerItem } from "../../../shared/ui/ImageViewer";
import { ScreenHeader, Notice } from "../../../shared/ui/ScreenHeader";
import { quick, useQuick } from "../../actions/QuickActions";
import { usePrintPreview } from "../../../shared/ui/PrintPreview";
import { useEmergency } from "../../../shared/ui/License";
import { field, today, val } from "../../../shared/ui/Care";
import { type Access, edit, query } from "../../../shared/ui/Operations";
import { amount, paisa, post } from "../../../shared/ui/Finance";
import { media, request } from "../../../shared/api/client";
import { useList } from "../../../shared/hooks/useList";
import {
  formatDate,
  formatDateTime,
  formatMonth,
  joinParts,
} from "../../../shared/format";
import { figure, rupees } from "../../../shared/format/figures";
import { cn } from "../../../shared/ui/utils";
import type {
  Balance,
  ExpenseCategory,
  LedgerAccount,
  Voucher,
  VoucherInput,
} from "../../../shared/api/generated";
import {
  cashMonth,
  fundBalances,
  fundFlows,
  shares,
  type Line,
} from "../cashbook";
import { AddAccountSheet, AddCategorySheet } from "./PaymentSetup";
import { MoneySummary, SummaryRow } from "../../../shared/ui/MoneySummary";

const FUNDS: [string, string][] = [
  ["general", "General"],
  ["sadaqah", "Sadaqah"],
  ["zakat", "Zakat"],
];
const fundName = (f: string) => FUNDS.find(([v]) => v === f)?.[1] ?? f;
/** What each fund may pay for, in one line. */
const FUND_RULE: Record<string, string> = {
  general: "For any running cost: rent, bills, salaries, medicines.",
  sadaqah: "For patient care and the centre's general needs.",
  zakat:
    "Only for care of eligible patients. Never for rent, bills or salaries.",
};
/** Solid colours for each fund's mark and its part of the share bar. */
const FUND_COLOUR: Record<string, string> = {
  general: "bg-chart-1",
  sadaqah: "bg-info",
  zakat: "bg-chart-4",
};
const ALL = "all";

const isIn = (v: Voucher) =>
  v.kind === "income" || v.kind === "transfer_in" || v.kind === "noncash";

/** "2026-12" plus the 23 months before it, newest first. */
function recentMonths(current: string) {
  const [y, m] = current.split("-").map(Number);
  return Array.from({ length: 24 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return d.toISOString().slice(0, 7);
  });
}
function monthBounds(month: string) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const before = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
  return { first: month + "-01", last: `${month}-${last}`, before };
}

/** What the entry was for, in one line, and the grey line under it. */
function describe(v: Voucher): { main: string; sub: string } {
  const payrollMonth = /^Payroll (\d{4}-\d{2})$/.exec(v.payee ?? "")?.[1];
  if (v.payroll_id)
    return {
      main: joinParts([
        "Salaries",
        payrollMonth ? formatMonth(payrollMonth) : v.payee,
      ]),
      sub: "From approved salaries, cannot be changed here",
    };
  if (v.kind === "transfer_in" || v.kind === "transfer_out") {
    const where = (v.payee ?? "").replace(/^(To|From) /, (w) =>
      w.toLowerCase(),
    );
    return {
      main: joinParts(["Moved " + where.trim(), v.notes]),
      sub: "Move between accounts",
    };
  }
  if (v.kind === "income")
    return {
      main: joinParts([v.payee, v.notes]) || "Donation",
      sub: "Donation",
    };
  if (v.kind === "noncash")
    return {
      main: joinParts([v.payee, v.notes]) || "Donation in kind",
      sub: "Donation in kind, not counted in any account",
    };
  return { main: joinParts([v.payee, v.notes]), sub: v.category ?? "" };
}

/** A bill's small picture (or a file mark for a PDF); reports its type for the viewer. */
function BillThumb({
  id,
  label,
  onOpen,
  onType,
}: {
  id: string;
  label: string;
  onOpen: () => void;
  onType: (id: string, mime: string) => void;
}) {
  const [file, setFile] = useState<{ url: string; mime: string }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true,
      url = "";
    media(id)
      .then((blob) => {
        if (!live) return;
        url = URL.createObjectURL(blob);
        setFile({ url, mime: blob.type });
        onType(id, blob.type);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);
  return (
    <button
      type="button"
      aria-label={label}
      title={failed ? "This bill could not be loaded" : label}
      onClick={onOpen}
      className="inline-flex size-10 shrink-0 items-center justify-center overflow-hidden rounded border border-image-border bg-image-backdrop text-muted-foreground hover:ring-2 hover:ring-ring/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {file && file.mime.startsWith("image/") ? (
        <img
          src={file.url}
          alt=""
          className="size-full object-cover"
          draggable={false}
        />
      ) : (
        <FileText className="size-4" aria-hidden />
      )}
    </button>
  );
}

/** Cash book: one ledger for the month with the balance after each entry. */
export function Ledger({ p, superAdmin }: { p: Access; superAdmin: boolean }) {
  const emergency = useEmergency();
  const desk = useQuick();
  const now = today();
  const thisMonth = now.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [account, setAccount] = useState(ALL);
  const [fund, setFund] = useState(ALL);
  const [open, setOpen] = useState<"" | "add" | "move">("");
  const [addingAccount, setAddingAccount] = useState(false);
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategory, setNewCategory] = useState<ExpenseCategory>();

  const [cancelling, setCancelling] = useState<Voucher>();
  const [viewer, setViewer] = useState<{ v: Voucher; index: number }>();
  const [mimes, setMimes] = useState<Record<string, string>>({});
  const print = usePrintPreview();
  const { first, last, before } = monthBounds(month);
  const accountId = account === ALL ? "" : account;
  const fundId = fund === ALL ? "" : fund;

  // The whole month is read once: the summary covers every account and fund, and the
  // entries list narrows it to the account and fund chosen above it.
  const monthAll = useList<Voucher[]>(
    "/vouchers" + query({ from: first, to: last, sort: "date" }),
  );
  const vouchers = useMemo(
    () => ({
      ...monthAll,
      data: monthAll.data?.filter(
        (v) =>
          (!accountId || v.account_id === accountId) &&
          (!fundId || v.fund === fundId),
      ),
    }),
    [monthAll, accountId, fundId],
  );
  const opening = useList<Balance[]>("/balances?as_of=" + before, false);
  // Balances at the end of the month shown (today while it is still running).
  const closingDay = last < now ? last : now;
  const closing = useList<Balance[]>("/balances?as_of=" + closingDay, false);
  // Below zero is checked on today's balances, whatever month is shown.
  const current = useList<Balance[]>("/balances?as_of=" + now, false);
  const accounts = useList<LedgerAccount[]>("/accounts");
  const categories = useList<ExpenseCategory[]>("/expense-categories");
  const expenseChoices = categories.data ?? [];
  const choices =
    newCategory && !expenseChoices.some((c) => c.id === newCategory.id)
      ? [...expenseChoices, newCategory]
      : expenseChoices;

  const canAdd = edit(p, "accounting") && !emergency;
  const canCancel = p.accounting === "full_void" && !emergency;

  function refresh() {
    monthAll.refresh();
    opening.refresh();
    closing.refresh();
    current.refresh();
  }
  // A donation received from the Receive donation drawer is money in on this book.
  useEffect(() => {
    const again = () => refresh();
    window.addEventListener("donation-saved", again);
    return () => window.removeEventListener("donation-saved", again);
  });

  const pick = (rows: Balance[] | undefined) =>
    (rows ?? [])
      .filter(
        (b) =>
          (!accountId || b.account_id === accountId) &&
          (!fundId || b.fund === fundId),
      )
      .reduce((n, b) => n + b.balance_paisa, 0);
  const start = pick(opening.data);

  const { lines } = useMemo(
    () => cashMonth(vouchers.data ?? [], start, first),
    [vouchers.data, start, first],
  );
  // A brought-forward line of 0 says nothing, so it is left out.
  const shown = lines.filter((l) => l.v || l.balance !== 0);
  // The summary: every account and fund together.
  const centreStart = (opening.data ?? []).reduce(
    (n, b) => n + b.balance_paisa,
    0,
  );
  const centre = useMemo(
    () => cashMonth(monthAll.data ?? [], centreStart, first),
    [monthAll.data, centreStart, first],
  );
  const fundIds = FUNDS.map(([f]) => f);
  const perFund = fundBalances(closing.data, fundIds);
  const flows = fundFlows(monthAll.data ?? [], fundIds);

  const negatives = (current.data ?? []).filter((b) => b.balance_paisa < 0);
  const accountRows = accounts.data ?? [];
  const previousMonth = formatMonth(before.slice(0, 7)).split(" ")[0];

  const columns = useMemo<ColumnDef<Line, unknown>[]>(
    () => [
      {
        id: "date",
        header: "Date",
        enableSorting: false,
        meta: { className: "px-3 whitespace-nowrap" },
        cell: ({ row: { original: l } }) => formatDate(l.date),
      },
      {
        id: "receipt",
        header: "Receipt",
        enableSorting: false,
        meta: { className: "px-3 whitespace-nowrap tabular-nums" },
        cell: ({ row: { original: l } }) => l.v?.voucher_no.trim() ?? "",
      },
      {
        id: "details",
        header: "Details",
        enableSorting: false,
        meta: { className: "px-3 min-w-40" },
        cell: ({ row: { original: l } }) => {
          if (!l.v)
            return (
              <span className="text-muted-foreground">
                Balance brought forward from {previousMonth}
              </span>
            );
          const d = describe(l.v);
          return (
            <div className="leading-snug">
              <div className={cn(l.v.void_reason && "line-through")}>
                {d.main}
              </div>
              {l.v.void_reason ? (
                <div className="text-sm text-muted-foreground">
                  {"Cancelled" +
                    (l.v.voided_at
                      ? " on " + formatDateTime(l.v.voided_at).split(",")[0]
                      : "") +
                    ": " +
                    l.v.void_reason.trim()}
                </div>
              ) : (
                d.sub && (
                  <div className="text-sm text-muted-foreground">{d.sub}</div>
                )
              )}
            </div>
          );
        },
      },
      {
        id: "account",
        header: "Account and fund",
        enableSorting: false,
        meta: { className: "px-3 whitespace-nowrap" },
        cell: ({ row: { original: l } }) =>
          l.v && (
            <div className="leading-snug">
              <div>{l.v.account ?? "In kind"}</div>
              <div className="text-sm text-muted-foreground">
                {fundName(l.v.fund)} fund
              </div>
            </div>
          ),
      },
      {
        id: "in",
        header: "Money in",
        enableSorting: false,
        meta: { numeric: true, className: "px-3 whitespace-nowrap" },
        cell: ({ row: { original: l } }) =>
          l.v &&
          isIn(l.v) && (
            <span
              data-money="in"
              className={cn(
                l.v.void_reason
                  ? "text-muted-foreground line-through"
                  : l.v.kind === "noncash"
                    ? "text-muted-foreground"
                    : "text-ok",
              )}
            >
              {figure(l.v.amount_paisa)}
            </span>
          ),
      },
      {
        id: "out",
        header: "Money out",
        enableSorting: false,
        meta: { numeric: true, className: "px-3 whitespace-nowrap" },
        cell: ({ row: { original: l } }) =>
          l.v &&
          !isIn(l.v) && (
            <span
              data-money="out"
              className={cn(
                l.v.void_reason && "text-muted-foreground line-through",
              )}
            >
              {figure(l.v.amount_paisa)}
            </span>
          ),
      },
      {
        id: "balance",
        header: "Balance",
        enableSorting: false,
        meta: { numeric: true, className: "px-3 whitespace-nowrap" },
        cell: ({ row: { original: l } }) =>
          l.v?.void_reason ? (
            <span className="text-muted-foreground">Cancelled</span>
          ) : l.v?.kind === "noncash" ? null : (
            <span
              className={cn(
                "font-medium",
                l.balance < 0 && "font-semibold text-danger",
              )}
            >
              {figure(l.balance)}
            </span>
          ),
      },
      {
        id: "bill",
        header: () => <span className="block text-center">Bill</span>,
        enableSorting: false,
        meta: { className: "px-3 w-16" },
        cell: ({ row: { original: l } }) =>
          l.v && l.v.media_ids.length > 0 ? (
            <span className="inline-flex items-center gap-1">
              <BillThumb
                id={l.v.media_ids[0]}
                label={"Open bill for receipt " + l.v.voucher_no.trim()}
                onOpen={() => setViewer({ v: l.v!, index: 0 })}
                onType={(id, mime) =>
                  setMimes((m) => (m[id] ? m : { ...m, [id]: mime }))
                }
              />
              {l.v.media_ids.length > 1 && (
                <span className="text-xs text-muted-foreground">
                  and {l.v.media_ids.length - 1} more
                </span>
              )}
            </span>
          ) : null,
      },
      {
        id: "actions",
        header: () => <span className="sr-only">More</span>,
        enableSorting: false,
        meta: { className: "px-3 w-12 text-right" },
        cell: ({ row: { original: l } }) => {
          const v = l.v;
          if (!v) return null;
          const cancellable =
            canCancel &&
            !v.void_reason &&
            !v.payroll_id &&
            (!v.kind.startsWith("transfer_") || superAdmin);
          const receipt = v.voucher_no.trim();
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={"More for receipt " + receipt}
                >
                  <MoreHorizontal className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                {print.available && (
                  <DropdownMenuItem
                    onSelect={() =>
                      v.donation_id
                        ? void print.open(
                            "receipt",
                            v.donation_id,
                            "Receipt " + receipt,
                          )
                        : void print.open("voucher", v.id, "Receipt " + receipt)
                    }
                  >
                    Print receipt
                  </DropdownMenuItem>
                )}
                {v.media_ids.length > 0 && (
                  <DropdownMenuItem onSelect={() => setViewer({ v, index: 0 })}>
                    Open bill
                  </DropdownMenuItem>
                )}
                {cancellable && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => setCancelling(v)}
                    >
                      Cancel entry
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          );
        },
      },
    ],
    [canCancel, superAdmin, previousMonth, print.available],
  );

  const loadError =
    monthAll.error ||
    opening.error ||
    closing.error ||
    current.error ||
    accounts.error ||
    categories.error ||
    print.error;
  const monthName = formatMonth(month);
  const viewerItems: ViewerItem[] =
    viewer?.v.media_ids.map((id, i, ids) => ({
      id,
      mime: mimes[id] ?? "image/jpeg",
      title:
        "Bill for " +
        viewer.v.voucher_no.trim() +
        (ids.length > 1 ? `, ${i + 1} of ${ids.length}` : ""),
      detail: joinParts([
        describe(viewer.v).main,
        formatDate(viewer.v.posted_on),
        rupees(viewer.v.amount_paisa),
      ]),
    })) ?? [];

  return (
    <div className="grid gap-4">
      <ScreenHeader
        title="Cash book"
        description="Every rupee in and out, with the balance after each entry."
        actions={
          (canAdd || desk.donation) && (
            <>
              {desk.donation && (
                <Button
                  variant="outline"
                  onClick={() => quick({ kind: "receive-donation" })}
                >
                  Receive donation
                </Button>
              )}
              {canAdd && (
                <>
                  <Button variant="outline" onClick={() => setOpen("move")}>
                    Move money between accounts
                  </Button>
                  <Button
                    onClick={() => {
                      setNewCategory(undefined);
                      setOpen("add");
                    }}
                  >
                    Add money spent
                  </Button>
                </>
              )}
            </>
          )
        }
      />
      {negatives.length > 0 && (
        <Notice
          tone="danger"
          title="Balance below zero. Check these before adding more spending."
        >
          <ul>
            {negatives.map((b) => (
              <li key={b.account_id + b.fund}>
                {b.account}, {fundName(b.fund)} fund: {rupees(b.balance_paisa)}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {loadError && (
        <p role="alert" className="text-danger">
          {loadError}
        </p>
      )}
      <MoneySummary
        label={"Money summary for " + monthName}
        data-cash-summary
        header={
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-body font-medium" id="cash-summary-title">
                Money summary for
              </h2>
              <Select value={month} onValueChange={setMonth}>
                <SelectTrigger className="w-44" aria-label="Month">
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
            </div>
            <p className="text-sm text-muted-foreground">
              Figures below and the entries list follow this month.
            </p>
          </div>
        }
        footer={
          <BalanceGrid
            rows={closing.data}
            accounts={accountRows}
            day={closingDay}
            add={canAdd ? () => setAddingAccount(true) : undefined}
          />
        }
      >
        <div className="grid content-start gap-4 p-5">
          <div>
            <h3 className="text-title font-semibold">
              {month === thisMonth
                ? "Money the centre has now"
                : "Money the centre had at the end of " +
                  monthName.split(" ")[0]}
            </h3>
            {closing.data ? (
              <p
                className={cn(
                  "mt-2 text-3xl font-semibold tabular-nums",
                  centre.end < 0 && "text-danger",
                )}
                data-cash-now
              >
                {rupees(closing.data.reduce((n, b) => n + b.balance_paisa, 0))}
              </p>
            ) : (
              <p className="mt-2 text-muted-foreground">Loading…</p>
            )}
            <p className="text-sm text-muted-foreground">
              On {formatDate(closingDay)}, all accounts and funds together.
            </p>
          </div>
          {monthAll.data && opening.data ? (
            <div className="border-t pt-3" data-cash-month>
              <h3 className="mb-1 font-medium">In and out this month</h3>
              <dl className="grid gap-1">
                <SummaryRow
                  label="Money at the start of the month"
                  value={rupees(centreStart)}
                />
                <SummaryRow
                  label="Money received"
                  value={rupees(centre.received)}
                  tone="ok"
                />
                <SummaryRow label="Money spent" value={rupees(centre.spent)} />
                <div className="border-t pt-1">
                  <SummaryRow
                    label={
                      month === thisMonth
                        ? "Money now"
                        : "Money at the end of the month"
                    }
                    value={rupees(centre.end)}
                    strong
                    tone={centre.end < 0 ? "danger" : undefined}
                  />
                </div>
              </dl>
              {centre.movedIn > 0 && (
                <p className="mt-2 text-sm text-muted-foreground">
                  {rupees(centre.movedIn)} was moved between accounts. It is
                  neither received nor spent.
                </p>
              )}
            </div>
          ) : (
            <p className="text-body text-muted-foreground">
              Loading the month…
            </p>
          )}
        </div>
        <div className="grid content-start gap-3 p-5" data-fund-balances>
          <div>
            <h3 className="text-title font-semibold">
              Which fund the money belongs to
            </h3>
            <p className="text-sm text-muted-foreground">
              Each rupee is given for a purpose. Spend it only from the fund it
              was given to.
            </p>
          </div>
          <div
            className="flex h-2 overflow-hidden rounded-sm bg-muted"
            aria-hidden
          >
            {shares(perFund).map((x) => (
              <div
                key={x.fund}
                className={FUND_COLOUR[x.fund]}
                style={{ width: `${(x.share * 100).toFixed(2)}%` }}
              />
            ))}
          </div>
          <ul className="grid">
            {perFund.map((x) => {
              const flow = flows.find((f) => f.fund === x.fund);
              return (
                <li
                  key={x.fund}
                  className="grid gap-x-4 border-t py-2 sm:grid-cols-[1fr_auto]"
                  data-fund={x.fund}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-semibold">
                      <span
                        className={cn(
                          "size-2.5 shrink-0 rounded-sm",
                          FUND_COLOUR[x.fund],
                        )}
                        aria-hidden
                      />
                      {fundName(x.fund)} fund
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {FUND_RULE[x.fund]}
                    </p>
                  </div>
                  <div className="sm:text-right">
                    <div
                      className={cn(
                        "font-semibold tabular-nums",
                        x.balance < 0 && "text-danger",
                      )}
                    >
                      {rupees(x.balance)}
                    </div>
                    <div className="text-sm whitespace-nowrap text-muted-foreground tabular-nums">
                      In {figure(flow?.received ?? 0)}, out{" "}
                      {figure(flow?.spent ?? 0)}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </MoneySummary>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-title font-semibold" id="entries-title">
          Entries in {monthName}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">
            {vouchers.data
              ? `${vouchers.data.length} ${vouchers.data.length === 1 ? "entry" : "entries"}, amounts in PKR`
              : "Amounts in PKR"}
          </span>
          <Select value={account} onValueChange={setAccount}>
            <SelectTrigger className="w-48" aria-label="Account">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All accounts</SelectItem>
              {accountRows.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={fund} onValueChange={setFund}>
            <SelectTrigger className="w-40" aria-label="Fund">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All funds</SelectItem>
              {FUNDS.map(([v, t]) => (
                <SelectItem key={v} value={v}>
                  {t} fund
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <DataTable
        label={"Cash book, " + monthName}
        columns={columns}
        data={vouchers.data && opening.data ? shown : undefined}
        getRowId={(l) => l.id}
        loading={monthAll.loading || opening.loading}
        pageSize={50}
      />
      <p className="text-sm text-muted-foreground">
        {lines.length === 1 && vouchers.data
          ? `No entries in ${monthName} yet. `
          : ""}
        Cancelled entries stay in the book crossed out and do not count. Zakat
        is spent on eligible patient care only.
      </p>

      {addingAccount && (
        <AddAccountSheet
          close={() => setAddingAccount(false)}
          saved={() => {
            setAddingAccount(false);
            accounts.refresh();
            refresh();
          }}
        />
      )}
      {open === "add" && (
        <FormSheet
          title="Add money spent"
          description="It gets the next receipt number when it is saved."
          submitLabel="Save entry"
          purpose="bill"
          close={() => setOpen("")}
          save={async (f, media_ids) => {
            const r = await post<Voucher>("/vouchers", f, {
              posted_on: val(f, "posted_on"),
              account_id: val(f, "account_id"),
              fund: val(f, "fund"),
              category_id: val(f, "category_id"),
              payee: val(f, "payee"),
              notes: val(f, "notes") || null,
              amount_paisa: paisa(f, "amount"),
              media_ids,
            } satisfies VoucherInput);
            const receipt = r.data.voucher_no.trim();
            recordToast(
              "Saved",
              `${receipt}, ${rupees(r.data.amount_paisa)} to ${r.data.payee ?? ""}, is in the cash book.`,
              print.available
                ? {
                    label: "Open",
                    run: () =>
                      void print.open(
                        "voucher",
                        r.data.id,
                        "Receipt " + receipt,
                      ),
                  }
                : undefined,
            );
            setOpen("");
            refresh();
          }}
        >
          {field("posted_on", "Paid on", "date", false, now)}
          <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
            {amount("amount", "Amount")}
            {field("payee", "Paid to")}
          </div>
          <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
            <NativeSelect
              label="Paid from"
              name="account_id"
              items={accountRows.map((a) => [a.id, a.name])}
              placeholder="Choose account"
            />
            <NativeSelect label="Fund" name="fund" items={FUNDS} />
          </div>
          <NativeSelect
            key={newCategory?.id}
            initial={newCategory?.id}
            label="What kind of spending"
            name="category_id"
            placeholder="Choose kind of spending"
            items={choices.map((c) => [
              c.id,
              c.name + (c.zakat_allowed ? "" : " (not from Zakat)"),
            ])}
          />
          {canAdd && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setAddingCategory(true)}
            >
              Add category
            </Button>
          )}
          {field("notes", "Notes", "text", true)}
        </FormSheet>
      )}
      {open === "add" && addingCategory && (
        <AddCategorySheet
          close={() => setAddingCategory(false)}
          saved={(category) => {
            setNewCategory(category);
            setAddingCategory(false);
            categories.refresh();
          }}
        />
      )}
      {open === "move" && (
        <FormSheet
          title="Move money between accounts"
          description="The money stays in the same fund."
          submitLabel="Move money"
          close={() => setOpen("")}
          save={async (f) => {
            await post("/accounting/transfers", f, {
              transfer_date: val(f, "transfer_date"),
              from_account_id: val(f, "from_account_id"),
              to_account_id: val(f, "to_account_id"),
              fund_type: val(f, "fund_type"),
              amount_pkr: val(f, "amount"),
              notes: val(f, "notes") || null,
            });
            recordToast("Saved", "The money is moved.");
            setOpen("");
            refresh();
          }}
        >
          {field("transfer_date", "Moved on", "date", false, now)}
          <NativeSelect
            label="From account"
            name="from_account_id"
            placeholder="Choose account"
            items={accountRows.map((a) => [a.id, a.name])}
          />
          <NativeSelect
            label="To account"
            name="to_account_id"
            placeholder="Choose account"
            items={accountRows.map((a) => [a.id, a.name])}
          />
          <NativeSelect label="Fund" name="fund_type" items={FUNDS} />
          {amount("amount", "Amount")}
          {field("notes", "Notes", "text", true)}
        </FormSheet>
      )}
      {cancelling && (
        <CancelEntry
          v={cancelling}
          close={() => setCancelling(undefined)}
          done={() => {
            toast("Receipt " + cancelling.voucher_no.trim() + " cancelled", {
              description: "It stays in the book, crossed out.",
            });
            setCancelling(undefined);
            refresh();
          }}
        />
      )}
      {viewer && (
        <ImageViewer
          items={viewerItems}
          index={viewer.index}
          onIndexChange={(index) => setViewer({ ...viewer, index })}
          open
          onOpenChange={(o) => !o && setViewer(undefined)}
        />
      )}
      {print.preview}
    </div>
  );
}

/** A plain select for forms in a sheet (the form reads it by name). */
function NativeSelect({
  label,
  name,
  items,
  placeholder,
  initial,
}: {
  initial?: string;
  label: string;
  name: string;
  items: [string, string][];
  placeholder?: string;
}) {
  return (
    <label>
      {label}
      <FormSelect name={name} required defaultValue={initial ?? ""}>
        {placeholder ? (
          <option value="" disabled>
            {placeholder}
          </option>
        ) : null}
        {items.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </FormSelect>
    </label>
  );
}

/** Where the money is kept: each account's balance in each fund, with totals. */
function BalanceGrid({
  rows,
  accounts,
  day,
  add,
}: {
  rows: Balance[] | undefined;
  accounts: LedgerAccount[];
  day: string;
  add?: () => void;
}) {
  const head = "h-9 px-3 text-sm font-medium text-muted-foreground";
  const at = (id: string | undefined, f: string | undefined) =>
    (rows ?? [])
      .filter((b) => (!id || b.account_id === id) && (!f || b.fund === f))
      .reduce((n, b) => n + b.balance_paisa, 0);
  const cell = (key: string, n: number, strong = false) => (
    <TableCell
      key={key}
      className={cn(
        "px-3 py-2 text-right tabular-nums",
        strong && "font-semibold",
        n < 0 && "text-danger",
      )}
    >
      {figure(n)}
    </TableCell>
  );
  return (
    <div className="grid gap-3 p-5" data-balance-grid>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-title font-semibold">Where the money is kept</h3>
          <p className="text-sm text-muted-foreground">
            Each account by fund on {formatDate(day)}. Amounts in PKR.
          </p>
        </div>
        {add && (
          <Button variant="outline" size="sm" onClick={add}>
            <Plus className="size-4" aria-hidden />
            Add account
          </Button>
        )}
      </div>
      <div className="overflow-x-auto rounded-md border">
        <Table
          aria-label={"Money in each account and fund on " + formatDate(day)}
        >
          <TableHeader className="bg-muted/50">
            <TableRow className="hover:bg-transparent">
              <TableHead className={head}>Account</TableHead>
              {FUNDS.map(([v, t]) => (
                <TableHead key={v} className={cn(head, "text-right")}>
                  {t}
                </TableHead>
              ))}
              <TableHead className={cn(head, "text-right")}>Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {accounts.map((a) => (
              <TableRow key={a.id} className="hover:bg-transparent">
                <TableCell className="px-3 py-2">{a.name}</TableCell>
                {FUNDS.map(([f]) => cell(f, at(a.id, f)))}
                {cell("total", at(a.id, undefined), true)}
              </TableRow>
            ))}
            <TableRow className="bg-muted/30 hover:bg-muted/30">
              <TableCell className="px-3 py-2 font-semibold">
                All accounts
              </TableCell>
              {FUNDS.map(([f]) => cell(f, at(undefined, f), true))}
              {cell("total", at(undefined, undefined), true)}
            </TableRow>
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

/** Balance in each account and fund on one day, with totals (also on the dashboard). */
export function Balances({
  rows,
  day,
  accounts,
}: {
  rows: Balance[] | undefined;
  day: string;
  accounts: LedgerAccount[];
}) {
  const head = "h-10 px-3 text-sm font-medium text-muted-foreground";
  const at = (id: string | undefined, f: string | undefined) =>
    (rows ?? [])
      .filter((b) => (!id || b.account_id === id) && (!f || b.fund === f))
      .reduce((n, b) => n + b.balance_paisa, 0);
  const cell = (n: number, strong = false) => (
    <TableCell
      className={cn(
        "px-3 py-2 text-right tabular-nums",
        strong && "font-semibold",
        n < 0 && "text-danger",
      )}
    >
      {figure(n)}
    </TableCell>
  );
  return (
    <div className="max-w-2xl overflow-x-auto rounded-lg border bg-card">
      <Table
        aria-label={"Balance in each account and fund on " + formatDate(day)}
      >
        <TableHeader className="bg-muted/50">
          <TableRow className="hover:bg-transparent">
            <TableHead className={head}>Account</TableHead>
            {FUNDS.map(([v, t]) => (
              <TableHead key={v} className={cn(head, "text-right")}>
                {t}
              </TableHead>
            ))}
            <TableHead className={cn(head, "text-right")}>Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {accounts.map((a) => (
            <TableRow key={a.id} className="hover:bg-transparent">
              <TableCell className="px-3 py-2">{a.name}</TableCell>
              {FUNDS.map(([f]) => cell(at(a.id, f)))}
              {cell(at(a.id, undefined), true)}
            </TableRow>
          ))}
          <TableRow className="bg-muted/30 hover:bg-muted/30">
            <TableCell className="px-3 py-2 font-medium">
              All accounts
            </TableCell>
            {FUNDS.map(([f]) => cell(at(undefined, f), true))}
            {cell(at(undefined, undefined), true)}
          </TableRow>
        </TableBody>
      </Table>
      <p className="border-t px-3 py-2 text-sm text-muted-foreground">
        On {formatDate(day)}. Amounts in PKR.
      </p>
    </div>
  );
}

/** Cancel an entry with a reason: it stays in the book crossed out. */
function CancelEntry({
  v,
  close,
  done,
}: {
  v: Voucher;
  close: () => void;
  done: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const receipt = v.voucher_no.trim();
  async function go() {
    if (!reason.trim()) {
      setError("Write why it is being cancelled.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await request(
        "/vouchers/" + v.id + "/void",
        "POST",
        { reason: reason.trim() },
        v.updated_at,
      );
      done();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent className="sm:max-w-lg">
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void go();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              Cancel {receipt}, {rupees(v.amount_paisa)}
            </DialogTitle>
            <DialogDescription>
              The entry stays in the book, crossed out, and stops counting
              toward the balance. This cannot be undone.
              {v.aid_id &&
                " The linked payment on the child's record is cancelled too."}
              {v.kind.startsWith("transfer_") &&
                " Both sides of the move are cancelled."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="cancel-reason">Why is it being cancelled</Label>
            <Input
              id="cancel-reason"
              name="reason"
              value={reason}
              maxLength={500}
              autoComplete="off"
              aria-invalid={!!error || undefined}
              aria-describedby={error ? "cancel-error" : undefined}
              onChange={(e) => {
                setReason(e.target.value);
                setError("");
              }}
              placeholder="For example, entered twice"
            />
            {error && (
              <p id="cancel-error" role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={close}
            >
              Keep entry
            </Button>
            <Button type="submit" variant="danger" disabled={busy}>
              {busy ? "Cancelling…" : "Cancel entry"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
