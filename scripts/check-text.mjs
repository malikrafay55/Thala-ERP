// Text guard: fails on mojibake (UTF-8 read as Windows-1252) in src/ and tests/, and on the
// middle dot separator in UI source under src/. Em-dash separators are allowed only in the files
// and counts listed in EM_DASH_ALLOWLIST below; each milestone that rewrites a screen removes its
// entry, and the list must be empty before release.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const TEXT = /\.(tsx?|mjs|js|css|html|json|md)$/;
const SKIP = new Set(["node_modules", "dist", "generated"]);
// Sequences that only appear when UTF-8 text was decoded as Windows-1252 or Latin-1.
const MOJIBAKE =
  /\u00e2\u20ac|\u00c3[\u0080-\u00bf\u2018-\u203a]|\u00c2[\u00a0-\u00bf]/;
const MIDDLE_DOT = /\u00b7/;
// Native date inputs follow the browser locale (mm/dd/yyyy on en-US); forms use DateField.
const NATIVE_DATE = /type=["']date["']|type:\s*["']date["']/;
const EM_DASH = /\u2014/g;
const EM_DASH_ALLOWLIST = {};

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (TEXT.test(name)) yield path;
  }
}

const problems = [];
for (const top of ["src", "tests"]) {
  for (const path of walk(join(root, top))) {
    const rel = relative(root, path).split(sep).join("/");
    const text = readFileSync(path, "utf8");
    const lines = text.split("\n");
    lines.forEach((line, i) => {
      if (MOJIBAKE.test(line))
        problems.push(
          `${rel}:${i + 1}: garbled characters (mojibake): ${line.trim()}`,
        );
      if (top === "src" && NATIVE_DATE.test(line))
        problems.push(
          `${rel}:${i + 1}: native date input; use DateField (dd/mm/yyyy)`,
        );
      if (top === "src" && MIDDLE_DOT.test(line))
        problems.push(
          `${rel}:${i + 1}: middle dot separator; use a comma or a line break`,
        );
    });
    if (top === "src") {
      const dashes = (text.match(EM_DASH) ?? []).length;
      const allowed = EM_DASH_ALLOWLIST[rel] ?? 0;
      if (dashes > allowed)
        problems.push(
          `${rel}: ${dashes} em dash(es), ${allowed} allowed; use a comma, a line break or "Not recorded"`,
        );
    }
  }
}

if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`check:text found ${problems.length} problem(s)`);
  process.exit(1);
}
console.log("check:text 0 problems");
