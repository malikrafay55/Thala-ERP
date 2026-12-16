import { useState } from "react";
import type {
  LedgerAccount,
  ExpenseCategory,
  LedgerAccountInput,
  ExpenseCategoryInput,
} from "../../../shared/api/generated";
import { Button } from "../../../shared/ui/button";
import { Drawer, field, val } from "../../../shared/ui/Care";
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
      <h1>Payment setup</h1>
      <div className="panel my-4 p-5">
        {accounts.error || categories.error}
        <h2>Accounts</h2>
        {accounts.rows.map((a) => (
          <div className="event" key={a.id}>
            {a.name} · {a.kind === "bank" ? "Bank / wallet" : "Cash"}{" "}
            {controls(a, false)}
          </div>
        ))}
        {edit && (
          <Button onClick={() => open({ category: false })}>Add account</Button>
        )}
        <h2 className="mt-5">Expense categories</h2>
        {categories.rows.map((c) => (
          <div className="event" key={c.id}>
            {c.name} · {c.classification} · Zakat{" "}
            {c.zakat_allowed ? "allowed" : "blocked"} {controls(c, true)}
          </div>
        ))}
        {edit && (
          <Button onClick={() => open({ category: true })}>Add category</Button>
        )}
      </div>
      {action && (
        <Drawer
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
              <Select
                label="Classification"
                name="classification"
                initial={cat?.classification}
                items={["administrative", "patient"]}
              />
              <label>
                <input
                  name="allowed"
                  type="checkbox"
                  defaultChecked={cat?.zakat_allowed}
                />{" "}
                Allow Zakat for eligible patient expenses
              </label>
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
          {old && field("reason", "Reason for change")}
        </Drawer>
      )}
    </>
  );
}
