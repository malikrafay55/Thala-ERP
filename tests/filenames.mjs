// Saved PDF names of every print preview (document.title), checked against the vectors the
// Rust print_parts test reads, plus the export name vectors both languages share.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  exportStem,
  printParts,
  printTitle,
} from "../src/shared/format/exportName.ts";

const titles = JSON.parse(
  await readFile(
    new URL("./fixtures/print-titles.json", import.meta.url),
    "utf8",
  ),
);
for (const c of titles.cases) {
  assert.equal(
    exportStem(printParts(c.kind, c.fields)),
    c.name,
    JSON.stringify(c),
  );
  assert.equal(printTitle(c.kind, c.fields), c.name, JSON.stringify(c));
}
console.log(
  "PASS print file names match the shared vectors (" +
    titles.cases.length +
    " cases)",
);

const names = JSON.parse(
  await readFile(
    new URL("./fixtures/export-names.json", import.meta.url),
    "utf8",
  ),
);
for (const c of names.cases)
  assert.equal(exportStem(c.parts), c.name, JSON.stringify(c.parts));
console.log(
  "PASS export file names match the shared vectors (" +
    names.cases.length +
    " cases)",
);

// Server-built parts (receipts, salary slips) go through the same sanitizer unchanged.
assert.equal(
  printTitle("", undefined, [
    "Sana Traders",
    "RCP/7",
    "Donation Receipt",
    "2026-12-22",
  ]),
  "Sana_Traders_RCP7_Donation_Receipt_2026-12-22",
);
assert.equal(printTitle("", undefined, []), "Export");
console.log("PASS server file name parts are sanitized like the screens");
