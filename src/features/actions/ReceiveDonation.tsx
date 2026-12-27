import { useEffect, useMemo, useRef, useState } from "react";
import type {
  Donation,
  DonationInput,
  FinancialDonor,
  FinancialDonorInput,
  PaymentAccount,
} from "../../shared/api/generated";
import { request } from "../../shared/api/client";
import { phoneText } from "../../shared/format";
import { rupees } from "../../shared/format/figures";
import { useList } from "../../shared/hooks/useList";
import { Button } from "../../shared/ui/button";
import { field, today, val } from "../../shared/ui/Care";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../shared/ui/dialog";
import { ChoiceField, Field } from "../../shared/ui/Fields";
import { amount, opt, paisa } from "../../shared/ui/Finance";
import { FormSheet } from "../../shared/ui/FormSheet";
import { Input } from "../../shared/ui/input";
import { usePrintPreview } from "../../shared/ui/PrintPreview";
import { FUNDS, METHODS } from "../donations/vocab";

/** A phone as its digits, so "0300-1234567" and "03001234567" read as the same number. */
const digitsOf = (phone?: string | null) => (phone ?? "").replace(/\D/g, "");
/** How many donors the typeahead lists under the name box. */
const SHOWN = 6;

/**
 * Receive donation, from anywhere: pick the donor by name or phone, or add a walk-in donor with
 * just a name and phone, then the amount, fund, method and account. After the save the receipt
 * is offered for printing.
 */
