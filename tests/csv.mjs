import assert from "node:assert/strict";
import { register } from "node:module";
// Mock spreadsheet files for the CSV desk: Excel-style encodings, identifiers,
// quoting, formula guards, line numbers and failed exports. The API is a
// synthetic in-memory stub; no network or spreadsheet program is used.
register(
  "data:text/javascript," +
    encodeURIComponent(
      `export async function resolve(s, c, next) {
        try { return await next(s, c); }
        catch (e) { if (s.startsWith(".") && !s.endsWith(".ts")) return next(s + ".ts", c); throw e; }
      }`,
    ),
);
globalThis.window = {
  __CLINIC__: { url: "http://clinic.invalid/api/v1", setup: "" },
  dispatchEvent() {},
};
const lists = {};
const posted = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  const path = u.pathname.replace("/api/v1", "");
  const reply = (data) => ({
    ok: true,
    status: 200,
    json: async () => ({ data, meta: { request_id: "r", next_cursor: null } }),
  });
  if ((init.method ?? "GET") === "POST") {
    posted.push({ path, body: JSON.parse(init.body) });
    return reply(JSON.parse(init.body).title + ".csv");
  }
  if (path.startsWith("/patients/")) return reply(lists[path]);
  return reply(lists[path] ?? []);
};
const csv = await import("../src/shared/api/csv.ts");
const { parseCsv, decodeCsv, preview, download, datasets, header } = csv;
const spec = (path) => datasets.find((s) => s.path === path);
const bytes = (...parts) =>
  new Uint8Array(
    parts.flatMap((p) =>
      typeof p === "string" ? [...new TextEncoder().encode(p)] : p,
    ),
  ).buffer;
const row = (path, cells) =>
  header(spec(path)).join(",") + "\r\n" + cells.join(",") + "\r\n";

// Urdu and right-to-left text survive with and without a UTF-8 BOM.
const urdu = "علی خان";
const rtl = "\u200Fمحمد\u200F";
for (const bom of [[0xef, 0xbb, 0xbf], []]) {
  const text = decodeCsv(bytes(bom, "a,b\r\n" + urdu + "," + rtl + "\r\n"));
  assert.deepEqual(parseCsv(text), [
    ["a", "b"],
    [urdu, rtl],
  ]);
}
console.log("PASS Urdu and right-to-left text kept with and without BOM");

// Excel "CSV (Comma delimited)" saves Windows-1252 bytes: refused with a clear
// message instead of a raw decoder error, and never decoded into wrong text.
const ansi = bytes("source_ref,name\r\nx1,Jos", [0xe9], "\r\n");
assert.throws(
  () => decodeCsv(ansi),
  (e) =>
    /not saved as UTF-8/.test(e.message) &&
    /CSV UTF-8/.test(e.message) &&
    !/encoding utf-8|valid/i.test(e.message),
);
assert.throws(
  () => decodeCsv(bytes([0xff, 0xfe], "a\0,\0b\0")),
  (e) => /Unicode text/.test(e.message),
);
console.log("PASS Windows-1252 and UTF-16 files refused with a plain message");

// Quoting: embedded newlines, commas, doubled quotes, literal inner quotes in
// unquoted cells and blank lines, with the spreadsheet line of each record.
const quoted =
  'h1,h2\r\n"Line one\nline two","A, ""B"""\r\n\r\nAli "Bhai" Khan,O\'Brien\r\n';
assert.deepEqual(parseCsv(quoted), [
  ["h1", "h2"],
  ["Line one\nline two", 'A, "B"'],
  ['Ali "Bhai" Khan', "O'Brien"],
]);
assert.deepEqual(
  csv.parseCsvRecords(quoted).map((r) => r.line),
  [1, 2, 5],
);
assert.throws(() => parseCsv('h\r\n"open'), /line 2/);
assert.throws(() => parseCsv('h\r\n"a"b'), /line 2/);
console.log("PASS quoting, embedded newlines, apostrophes and record lines");

// Preview of hand-made spreadsheet rows.
lists["/villages"] = [
  { id: "v1", tehsil_id: "t1", name: "Sehnsa", sub_area: null },
];
lists["/tehsils"] = [{ id: "t1", district_id: "d1", name: "Kotli" }];
lists["/districts"] = [{ id: "d1", name: "Kotli" }];
const donor = (ref, name, phone, extra = "") =>
  [
    ref,
    name,
    "A+",
    phone,
    "Kotli / Kotli / Sehnsa",
    "1990-01-01",
    "male",
    "eligible",
    extra,
  ].join(",");
