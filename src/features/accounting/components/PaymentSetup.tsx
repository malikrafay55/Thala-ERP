import { useState } from "react";
import type {
  LedgerAccount,
  ExpenseCategory,
  LedgerAccountInput,
  ExpenseCategoryInput,
} from "../../../shared/api/generated";
import { Button } from "../../../shared/ui/button";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { field, val } from "../../../shared/ui/Care";
import { Select, useRows } from "../../../shared/ui/Operations";
import { post } from "../../../shared/ui/Finance";
import { request } from "../../../shared/api/client";
type Action = {
  category: boolean;
  record?: LedgerAccount | ExpenseCategory;
  retire?: boolean;
};
export function PaymentSetup({ edit }: { edit: boolean }) {
  const accounts = useRows<LedgerAccount>("/accounts", true),
    categories = useRows<ExpenseCategory>("/expense-categories", true),
    [action, open] = useState<Action>();
  const old = action?.record,
    cat = old && "classification" in old ? old : undefined,
    account = old && "kind" in old ? old : undefined;
  const title =
    (action?.retire ? "Retire" : old ? "Edit" : "Add") +
    (action?.category ? " category" : " account");
  function controls(
    record: LedgerAccount | ExpenseCategory,
    category: boolean,
  ) {
    if (!edit) return null;
    const locked =
      category &&
      [
        "Salaries",
        "Utilities",
        "Rent",
        "Fuel/Generator",
        "Office Supplies",
      ].includes(record.name);
    if (locked) return null;
    return (
      <>
        <Button variant="ghost" onClick={() => open({ record, category })}>
          {category && record.name === "Patient Support"
            ? "Patient Support policy"
            : "Edit"}
        </Button>
        {(!category || record.name !== "Patient Support") && (
          <Button
            variant="outline"
            onClick={() => open({ record, category, retire: true })}
          >
            Retire
          </Button>
        )}
      </>
    );
  }
  return (
    <>
      <h1>Payment Setup</h1>
      <div className="panel my-4 p-5">
        {accounts.error || categories.error}
        <h2>Accounts</h2>
        {accounts.rows.map((a) => (
          <div className="event" key={a.id}>
            <strong>{a.name}</strong>{" "}
            <span className="muted">
              {a.kind === "bank" ? "Bank / wallet" : "Cash in hand"}
            </span>{" "}
            {controls(a, false)}
          </div>
        ))}
        {edit && (
          <Button onClick={() => open({ category: false })}>Add account</Button>
        )}
        <h2 className="mt-5">Expense categories</h2>
        {categories.rows.map((c) => (
          <div className="event" key={c.id}>
            <strong>{c.name}</strong>{" "}
            <span className="muted">
              {c.classification === "patient"
                ? "Patient expense"
                : "Administrative"}
            </span>{" "}
            <span
              className={
                "pill " + (c.zakat_allowed ? "pill-ok" : "pill-blocked")
              }
            >
              {c.zakat_allowed ? "Zakat allowed" : "Zakat blocked"}
            </span>{" "}
            {controls(c, true)}
          </div>
        ))}
        {edit && (
          <Button onClick={() => open({ category: true })}>Add category</Button>
        )}
      </div>
      {action && (
        <FormSheet
          title={title}
          close={() => open(undefined)}
          save={async (f) => {
            const path = action.category ? "/expense-categories" : "/accounts",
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
              else await post(path, f, value);
            }
            open(undefined);
            accounts.refresh();
            categories.refresh();
          }}
        >
          {action.retire ? (
            <p>Retire {old?.name}? Linked records are protected.</p>
          ) : action.category ? (
            <>
              {field(
                "category_name",
                "Category name",
                "text",
                false,
                cat?.name,
              )}
              <CategoryPolicy category={cat} />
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
                  ["bank", "Bank / wallet"],
                  ["cash_in_hand", "Cash in hand"],
                ]}
              />
            </>
          )}
          {old && field("reason", "Reason for Change")}
        </FormSheet>
      )}
    </>
  );
}

/** Classification decides Zakat: administrative categories can never allow it. */
function CategoryPolicy({ category }: { category?: ExpenseCategory }) {
  const [kind, setKind] = useState(
      category?.classification ?? "administrative",
    ),
    [allowed, setAllowed] = useState(!!category?.zakat_allowed);
  const admin = kind === "administrative";
  return (
    <>
      <label>
        Classification
        <select
          name="classification"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            if (e.target.value === "administrative") setAllowed(false);
          }}
        >
          <option value="administrative">Administrative</option>
          <option value="patient">Patient expense</option>
        </select>
      </label>
      <label className="check">
        <input
          name="allowed"
          type="checkbox"
          checked={allowed && !admin}
          disabled={admin}
          onChange={(e) => setAllowed(e.target.checked)}
        />
        Allow Zakat for eligible patient expenses
      </label>
      {admin && (
        <small className="hint">
          Zakat cannot fund administrative expenses.
        </small>
      )}
    </>
  );
}
