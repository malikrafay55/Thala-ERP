import { readFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { navTo } from "./nav.mjs";

/** Today in Karachi, as the desk writes it into file names. */
const today = () => new Date(Date.now() + 18000000).toISOString().slice(0, 10);
/**
 * The file name the desk saves for the chosen dataset: its plain name, the
 * kind of file and today's date, such as "Medicines_template_2026-12-22.csv".
 */
export async function csvName(select, kind = "") {
  const label = (await select.locator("option:checked").textContent()).trim();
  return (
    [label, kind, today()].filter(Boolean).join(" ").replace(/\s+/g, "_") +
    ".csv"
  );
}

export async function exerciseCsv(page, dir) {
  await navTo(page, "Data import and export");
  const panel = page.locator(".csv-desk");
  const choose = panel.locator("select");
  // The screen loads on demand: wait for its list before reading the record types.
  await choose.locator("option").first().waitFor({ state: "attached" });
  const paths = await choose
    .locator("option")
    .evaluateAll((xs) => xs.map((x) => x.value));
  assert(paths.length >= 25, "record types listed: " + paths.length);
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const problems = [];
  let reg;
  for (const path of paths) {
    await choose.selectOption(path);
    if (path === "attendance")
      await panel.locator("[type=month]").fill("2025-01");
    await button("Download template").click();
    const file = await csvName(choose, "template");
    await panel.getByText("Saved " + file, { exact: true }).waitFor();
    let text = (await readFile(join(dir, file), "utf8"))
      .replace("EXAMPLE-REMOVE", "qa-" + path)
      .replaceAll(
        "Kotli / Kotli / Example",
        "Example District / Example Tehsil / Example Village / North",
      )
      .replaceAll("REG-2025-0001", () => {
        assert(reg, "Import the patient before " + path);
        return reg;
      });
    if (path === "lab-reports")
      await panel.locator("[multiple]").setInputFiles({
        name: "example.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4 synthetic"),
      });
    const input = panel.locator("input[accept^='.csv']");
    const upload = async (content) => {
      await input.setInputFiles({
        name: file,
        mimeType: "text/csv",
        buffer: Buffer.from(content),
      });
      await panel.locator("fieldset:not([disabled])").waitFor();
    };
    await upload(text);
    if (path === "aid")
      await panel
        .getByText("No voucher will be created.", { exact: true })
        .waitFor();
    if (await button("Confirm import").isEnabled({ timeout: 3000 })) {
      await button("Confirm import").click();
      await panel.locator("fieldset:not([disabled])").waitFor();
    }
    const status = await panel
      .locator("tbody td:nth-child(2)")
      .first()
      .textContent();
    if (status !== "Saved") {
      problems.push([path, status]);
      console.log("FAIL", path, status);
      continue;
    }
    await button("Download records").click();
    const records = await csvName(choose);
    await panel.getByText("Saved " + records, { exact: true }).waitFor();
    const saved = await readFile(join(dir, records), "utf8");
    assert(saved.includes('"saved-'), path);
    if (path === "patients") {
      // Use the saved patient, even when the runner and Karachi disagree on the year.
      const match = saved.match(/"saved-REG(\d{4})(\d{4,})"/);
      assert(match, "Patient export should contain its registration reference");
      reg = "REG-" + match[1] + "-" + match[2];
    }
    await upload(text);
    assert(await button("Confirm import").isDisabled(), path);
    console.log("PASS import, persisted export and retry", path);
  }
  assert.deepEqual(problems, []);
}

/** Deterministic record ID the desk sends as the Idempotency-Key for a row. */
function tokenFor(path, source) {
  const bytes = createHash("sha256")
    .update("csv/" + path + "/" + source)
    .digest();
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return bytes
    .subarray(0, 16)
    .toString("hex")
    .replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}

/**
 * Mock spreadsheet files through the real desk and API: Urdu with and without
 * a BOM, an Excel ANSI file, lost leading zeros, formula text on export, a
 * stale preview, a response lost after commit, stop and resume, persisted IDs,
 * voucher counts and audit entries.
 */