const donorHeader = header(spec("blood-donors")).join(",");
const sheet = [
  donorHeader + ",,,",
  donor("d1", urdu, "03001234567"),
  donor("d2", "Ali", "3001234567"),
  donor("d3", "??? ????", "03001234568"),
  donor("d4", "Ali", "3.0012E+09"),
  donor("d5", '"Two\nlines"', "'03001234569"),
  "d6,short",
  donor("d7", "Zain", "03001234570") + ",,",
].join("\r\n");
const rows = await preview(spec("blood-donors"), sheet, "2025-01");
const byRef = Object.fromEntries(rows.map((r) => [r.cells[0], r]));
assert.equal(byRef.d1.error, undefined);
assert.equal(byRef.d1.body.name, urdu);
assert.match(byRef.d2.error, /leading 0/);
assert.match(byRef.d3.error, /question marks/);
assert.match(byRef.d4.error, /converted by a spreadsheet/);
assert.equal(byRef.d5.error, undefined);
assert.equal(byRef.d5.body.phone, "03001234569");
assert.equal(byRef.d5.body.name, "Two\nlines");
assert.match(byRef.d6.error, /column count/);
assert.equal(byRef.d7.error, undefined, "trailing empty cells are ignored");
assert.deepEqual(
  rows.map((r) => r.line),
  [2, 3, 4, 5, 6, 8, 9],
);
// With a BOM the file is known UTF-8, so question marks are kept as typed.
const withBom = await preview(
  spec("blood-donors"),
  "\uFEFF" + sheet,
  "2025-01",
);
assert.equal(withBom.find((r) => r.cells[0] === "d3").error, undefined);
console.log(
  "PASS phones keep leading zeros, lost zeros, scientific notation and question-mark loss flagged per row with lines",
);

// CNIC and B-Form: 13 digits, dashes allowed; a lost leading digit is refused.
lists["/staff"] = [];
const staff = (ref, cnic) =>
  row("staff", [
    ref,
    "Example staff",
    cnic,
    "03000000000",
    "Example",
    "Assistant",
    "2025-01-01",
    "active",
    "6000000",
  ]);
for (const [cnic, ok] of [
  ["12345-1234567-1", true],
  ["1234512345671", true],
  ["234512345671", false],
  ["1.23451E+12", false],
]) {
  const [r] = await preview(spec("staff"), staff("s-" + cnic, cnic), "");
  assert.equal(!r.error, ok, cnic + " " + r.error);
  if (ok) assert.equal(r.body.cnic, "1234512345671");
}
console.log(
  "PASS CNIC with dashes, digits, lost digit and scientific notation",
);

// Numbers: negatives, decimals in integer paisa and malformed values.
lists["/medicines"] = [];
for (const [value, ok] of [
  ["10", true],
  ["-5", false],
  ["1e3", false],
  ["1,000", false],
]) {
  const [r] = await preview(
    spec("medicines"),
    row("medicines", [
      "m" + value,
      "Example",
      "100mg",
      "tablets",
      '"' + value + '"',
    ]),
    "",
  );
  assert.equal(!r.error, ok, value);
}
lists["/payment-accounts"] = [{ id: "a1", name: "Cash in Hand" }];
lists["/patients"] = [{ id: "p1", reg_no: "REG-2025-0001" }];
for (const amount of ["-10000", "0", "10.555", "1,000"]) {
  const [r] = await preview(
    spec("aid"),
    row("aid", [
      "aid" + amount,
      "REG-2025-0001",
      "2025-01-01",
      "ration_other",
      amount,
      "general",
      "cash",
      "Cash in Hand",
      "Example",
      "",
      "false",
      "",
    ]),
    "",
  );
  assert(r.error, amount);
}
console.log("PASS negative, zero, fractional and malformed amounts refused");

// Amounts are written in rupees and sent in paisa.
assert(header(spec("aid")).includes("amount_rupees"));
assert(!header(spec("aid")).some((h) => h.endsWith("_paisa")));
for (const [amount, paisa] of [
  ["2500", 250000],
  ["2500.5", 250050],
  ["2500.50", 250050],
]) {
  const [r] = await preview(
    spec("aid"),
    row("aid", [
      "aid-rupees-" + amount,
      "REG-2025-0001",
      "2025-01-01",
      "ration_other",
      amount,
      "general",
      "cash",
      "Cash in Hand",
      "Example",
      "",
      "false",
      "",
    ]),
    "",
  );
  assert.equal(r.error, undefined, amount);
  assert.equal(r.body.amount_paisa, paisa, amount);
}
console.log("PASS amounts in rupees are converted to paisa on import");

