import { NativeSelect } from "@/shared/ui/native-select";
import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Lock } from "lucide-react";
import { toast } from "sonner";
import type {
  LedgerAccount,
  ExpenseCategory,
  LedgerAccountInput,
  ExpenseCategoryInput,
} from "../../../shared/api/generated";
import { Button } from "../../../shared/ui/button";
import { DataTable } from "../../../shared/ui/DataTable";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { ScreenHeader } from "../../../shared/ui/ScreenHeader";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../../../shared/ui/tooltip";
import { field, val } from "../../../shared/ui/Care";
import { Select } from "../../../shared/ui/Operations";
import { addRecord, request, revivedNote } from "../../../shared/api/client";
import { useList } from "../../../shared/hooks/useList";

type Action = {
  category: boolean;
  record?: LedgerAccount | ExpenseCategory;
  retire?: boolean;
};

/** Categories the system books into; they cannot be renamed or retired. */
const SYSTEM = [
  "Salaries",
  "Utilities",
  "Rent",
  "Fuel/Generator",
  "Office Supplies",
];
/** Patient Support keeps its name and kind; only its Zakat rule may change. */
const PATIENT_SUPPORT = "Patient Support";

const ACCOUNT_KIND: Record<string, string> = {
  bank: "Bank or mobile wallet",
  cash_in_hand: "Cash in hand",
};

function SystemLock({ name, what }: { name: string; what: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          role="img"
          aria-label={`${name} is a system category. ${what}`}
          className="inline-flex size-8 items-center justify-center rounded text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Lock className="size-4" aria-hidden />
        </span>
      </TooltipTrigger>
      <TooltipContent side="left">System category. {what}</TooltipContent>
    </Tooltip>
  );
}

