import assert from "node:assert/strict";
import { decimalPkr, toPaisa } from "../src/shared/api/money.ts";
for (const value of [
  0,
  1,
  99,
  100,
  100001,
  Number.MAX_SAFE_INTEGER - 1,
  Number.MAX_SAFE_INTEGER,
]) {
  assert.equal(toPaisa(decimalPkr(value)), value);
}
assert.equal(decimalPkr(-1, true), "-0.01");
assert.equal(decimalPkr(-123456, true), "-1,234.56");
assert.equal(
  decimalPkr(Number.MAX_SAFE_INTEGER, true),
  "90,071,992,547,409.91",
);
for (const text of ["90071992547409.92", "1e5", "1.999", "1.2.3", "-1"])
  assert.throws(() => toPaisa(text));
// Decimal text converts without floating point: these all round wrongly through Number * 100.
for (const [text, paisa] of [
  ["0.29", 29],
  ["0.57", 57],
  ["1.00", 100],
  ["1234.56", 123456],
  ["4.35", 435],
  ["90071992547409.91", Number.MAX_SAFE_INTEGER],
  ["0", 0],
  ["0.5", 50],
  ["7.", 700],
])
  assert.equal(toPaisa(text), paisa);
assert.notEqual(Math.floor(Number("0.29") * 100), 29);
for (const [paisa, text] of [
  [5, "0.05"],
  [-5, "-0.05"],
  [-99, "-0.99"],
  [-100, "-1.00"],
  [1000000000000, "10,000,000,000.00"],
  [-Number.MAX_SAFE_INTEGER, "-90,071,992,547,409.91"],
])
  assert.equal(decimalPkr(paisa, true), text);
for (const bad of [0.5, -0.1, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity])
  assert.throws(() => decimalPkr(bad));
console.log("PASS paisa precision, formatting and range");
