import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { field, today, val } from "../../../shared/ui/Care";
import { all, request } from "../../../shared/api/client";
import { useRows, Output, query } from "../../../shared/ui/Operations";
import { money, paisa, amount, opt, post } from "../../../shared/ui/Finance";
import { ArchiveDialog } from "../../../shared/components/ArchiveDialog";
import {
  LocationCascader,
  noRegion,
  type Region,
} from "../../../shared/components/LocationCascader";
import {
  ChoiceField,
  CountryField,
  Field,
  country,
} from "../../../shared/ui/Fields";
import { useEmergency } from "../../../shared/ui/License";
import {
  donorTypes,
  fundTypes,
  labelOf,
  paymentMethods,
} from "../../../shared/ui/vocab";
import type {
  FinancialDonor,
  FinancialDonorInput,
  Donation,
  DonationInput,
  Pledge,
  PaymentAccount,
} from "../../../shared/api/generated";

export function Giving({
  write,
  remove,
  locations,
  addVillages,
  village,
}: {
  write: boolean;
  /** Full void on donations or Super Admin. */
  remove: boolean;
  locations: boolean;
  addVillages: boolean;
  /** A village picked on the area map narrows the donor list until cleared. */
  village?: { village_id: string; name: string };
}) {
  const emergency = useEmergency(),
    [id, set] = useState(""),
    [mode, open] = useState(""),
    [year, choose] = useState(today().slice(0, 4)),
    [method, pay] = useState("cash"),
    [kind, setKind] = useState("one_time"),
    [place, setPlace] = useState<Region>(noRegion),
    [q, search] = useState(""),
    [target, setTarget] = useState<{ donor: FinancialDonor; gifts: number }>(),
    [notice, tell] = useState(""),
    [from, setFrom] = useState(village);
  const donors = useRows<FinancialDonor>(
      "/financial-donors?sort=name" +
        (from ? "&village_id=" + encodeURIComponent(from.village_id) : ""),
      true,
    ),
    gifts = useRows<Donation>(
      "/donations" + query({ donor_id: id, sort: "date" }),
      true,
    ),
    due = useRows<Pledge>("/pledges/overdue"),
    accounts = useRows<PaymentAccount>(write ? "/payment-accounts" : "");
  const d = donors.rows.find((x) => x.id === id),
    old = mode === "Edit donor" ? d : undefined,
    showPledge = kind === "monthly",
    dropsPledge = !showPledge && !!old && old.pledge_paisa > 0;
  function refresh() {
    donors.refresh();
    gifts.refresh();
    due.refresh();
    open("");
  }
  function startDonor(m: "Add donor" | "Edit donor") {
    const row = m === "Edit donor" ? d : undefined;
    setKind(row?.kind ?? "one_time");
    setPlace(
      row
        ? {
            district_id: row.district_id ?? "",
            tehsil_id: row.tehsil_id ?? "",
            village_id: row.village_id ?? "",
          }
        : noRegion,
    );
    open(m);
  }
  const matches = donors.rows.filter((x) =>
    [x.name, x.phone, x.email, x.city, x.country]
      .join(" ")
      .toLowerCase()
      .includes(q.toLowerCase()),
  );
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Financial Donors</h1>
          <p>
            NGO donors, their pledges and receipts. Local donors can be placed
            on the AJK Area Map.
          </p>
        </div>
        {write && !emergency && (
          <Button onClick={() => startDonor("Add donor")}>Add donor</Button>
        )}
      </div>
      {donors.error || gifts.error || due.error || accounts.error}
      {from && (
        <p role="status">
          Donors from {from.name}.{" "}
          <Button variant="link" onClick={() => setFrom(undefined)}>
            Show all villages
          </Button>
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      <div className="toolbar">
        <label className="grow">
          Find donor
          <input
            type="search"
            value={q}
            placeholder="Name, phone, email, city or country"
            onChange={(e) => {
              search(e.target.value);
              set("");
            }}
          />
        </label>
        <label>
          Donor
          <select
            className="w-72"
            value={id}
            onChange={(e) => set(e.target.value)}
          >
            <option value="">All donors</option>
            {matches.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
                {x.phone ? ` (${x.phone})` : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!d && (
        <>
          {matches.length === 0 ? (
            <div className="panel empty-state">
              <h2>{q ? "No donors match" : "No NGO donors yet"}</h2>
              <p>
                {q
                  ? "Try another name, phone, email, city or country."
                  : "Add a donor to record pledges, donations and receipts."}
              </p>
            </div>
          ) : (
            <div className="panel table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Type</th>
                    <th scope="col">Phone</th>
                    <th scope="col">City / Country</th>
                    <th scope="col">Monthly Pledge</th>
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {matches.map((x) => (
                    <tr key={x.id}>
                      <td>
                        <button className="link" onClick={() => set(x.id)}>
                          {x.name}
                        </button>
                      </td>
                      <td>{labelOf(donorTypes, x.kind)}</td>
                      <td className="nowrap">{x.phone ?? ""}</td>
                      <td>{[x.city, x.country].filter(Boolean).join(", ")}</td>
                      <td className="nowrap">
                        {x.pledge_paisa > 0 ? money(x.pledge_paisa) : ""}
                      </td>
                      <td className="actions">
                        <Button variant="outline" onClick={() => set(x.id)}>
                          View
                        </Button>
                        {remove && !emergency && (
                          <Button
                            variant="subtleDanger"
                            aria-label={"Delete " + x.name}
                            onClick={async () => {
                              const rows = await all<Donation>(
                                "/donations?donor_id=" + x.id,
                              );
                              setTarget({ donor: x, gifts: rows.length });
                            }}
                          >
                            <Trash2 size={15} aria-hidden />
                            Delete
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {d && (
        <section className="panel donor-detail">
          <header>
            <div>
              <h2>{d.name}</h2>
              <p>
                {labelOf(donorTypes, d.kind)}
                {d.pledge_paisa > 0 &&
                  `, pledge ${money(d.pledge_paisa)} per month from ${d.pledge_start}${d.pledge_end ? " to " + d.pledge_end : ""}`}
              </p>
            </div>
            <div className="actions">
              {write && !emergency && (
                <>
                  <Button
                    variant="outline"
                    onClick={() => startDonor("Edit donor")}
                  >
                    Edit donor
                  </Button>
                  <Button
                    onClick={() => {
                      pay("cash");
                      open("Record donation");
                    }}
                  >
                    Record donation
                  </Button>
                </>
              )}
              {remove && !emergency && (
                <Button
                  variant="subtleDanger"
                  onClick={async () => {
                    const rows = await all<Donation>(
                      "/donations?donor_id=" + d.id,
                    );
                    setTarget({ donor: d, gifts: rows.length });
                  }}
                >
                  <Trash2 size={15} aria-hidden />
                  Delete
                </Button>
              )}
            </div>
          </header>
          <dl className="facts">
            <div>
              <dt>Phone</dt>
              <dd>{d.phone ?? "Not recorded"}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{d.email ?? "Not recorded"}</dd>
            </div>
            <div>
              <dt>City</dt>
              <dd>{d.city ?? "Not recorded"}</dd>
            </div>
            <div>
              <dt>Country</dt>
              <dd>{d.country ?? "Not recorded"}</dd>
            </div>
          </dl>
          <div className="toolbar">
            <label>
              Statement year
              <input
                className="w-32"
                type="number"
                min={1900}
                max={9999}
                value={year}
                onChange={(e) => choose(e.target.value)}
              />
            </label>
            <Output
              label="Annual statement"
              id={d.id}
              filters={{ year: Number(year) }}
              template="statement"
            />
          </div>
        </section>
      )}
      <h2 className="section-title mt-6">Overdue Pledges</h2>
      <p>Completed months only.</p>
      {due.rows.length === 0 && <p>No arrears.</p>}
      {due.rows.map((x) => (
        <div key={x.donor_id} className="event">
          <Button
            variant="ghost"
            onClick={() => {
              search("");
              set(x.donor_id);
            }}
          >
            {x.name}
          </Button>
          Due {money(x.due_paisa)}, paid {money(x.paid_paisa)}, shortfall{" "}
          {money(x.due_paisa - x.paid_paisa)}
        </div>
      ))}
      <h2 className="section-title mt-6">Donation History</h2>
      {gifts.rows.length === 0 && (
        <p>No donations recorded{d ? " for this donor" : ""}.</p>
      )}
      {gifts.rows.map((x) => (
        <div key={x.id} className="event">
          {x.voided && <span className="status status-deferred">Void</span>}{" "}
          <strong>{x.receipt_no}</strong> {x.donor}, {x.received_on},{" "}
          {money(x.amount_paisa)}, {labelOf(fundTypes, x.fund)},{" "}
          {labelOf(paymentMethods, x.method)}
          {x.reference ? `, ref ${x.reference}` : ""}
          {x.notes ? `, ${x.notes}` : ""}{" "}
          <Output template="receipt" id={x.id} label="A4 receipt" />
          <Output template="receipt" id={x.id} text label="Copy receipt" />
        </div>
      ))}
      {target && (
        <ArchiveDialog
          title="Delete NGO donor"
          subject={target.donor.name}
          warning={
            target.gifts > 0 ? (
              <>
                This donor has {target.gifts} recorded donation
                {target.gifts === 1 ? "" : "s"}. They stay in the Cash Book and
                balances unchanged, and receipts will show "Archived Donor".
              </>
            ) : undefined
          }
          close={() => setTarget(undefined)}
          confirm={async (reason) => {
            await request(
              "/financial-donors/" + target.donor.id,
              "DELETE",
              { reason },
              target.donor.updated_at,
            );
            tell(
              `${target.donor.name} was deleted. A Super Admin can restore the donor from Deleted Records.`,
            );
            setTarget(undefined);
            set("");
            refresh();
          }}
        />
      )}
      {mode === "Record donation" && d ? (
        <FormSheet
          title={"Donation from " + d.name}
          close={() => open("")}
          save={async (f) => {
            await post("/donations", f, {
              donor_id: d.id,
              amount_paisa: paisa(f, "amount"),
              method,
              account_id: val(f, "account_id") || null,
              fund: val(f, "fund"),
              reference: val(f, "reference") || null,
              notes: val(f, "notes") || null,
              received_on: val(f, "received_on"),
            } satisfies DonationInput);
            refresh();
          }}
        >
          {field("received_on", "Received On", "date", false, today())}
          {amount(
            "amount",
            method === "in_kind" ? "Estimated Value" : "Amount",
          )}
          <ChoiceField
            name="fund"
            label="Fund Type"
            items={fundTypes}
            value="general"
          />
          <ChoiceField
            name="method"
            label="Payment Method"
            items={paymentMethods}
            value={method}
            onChange={pay}
          />
          {method !== "in_kind" && (
            <ChoiceField
              key={method}
              name="account_id"
              label="Receiving Account"
              placeholder="Select account"
              items={accounts.rows
                .filter(
                  (x) => (method === "cash") === (x.kind === "cash_in_hand"),
                )
                .map(opt)}
            />
          )}
          {field("reference", "Reference", "text", true)}
          {field("notes", "Notes", "text", true)}
        </FormSheet>
      ) : (
        (mode === "Add donor" || mode === "Edit donor") && (
          <FormSheet
            title={mode === "Add donor" ? "Add Donor" : "Edit Donor"}
            close={() => open("")}
            save={async (f) => {
              const monthly = showPledge;
              const v: FinancialDonorInput = {
                name: val(f, "name"),
                phone: val(f, "phone") || null,
                email: val(f, "email") || null,
                city: val(f, "city") || null,
                country: country(f),
                kind,
                pledge_paisa: monthly ? paisa(f, "pledge") : 0,
                pledge_start: monthly ? val(f, "pledge_start") || null : null,
                pledge_end: monthly ? val(f, "pledge_end") || null : null,
                district_id: place.district_id || null,
                tehsil_id: place.tehsil_id || null,
                village_id: place.village_id || null,
              };
              const r = old
                ? await request<FinancialDonor>(
                    "/financial-donors/" + old.id,
                    "PATCH",
                    { ...v, reason: val(f, "reason") },
                    old.updated_at,
                  )
                : await post<FinancialDonor>("/financial-donors", f, v);
              search("");
              set(r.data.id);
              refresh();
            }}
          >
            <Field
              name="name"
              label="Donor Name"
              required
              value={old?.name}
              maxLength={150}
            />
            <ChoiceField
              name="kind"
              label="Donor Type"
              items={donorTypes}
              value={kind}
              onChange={setKind}
            />
            <Field name="phone" label="Phone" type="tel" value={old?.phone} />
            <Field name="email" label="Email" type="email" value={old?.email} />
            <Field name="city" label="City" value={old?.city} />
            <CountryField value={old ? (old.country ?? "") : undefined} />
            {showPledge && (
              <>
                {amount("pledge", "Monthly Pledge", old?.pledge_paisa ?? 0)}
                <Field
                  name="pledge_start"
                  label="Pledge Start"
                  type="date"
                  required
                  value={old?.pledge_start}
                />
                <Field
                  name="pledge_end"
                  label="Pledge End (optional)"
                  type="date"
                  value={old?.pledge_end}
                />
              </>
            )}
            {dropsPledge && (
              <p className="hint">
                Only Monthly Regular donors carry a pledge. Saving as{" "}
                {labelOf(donorTypes, kind)} ends the current monthly pledge;
                past donations stay on record.
              </p>
            )}
            {locations && (
              <fieldset className="optional-area">
                <legend>AJK location (optional, for local donors)</legend>
                <LocationCascader
                  value={place}
                  change={setPlace}
                  required={false}
                  allowCreate={addVillages}
                />
              </fieldset>
            )}
            {old && <Field name="reason" label="Reason for Change" required />}
          </FormSheet>
        )
      )}
    </>
  );
}
