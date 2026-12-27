// Unit tests for the shared display helpers: one date format, counts, units,
// joined parts and the export file name mirror of core/export_name.rs.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  formatDate,
  formatDateTime,
  formatMonth,
  isoToday,
  keepDates,
  parseDateInput,
} from "../src/shared/format/date.ts";
import {
  groupText,
  joinParts,
  labUnit,
  phoneText,
  spaceUnits,
  placeName,
  plural,
  units,
} from "../src/shared/format/text.ts";
import {
  exportFile,
  exportStem,
  STEM_MAX,
} from "../src/shared/format/exportName.ts";

assert.equal(formatDate("2026-12-22"), "22 Dec 2026");
// Toasts keep a written date on one line; other spaces stay ordinary.
assert.equal(
  keepDates("Check Ali can come on 28 Dec 2026."),
  "Check Ali can come on 28\u00a0Dec\u00a02026.",
);
assert.equal(
  keepDates("Rebook for Mon 28 Dec"),
  "Rebook for Mon\u00a028\u00a0Dec",
);
assert.equal(keepDates("112 Decks, 3 boxes"), "112 Decks, 3 boxes");
assert.equal(formatDate("2026-01-05"), "5 Jan 2026");
assert.equal(formatDate("2026-12-22T10:40:00Z"), "22 Dec 2026");
assert.equal(formatDate("2026-12-22T19:30:00.000000Z"), "23 Dec 2026");
assert.equal(formatDate("2026-12-22T18:59:59Z"), "22 Dec 2026");
assert.equal(formatDate("2026-02-30"), "2026-02-30");
assert.equal(formatDate("not a date"), "not a date");
assert.equal(formatDate(null), "");
assert.equal(formatDate(""), "");
assert.equal(
  formatDateTime("Tue 2026-12-22 3:40 PM PKT (UTC+05:00)"),
  "22 Dec 2026, 3:40 pm",
);
assert.equal(
  formatDateTime("Fri 2027-01-01 12:05 AM PKT (UTC+05:00)"),
  "1 Jan 2027, 12:05 am",
);
assert.equal(formatDateTime("2026-12-22T10:40:00Z"), "22 Dec 2026, 3:40 pm");
// 19:30 UTC is already the next day in Karachi.
assert.equal(formatDateTime("2026-12-31T19:30:00Z"), "1 Jan 2027, 12:30 am");
assert.equal(formatDateTime("2026-12-22"), "22 Dec 2026");
assert.equal(formatMonth("2026-12"), "December 2026");
assert.equal(formatMonth("2026-13"), "2026-13");
assert.equal(isoToday(Date.parse("2026-12-21T19:00:00Z")), "2026-12-22");
console.log("PASS dates read 22 Dec 2026 in Karachi time");
assert.equal(parseDateInput("22/12/2026"), "2026-12-22");
assert.equal(parseDateInput("5-1-2027"), "2027-01-05");
assert.equal(parseDateInput("05.01.2027"), "2027-01-05");
assert.equal(parseDateInput("2026-12-22"), "2026-12-22");
assert.equal(parseDateInput(" 22 Dec 2026 "), "2026-12-22");
assert.equal(parseDateInput("22 december 2026"), "2026-12-22");
assert.equal(parseDateInput("29/02/2026"), "");
assert.equal(parseDateInput("12/31/2026"), "");
assert.equal(parseDateInput("22 Dex 2026"), "");
assert.equal(parseDateInput("yesterday"), "");
assert.equal(parseDateInput(""), "");
console.log("PASS typed dates read as day/month/year and send ISO");

assert.equal(plural(1, "day", "days"), "1 day");
assert.equal(plural(0, "batch", "batches"), "0 batches");
assert.equal(plural(3, "child", "children"), "3 children");
assert.equal(units(1, "units"), "1 unit");
assert.equal(units(2, "units"), "2 units");
assert.equal(units(1.5, "units"), "1.5 units");
assert.equal(units(250, "ml"), "250 ml");
assert.equal(
  joinParts(["House 4,", " ", "Kotli", "AJK"]),
  "House 4, Kotli, AJK",
);
assert.equal(joinParts(["", ",", null, undefined]), "");
assert.equal(placeName("Dadyal, Dadyal"), "Dadyal");
assert.equal(placeName("Sehnsa, Sehnsa, Kotli"), "Sehnsa, Kotli");
assert.equal(placeName("dadyal, Dadyal, Mirpur"), "dadyal, Mirpur");
assert.equal(placeName("Kotli, Sehnsa, Kotli"), "Kotli, Sehnsa, Kotli");
assert.equal(placeName(null), "");
assert.equal(phoneText("03124440107"), "0312 4440107");
assert.equal(phoneText("0301-2220100"), "0301 2220100");
assert.equal(phoneText(" 0301 2220100 "), "0301 2220100");
assert.equal(phoneText("+44 20 7946 0000"), "+44 20 7946 0000");
assert.equal(phoneText(null), "");
assert.equal(groupText("B-"), "B\u2212");
assert.equal(groupText("AB-"), "AB\u2212");
assert.equal(groupText("O+"), "O+");
assert.equal(groupText(null), "");
assert.equal(spaceUnits("500mg"), "500 mg");
assert.equal(spaceUnits("Deferoxamine 500mg"), "Deferoxamine 500 mg");
assert.equal(spaceUnits("120mg/5ml"), "120 mg/5 ml");
assert.equal(spaceUnits("5 mg"), "5 mg");
assert.equal(spaceUnits("Standard"), "Standard");
assert.equal(spaceUnits("REG-2026-0001"), "REG-2026-0001");
assert.equal(spaceUnits("Vitamin B12"), "Vitamin B12");
assert.equal(labUnit("10^9/L"), "\u00d710\u2079/L");
assert.equal(labUnit("10^12/L"), "\u00d710\u00b9\u00b2/L");
assert.equal(labUnit("x10^9/L"), "\u00d710\u2079/L");
assert.equal(labUnit("g/dL"), "g/dL");
assert.equal(labUnit(null), "");
console.log("PASS counts, units, joined parts and places read naturally");

