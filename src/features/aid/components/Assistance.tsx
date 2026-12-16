import { useEffect, useState } from "react";
import { Drawer, field, today, val, type Props } from "../../../shared/ui/Care";
import { request } from "../../../shared/api/client";
import type {
  Profile,
  AidInput,
  PaymentAccount,
} from "../../../shared/api/generated";
const types: Record<string, string> = {
  stipend: "Monthly stipend",
  travel: "Travel / transport aid",
  reimbursement: "External test / transfusion reimbursement",
  emergency: "Emergency medical aid",
  ration_other: "Ration / other",
};
const methods: Record<string, string> = {
  cash: "Cash",
  bank_transfer: "Bank transfer",
  jazzcash: "JazzCash",
  easypaisa: "EasyPaisa",
};
export function AidLog({ p }: { p: Profile }) {
  return (
    <>
      {p.assistance?.map((x) => (
        <div key={x.id} className="event">
          <strong>
            {x.paid_on} · {types[x.kind]} · PKR{" "}
            {Math.floor(x.amount_paisa / 100).toLocaleString("en-US")}.
            {String(x.amount_paisa % 100).padStart(2, "0")}
          </strong>
          <p>
            {x.fund === "zakat" ? "Zakat" : "General Fund"} ·{" "}
            {methods[x.method]} · {x.recipient}
          </p>
          <p>
            {x.auto_post
              ? x.voided
                ? "Posting voided"
                : "Posted " + (x.voucher_no ?? "to accounting")
              : "Auto-post off"}
            {x.media_ids.length ? " · Signed receipt in Documents" : ""}
          </p>
          <p>{x.notes}</p>
        </div>
      ))}
    </>
  );
}
export function Assistance({ p, add, close, saved }: Props) {
  const [accounts, set] = useState<PaymentAccount[]>(),
    [method, choose] = useState("cash"),
    [error, fail] = useState("");
  useEffect(() => {
    if (add)
      request<PaymentAccount[]>("/payment-accounts")
        .then((r) => set(r.data))
        .catch((e) => fail(e.message));
  }, [add]);
  const available = accounts?.filter(
    (a) => a.kind === (method === "cash" ? "cash_in_hand" : "bank"),
  );
  async function save(f: FormData, media_ids: string[]) {
    const amount = val(f, "amount");
    if (!/^\d+(\.\d{1,2})?$/.test(amount))
      throw Error("Enter PKR with at most two decimal places.");
    const [whole, fraction = ""] = amount.split("."),
      amount_paisa = Number(whole + fraction.padEnd(2, "0"));
    if (!Number.isSafeInteger(amount_paisa) || amount_paisa < 1)
      throw Error("Enter a positive amount within the supported range.");
    const input: AidInput = {
      patient_id: p.patient.id,
      paid_on: val(f, "paid_on"),
      kind: val(f, "kind"),
      fund: val(f, "fund"),
      method,
      amount_paisa,
      account_id: val(f, "account_id"),
      recipient: val(f, "recipient"),
      notes: val(f, "notes") || null,
      auto_post: f.has("auto_post"),
      media_ids,
    };
    await request("/aid", "POST", input, undefined, val(f, "submission_id"));
    await saved();
  }
  return (
    <>
      <h2>Financial assistance</h2>
      <AidLog p={p} />
      {add && (
        <Drawer
          title="Record financial aid"
          save={save}
          close={close}
          purpose="aid_receipt"
        >
          {field("paid_on", "Paid on", "date", false, today())}
          <label>
            Assistance type
            <select name="kind">
              {Object.entries(types).map(([k, t]) => (
                <option key={k} value={k}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label>
            Amount (PKR)
            <input
              name="amount"
              inputMode="decimal"
              required
              placeholder="0.00"
            />
          </label>
          <label>
            Fund
            <select name="fund">
              <option value="general">General Fund</option>
              <option value="zakat">Zakat</option>
            </select>
          </label>
          <label>
            Payment method
            <select
              name="method"
              value={method}
              onChange={(e) => choose(e.target.value)}
            >
              {Object.entries(methods).map(([k, t]) => (
                <option key={k} value={k}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label>
            Payment account
            <select key={method} name="account_id" required>
              {!available?.length && (
                <option value="">Select an account</option>
              )}
              {available?.map((a) => (
                <option value={a.id} key={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          {error && <p role="alert">{error}</p>}
          {available?.length === 0 && (
            <p role="alert">
              Set up a {method === "cash" ? "cash" : "bank or wallet"} account
              in NGO Finance & HR.
            </p>
          )}
          {field("recipient", "Recipient name")}
          {field("notes", "Notes", "text", true)}
          <label className="flex gap-2">
            <input
              className="w-auto!"
              name="auto_post"
              type="checkbox"
              defaultChecked
            />
            Auto-Post to Accounting
          </label>
        </Drawer>
      )}
    </>
  );
}
