import type { Balance, Voucher } from "../../shared/api/generated";

/** Money in counts up, money out counts down; an in-kind gift touches no account. */
export function delta(v: Voucher) {
  if (v.void_reason || v.kind === "noncash") return 0;
  return v.kind === "expense" || v.kind === "transfer_out"
    ? -v.amount_paisa
    : v.amount_paisa;
}
export const isTransfer = (v: Voucher) =>
  v.kind === "transfer_in" || v.kind === "transfer_out";

export type Line = { id: string; v?: Voucher; balance: number; date: string };

/**
 * The month's lines with the running balance, and its totals. Money moved between
 * accounts is not money received or spent: it is counted on its own (`movedIn`,
 * `movedOut`), so the closing balance is start + received - spent + movedIn - movedOut.
 */
export function cashMonth(vouchers: Voucher[], start: number, first: string) {
  const rows = [...vouchers].sort(
    (a, b) =>
      a.posted_on.localeCompare(b.posted_on) ||
      a.created_at.localeCompare(b.created_at) ||
      a.voucher_no.localeCompare(b.voucher_no),
  );
  let balance = start,
    received = 0,
    spent = 0,
    movedIn = 0,
    movedOut = 0;
  const lines: Line[] = [
    { id: "opening", balance: start, date: first },
    ...rows.map((v) => {
      const d = delta(v);
      balance += d;
      if (isTransfer(v)) {
        if (d > 0) movedIn += d;
        else movedOut -= d;
      } else if (d > 0) received += d;
      else spent -= d;
      return { id: v.id, v, balance, date: v.posted_on };
    }),
  ];
  return { lines, received, spent, movedIn, movedOut, end: balance };
}

/** Balance of each fund (General, Sadaqah, Zakat), in one account or all of them. */
export function fundBalances(
  rows: Balance[] | undefined,
  funds: readonly string[],
  accountId = "",
) {
  return funds.map((fund) => ({
    fund,
    balance: (rows ?? [])
      .filter(
        (b) => b.fund === fund && (!accountId || b.account_id === accountId),
      )
      .reduce((n, b) => n + b.balance_paisa, 0),
  }));
}

/** Money received and spent in each fund over the vouchers given (moves between accounts and
 * in-kind gifts left out, cancelled entries do not count). */
export function fundFlows(vouchers: Voucher[], funds: readonly string[]) {
  return funds.map((fund) => {
    let received = 0,
      spent = 0;
    for (const v of vouchers) {
      if (v.fund !== fund || isTransfer(v)) continue;
      const d = delta(v);
      if (d > 0) received += d;
      else spent -= d;
    }
    return { fund, received, spent };
  });
}

/** Each fund's share of the money, for a proportion bar: below-zero funds take no room. */
export function shares(balances: { fund: string; balance: number }[]) {
  const total = balances.reduce((n, b) => n + Math.max(0, b.balance), 0);
  return balances.map((b) => ({
    fund: b.fund,
    share: total > 0 ? Math.max(0, b.balance) / total : 0,
  }));
}
