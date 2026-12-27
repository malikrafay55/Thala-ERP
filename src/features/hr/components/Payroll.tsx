import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { MoreHorizontal } from "lucide-react";
import { toast } from "@/shared/ui/toast";
import { Button } from "../../../shared/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../shared/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { DataTable } from "../../../shared/ui/DataTable";
import { EmptyState } from "../../../shared/ui/states";
import { ScreenHeader } from "../../../shared/ui/ScreenHeader";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { usePrintPreview } from "../../../shared/ui/PrintPreview";
import { useEmergency } from "../../../shared/ui/License";
import { field, today, val } from "../../../shared/ui/Care";
import { amount, opt, paisa, post } from "../../../shared/ui/Finance";
import { Select as NativeSelect } from "../../../shared/ui/Operations";
import { request } from "../../../shared/api/client";
import { useList } from "../../../shared/hooks/useList";
import {
  formatDate,
  formatDateTime,
  formatMonth,
  plural,
} from "../../../shared/format";
import { figure, rupees } from "../../../shared/format/figures";
import type {
  Adjustment,
  PaymentAccount,
  PayrollItem,
  PayrollRun,
  PayrollUndo,
} from "../../../shared/api/generated";

const statusText = (r: PayrollRun) =>
  r.voided
    ? "salary entry cancelled"
    : r.status === "approved"
      ? "approved"
      : "draft";

/** Days worth a second look before approval (advisory; pay stays as it is). */
function hint(x: PayrollItem) {
  const parts = [
    x.absent_days > 0 && plural(x.absent_days, "absent day", "absent days"),
    x.half_days > 0 && plural(x.half_days, "half day", "half days"),
    x.possible_partial_month && "possible partial month",
  ].filter(Boolean);
  return parts.length
    ? `Check pay for ${parts.join(" and ")}. Pay stays the same unless adjusted.`
    : "";
}

