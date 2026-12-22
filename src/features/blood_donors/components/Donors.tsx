import { useState } from "react";
import { Trash2 } from "lucide-react";
import { ArchiveDialog } from "../../../shared/components/ArchiveDialog";
import { LocationCascader } from "../../../shared/components/LocationCascader";
import { ChoiceField, Field } from "../../../shared/ui/Fields";
import { useEmergency } from "../../../shared/ui/License";
import {
  bloodGroups,
  donorStatus,
  genders,
  labelOf,
} from "../../../shared/ui/vocab";
import { Button } from "../../../shared/ui/button";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { field, today, val } from "../../../shared/ui/Care";
import { request } from "../../../shared/api/client";
import {
  type Access,
  can,
  edit,
  useRows,
  usePages,
  Area,
  groups,
  query,
  Select,
} from "../../../shared/ui/Operations";
import { empty } from "../../../shared/ui/Operations";
import type {
  BloodDonor,
  BloodDonation,
  BloodDonorInput,
  BloodDonationInput,
} from "../../../shared/api/generated";
function History({ id }: { id: string }) {
  const { rows, error } = useRows<BloodDonation>(
    "/blood-donations?donor_id=" + id,
    true,
  );
  return (
    <>
      {error}
      {rows.map((r) => (
        <p key={r.id}>
          {r.donated_on} at {r.facility}
          {r.notes ? ". " + r.notes : ""}
        </p>
      ))}
    </>
  );
}
export function Donors({ p, superAdmin }: { p: Access; superAdmin: boolean }) {
  const emergency = useEmergency(),
    remove = (superAdmin || p.blood_donors === "full_void") && !emergency,
    [target, setTarget] = useState<BloodDonor>(),
    [notice, tell] = useState("");
  const [group, g] = useState(""),
    [q, setQ] = useState(""),
    [ready, toggle] = useState(false),
    [area, setArea] = useState(empty),
    [place, loc] = useState(empty),
    [mode, open] = useState(""),
    [row, set] = useState<BloodDonor>();
  const { rows, error, refresh, more } = usePages<BloodDonor>(
      "/blood-donors" +
        query({
          ...area,
          blood_group: group,
          q,
          eligible_today: String(ready),
        }),
    ),
    write = edit(p, "blood_donors");
  function start(m: string, d?: BloodDonor) {
    set(d);
    loc(
      d
        ? {
            district_id: d.district_id,
            tehsil_id: d.tehsil_id,
            village_id: d.village_id,
          }
        : empty,
    );
    open(m);
  }
  async function save(f: FormData) {
    const url = "/blood-donors/" + row?.id,
      key = val(f, "submission_id");
    if (mode === "Log donation" && row)
      await request(
        "/blood-donations",
        "POST",
        {
          donor_id: row.id,
          donated_on: val(f, "donated_on"),
          facility: val(f, "facility") || null,
          notes: val(f, "notes") || null,
          transfusion_id: null,
        } satisfies BloodDonationInput,
        undefined,
        key,
      );
    else if (mode === "Change status")
      await request(
        url + "/status",
        "POST",
        { status: val(f, "status"), reason: val(f, "reason") },
        row?.updated_at,
        key,
      );
    else {
      const last = val(f, "last_donation_date") || null;
      const input = {
        name: val(f, "name"),
        phone: val(f, "phone"),
        gender: val(f, "gender"),
        dob: val(f, "dob"),
        blood_group: val(f, "blood_group"),
        village_id: place.village_id,
      };
      if (row)
        await request(
          url,
          "PATCH",
          {
            ...input,
            ...(last && last !== row.last_donation_date
              ? { last_donation_date: last }
              : {}),
            reason: val(f, "reason"),
          },
          row.updated_at,
        );
      else
        await request(
          "/blood-donors",
          "POST",
          {
            ...input,
            status: val(f, "status"),
            reason: val(f, "reason") || null,
            last_donation_date: last,
          } satisfies BloodDonorInput,
          undefined,
          key,
        );
    }
    open("");
    refresh();
  }
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Blood Donors</h1>
          <p>
            Find a ready donor fast. Eligibility follows the 90-day rule from
            the last recorded donation.
          </p>
        </div>
        {write && !emergency && (
          <Button onClick={() => start("Add blood donor")}>
            Add blood donor
          </Button>
        )}
      </div>
      <div className="toolbar">
        <label className="grow">
          Search donors
          <input
            type="search"
            value={q}
            placeholder="Name or phone"
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <Select
          label="Blood group"
          name="group"
          items={groups}
          blank="All groups"
          value={group}
          change={g}
        />
        {can(p, "locations") && <Area value={area} change={setArea} />}
        <label className="check inline-check">
          <input
            type="checkbox"
            checked={ready}
            onChange={(e) => toggle(e.target.checked)}
          />
          Eligible today only
        </label>
      </div>
      {error}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {!error && rows.length === 0 && (
        <div className="panel empty-state">
          <h3>No donors match</h3>
          <p>
            {q || group || ready || area.district_id
              ? 'Try another blood group or area, or clear "Eligible today only".'
              : "Add your first blood donor to start building the emergency list."}
          </p>
        </div>
      )}
      {rows.map((d) => (
        <article className="panel donor-card" key={d.id}>
          <header>
            <div>
              <h3>{d.name}</h3>
              <p>
                {d.phone}, {labelOf(genders, d.gender)}, age{" "}
                {Number(today().slice(0, 4)) -
                  Number(d.dob.slice(0, 4)) -
                  Number(today().slice(5) < d.dob.slice(5))}
                <br />
                {d.area}
              </p>
            </div>
            <span
              className="group-badge"
              aria-label={"Blood group " + d.blood_group}
            >
              {d.blood_group}
            </span>
            <span
              className={
                "status " +
                (d.status !== "eligible"
                  ? "status-deferred"
                  : d.reserved
                    ? "status-reserved"
                    : d.ready
                      ? "status-active"
                      : "status-cooldown")
              }
            >
              {d.status !== "eligible"
                ? labelOf(donorStatus, d.status)
                : d.reserved
                  ? "Reserved"
                  : d.ready
                    ? "Eligible today"
                    : "Cooldown"}
            </span>
          </header>
          {d.reason && d.status !== "eligible" && <p>Reason: {d.reason}</p>}
          <dl className="facts">
            <div>
              <dt>Last donation</dt>
              <dd>{d.last_donation_date ?? "Not recorded"}</dd>
            </div>
            <div>
              <dt>Next eligible</dt>
              <dd>{d.next_eligible_date ?? "Now"}</dd>
            </div>
          </dl>
          <div className="actions">
            {write &&
              !emergency &&
              ["Log donation", "Change status", "Edit donor"].map((x) => (
                <Button key={x} variant="outline" onClick={() => start(x, d)}>
                  {x}
                </Button>
              ))}
            {remove && (
              <Button variant="subtleDanger" onClick={() => setTarget(d)}>
                <Trash2 size={15} aria-hidden />
                Delete
              </Button>
            )}
          </div>
          <details>
            <summary>Donation history</summary>
            <History key={d.updated_at} id={d.id} />
          </details>
        </article>
      ))}
      {more}
      {target && (
        <ArchiveDialog
          title="Delete blood donor"
          subject={`${target.name} (${target.blood_group}, ${target.phone})`}
          warning={
            target.reserved
              ? "This donor is assigned to an upcoming transfusion. Deleting releases that assignment back to pending."
              : undefined
          }
          close={() => setTarget(undefined)}
          confirm={async (reason) => {
            await request(
              "/blood-donors/" + target.id,
              "DELETE",
              { reason },
              target.updated_at,
            );
            tell(
              `${target.name} was deleted. A Super Admin can restore the donor from Deleted Records.`,
            );
            setTarget(undefined);
            refresh();
          }}
        />
      )}
      {mode && (
        <FormSheet title={mode} close={() => open("")} save={save}>
          {mode === "Log donation" ? (
            <>
              {field("donated_on", "Donated on", "date", false, today())}
              {field("facility", "External centre", "text", true)}
              {field("notes", "Notes", "text", true)}
            </>
          ) : (
            <>
              {mode !== "Change status" && (
                <>
                  <Field
                    name="name"
                    label="Full Name"
                    required
                    value={row?.name}
                    maxLength={120}
                  />
                  <Field
                    name="phone"
                    label="Phone / WhatsApp"
                    type="tel"
                    required
                    value={row?.phone}
                  />
                  <Field
                    name="dob"
                    label="Date of Birth"
                    type="date"
                    required
                    value={row?.dob}
                    max={today()}
                  />
                  <ChoiceField
                    name="gender"
                    label="Gender"
                    items={genders}
                    value={row?.gender.toLowerCase()}
                    placeholder="Select gender"
                  />
                  <ChoiceField
                    name="blood_group"
                    label="Blood Group"
                    items={bloodGroups}
                    value={row?.blood_group}
                    placeholder="Select blood group"
                  />
                  {can(p, "locations") ? (
                    <LocationCascader
                      value={place}
                      change={loc}
                      defaultDistrict={row ? undefined : "Kotli"}
                      allowCreate={edit(p, "locations")}
                    />
                  ) : (
                    <p role="alert">
                      Location access is required to select a village.
                    </p>
                  )}
                  <Field
                    name="last_donation_date"
                    label="Last Donation Date (optional)"
                    type="date"
                    value={row?.last_donation_date}
                    max={today()}
                    hint="Next eligible date is set 90 days after this date."
                  />
                </>
              )}
              {mode !== "Edit donor" && (
                <ChoiceField
                  name="status"
                  label="Donor Status"
                  items={donorStatus}
                  value={row?.status ?? "eligible"}
                />
              )}
              {field(
                "reason",
                row
                  ? "Reason for change"
                  : "Deferral reason (required unless Eligible)",
                "text",
                !row,
              )}
            </>
          )}
        </FormSheet>
      )}
    </>
  );
}