export function ReceiveDonation({
  donor,
  close,
}: {
  /** A donor already picked (from Ctrl+K or a pledge row). */
  donor?: string;
  close: () => void;
}) {
  const donors = useList<FinancialDonor[]>("/financial-donors?sort=name");
  const accounts = useList<PaymentAccount[]>("/payment-accounts", false);
  const print = usePrintPreview();
  const [picked, pick] = useState(donor ?? "");
  const [adding, setAdding] = useState(false);
  const [q, search] = useState("");
  const [method, pay] = useState("cash");
  const [done, setDone] = useState<{ gift: Donation; name: string }>();
  // Print receipt hands over to the print preview; going Back from it ends the action.
  const [printing, setPrinting] = useState(false);
  const shown = useRef(false);
  useEffect(() => {
    if (print.preview) shown.current = true;
    else if (shown.current) close();
  }, [print.preview, close]);
  // A walk-in donor saved before the donation was refused: a second Save reuses them, with any
  // name or phone corrected since. Leaving keeps them as a donor with no gift (harmless).
  const created = useRef<FinancialDonor | undefined>(undefined);
  const donorKey = useRef(crypto.randomUUID());
  const chosen = donors.data?.find((x) => x.id === picked);
  const needle = q.trim().toLowerCase();
  const digits = needle.replace(/\D/g, "");
  const matches = useMemo(
    () =>
      needle
        ? (donors.data ?? [])
            .filter(
              (x) =>
                x.name.toLowerCase().includes(needle) ||
                (digits.length >= 3 &&
                  (x.phone ?? "").replace(/\D/g, "").includes(digits)),
            )
            .slice(0, SHOWN)
        : [],
    [donors.data, needle, digits],
  );

  async function save(f: FormData) {
    let who = chosen;
    if (adding) {
      const v: FinancialDonorInput = {
        name: val(f, "donor_name"),
        phone: val(f, "donor_phone") || null,
        email: null,
        city: null,
        country: null,
        kind: "one_time",
        pledge_paisa: 0,
        pledge_start: null,
        pledge_end: null,
      };
      who = created.current;
      if (!who)
        who = (
          await request<FinancialDonor>(
            "/financial-donors",
            "POST",
            v,
            undefined,
            donorKey.current,
          )
        ).data;
      else if (
        who.name.trim() !== v.name.trim() ||
        digitsOf(who.phone) !== digitsOf(v.phone)
      )
        // The donation was refused after the donor was added, and the clerk then corrected the
        // name or phone: the donor just added takes the correction (review loop 3 #5).
        who = (
          await request<FinancialDonor>(
            "/financial-donors/" + who.id,
            "PATCH",
            { ...v, reason: "Corrected while receiving a donation" },
            who.updated_at,
          )
        ).data;
      created.current = who;
    }
    if (!who) throw Error("Choose the donor, or add a new donor.");
    const r = await request<Donation>(
      "/donations",
      "POST",
      {
        donor_id: who.id,
        amount_paisa: paisa(f, "amount"),
        method,
        account_id: val(f, "account_id") || null,
        fund: val(f, "fund"),
        reference: val(f, "reference") || null,
        notes: null,
        received_on: val(f, "received_on"),
      } satisfies DonationInput,
      undefined,
      val(f, "submission_id"),
    );
    window.dispatchEvent(new Event("donation-saved"));
    setDone({ gift: r.data, name: who.name });
  }

  if (done) {
    const receipt = done.gift.receipt_no.trim();
    return (
      <>
        <Dialog
          open={!printing || !!print.error}
          onOpenChange={(o) => !o && close()}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Donation saved</DialogTitle>
              <DialogDescription>
                Receipt {receipt}, {rupees(done.gift.amount_paisa)} from{" "}
                {done.name}.
              </DialogDescription>
            </DialogHeader>
            {print.error && (
              <p role="alert" className="text-sm text-danger">
                {print.error}
              </p>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={close}>
                Done
              </Button>
              {print.available && (
                <Button
                  autoFocus
                  onClick={() => {
                    setPrinting(true);
                    void print.open(
                      "receipt",
                      done.gift.id,
                      "Receipt " + receipt,
                    );
                  }}
                >
                  Print receipt
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {print.preview}
      </>
    );
  }

  return (
    <FormSheet
      title="Receive donation"
      submitLabel="Save donation"
      close={close}
      save={save}
    >
      {(donors.error || accounts.error) && (
        <p role="alert" className="text-sm text-danger">
          {donors.error || accounts.error}
        </p>
      )}
      {chosen ? (
        <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
          <div className="min-w-0">
            <div className="font-semibold">
              <bdi>{chosen.name}</bdi>
            </div>
            {chosen.phone && (
              <div className="text-caption text-muted-foreground">
                {phoneText(chosen.phone)}
              </div>
            )}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              pick("");
              search("");
            }}
          >
            Change donor
          </Button>
        </div>
      ) : adding ? (
        <fieldset className="grid gap-4 rounded-md border p-3">
          <legend className="px-1 text-sm font-semibold">New donor</legend>
          <Field
            name="donor_name"
            label="Donor name"
            required
            value={q.trim() && !/^\+?[\d\s-]+$/.test(q.trim()) ? q.trim() : ""}
            maxLength={150}
            autoFocus
          />
          <Field
            name="donor_phone"
            label="Phone (optional)"
            type="tel"
            value={/^\+?[\d\s-]+$/.test(q.trim()) ? q.trim() : ""}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="justify-self-start"
            onClick={() => setAdding(false)}
          >
            Find an existing donor instead
          </Button>
        </fieldset>
      ) : (
        <div className="grid gap-2">
          <label>
            Donor
            <Input
              value={q}
              onChange={(e) => search(e.target.value)}
              placeholder="Type a name or phone"
              autoFocus
              autoComplete="off"
              dir="auto"
              aria-controls="donor-matches"
            />
          </label>
          <div id="donor-matches" role="group" aria-label="Matching donors">
            {matches.map((x) => (
              <button
                key={x.id}
                type="button"
                onClick={() => pick(x.id)}
                className="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
              >
                <bdi className="font-medium">{x.name}</bdi>
                {x.phone && (
                  <span className="text-caption text-muted-foreground">
                    {phoneText(x.phone)}
                  </span>
                )}
              </button>
            ))}
            {needle && !matches.length && donors.data && (
              <p className="px-3 py-1 text-sm text-muted-foreground">
                No donor matches "{q.trim()}".
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-1"
              onClick={() => setAdding(true)}
            >
              {needle && !/^\+?[\d\s-]+$/.test(q.trim())
                ? `New donor "${q.trim()}"`
                : "New donor"}
            </Button>
          </div>
        </div>
      )}
      {field("received_on", "Received on", "date", false, today())}
      {amount("amount", method === "in_kind" ? "Estimated value" : "Amount")}
      <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
        <ChoiceField name="fund" label="Fund" items={FUNDS} value="general" />
        <ChoiceField
          name="method"
          label="Paid by"
          items={METHODS}
          value={method}
          onChange={pay}
        />
      </div>
      {method !== "in_kind" && (
        <ChoiceField
          key={method}
          name="account_id"
          label="Received into"
          placeholder="Choose account"
          items={(accounts.data ?? [])
            .filter((x) => (method === "cash") === (x.kind === "cash_in_hand"))
            .map(opt)}
        />
      )}
      {method !== "cash" &&
        field("reference", "Reference (optional)", "text", true)}
    </FormSheet>
  );
}
