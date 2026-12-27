import type {
  Donation,
  FinancialDonor,
  Pledge,
} from "../../shared/api/generated";

// Kept free of runtime imports so tests/money.mjs can load it directly.
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "2026-10" plus n months. */
function addMonths(month: string, n: number) {
  const [y, m] = month.split("-").map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}
const name = (month: string) => MONTHS[Number(month.slice(5, 7)) - 1];

/**
 * A run of months in words, the year said once where it can be: "November 2026",
 * "October and November 2026", "December 2025 and January 2026",
 * "September, October and November 2026", and from four months on "July to November 2026".
 */
export function monthRun(first: string, count: number): string {
  if (count < 1) return "";
  const last = addMonths(first, count - 1);
  const year = (m: string) => m.slice(0, 4);
  const sameYear = year(first) === year(last);
  if (count === 1) return `${name(first)} ${year(first)}`;
  if (count > 3)
    return sameYear
      ? `${name(first)} to ${name(last)} ${year(last)}`
      : `${name(first)} ${year(first)} to ${name(last)} ${year(last)}`;
  const all = Array.from({ length: count }, (_, i) => addMonths(first, i));
  if (!sameYear)
    return (
      all
        .slice(0, -1)
        .map((m) => `${name(m)} ${year(m)}`)
        .join(", ") + ` and ${name(last)} ${year(last)}`
    );
  return (
    all.slice(0, -1).map(name).join(", ") + ` and ${name(last)} ${year(last)}`
  );
}

/** A monthly donor with a pledge that has not ended before this month. */
export function isRegular(d: FinancialDonor, today: string): boolean {
  return (
    d.kind === "monthly" &&
    d.pledge_paisa > 0 &&
    (!d.pledge_end || d.pledge_end.slice(0, 7) >= today.slice(0, 7))
  );
}

export type PledgeState =
  | { kind: "none" }
  | { kind: "ok" }
  | {
      kind: "behind";
      short: number;
      due: number;
      paid: number;
      /** The months still not covered, in words. */
      months: string;
      count: number;
    };

/**
 * Where a donor stands on the pledge. Payments cover the earliest months first, so the months
 * still short are the last ones due: the month before this one (or the pledge's last month).
 */
export function pledgeState(
  d: FinancialDonor,
  overdue: Pledge | undefined,
  today: string,
): PledgeState {
  if (overdue && overdue.due_paisa > overdue.paid_paisa) {
    const short = overdue.due_paisa - overdue.paid_paisa;
    const per = d.pledge_paisa > 0 ? d.pledge_paisa : short;
    const lastDue = [
      addMonths(today.slice(0, 7), -1),
      d.pledge_end?.slice(0, 7),
    ]
      .filter((m): m is string => !!m)
      .sort()[0];
    const start = d.pledge_start?.slice(0, 7) ?? lastDue;
    const open = Math.max(
      1,
      Math.min(
        Math.ceil(short / per),
        (Number(lastDue.slice(0, 4)) - Number(start.slice(0, 4))) * 12 +
          Number(lastDue.slice(5, 7)) -
          Number(start.slice(5, 7)) +
          1,
      ),
    );
    return {
      kind: "behind",
      short,
      due: overdue.due_paisa,
      paid: overdue.paid_paisa,
      months: monthRun(addMonths(lastDue, 1 - open), open),
      count: open,
    };
  }
  return isRegular(d, today) ? { kind: "ok" } : { kind: "none" };
}

/** Money received from `from` on (receipts not cancelled, in kind left out), by fund. */
export function monthGiving(donations: Donation[], from: string) {
  const counted = donations.filter(
    (x) => !x.voided && x.method !== "in_kind" && x.received_on >= from,
  );
  const byFund: Record<string, number> = {};
  for (const x of counted)
    byFund[x.fund] = (byFund[x.fund] ?? 0) + x.amount_paisa;
  return {
    total: counted.reduce((n, x) => n + x.amount_paisa, 0),
    donors: new Set(counted.map((x) => x.donor_id)).size,
    byFund,
  };
}

/** One donor's newest gift that counts and the money given over the donations read. */
export type DonorGiving = {
  last_on: string | null;
  last_paisa: number;
  last_fund: string;
  last_method: string;
  year_paisa: number;
  /** Entry time of the newest gift, to order two gifts on one day. */
  created: string;
};

/**
 * Per donor, from a year of donations: the newest gift whose receipt was not cancelled and
 * the money given (in kind left out of the total, as in the annual statement).
 */
export function donorGiving(donations: Donation[]): Map<string, DonorGiving> {
  const out = new Map<string, DonorGiving>();
  for (const x of donations) {
    if (x.voided) continue;
    const g = out.get(x.donor_id) ?? {
      last_on: null,
      last_paisa: 0,
      last_fund: "",
      last_method: "",
      year_paisa: 0,
      created: "",
    };
    if (
      !g.last_on ||
      x.received_on > g.last_on ||
      (x.received_on === g.last_on && x.created_at > g.created)
    ) {
      g.last_on = x.received_on;
      g.last_paisa = x.amount_paisa;
      g.last_fund = x.fund;
      g.last_method = x.method;
      g.created = x.created_at;
    }
    if (x.method !== "in_kind") g.year_paisa += x.amount_paisa;
    out.set(x.donor_id, g);
  }
  return out;
}

/** Regular and one-off donor counts and the total pledged each month by regular donors. */
export function donorMix(donors: FinancialDonor[], today: string) {
  const regular = donors.filter((d) => isRegular(d, today));
  return {
    regular: regular.length,
    oneOff: donors.length - regular.length,
    pledged: regular.reduce((n, d) => n + d.pledge_paisa, 0),
  };
}

export type DonorFilter = "all" | "regular" | "one_off" | "behind";

/** Does the donor belong in the chosen list filter. */
export function inFilter(
  filter: DonorFilter,
  d: FinancialDonor,
  state: PledgeState,
  today: string,
): boolean {
  if (filter === "regular") return isRegular(d, today);
  if (filter === "one_off") return !isRegular(d, today);
  if (filter === "behind") return state.kind === "behind";
  return true;
}