/** Payment setup: the accounts money sits in and the kinds of spending. */
export function PaymentSetup({ edit }: { edit: boolean }) {
  const accounts = useList<LedgerAccount[]>("/accounts"),
    categories = useList<ExpenseCategory[]>("/expense-categories"),
    [action, open] = useState<Action>();
  const old = action?.record,
    cat = old && "classification" in old ? old : undefined,
    account = old && "kind" in old ? old : undefined;
  const title = action?.retire
    ? `Retire ${old?.name ?? ""}`
    : (old ? "Edit " : "Add ") + (action?.category ? "category" : "account");

  const actionCell = (
    record: LedgerAccount | ExpenseCategory,
    category: boolean,
  ) => {
    if (!edit) return null;
    const system = category && SYSTEM.includes(record.name);
    const support = category && record.name === PATIENT_SUPPORT;
    return (
      <div className="flex items-center justify-end gap-1">
        {system ? (
          <SystemLock
            name={record.name}
            what="It cannot be renamed or retired."
          />
        ) : (
          <>
            <Button
              variant="ghost"
              size="sm"
              aria-label={"Edit " + record.name}
              onClick={() => open({ record, category })}
            >
              Edit
            </Button>
            {support ? (
              <SystemLock
                name={record.name}
                what="Only its Zakat rule can change; it cannot be retired."
              />
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="text-danger hover:text-danger"
                aria-label={"Retire " + record.name}
                onClick={() => open({ record, category, retire: true })}
              >
                Retire
              </Button>
            )}
          </>
        )}
      </div>
    );
  };

  const accountColumns = useMemo<ColumnDef<LedgerAccount, unknown>[]>(
    () => [
      {
        id: "name",
        accessorFn: (a) => a.name,
        header: "Account",
        cell: ({ getValue }) => (
          <span className="font-medium">{getValue<string>()}</span>
        ),
      },
      {
        id: "kind",
        accessorFn: (a) => ACCOUNT_KIND[a.kind] ?? a.kind,
        header: "Type",
      },
      {
        id: "actions",
        enableSorting: false,
        header: () => <span className="sr-only">Change</span>,
        meta: { className: "w-44 text-right" },
        cell: ({ row }) => actionCell(row.original, false),
      },
    ],
    [edit],
  );
  const categoryColumns = useMemo<ColumnDef<ExpenseCategory, unknown>[]>(
    () => [
      {
        id: "name",
        accessorFn: (c) => c.name,
        header: "Kind of spending",
        cell: ({ getValue }) => (
          <span className="font-medium">{getValue<string>()}</span>
        ),
      },
      {
        id: "classification",
        accessorFn: (c) =>
          c.classification === "patient" ? "Patient care" : "Running costs",
        header: "Type",
      },
      {
        id: "zakat",
        accessorFn: (c) => (c.zakat_allowed ? "Allowed" : "Not allowed"),
        header: "Zakat",
        cell: ({ row: { original: c } }) =>
          c.zakat_allowed ? (
            <span className="text-ok">Allowed</span>
          ) : (
            <span className="text-muted-foreground">Not allowed</span>
          ),
      },
      {
        id: "actions",
        enableSorting: false,
        header: () => <span className="sr-only">Change</span>,
        meta: { className: "w-44 text-right" },
        cell: ({ row }) => actionCell(row.original, true),
      },
    ],
    [edit],
  );

  return (
    <TooltipProvider>
      <div className="grid max-w-4xl gap-4">
        <ScreenHeader
          title="Payment setup"
          description="The accounts money is kept in, and the kinds of spending the cash book uses."
        />
        <section className="grid gap-3" aria-labelledby="accounts-title">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 id="accounts-title" className="text-title font-semibold">
              Accounts
            </h2>
            {edit && (
              <Button
                variant="outline"
                onClick={() => open({ category: false })}
              >
                Add account
              </Button>
            )}
          </div>
          <DataTable
            label="Accounts"
            columns={accountColumns}
            data={accounts.data}
            getRowId={(a) => a.id}
            loading={accounts.loading}
            error={accounts.error}
            onRetry={accounts.refresh}
            initialSorting={[{ id: "name", desc: false }]}
            noResults="No accounts yet."
          />
        </section>
        <section className="grid gap-3" aria-labelledby="categories-title">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="categories-title" className="text-title font-semibold">
                Kinds of spending
              </h2>
              <p className="text-sm text-muted-foreground">
                Zakat pays only for patient care kinds that allow it.
              </p>
            </div>
            {edit && (
              <Button
                variant="outline"
                onClick={() => open({ category: true })}
              >
                Add category
              </Button>
            )}
          </div>
          <DataTable
            label="Kinds of spending"
            columns={categoryColumns}
            data={categories.data}
            getRowId={(c) => c.id}
            loading={categories.loading}
            error={categories.error}
            onRetry={categories.refresh}
            initialSorting={[{ id: "name", desc: false }]}
            noResults="No kinds of spending yet."
            pageSize={50}
          />
        </section>
        {action && !action.category && !action.record ? (
          <AddAccountSheet
            close={() => open(undefined)}
            saved={() => {
              open(undefined);
              accounts.refresh();
            }}
          />
        ) : (
          action && (
            <FormSheet
              title={title}
              submitLabel={action.retire ? "Retire" : undefined}
              close={() => open(undefined)}
              save={async (f) => {
                const path = action.category
                    ? "/expense-categories"
                    : "/accounts",
                  reason = val(f, "reason");
                if (action.retire && old)
                  await request(
                    path + "/" + old.id + "/retire",
                    "POST",
                    { reason },
                    old.updated_at,
                  );
                else {
                  const value: ExpenseCategoryInput | LedgerAccountInput =
                    action.category
                      ? {
                          name: val(f, "category_name"),
                          classification: val(f, "classification"),
                          zakat_allowed: f.has("allowed"),
                        }
                      : { name: val(f, "account_name"), kind: val(f, "kind") };
                  if (old)
                    await request(
                      path + "/" + old.id,
                      "PATCH",
                      { ...value, reason },
                      old.updated_at,
                    );
                  else {
                    const added = await addRecord<{ id: string }>(
                      path,
                      value,
                      val(f, "submission_id"),
                    );
                    if (added.revived) {
                      toast.success(revivedNote(value.name));
                      open(undefined);
                      accounts.refresh();
                      categories.refresh();
                      return;
                    }
                  }
                }
                toast.success("Saved");
                open(undefined);
                accounts.refresh();
                categories.refresh();
              }}
            >
              {action.retire ? (
                <p>
                  {old?.name} is no longer offered for new entries. Entries
                  already made with it stay as they are.
                </p>
              ) : action.category ? (
                <>
                  {cat?.name === PATIENT_SUPPORT ? (
                    <input
                      type="hidden"
                      name="category_name"
                      value={cat.name}
                    />
                  ) : (
                    field(
                      "category_name",
                      "Category name",
                      "text",
                      false,
                      cat?.name,
                    )
                  )}
                  <CategoryPolicy
                    category={cat}
                    fixed={cat?.name === PATIENT_SUPPORT}
                  />
                </>
              ) : (
                <>
                  {field(
                    "account_name",
                    "Account name",
                    "text",
                    false,
                    account?.name,
                  )}
                  <Select
                    label="Type"
                    name="kind"
                    initial={account?.kind}
                    items={[
                      ["bank", ACCOUNT_KIND.bank],
                      ["cash_in_hand", ACCOUNT_KIND.cash_in_hand],
                    ]}
                  />
                </>
              )}
              {old && field("reason", "Reason for the change")}
            </FormSheet>
          )
        )}
      </div>
    </TooltipProvider>
  );
}