/** Salaries: one salary run per month, its table, and approval. */
export function Payroll({
  write,
  superAdmin = false,
}: {
  write: boolean;
  superAdmin?: boolean;
}) {
  const emergency = useEmergency();
  const can = write && !emergency;
  const runs = useList<PayrollRun[]>("/payroll-runs?sort=date"),
    accounts = useList<PaymentAccount[]>(
      write ? "/payment-accounts" : "",
      false,
    ),
    [id, select] = useState(""),
    [mode, open] = useState<"" | "draft" | "approve" | "undo">(""),
    [item, adjust] = useState<PayrollItem>();
  const run = runs.data?.find((x) => x.id === id) ?? runs.data?.[0];
  const items = useList<PayrollItem[]>(
    run ? "/payroll-runs/" + run.id + "/items" : "",
    false,
  );
  const print = usePrintPreview();
  const draft = can && run?.status === "draft";
  const total = (items.data ?? []).reduce((n, x) => n + x.net_paisa, 0);
  const account = (accounts.data ?? []).find((x) => x.id === run?.account_id);

  function refresh() {
    runs.refresh();
    items.refresh();
    open("");
    adjust(undefined);
  }

  const columns = useMemo<ColumnDef<PayrollItem, unknown>[]>(
    () => [
      {
        id: "name",
        accessorFn: (x) => x.name,
        header: "Staff",
        cell: ({ row: { original: x } }) => {
          // Owner rule C6: proration hints are for the Super Admin only.
          const note = superAdmin && run?.status === "draft" ? hint(x) : "";
          return (
            <div className="min-w-0 leading-snug">
              <div className="font-medium">{x.name}</div>
              <div className="text-sm text-muted-foreground tabular-nums">
                {x.staff_code}
              </div>
              {note && <div className="text-sm text-warn">{note}</div>}
            </div>
          );
        },
      },
      ...(
        [
          ["base", "Salary", (x: PayrollItem) => x.base_paisa],
          ["allowance", "Allowance", (x: PayrollItem) => x.allowance_paisa],
          ["deduction", "Deduction", (x: PayrollItem) => x.deduction_paisa],
          ["advance", "Advance", (x: PayrollItem) => x.advance_paisa],
        ] as const
      )
        // An adjustment column that is 0 for everyone this month is left out.
        .filter(
          ([key, , get]) =>
            key === "base" || (items.data ?? []).some((x) => get(x) !== 0),
        )
        .map(([key, header, get]): ColumnDef<PayrollItem, unknown> => ({
          id: key,
          accessorFn: get,
          header,
          meta: { numeric: true, className: "whitespace-nowrap w-32" },
          cell: ({ getValue }) => {
            const n = getValue<number>();
            return (
              <span className={n === 0 ? "text-muted-foreground" : undefined}>
                {figure(n)}
              </span>
            );
          },
        })),
      {
        id: "net",
        accessorFn: (x) => x.net_paisa,
        header: "Net pay",
        meta: { numeric: true, className: "whitespace-nowrap w-32" },
        cell: ({ getValue }) => (
          <span className="font-semibold">{figure(getValue<number>())}</span>
        ),
      },
      {
        id: "actions",
        enableSorting: false,
        header: () => <span className="sr-only">More</span>,
        meta: { className: "w-12 text-right" },
        cell: ({ row: { original: x } }) => (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={"More for " + x.name}
              >
                <MoreHorizontal className="size-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {draft && (
                <DropdownMenuItem onSelect={() => adjust(x)}>
                  Adjust salary
                </DropdownMenuItem>
              )}
              {print.available && (
                <DropdownMenuItem
                  onSelect={() =>
                    void print.open(
                      "salary-slip",
                      x.id,
                      "Salary slip for " + x.name,
                    )
                  }
                >
                  Salary slip
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      },
    ],
    [superAdmin, run?.status, draft, print.available, items.data],
  );

  const hiddenAdjustments = items.data?.length
    ? (
        [
          ["Allowance", (x: PayrollItem) => x.allowance_paisa],
          ["Deduction", (x: PayrollItem) => x.deduction_paisa],
          ["Advance", (x: PayrollItem) => x.advance_paisa],
        ] as const
      )
        .filter(([, get]) => items.data!.every((x) => get(x) === 0))
        .map(([w], i) => (i ? w.toLowerCase() : w))
    : [];
  const loadError = runs.error || accounts.error || items.error || print.error;
  return (
    <div className="grid gap-4">
      <ScreenHeader
        title="Salaries"
        description="Make a draft for the month, check each salary, then approve it to post it to the cash book."
        actions={
          can && <Button onClick={() => open("draft")}>Create draft</Button>
        }
      />
      {loadError && (
        <p role="alert" className="text-danger">
          {loadError}
        </p>
      )}
      {run ? (
        <>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <Select value={run.id} onValueChange={select}>
              <SelectTrigger className="w-72" aria-label="Salary month">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(runs.data ?? []).map((x) => (
                  <SelectItem key={x.id} value={x.id}>
                    {formatMonth(x.month)}, {statusText(x)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-body text-muted-foreground" data-run-status>
              <span className="font-semibold text-foreground">
                {formatMonth(run.month)}
              </span>{" "}
              is{" "}
              <span
                className={
                  run.voided
                    ? "font-medium text-danger"
                    : run.status === "approved"
                      ? "font-medium text-ok"
                      : "font-medium text-warn"
                }
              >
                {statusText(run)}
              </span>
              {run.approved_at &&
                ` on ${formatDateTime(run.approved_at).split(",")[0]}`}
              {account && `, paid from ${account.name}`}. Net pay{" "}
              <span className="font-semibold text-foreground">
                {rupees(total)}
              </span>
              .
            </p>
            {draft && (
              <Button
                className="ml-auto"
                disabled={!items.data?.length}
                onClick={() => open("approve")}
              >
                Approve salaries
              </Button>
            )}
          </div>
          <DataTable
            label={"Salaries for " + formatMonth(run.month)}
            columns={columns}
            data={items.data}
            getRowId={(x) => x.id}
            loading={items.loading}
            error={items.error}
            onRetry={items.refresh}
            pageSize={100}
            noResults="This draft has no staff. Staff who are active or on leave are copied in."
          />
          <div className="flex flex-wrap items-center gap-2">
            {print.available && (
              <Button
                variant="outline"
                onClick={() =>
                  void print.open(
                    "payroll-sheet",
                    run.id,
                    "Salary sheet for " + formatMonth(run.month),
                  )
                }
              >
                Print salary sheet
              </Button>
            )}
            {superAdmin && can && run.status === "approved" && (
              <Button variant="outline" onClick={() => open("undo")}>
                Undo approval
              </Button>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            Amounts in PKR.
            {hiddenAdjustments.length > 0 &&
              ` ${hiddenAdjustments.length > 1 ? hiddenAdjustments.slice(0, -1).join(", ") + " and " + hiddenAdjustments.at(-1) : hiddenAdjustments[0]} ${hiddenAdjustments.length === 1 ? "is" : "are"} 0 for everyone this month, so ${hiddenAdjustments.length === 1 ? "it is" : "they are"} not shown.`}
            {run.status === "approved" &&
              " Attendance for this month is locked while the salary is approved."}
          </p>
        </>
      ) : (
        !runs.loading &&
        !runs.error && (
          <EmptyState title="No salaries yet">
            Create a draft to copy the salaries of staff who are active or on
            leave.
          </EmptyState>
        )
      )}
      {mode === "draft" && (
        <FormSheet
          title="Create salary draft"
          submitLabel="Create draft"
          close={() => open("")}
          save={async (f) => {
            const r = await post<PayrollRun>("/payroll-runs", f, {
              month: val(f, "month"),
              account_id: val(f, "account_id"),
            });
            select(r.data.id);
            toast.success("Draft created", {
              description: `Salaries for ${formatMonth(r.data.month)} are ready to check.`,
            });
            refresh();
          }}
        >
          {field("month", "Salary month", "month", false, today().slice(0, 7))}
          <NativeSelect
            label="Paid from"
            name="account_id"
            items={(accounts.data ?? []).map(opt)}
          />
          <p>
            Copies the salaries of staff who are active or on leave. Adjust
            allowances, deductions and advances before approval.
          </p>
        </FormSheet>
      )}
      {item && (
        <FormSheet
          title={"Adjust salary for " + item.name}
          close={() => adjust(undefined)}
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
          <p>Salary {rupees(item.base_paisa)} a month.</p>
          {amount("allowance", "Allowance", item.allowance_paisa)}
          {amount("deduction", "Deduction", item.deduction_paisa)}
          {amount("advance", "Advance", item.advance_paisa)}
        </FormSheet>
      )}
      {mode === "undo" && run && (
        <FormSheet
          title={"Undo salary approval for " + formatMonth(run.month)}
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
            toast.success("Salary approval undone", {
              description: `Attendance for ${formatMonth(run.month)} can be changed again.`,
            });
            refresh();
          }}
        >
          <p>
            The salary entry in the cash book is cancelled and kept, and
            attendance for {formatMonth(run.month)} can be changed again. Only a
            Super Admin can do this.
          </p>
          {field("reason", "Reason")}
        </FormSheet>
      )}
      {mode === "approve" && run && (
        <FormSheet
          title={"Approve salaries for " + formatMonth(run.month)}
          submitLabel="Approve and post"
          close={() => open("")}
          save={async () => {
            await request(
              "/payroll-runs/" + run.id + "/approve",
              "POST",
              { confirmation: true },
              run.updated_at,
            );
            toast.success("Salaries approved", {
              description: `${rupees(total)} is in the cash book.`,
            });
            refresh();
          }}
        >
          <p>
            {rupees(total)} for{" "}
            {plural(items.data?.length ?? 0, "person", "people")} is posted to
            the cash book from the General fund on {formatDate(today())}, paid
            from {account?.name ?? "the chosen account"}. Attendance for{" "}
            {formatMonth(run.month)} is then locked until the approval is
            undone.
          </p>
          <label className="flex items-center gap-2 text-sm font-medium accent-primary">
            <input type="checkbox" required /> I have checked these salaries
          </label>
        </FormSheet>
      )}
      {print.preview}
    </div>
  );
}
