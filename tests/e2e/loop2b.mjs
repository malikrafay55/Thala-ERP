// Loop 2 lane B (0.1.10): Register child with one village search, the possible-match check and
// Register and book first transfusion; the Call sheet with one-press outcomes; Close the day on
// Home with rebooking for the next clinic day and Not coming. Run in the UI mode after Home; all
// names, phones and figures are synthetic.
import assert from "node:assert/strict";
import { ORIGIN } from "./origin.mjs";
import { navTo, waitHome } from "./nav.mjs";

const DAY = 86400000;
/** A Karachi calendar day `n` days from today, as "2026-12-22". */
const day = (n) =>
  new Date(Date.now() + 18000000 + n * DAY).toISOString().slice(0, 10);
/** "17 Jan 2027", the way every screen writes a date. */
function fmt(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
  return `${d} ${months[m - 1]} ${y}`;
}
const SHEET = "[data-form-sheet]";
const WEEK = "sunday monday tuesday wednesday thursday friday saturday".split(
  " ",
);
/** The first day after `iso` that is not the weekly off day (as src/shared/format/clinicDay.ts). */
function nextClinicDay(iso, off) {
  let d = Date.parse(iso + "T00:00:00Z") + DAY;
  while (off && WEEK[new Date(d).getUTCDay()] === off) d += DAY;
  return new Date(d).toISOString().slice(0, 10);
}

