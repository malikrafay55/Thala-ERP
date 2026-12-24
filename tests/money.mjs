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

// Cash book month: money moved between accounts is not money received or spent, and with
// every fund shown each fund keeps its own balance (a Zakat donation stays Zakat).
const { cashMonth, fundBalances } =
  await import("../src/features/accounting/cashbook.ts");
const voucher = (id, kind, fund, amount, extra = {}) => ({
  id,
  created_at: "2026-12-01T00:00:0" + id.length + "Z",
  voucher_no: id,
  posted_on: "2026-12-0" + (extra.day ?? 2),
  kind,
  fund,
  amount_paisa: amount,
  void_reason: null,
  account_id: extra.account ?? "cash",
  ...extra,
});
const month = [
  voucher("d1", "income", "zakat", 500000, { day: 2 }),
  voucher("d2", "income", "general", 100000, { day: 3 }),
  voucher("t1", "transfer_out", "general", 40000, { day: 4 }),
  voucher("t2", "transfer_in", "general", 40000, { day: 4, account: "bank" }),
  voucher("e1", "expense", "general", 25000, { day: 5 }),
  voucher("x1", "expense", "general", 99999, { day: 6, void_reason: "typo" }),
  voucher("n1", "noncash", "general", 70000, { day: 7 }),
];
const all = cashMonth(month, 10000, "2026-12-01");
assert.equal(all.received, 600000);
assert.equal(all.spent, 25000);
assert.equal(all.movedIn, 40000);
assert.equal(all.movedOut, 40000);
assert.equal(all.end, 10000 + 600000 - 25000);
assert.equal(all.lines.length, month.length + 1);
assert.equal(all.lines.at(-1).balance, all.end);
// One account: the move out lowers its balance without counting as spending.
const cash = cashMonth(
  month.filter((v) => v.account_id === "cash"),
  10000,
  "2026-12-01",
);
assert.equal(cash.spent, 25000);
assert.equal(cash.movedOut, 40000);
assert.equal(cash.movedIn, 0);
assert.equal(cash.end, 10000 + 600000 - 25000 - 40000);
const balances = [
  {
    account_id: "cash",
    account: "Cash",
    fund: "general",
    balance_paisa: 45000,
  },
  { account_id: "cash", account: "Cash", fund: "zakat", balance_paisa: 500000 },
  {
    account_id: "bank",
    account: "Bank",
    fund: "general",
    balance_paisa: 40000,
  },
];
assert.deepEqual(fundBalances(balances, ["general", "sadaqah", "zakat"]), [
  { fund: "general", balance: 85000 },
  { fund: "sadaqah", balance: 0 },
  { fund: "zakat", balance: 500000 },
]);
assert.deepEqual(
  fundBalances(balances, ["general", "zakat"], "bank").map((x) => x.balance),
  [40000, 0],
);
console.log(
  "PASS cash book month: transfers apart from money in and out, each fund's balance kept",
);