export async function exerciseCsvEdges(page, dir) {
  const panel = page.locator(".csv-desk");
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const choose = panel.locator("select");
  const input = panel.locator("input[accept^='.csv']");
  const idle = () => panel.locator("fieldset:not([disabled])").waitFor();
  const status = panel.getByRole("status");
  const upload = async (content, name = "input.csv") => {
    await input.setInputFiles({
      name,
      mimeType: "text/csv",
      buffer: Buffer.isBuffer(content) ? content : Buffer.from(content),
    });
    await idle();
  };
  const results = () =>
    panel
      .locator("tbody td:nth-child(2)")
      .evaluateAll((xs) => xs.map((x) => x.textContent));
  let bearer = "";
  page.on("request", (r) => {
    const value = r.headers().authorization;
    if (value) bearer = value;
  });
  const base = await page.evaluate(() => window.__CLINIC__.url);
  const api = async (path) => {
    const r = await page.request.get(base + path, {
      headers: { authorization: bearer },
    });
    assert(r.ok(), path + " " + r.status());
    return r.json();
  };
  const every = async (path) => {
    const rows = [];
    let cursor = "";
    do {
      const sep = path.includes("?") ? "&" : "?";
      const body = await api(
        path +
          sep +
          "limit=100" +
          (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
      );
      rows.push(...body.data);
      cursor = body.meta?.next_cursor ?? "";
    } while (cursor);
    return rows;
  };
  const BOM = "\uFEFF";
  const medicines = "source_ref,name,strength,unit,low_threshold\r\n";

  // Urdu without and with a BOM, then export and reimport the saved records.
  await choose.selectOption("medicines");
  await upload(medicines + "urdu-1,دوائی الف,100mg,گولیاں,10\r\n");
  assert.deepEqual(await results(), ["Pending"]);
  await button("Confirm import").click();
  await panel.getByText(/Import complete/).waitFor();
  await upload(BOM + medicines + "urdu-2,دوائی ب,200mg,گولیاں,10\r\n");
  await button("Confirm import").click();
  await panel.getByText(/Import complete/).waitFor();
  await button("Download records").click();
  const medicinesFile = await csvName(choose);
  await panel.getByText("Saved " + medicinesFile, { exact: true }).waitFor();
  const exported = await readFile(join(dir, medicinesFile));
  assert.equal(exported.subarray(0, 3).toString("hex"), "efbbbf");
  for (const cell of ['"دوائی الف"', '"دوائی ب"', '"گولیاں"'])
    assert(exported.toString().includes(cell), cell);
  await upload(exported);
  assert((await results()).every((x) => x === "Already imported"));
  assert(await button("Confirm import").isDisabled());
  console.log(
    "PASS Urdu import with and without BOM, UTF-8 BOM export and reimport skipped",
  );

  // An Excel "CSV (Comma delimited)" save (Windows-1252) is refused clearly;
  // question marks left by such a save are flagged per row.
  await upload(
    Buffer.concat([
      Buffer.from(medicines + "ansi-1,Jos"),
      Buffer.from([0xe9]),
      Buffer.from(",100mg,tablets,10\r\n"),
    ]),
  );
  await status.getByText(/not saved as UTF-8/).waitFor();
  assert.equal(await panel.locator("tbody tr").count(), 0);
  assert.equal(await button("Confirm import").count(), 0);
  await upload(medicines + "ansi-2,??? ????,100mg,tablets,10\r\n");
  await panel
    .getByText(/question marks where letters may have been lost/)
    .waitFor();
  assert(await button("Confirm import").isDisabled());
  console.log(
    "PASS Windows-1252 file refused with a plain message; lost letters flagged, nothing saved",
  );

  // Phone numbers: a quoted number keeps its leading zero end to end; a number
  // a spreadsheet stripped is refused.
  await choose.selectOption("financial-donors");
  const donors =
    "source_ref,name,phone,email,city,country,kind,pledge_rupees,pledge_start,pledge_end,district,district_tehsil,district_tehsil_village\r\n";
  await upload(donors + "fd-zero,Zero Donor,3001234567,,,,one_time,0,,,,,\r\n");
  await panel.getByText(/lost its leading 0/).waitFor();
  await upload(
    donors + 'fd-kept,Kept Donor,"03001234567",,,,one_time,0,,,,,\r\n',
  );
  await button("Confirm import").click();
  await panel.getByText(/Import complete/).waitFor();
  await button("Download records").click();
  const donorsFile = await csvName(choose);
  await panel.getByText("Saved " + donorsFile, { exact: true }).waitFor();
  assert(
    (await readFile(join(dir, donorsFile), "utf8")).includes(
      '"Kept Donor","03001234567"',
    ),
  );
  console.log(
    "PASS leading zeros kept on import and export; stripped zero refused",
  );

  // Formula-like text and embedded newlines are stored as text, exported with
  // a protective apostrophe and read back unchanged.
  await choose.selectOption("medicines");
  await upload(
    medicines +
      'formula-1,"=HYPERLINK(""http://example.invalid"",""x"")",+1,@SUM(A1),10\r\n' +
      'formula-2,"Two\nlines",-2+3,tablets,10\r\n',
  );
  assert.deepEqual(await results(), ["Pending", "Pending"]);
  await button("Confirm import").click();
  await panel.getByText(/Import complete/).waitFor();
  await button("Download records").click();
  await panel.getByText("Saved " + medicinesFile, { exact: true }).waitFor();
  const guarded = await readFile(join(dir, medicinesFile), "utf8");
  for (const cell of [
    '"\'=HYPERLINK(""http://example.invalid"",""x"")"',
    '"\'+1"',
    '"\'@SUM(A1)"',
    '"\'-2+3"',
  ])
    assert(guarded.includes(cell), cell + " in export");
  assert(!/(^|,)"[=+@]/m.test(guarded), "no unguarded formula cell");
  const names = (await every("/medicines")).map((m) => m.name);
  assert(names.includes('=HYPERLINK("http://example.invalid","x")'));
  await upload(guarded);
  await panel
    .locator("tbody td")
    .getByText('=HYPERLINK("http://example.invalid","x")', { exact: true })
    .waitFor();
  assert((await results()).every((x) => x === "Already imported"));
  console.log(
    "PASS formula text exported with a protective apostrophe and read back unchanged; embedded newline kept",
  );

  // A preview goes stale when the dataset changes.
  await upload(medicines + "stale-1,Stale,1mg,tablets,1\r\n");
  assert.equal(await panel.locator("tbody tr").count(), 1);
  await choose.selectOption("accounts");
  assert.equal(await panel.locator("tbody tr").count(), 0);

  // Vouchers: the first response is lost after commit, the same file is
  // uploaded again (saved row skipped), the import is stopped after the
  // current record, unsaved rows exported, and resumed.
  await choose.selectOption("vouchers");
  const vouchers =
    "source_ref,posted_on,account_name,fund,amount_rupees,expense_category,payee,notes\r\n" +
    [1, 2, 3, 4]
      .map(
        (n) =>
          `csv-v${n},2025-01-0${n},Cash in Hand,general,${n}00,Rent,CSV payee ${n},`,
      )
      .join("\r\n") +
    "\r\n";
  const refs = [1, 2, 3, 4].map((n) => "csv-v" + n);
  const writes = [];
  let lose = true;
  let release, started;
  const blocked = new Promise((resolve) => (release = resolve));
  const writing = new Promise((resolve) => (started = resolve));
  const handler = async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    const payee = request.postDataJSON().payee;
    writes.push(payee);
    if (lose) {
      // Commit on the server, then drop the answer.
      lose = false;
      await route.fetch();
      return route.abort("connectionreset");
    }
    if (payee === "CSV payee 2") {
      started();
      await blocked;
    }
    if (payee === "CSV payee 4") {
      // Another session finished this row after the preview (same key).
      const again = await page.request.post(request.url(), {
        headers: request.headers(),
        data: request.postData(),
      });
      assert(again.ok(), "replayed write " + again.status());
    }
    return route.continue();
  };
  await page.route("**/api/v1/vouchers", handler);
  try {
    await upload(vouchers);
    await button("Confirm import").click();
    await panel.getByText(/Stopped. Correct the failed record/).waitFor();
    assert.equal((await results())[0] !== "Pending", true);
    await button("Export unsaved rows").click();
    await panel.getByText(/Unsaved rows exported/).waitFor();
    const unsaved = await readFile(
      join(dir, await csvName(choose, "unsaved rows")),
      "utf8",
    );
    assert.equal(unsaved.trim().split("\r\n").length, 5, "all four unsaved");
    await upload(vouchers);
    assert.deepEqual(await results(), [
      "Already imported",
      "Pending",
      "Pending",
      "Pending",
    ]);
    await button("Confirm import").click();
    await writing;
    await button("Stop after current record").click();
    release();
    await panel.getByText(/Stopped after the current record/).waitFor();
    assert.deepEqual(await results(), [
      "Already imported",
      "Saved",
      "Pending",
      "Pending",
    ]);
    await button("Export unsaved rows").click();
    await panel.getByText(/Unsaved rows exported/).waitFor();
    const rest = await readFile(
      join(dir, await csvName(choose, "unsaved rows")),
      "utf8",
    );
    assert.equal(rest.trim().split("\r\n").length, 3);
    assert(rest.includes('"csv-v3"') && rest.includes('"csv-v4"'));
    assert(!rest.includes('"csv-v2"'));
    await button("Confirm import").click();
    await panel.getByText(/Import complete/).waitFor();
  } finally {
    release();
    await page.unroute("**/api/v1/vouchers", handler);
  }
  assert.deepEqual(writes, [
    "CSV payee 1",
    "CSV payee 2",
    "CSV payee 3",
    "CSV payee 4",
  ]);
  const saved = (await every("/vouchers")).filter((v) =>
    String(v.payee).startsWith("CSV payee"),
  );
  assert.equal(saved.length, 4, "one voucher per row");
  assert.deepEqual(
    saved.map((v) => v.id).sort(),
    refs.map((r) => tokenFor("vouchers", r)).sort(),
    "persisted IDs are the row keys",
  );
  for (const v of saved) {
    const audit = (
      await api("/audit-logs?module=accounting&record_id=" + v.id)
    ).data.filter((a) => a.action === "CREATE");
    assert.equal(audit.length, 1, "one creation audit entry for " + v.payee);
  }
  await upload(vouchers);
  assert((await results()).every((x) => x === "Already imported"));
  console.log(
    "PASS lost response, stale preview replay, stop, export unsaved, resume: 4 vouchers, IDs match row keys, one audit entry each",
  );
}