// A file exported before the rupees change has *_paisa headers and paisa values.
{
  const cellsOf = (ref, amount) => [
    ref,
    "REG-2025-0001",
    "2025-01-01",
    "ration_other",
    amount,
    "general",
    "cash",
    "Cash in Hand",
    "Example",
    "",
    "false",
    "",
  ];
  const old = header(spec("aid")).map((h) => h.replace(/_rupees$/, "_paisa"));
  const text = (cells) =>
    [old, cells].map((r) => r.join(",")).join("\r\n") + "\r\n";
  const [r] = await preview(
    spec("aid"),
    text(cellsOf("aid-old-1", "250050")),
    "",
  );
  assert.equal(r.error, undefined);
  assert.equal(r.body.amount_paisa, 250050);
  assert.equal(r.cells[4], "2500.50");
  for (const bad of ["2500.50", "-5", "12a"]) {
    const [e] = await preview(spec("aid"), text(cellsOf("aid-old-x", bad)), "");
    assert.match(e.error ?? "", /older file gives whole paisa/, bad);
  }
  // Mixed or unknown names are still refused.
  await assert.rejects(
    preview(
      spec("aid"),
      text(cellsOf("aid-old-2", "100")).replace("amount_paisa", "amount_pkr"),
      "",
    ),
    /column 5 should be amount_rupees/,
  );
}
console.log("PASS files with the older paisa headers still import");

// Zakat for a family that is not Zakat eligible needs a reason: the aid and medicine
// templates carry a zakat_reason column, sent to the server with the row.
for (const path of ["aid", "issues"])
  assert.equal(header(spec(path)).at(-1), "zakat_reason", path);
const zakat = (ref, reason) =>
  row("aid", [
    ref,
    "REG-2025-0001",
    "2025-01-01",
    "ration_other",
    "10000",
    "zakat",
    "cash",
    "Cash in Hand",
    "Example",
    "",
    "true",
    reason,
  ]);
const [withReason] = await preview(
  spec("aid"),
  zakat("z1", "Synthetic hardship after flood"),
  "",
);
assert(!withReason.error, withReason.error);
assert.equal(withReason.body.zakat_reason, "Synthetic hardship after flood");
assert.match(withReason.warning, /kept in the audit log/);
const [noReason] = await preview(spec("aid"), zakat("z2", ""), "");
assert(!noReason.error, noReason.error);
assert.equal(noReason.body.zakat_reason, null);
assert.match(noReason.warning, /needs a zakat_reason/);
posted.length = 0;
await download(spec("issues"), true, "2025-01");
assert.equal(posted[0].body.columns.at(-1), "zakat_reason");
console.log(
  "PASS Zakat rows carry a zakat_reason column on import, template and export",
);

// Formula text in a cell is kept as text; an exported protective apostrophe is
// removed on the way back in.
const formula = await preview(
  spec("medicines"),
  row("medicines", ["f1", "'=1+1", "'+2", "'@cmd", "10"]) +
    ["f2", "=HYPERLINK(x)", "-2+3", "tabs", "10"].join(",") +
    "\r\n",
  "",
);
assert.deepEqual(
  [formula[0].body.name, formula[0].body.strength, formula[0].body.unit],
  ["=1+1", "+2", "@cmd"],
);
assert.equal(formula[1].body.name, "=HYPERLINK(x)");
console.log(
  "PASS formula-like text imported as text, protective apostrophe removed",
);

// Resume: a row saved earlier is skipped (not an error), so the same file can
// be uploaded again after a stop or a failed write; a repeated reference in
// one file is still an error.
lists["/medicines"] = [{ id: "m-1", name: "Kept" }];
const resume = await preview(
  spec("medicines"),
  row("medicines", ["saved-m1", "Kept", "1mg", "tablets", "1"]) +
    "r2,New,2mg,tablets,1\r\nr2,New again,3mg,tablets,1\r\n",
  "",
);
assert.deepEqual(
  resume.map((r) => [r.saved ?? false, r.note, r.error]),
  [
    [true, "Already imported", undefined],
    [false, undefined, undefined],
    [false, undefined, "This record number is used twice in this file"],
  ],
);
lists["/medicines"] = [];
console.log(
  "PASS rows saved earlier are skipped on resume; repeated references refused",
);

// Headers: wrong order names the column; nothing is previewed.
await assert.rejects(
  preview(
    spec("medicines"),
    "source_ref,strength,name,unit,low_threshold\r\nx,a,b,c,1",
    "",
  ),
  /column 2 should be name/,
);
console.log("PASS header mismatch names the first wrong column");