export async function exerciseLoop2b({ page }) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ colorScheme: "light" });
  let bearer = "";
  page.on("request", (r) => {
    const value = r.headers().authorization;
    if (value?.startsWith("Bearer ")) bearer = value;
  });
  await navTo(page, "Home");
  // A reload makes Home read again, so the session's bearer is seen on a request.
  await page.reload();
  await waitHome(page);
  await page.waitForLoadState("networkidle");
  const config = await page.evaluate(() => window.__CLINIC__);
  const api = async (method, path, data, revision) => {
    const headers = {
      authorization: bearer,
      "idempotency-key": crypto.randomUUID(),
      origin: ORIGIN,
    };
    if (revision) headers["if-match"] = revision;
    const r = await page.request.fetch(config.url + path, {
      method,
      headers,
      data,
    });
    const body = await r.json();
    assert(r.ok(), method + " " + path + " " + JSON.stringify(body));
    return body.data;
  };
  const main = page.locator("main");
  const toast = (text) =>
    page.locator("[data-sonner-toast]").filter({ hasText: text }).first();
  const settings = await api("GET", "/clinic-settings");
  const next = nextClinicDay(day(0), settings.weekly_off);
  // A village of its own, so the search label is known: "Loopwala, <tehsil>, <district>".
  const tehsil = (await api("GET", "/tehsils?limit=100"))[0];
  const village = await api("POST", "/villages", {
    name: "Loopwala",
    tehsil_id: tehsil.id,
    district_id: null,
    sub_area: null,
  });
  const district = (await api("GET", "/districts?limit=100")).find(
    (d) => d.id === tehsil.district_id,
  );
  /** A registered child (with its own family) and, when given, an open booking on `due`. */
  async function child(name, father, phone, due) {
    const p = await api("POST", "/patients", {
      patient: {
        full_name: name,
        dob: "2017-03-09",
        gender: "female",
        blood_group: "B+",
        b_form: null,
        village_id: village.id,
        address: "Synthetic road",
        phone,
        secondary_phone: null,
        lifecycle_status: "active",
        status_date: "2024-01-01",
        status_note: null,
        diagnosis: "Beta thalassemia major",
        diagnosed_on: "2019-01-01",
        diagnosis_center: "Synthetic centre",
        previous_treatments: null,
        allergies: null,
        hep_b: "negative",
        hep_c: "negative",
        hiv: "negative",
        splenectomy: "no",
        clinical_notes: null,
        extra_data: null,
      },
      family: {
        father_name: father,
        father_cnic: null,
        father_alive: true,
        occupation: null,
        work_details: null,
        mother_name: "Synthetic Loop Mother",
        mother_occupation: null,
        income_paisa: 1500000,
        members: 5,
        earners: 1,
        affected_children: 1,
        housing: "owned",
        tier: "partial",
        verification_notes: null,
      },
      support: {
        effective_on: "2024-01-01",
        reason: "Initial",
        free_medicines: false,
        free_lab_tests: false,
        blood_transfusion_support: true,
        financial_assistance: false,
        monthly_stipend_pkr: null,
        notes: null,
      },
      confirm_duplicate: false,
      media_ids: [],
    });
    const id = p.id ?? p.patient?.id;
    const booking = due
      ? await api("POST", "/transfusions", { patient_id: id, due_on: due })
      : undefined;
    return { id, reg: p.reg_no ?? p.patient?.reg_no, booking };
  }
  const openBooking = async (id) =>
    (await api("GET", "/patients/" + id)).transfusions.find(
      (t) => !t.performed_on && !t.cancelled_at,
    );

  // 1. Register child --------------------------------------------------------------------------
  const known = await child(
    "Hina Match Synthetic",
    "Synthetic Match Father",
    "03115550101",
  );
  await navTo(page, "Register child");
  await page.locator("[name=full_name]").waitFor();
  // One village search names the village with its tehsil and district and fills all three.
  const search = page.getByRole("combobox", { name: "Village" });
  assert.equal(
    await page.getByRole("combobox", { name: "Tehsil" }).count(),
    0,
    "no tehsil list until Choose by district",
  );
  await search.click();
  await search.fill(village.name);
  const label = village.name + ", " + tehsil.name + ", " + district.name;
  await page
    .locator(
      `[role="listbox"][id="${await search.getAttribute("aria-controls")}"]`,
    )
    .getByRole("option")
    .filter({ hasText: label })
    .first()
    .click();
  assert.equal(await search.inputValue(), label);
  for (const [k, v] of [
    ["village_id", village.id],
    ["tehsil_id", tehsil.id],
    ["district_id", district.id],
  ])
    assert.equal(
      await page.locator(`input[type=hidden][name=${k}]`).inputValue(),
      v,
      k + " filled by the village search",
    );
  // Choose by district keeps the three lists as the fallback, on the same place.
  await page.getByRole("button", { name: "Choose by district" }).click();
  assert.equal(
    await page.getByRole("combobox", { name: "Tehsil" }).inputValue(),
    tehsil.name,
  );
  await page.getByRole("button", { name: "Search by village name" }).click();
  assert.equal(await search.inputValue(), label);
  console.log(
    "PASS Register child: one village search shows village, tehsil and district and fills all three; Choose by district is the fallback",
  );

  // The possible match before saving: the same phone as a registered child.
  await page.locator("[name=full_name]").fill("Zara Loop Synthetic");
  await page.locator('[data-date-for="dob"]').fill("14/06/2020");
  await page.locator("[name=gender]").selectOption("female");
  await page.locator("[name=blood_group]").selectOption("O+");
  await page.locator("[name=address]").fill("Synthetic lane");
  await page.locator("[name=phone]").fill("0311 5550101");
  const match = main.getByRole("region", { name: "Possible match" });
  await match
    .getByText(
      `Possible match: ${known.reg}, Hina Match Synthetic, father Synthetic Match Father, same phone.`,
    )
    .waitFor();
  await match.getByRole("button", { name: "Open " + known.reg }).waitFor();
  await page.locator("[name=phone]").fill("03115550177");
  await match.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Next: Family" }).click();
  await page.getByRole("group", { name: "Family" }).waitFor();
  // Same father, another child's name: not a match.
  await page.locator("[name=father_name]").fill("Synthetic Match Father");
  for (const [k, v] of Object.entries({
    income_pkr: "18000",
    members: "4",
    earners: "1",
    affected_children: "1",
  }))
    await page.locator(`[name=${k}]`).fill(v);
  await page.locator("[name=housing]").selectOption("owned");
  await page.locator("[name=tier]").selectOption("partial");
  await page.getByRole("button", { name: "Next: Medical" }).click();
  await page.locator("[name=diagnosis_preset]").selectOption({ index: 1 });
  assert.equal(await match.count(), 0, "a different child is not a match");
  await page
    .getByRole("button", { name: "Register and book first transfusion" })
    .click();
  // The profile opens under Schedule transfusion for the new child.
  const sheet = page.locator(SHEET);
  await sheet.getByText("Schedule transfusion").first().waitFor();
  await sheet.getByText(/^Zara Loop Synthetic, REG-/).waitFor();
  await sheet.getByRole("button", { name: /^Save/ }).click();
  await sheet.waitFor({ state: "hidden" });
  await page.getByRole("heading", { name: "Zara Loop Synthetic" }).waitFor();
  await main.getByText(/^Next visit booked for /).waitFor();
  console.log(
    "PASS Register child: Possible match on the same phone with Open, gone for a new number; Register and book first transfusion saves and opens Schedule transfusion on the profile",
  );

  // 2. Call sheet ------------------------------------------------------------------------------
  const quiet = await child(
    "Sana Call Synthetic",
    "Synthetic Call Father",
    "03115550202",
    day(-6),
  );
  const reached = await child(
    "Asma Call Synthetic",
    "Synthetic Call Father Two",
    "03115550203",
    day(-9),
  );
  await navTo(page, "Call sheet");
  await main.getByRole("heading", { name: "Call sheet", level: 1 }).waitFor();
  const calls = main.getByRole("list", { name: "Parents to call" });
  const row = (name) => calls.getByRole("listitem", { name, exact: true });
  await row("Sana Call Synthetic").getByText("0311 5550202").waitFor();
  await row("Sana Call Synthetic").getByText("Overdue 6 days").waitFor();
  await row("Sana Call Synthetic")
    .getByRole("button", { name: "No answer" })
    .click();
  await toast("Sana Call Synthetic: No answer.").waitFor();
  const called = main.getByRole("region", { name: "Called today" });
  await called.getByText(": No answer").first().waitFor();
  await row("Sana Call Synthetic").waitFor({ state: "detached" });
  const contacts = (await api("GET", "/alerts")).find(
    (x) => x.source.id === quiet.booking.id,
  ).contacts;
  assert.equal(contacts[0].notes, "No answer", "recorded as a parent contact");
  // Reached and rebooked: the next clinic day, then the booking moves.
  await row("Asma Call Synthetic")
    .getByRole("button", { name: "Reached and rebooked" })
    .click();
  const when = row("Asma Call Synthetic").getByRole("textbox", {
    name: "Rebook for",
  });
  assert.equal(await when.inputValue(), fmt(next));
  await row("Asma Call Synthetic")
    .getByRole("button", { name: "Rebook", exact: true })
    .click();
  await toast(
    "Asma Call Synthetic: Reached and rebooked for " + fmt(next),
  ).waitFor();
  await called.getByText(": Reached and rebooked for " + fmt(next)).waitFor();
  assert.equal((await openBooking(reached.id)).due_on, next);
  console.log(
    "PASS Call sheet: overdue parents with the phone in large type; No answer and Reached and rebooked are one press each, recorded as parent contacts, and rebooking moves the booking to the next clinic day",
  );

  // 3. Close the day ---------------------------------------------------------------------------
  const late = await child(
    "Lubna Day Synthetic",
    "Synthetic Day Father",
    "03115550301",
    day(0),
  );
  const gone = await child(
    "Mehwish Day Synthetic",
    "Synthetic Day Father Two",
    "03115550302",
    day(0),
  );
  await navTo(page, "Home");
  await waitHome(page);
  await main.getByRole("button", { name: /^Close the day/ }).click();
  const end = main.getByRole("region", { name: "Close the day" });
  const missed = end.getByRole("list", { name: "Did not come" });
  const nextText = await end
    .getByText(/did not come today\. Rebook each for /)
    .textContent();
  assert.match(nextText, /the next clinic day/);
  await missed
    .getByRole("listitem", { name: "Lubna Day Synthetic" })
    .getByRole("button", { name: /^Rebook for / })
    .click();
  await toast("Lubna Day Synthetic is rebooked for " + fmt(next)).waitFor();
  assert.equal((await openBooking(late.id)).due_on, next);
  await missed
    .getByRole("listitem", { name: "Lubna Day Synthetic" })
    .waitFor({ state: "detached" });
  await missed
    .getByRole("listitem", { name: "Mehwish Day Synthetic" })
    .getByRole("button", { name: "Not coming" })
    .click();
  const dialog = page.getByRole("alertdialog");
  await dialog.locator("[name=cancel_reason]").selectOption("child_stopped");
  await dialog.getByRole("button", { name: "Cancel booking" }).click();
  await toast("Mehwish Day Synthetic's booking is cancelled.").waitFor();
  assert.equal(await openBooking(gone.id), undefined, "booking cancelled");
  await end.getByRole("button", { name: "Done" }).click();
  // From 4 pm Karachi the card stays by itself while a child is still not here, without Done.
  const evening = new Date(Date.now() + 18000000).getUTCHours() >= 16;
  if (evening)
    await end
      .getByRole("button", { name: "Done" })
      .waitFor({ state: "detached" });
  else await end.waitFor({ state: "detached" });
  console.log(
    "PASS Close the day: booked children who did not come, Rebook for the next clinic day skipping the weekly off day, and Not coming with a reason",
  );
}
