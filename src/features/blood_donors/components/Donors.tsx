import { useEffect, useState } from "react";
import { Button } from "../../../shared/ui/button";
import { Drawer, field, today, val } from "../../../shared/ui/Care";
import { request, all } from "../../../shared/api/client";
import {
  type Access,
  can,
  edit,
  useRows,
  Output,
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
          {r.donated_on} · {r.facility} · {r.notes}
        </p>
      ))}
    </>
  );
}
export function Donors({ p }: { p: Access }) {
  const [group, g] = useState(""),
    [q, setQ] = useState(""),
    [ready, toggle] = useState(false),
    [area, setArea] = useState(empty),
    [place, loc] = useState(empty),
    [mode, open] = useState(""),
    [row, set] = useState<BloodDonor>();
  const { rows, error, refresh } = useRows<BloodDonor>(
      "/blood-donors" +
        query({
          ...area,
          blood_group: group,
          q,
          eligible_today: String(ready),
        }),
      true,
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
          { ...input, reason: val(f, "reason") },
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
      <h1>Emergency donor finder</h1>
      <div className="flex gap-3 flex-wrap items-end my-4">
        <label>
          Search donors
          <input value={q} onChange={(e) => setQ(e.target.value)} />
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
        <label>
          <input
            type="checkbox"
            checked={ready}
            onChange={(e) => toggle(e.target.checked)}
          />
          Eligible today only
        </label>
        {write && (
          <Button onClick={() => start("Add blood donor")}>
            Add blood donor
          </Button>
        )}
      </div>
      {error}
      {rows.map((d) => (
        <div className="panel p-4 mb-3" key={d.id}>
          <strong>
            {d.name} · {d.blood_group} · {d.phone}
          </strong>
          <p>
            {d.area} · {d.gender} · Age{" "}
            {Number(today().slice(0, 4)) -
              Number(d.dob.slice(0, 4)) -
              Number(today().slice(5) < d.dob.slice(5))}
          </p>
          <span
            className={"badge " + (d.ready && !d.reserved ? "" : "warning")}
          >
            {d.status !== "eligible"
              ? d.status.replaceAll("_", " ")
              : d.reserved
                ? "Reserved"
                : d.ready
                  ? "Eligible today"
                  : "Cooldown"}
          </span>{" "}
          {d.reason}
          <p>
            Last donation {d.last_donation_date ?? "—"} · Next eligible date{" "}
            {d.next_eligible_date ?? "—"}
          </p>
          {write &&
            ["Log donation", "Change status", "Edit donor"].map((x) => (
              <Button key={x} variant="outline" onClick={() => start(x, d)}>
                {x}
              </Button>
            ))}
          <details>
            <summary>Donation history</summary>
            <History key={d.updated_at} id={d.id} />
          </details>
        </div>
      ))}
      {mode && (
        <Drawer title={mode} close={() => open("")} save={save}>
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
                  {field("name", "Full name", "text", false, row?.name)}
                  {field(
                    "phone",
                    "Phone / WhatsApp",
                    "text",
                    false,
                    row?.phone,
                  )}
                  {field("dob", "Birth date", "date", false, row?.dob)}
                  {field("gender", "Gender", "text", false, row?.gender)}
                  <Select
                    label="Group"
                    name="blood_group"
                    items={groups}
                    initial={row?.blood_group}
                  />
                  {can(p, "locations") ? (
                    <Area required value={place} change={loc} />
                  ) : (
                    <p>Location access required to select a village.</p>
                  )}
                </>
              )}
              {mode !== "Edit donor" && (
                <Select
                  label="Donor status"
                  name="status"
                  items={[
                    "eligible",
                    "temporarily_deferred",
                    "permanently_deferred",
                  ]}
                  initial={row?.status}
                />
              )}
              {field("reason", "Reason for change or deferral", "text", !row)}
            </>
          )}
        </Drawer>
      )}
    </>
  );
}