/** Add an account money is kept in (also opened from the cash book). */
export function AddAccountSheet({
  close,
  saved,
}: {
  close: () => void;
  saved: () => void;
}) {
  return (
    <FormSheet
      title="Add account"
      close={close}
      save={async (f) => {
        const value: LedgerAccountInput = {
          name: val(f, "account_name"),
          kind: val(f, "kind"),
        };
        const added = await addRecord<{ id: string }>(
          "/accounts",
          value,
          val(f, "submission_id"),
        );
        toast.success(added.revived ? revivedNote(value.name) : "Saved");
        saved();
      }}
    >
      {field("account_name", "Account name")}
      <Select
        label="Type"
        name="kind"
        items={[
          ["bank", ACCOUNT_KIND.bank],
          ["cash_in_hand", ACCOUNT_KIND.cash_in_hand],
        ]}
      />
    </FormSheet>
  );
}

export function AddCategorySheet({
  close,
  saved,
}: {
  close: () => void;
  saved: (category: ExpenseCategory) => void;
}) {
  return (
    <FormSheet
      title="Add category"
      close={close}
      submitLabel="Save category"
      save={async (f) => {
        const value: ExpenseCategoryInput = {
          name: val(f, "category_name"),
          classification: val(f, "classification"),
          zakat_allowed: f.has("allowed"),
        };
        const added = await addRecord<ExpenseCategory>(
          "/expense-categories",
          value,
          val(f, "submission_id"),
        );
        toast.success(
          added.revived ? revivedNote(value.name) : "Category saved",
        );
        saved(added.data);
      }}
    >
      {field("category_name", "Category name")}
      <CategoryPolicy fixed={false} />
    </FormSheet>
  );
}

/** Classification decides Zakat: running costs can never allow it. */
function CategoryPolicy({
  category,
  fixed,
}: {
  category?: ExpenseCategory;
  fixed: boolean;
}) {
  const [kind, setKind] = useState(
      category?.classification ?? "administrative",
    ),
    [allowed, setAllowed] = useState(!!category?.zakat_allowed);
  const admin = kind === "administrative";
  return (
    <>
      {!fixed && (
        <p className="text-sm text-muted-foreground">
          Use a category name such as Ambulance services, Scholarships or Tree
          planting. The reporting group determines which funds can pay for it.
        </p>
      )}
      {fixed ? (
        <input type="hidden" name="classification" value={kind} />
      ) : (
        <label>
          Reporting group
          <NativeSelect
            name="classification"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              if (e.target.value === "administrative") setAllowed(false);
            }}
          >
            <option value="administrative">Running costs</option>
            <option value="patient">Patient care</option>
          </NativeSelect>
        </label>
      )}
      <label className="flex items-center gap-2 text-sm font-medium accent-primary">
        <input
          name="allowed"
          type="checkbox"
          checked={allowed && !admin}
          disabled={admin}
          onChange={(e) => setAllowed(e.target.checked)}
        />
        Allow Zakat for eligible patient care
      </label>
      {admin && (
        <small className="mt-1 block text-caption text-muted-foreground">
          Zakat cannot pay for running costs.
        </small>
      )}
    </>
  );
}
