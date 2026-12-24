import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { FundWarning } from "../../../shared/ui/FundWarning";
import { Gallery } from "../../../shared/ui/Gallery";
import { useEffect, useState } from "react";
import {
  assistanceTypes,
  fundTypes,
  paymentMethods,
} from "../../../shared/ui/vocab";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { field, today, val, type Props } from "../../../shared/ui/Care";
import { request } from "../../../shared/api/client";
import { decimalPkr } from "../../../shared/api/money";
import { formatDate } from "../../../shared/format";
import {
  SectionTitle,
  SimpleTable,
  ThumbButton,
} from "../../profile/components/parts";
import type {
  Profile,
  AidInput,
  PaymentAccount,
} from "../../../shared/api/generated";
const types: Record<string, string> = Object.fromEntries(assistanceTypes);
/** Assistance is paid out in cash or by transfer; cheques and in-kind are donation-only. */
const methods: Record<string, string> = Object.fromEntries(
  paymentMethods.filter(([v]) =>
    ["cash", "bank_transfer", "jazzcash", "easypaisa"].includes(v),
  ),
);
export function AidLog({
  p,
  interactive,
}: {
  p: Profile;
  interactive?: boolean;
}) {
  return (
    <>
      {p.assistance?.map((x) => (
        <div
          key={x.id}
          className="my-3 border-l-[3px] border-l-primary/30 px-3 py-1 text-sm wrap-anywhere"
        >
          <strong>
            {x.paid_on}: {types[x.kind]}, PKR{" "}
            {Math.floor(x.amount_paisa / 100).toLocaleString("en-US")}.
            {String(x.amount_paisa % 100).padStart(2, "0")}
          </strong>
          <p>
            {x.fund === "zakat" ? "Zakat" : "General"} fund, paid by{" "}
            {methods[x.method]} to {x.recipient}
          </p>
          <p>
            {x.auto_post
              ? x.voided
                ? "Posting voided"
                : "Posted " + (x.voucher_no ?? "to accounting")
              : "Auto-post off"}
            {x.media_ids.length ? ". Signed receipt in Documents" : ""}
          </p>
          <p>{x.notes}</p>
          {interactive && !!x.media_ids.length && (
            <Gallery
              action="View receipt"
              docs={p.documents.filter((d) => x.media_ids.includes(d.id))}
            />
          )}
        </div>
      ))}
    </>
  );
}
export function Assistance({
  p,
  add,
  close,
  saved,
  view,
}: Props & { view?: (mediaId: string) => void }) {
  const [fund, selectFund] = useState("general");
  const [autoPost, setAutoPost] = useState(true);
  const [accounts, set] = useState<PaymentAccount[]>(),
    [method, choose] = useState("cash"),
    [error, fail] = useState("");
  useEffect(() => {
    selectFund("general");
    setAutoPost(true);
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
      zakat_reason:
        val(f, "fund") === "zakat" ? val(f, "zakat_reason") || null : null,
    };
    await request("/aid", "POST", input, undefined, val(f, "submission_id"));
    await saved();
  }
  const paid = [...(p.assistance ?? [])].sort((a, b) =>
    b.paid_on.localeCompare(a.paid_on),
  );
  return (
    <section aria-labelledby="aid-paid">
      <SectionTitle id="aid-paid">Money paid to the family</SectionTitle>
      <SimpleTable
        label="Money paid to the family"
        empty="No payments yet."
        head={[
          "Date",
          "What for",
          "Paid from",
          "Paid to",
          "Cash book",
          "Receipt",
          "Amount",
        ]}
        right={[6]}
        rowKeys={paid.map((x) => x.id)}
        rowClass={(i) => (paid[i].voided ? "text-muted-foreground" : undefined)}
        rows={paid.map((x) => [
          <span className="whitespace-nowrap">{formatDate(x.paid_on)}</span>,
          <span>
            {types[x.kind] ?? x.kind}
            {x.notes && (
              <span className="block text-sm text-muted-foreground">
                {x.notes}
              </span>
            )}
          </span>,
          <span>
            {x.fund === "zakat" ? "Zakat" : "General"} fund
            <span className="block text-sm text-muted-foreground">
              {methods[x.method] ?? x.method}
            </span>
          </span>,
          x.recipient,
          x.auto_post ? (
            x.voided ? (
              <span className="text-danger">Posting cancelled</span>
            ) : (
              "Posted " + (x.voucher_no ?? "")
            )
          ) : (
            <span className="text-warn">Auto-post off</span>
          ),
          x.media_ids.length ? (
            <span className="flex gap-1.5">
              {p.documents
                .filter((d) => x.media_ids.includes(d.id))
                .map((d) => (
                  <ThumbButton
                    key={d.id}
                    mediaId={d.id}
                    mime={d.mime}
                    label={"Open signed receipt of " + formatDate(x.paid_on)}
                    onClick={() => view?.(d.id)}
                  />
                ))}
            </span>
          ) : (
            <span className="text-muted-foreground">None</span>
          ),
          <span className="tabular-nums whitespace-nowrap">
            Rs {decimalPkr(x.amount_paisa, true)}
          </span>,
        ])}
      />
      {add && (
        <FormSheet
          title="Record financial aid"
          save={save}
          close={close}
          purpose="aid_receipt"
        >
          {field("paid_on", "Paid on", "date", false, today())}
          <label>
            Type of help
            <NativeSelect name="kind">
              {Object.entries(types).map(([k, t]) => (
                <option key={k} value={k}>
                  {t}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label>
            Amount (PKR)
            <Input
              name="amount"
              inputMode="decimal"
              required
              placeholder="0.00"
            />
          </label>
          <label>
            Paid from fund
            <NativeSelect
              name="fund"
              value={fund}
              onChange={(e) => selectFund(e.target.value)}
            >
              {fundTypes
                .filter(([v]) => v !== "sadaqah")
                .map(([v, text]) => (
                  <option key={v} value={v}>
                    {text}
                  </option>
                ))}
            </NativeSelect>
          </label>
          <FundWarning profile={p} fund={fund} />
          <label>
            Paid by
            <NativeSelect
              name="method"
              value={method}
              onChange={(e) => choose(e.target.value)}
            >
              {Object.entries(methods).map(([k, t]) => (
                <option key={k} value={k}>
                  {t}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label>
            Payment account
            <NativeSelect key={method} name="account_id" required>
              {!available?.length && (
                <option value="">Select an account</option>
              )}
              {available?.map((a) => (
                <option value={a.id} key={a.id}>
                  {a.name}
                </option>
              ))}
            </NativeSelect>
          </label>
          {error && <p role="alert">{error}</p>}
          {available?.length === 0 && (
            <p role="alert">
              Set up a {method === "cash" ? "cash" : "bank or wallet"} account
              in NGO Finance & HR.
            </p>
          )}
          {field(
            "recipient",
            "Recipient name",
            "text",
            false,
            p.family?.father_name,
          )}
          {field("notes", "Notes", "text", true)}
          <label className="flex gap-2">
            <input
              className="w-auto!"
              name="auto_post"
              type="checkbox"
              checked={autoPost}
              onChange={(e) => setAutoPost(e.target.checked)}
            />
            Post to the cash book
          </label>
          {!autoPost && (
            <p role="status" className="text-sm font-medium text-warn">
              No accounting voucher will be created. Reconcile this payment
              separately.
            </p>
          )}
        </FormSheet>
      )}
    </section>
  );
}