const vectors = JSON.parse(
  await readFile(
    new URL("./fixtures/export-names.json", import.meta.url),
    "utf8",
  ),
);
for (const c of vectors.cases)
  assert.equal(exportStem(c.parts), c.name, JSON.stringify(c.parts));
assert.equal(
  exportFile(["Children by Area", "2026-12-22"], "csv"),
  "Children_by_Area_2026-12-22.csv",
);
assert.equal(Array.from(exportStem(["ب".repeat(300)])).length, STEM_MAX);
console.log(
  "PASS export file names match the shared vectors (" +
    vectors.cases.length +
    " cases)",
);

// Rebooking from the call sheet and Close the day: the next clinic day skips the weekly off day.
{
  const { nextClinicDay, nextDay, shortClinicDay } =
    await import("../src/shared/format/clinicDay.ts");
  assert.equal(nextDay("2026-12-31"), "2027-01-01");
  // Sun 27 Dec 2026 is the off day: Saturday and Sunday both rebook to Monday.
  assert.equal(nextClinicDay("2026-12-26", "sunday"), "2026-12-28");
  assert.equal(nextClinicDay("2026-12-27", "sunday"), "2026-12-28");
  assert.equal(nextClinicDay("2026-12-26", "none"), "2026-12-27");
  assert.equal(nextClinicDay("2026-12-26", null), "2026-12-27");
  // Fri 1 Jan 2027 is skipped across the year end.
  assert.equal(nextClinicDay("2026-12-31", "friday"), "2027-01-02");
  assert.equal(shortClinicDay("2026-12-28", "2026-12-27"), "Mon 28 Dec");
  assert.equal(shortClinicDay("2027-01-02", "2026-12-31"), "Sat 2 Jan 2027");
  console.log("PASS next clinic day skips the weekly off day");
}

// Review loop 3 #2: a moved booking with a committed donor asks staff to check the donor.
{
  const { donorCheck } = await import("../src/shared/format/clinicDay.ts");
  assert.equal(
    donorCheck(
      {
        arrangement_status: "donor_committed",
        assigned_donor_name: "Ali Raza",
      },
      "2026-12-28",
    ),
    "Check Ali Raza can come on 28 Dec 2026.",
  );
  assert.equal(
    donorCheck({ arrangement_status: "donor_committed" }, "2027-01-02"),
    "Check the donor can come on 2 Jan 2027.",
  );
  assert.equal(
    donorCheck({ arrangement_status: "blood_arranged" }, "2026-12-28"),
    "",
  );
  assert.equal(donorCheck({ arrangement_status: "pending" }, "2026-12-28"), "");
  console.log(
    "PASS a moved booking with a committed donor asks to check the donor",
  );
}

{
  const { pledgeOwed } = await import("../src/shared/format/text.ts");
  assert.deepEqual(
    pledgeOwed({ amount_paisa: 500000, owed_paisa: 2800000, months: 3 }),
    { paisa: 2800000, months: 3 },
  );
  assert.deepEqual(
    pledgeOwed({ amount_paisa: 500000, owed_paisa: 500000, months: 1 }),
    { paisa: 500000, months: 1 },
  );
  console.log("PASS a pledge owed for several months shows the total");
}

{
  const { minusOption, searchKey } =
    await import("../src/shared/format/text.ts");
  const groups = ["A+", "A-", "B+", "B-", "AB+", "AB-"];
  assert.equal(minusOption("B+", groups), "B-");
  assert.equal(minusOption("AB+", groups), "AB-");
  assert.equal(minusOption("B-", groups), null);
  assert.equal(minusOption("male", ["male", "female"]), null);
  assert.ok(
    searchKey("Deferasirox 500 mg (Tablet) B12").includes(
      searchKey("deferasirox 500mg"),
    ),
  );
  assert.ok(searchKey("Syrup 120 mg/5 ml").includes(searchKey("120mg/5ml")));
  console.log("PASS stock search ignores spaces and a typed minus picks B−");
}

{
  const { freshness } = await import("../src/features/home/fresh.ts");
  const f = freshness();
  const before = f.start();
  f.mark();
  const after = f.start();
  assert.equal(before(), false);
  assert.equal(after(), true);
  console.log("PASS a Home read started before a step is dropped");
}

{
  const { firstClinicDay } = await import("../src/shared/format/clinicDay.ts");
  // Sun 27 Dec 2026 with Sunday off: a new booking starts on Monday; on Monday it stays Monday.
  assert.equal(firstClinicDay("2026-12-27", "sunday"), "2026-12-28");
  assert.equal(firstClinicDay("2026-12-28", "sunday"), "2026-12-28");
  assert.equal(firstClinicDay("2026-12-27", "none"), "2026-12-27");
  assert.equal(firstClinicDay("2026-12-27", null), "2026-12-27");
  console.log(
    "PASS a new booking on the weekly off day starts on the next clinic day",
  );
}