// Lab reports: missing media is a row error; old attachments with no saved
// filename export under a clear placeholder instead of an empty name.
lists["/lab-test-types"] = [{ id: "c1", name: "CBC" }];
lists["/lab-metrics"] = [
  { id: "m1", test_type_id: "c1", name: "Hb", unit: "g/dL" },
];
lists["/lab-reports"] = [];
const report = row("lab-reports", [
  "r1",
  "REG-2025-0001",
  "CBC",
  "2025-02-01",
  "Example lab",
  "scan.pdf",
  "",
  '"[{""metric"":""Hb (g/dL)"",""value"":9}]"',
  "",
]);
const [missing] = await preview(spec("lab-reports"), report, "", []);
assert.match(missing.error, /matching PDF/);
const [found] = await preview(spec("lab-reports"), report, "", [
  new File(["%PDF-1.4"], "scan.pdf", { type: "application/pdf" }),
]);
assert.equal(found.error, undefined);
lists["/lab-reports"] = [
  {
    id: "lr1",
    patient_id: "p1",
    test_type_id: "c1",
    test_date: "2024-01-01",
    lab_name: "Old lab",
    media_ids: ["0a1b2c3d-0000-4000-8000-000000000001", "named"],
    values: [{ metric_id: "m1", value: 9 }],
  },
];
lists["/patients/p1"] = {
  metrics: lists["/lab-metrics"],
  documents: [
    {
      id: "0a1b2c3d-0000-4000-8000-000000000001",
      original_name: null,
      mime: "image/jpeg",
    },
    { id: "named", original_name: "report.pdf", mime: "application/pdf" },
  ],
};
posted.length = 0;
await download(spec("lab-reports"), false, "");
assert.equal(posted.length, 1);
assert.equal(posted[0].body.rows[0][5], "unnamed-0a1b2c3d.jpg|report.pdf");
console.log(
  "PASS missing media refused; unnamed old attachments exported with a placeholder",
);

// A record that cannot be exported names its row and reference, keeps its
// contents out of the message and writes no file.
lists["/lab-reports"][0].values = [{ metric_id: "retired", value: 9 }];
lists["/lab-reports"].unshift({
  ...lists["/lab-reports"][0],
  id: "lr0",
  values: [{ metric_id: "m1", value: 7 }],
});
lists["/lab-reports"][1].lab_name = "Secret Lab Name";
posted.length = 0;
await assert.rejects(download(spec("lab-reports"), false, ""), (e) => {
  assert.match(e.message, /source row 2/);
  assert.match(e.message, /saved-lr1/);
  assert.match(e.message, /No file was written/);
  assert.doesNotMatch(e.message, /Secret|Old lab|REG-|Hb/);
  return true;
});
assert.equal(posted.length, 0);
console.log(
  "PASS failed record export names the row without contents and writes no file",
);

async function roundTrip(path, month = "") {
  posted.length = 0;
  await download(spec(path), false, month);
  const { columns, rows } = posted[0].body;
  lists["/" + path] = [];
  const result = await preview(
    spec(path),
    [columns, ...rows].map((r) => r.join(",")).join("\r\n"),
    month,
  );
  for (const r of result) assert.equal(r.error, undefined);
  return result.map((r) => r.body);
}
lists["/staff"] = [{ id: "s", staff_code: "STF-1" }];
const statuses = [
  "present",
  "absent",
  "paid_leave",
  "half_day",
  "public_holiday",
  "weekly_off",
];
lists["/attendance"] = statuses.map((status, i) => ({
  id: "day" + i,
  staff_id: "s",
  work_date: "2025-01-0" + (i + 1),
  status,
}));
assert.deepEqual(
  (await roundTrip("attendance", "2025-01")).map((r) => r.status),
  statuses,
);
lists["/transfusions"] = [
  {
    id: "cancel",
    patient_id: "p1",
    due_on: "2025-01-01",
    cancelled_at: "2024-12-31",
  },
  { id: "open", patient_id: "p1", due_on: "2025-01-02" },
];
assert.deepEqual(
  (await roundTrip("transfusions")).map((r) => r.due_on),
  ["2025-01-02"],
);
lists["/districts"] = [{ id: "d", name: "District" }];
lists["/tehsils"] = [{ id: "t", district_id: "d", name: "Town" }];
lists["/villages"] = [{ id: "v", tehsil_id: "t", name: "Village" }];
const patientSpec = spec("patients");
const sample = Object.fromEntries(
  patientSpec.fields.map((f, i) => [
    f.replace(/[#!?]/g, ""),
    patientSpec.example[i],
  ]),
);
const profile = {
  patient: { ...sample, village_id: "v", created_at: "2025-01-01T00:00:00Z" },
  family: {},
  support: null,
  history: [],
};
lists["/patients"] = [{ id: "future" }, { id: "empty" }];
lists["/patients/future"] = {
  ...profile,
  history: [
    { effective_on: "2031-03-01", reason: "Later", free_medicines: false },
    { effective_on: "2031-02-01", reason: "Future", free_medicines: true },
    { effective_on: "2031-02-01", reason: "Older", free_medicines: false },
  ],
};
lists["/patients/empty"] = profile;
const exported = await roundTrip("patients");
assert.deepEqual(
  exported.map((r) => [r.support.effective_on, r.support.free_medicines]),
  [
    ["2031-02-01", true],
    ["2025-01-01", false],
  ],
);
console.log(
  "PASS all attendance codes, cancelled bookings excluded, future and empty support",
);
