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

// Cash book summary: each fund's money in and out leaves moves and cancelled entries out;
// the share bar gives a below-zero fund no room.
const { fundFlows, shares } =
  await import("../src/features/accounting/cashbook.ts");
assert.deepEqual(fundFlows(month, ["general", "zakat"]), [
  { fund: "general", received: 100000, spent: 25000 },
  { fund: "zakat", received: 500000, spent: 0 },
]);
assert.deepEqual(
  shares([
    { fund: "general", balance: 30000 },
    { fund: "sadaqah", balance: -5000 },
    { fund: "zakat", balance: 10000 },
  ]).map((x) => x.share),
  [0.75, 0, 0.25],
);
assert.deepEqual(
  shares([{ fund: "general", balance: 0 }]).map((x) => x.share),
  [0],
);
console.log("PASS cash book summary: money in and out by fund, fund shares");

// Donors: months still short on a pledge, last gift and year total, list filters.
const { monthRun, pledgeState, donorGiving, monthGiving, donorMix, inFilter } =
  await import("../src/features/donations/giving.ts");
assert.equal(monthRun("2026-11", 1), "November 2026");
assert.equal(monthRun("2026-10", 2), "October and November 2026");
assert.equal(monthRun("2025-12", 2), "December 2025 and January 2026");
assert.equal(monthRun("2026-09", 3), "September, October and November 2026");
assert.equal(monthRun("2026-07", 5), "July to November 2026");
assert.equal(monthRun("2025-11", 4), "November 2025 to February 2026");
const donor = (id, extra = {}) => ({
  id,
  name: id,
  kind: "one_time",
  pledge_paisa: 0,
  pledge_start: null,
  pledge_end: null,
  ...extra,
});
const haji = donor("haji", {
  kind: "monthly",
  pledge_paisa: 1000000,
  pledge_start: "2026-10-01",
});
const today = "2026-12-27";
// October and November due (PKR 20,000), PKR 5,000 given: both months still short.
const behind = pledgeState(
  haji,
  { donor_id: "haji", name: "haji", due_paisa: 2000000, paid_paisa: 500000 },
  today,
);
assert.equal(behind.kind, "behind");
assert.equal(behind.short, 1500000);
assert.equal(behind.months, "October and November 2026");
// Half a month short is still one month.
assert.equal(
  pledgeState(
    haji,
    { donor_id: "haji", name: "haji", due_paisa: 2000000, paid_paisa: 1500000 },
    today,
  ).months,
  "November 2026",
);
// A pledge that ended in October: the short month is October, not the month before today.
assert.equal(
  pledgeState(
    { ...haji, pledge_end: "2026-10-31" },
    { donor_id: "haji", name: "haji", due_paisa: 1000000, paid_paisa: 0 },
    today,
  ).months,
  "October 2026",
);
assert.equal(pledgeState(haji, undefined, today).kind, "ok");
assert.equal(pledgeState(donor("nadia"), undefined, today).kind, "none");
assert.equal(
  pledgeState({ ...haji, pledge_end: "2026-11-30" }, undefined, today).kind,
  "none",
);
const gift = (id, donor_id, on, amount, extra = {}) => ({
  id,
  donor_id,
  received_on: on,
  created_at: on + "T10:00:00Z",
  amount_paisa: amount,
  fund: "general",
  method: "cash",
  voided: false,
  ...extra,
});
const year = [
  gift("g1", "haji", "2026-12-17", 500000, { fund: "zakat" }),
  gift("g2", "haji", "2026-12-20", 900000, { voided: true }),
  gift("g3", "haji", "2026-11-02", 300000),
  gift("g4", "nadia", "2026-12-15", 7500000, { fund: "sadaqah" }),
  gift("g5", "nadia", "2026-12-15", 200000, {
    method: "in_kind",
    created_at: "2026-12-15T11:00:00Z",
  }),
];
const given = donorGiving(year);
assert.equal(given.get("haji").last_on, "2026-12-17");
assert.equal(given.get("haji").last_fund, "zakat");
assert.equal(given.get("haji").year_paisa, 800000);
// Two gifts on one day: the later entry is the last gift; in kind stays out of the total.
assert.equal(given.get("nadia").last_method, "in_kind");
assert.equal(given.get("nadia").year_paisa, 7500000);
assert.equal(given.has("nobody"), false);
assert.deepEqual(monthGiving(year, "2026-12-01"), {
  total: 8000000,
  donors: 2,
  byFund: { zakat: 500000, sadaqah: 7500000 },
});
assert.deepEqual(
  donorMix(
    [haji, donor("nadia"), donor("trust", { kind: "institutional" })],
    today,
  ),
  { regular: 1, oneOff: 2, pledged: 1000000 },
);
assert.equal(inFilter("regular", haji, behind, today), true);
assert.equal(inFilter("one_off", haji, behind, today), false);
assert.equal(inFilter("behind", haji, behind, today), true);
assert.equal(inFilter("behind", haji, { kind: "ok" }, today), false);
assert.equal(inFilter("all", donor("nadia"), { kind: "none" }, today), true);
console.log(
  "PASS donors: pledge months behind, last gift and year total, month by fund, filters",
);
