const DAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
const DAY = 86_400_000;

/** The day after `iso` ("2026-12-27" gives "2026-12-28"). */
export const nextDay = (iso: string, n = 1) =>
  new Date(Date.parse(iso + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);

/**
 * The first clinic day after `iso`, skipping the weekly off day ("sunday" and so on; "none" or
 * unset skips nothing). Clinic settings store the off day in lowercase English.
 */
export function nextClinicDay(iso: string, off?: string | null) {
  let day = nextDay(iso);
  if (off && off !== "none" && DAYS.includes(off))
    while (DAYS[new Date(day + "T00:00:00Z").getUTCDay()] === off)
      day = nextDay(day);
  return day;
}

/** "Mon 28 Dec" for a booking line; the year only when it is not this year's. */
export function shortClinicDay(iso: string, today: string) {
  const d = new Date(iso + "T00:00:00Z");
  const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
  const week = "Sun Mon Tue Wed Thu Fri Sat".split(" ");
  return (
    week[d.getUTCDay()] +
    " " +
    d.getUTCDate() +
    " " +
    months[d.getUTCMonth()] +
    (iso.slice(0, 4) === today.slice(0, 4) ? "" : " " + iso.slice(0, 4))
  );
}

/** `iso` itself when the clinic is open that day, otherwise the next clinic day: the first date a
 * new booking can take (Register and book on the weekly off day starts on the next clinic day). */
export function firstClinicDay(iso: string, off?: string | null) {
  return off && DAYS[new Date(iso + "T00:00:00Z").getUTCDay()] === off
    ? nextClinicDay(iso, off)
    : iso;
}

/** "28 Dec 2026", as the app writes a date. */
const longDay = (iso: string) => {
  const d = new Date(iso + "T00:00:00Z");
  const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
  return (
    d.getUTCDate() + " " + months[d.getUTCMonth()] + " " + d.getUTCFullYear()
  );
};

/**
 * The line a move adds to its toast when the booking held a committed donor: the donor stays
 * committed (the clinic owner's choice), so staff check they can come on the new day. Empty for
 * any other booking. The name is left out where the account cannot see it.
 */
export function donorCheck(
  r: {
    arrangement_status?: string | null;
    assigned_donor_name?: string | null;
  },
  on: string,
) {
  if (r.arrangement_status !== "donor_committed") return "";
  return (
    "Check " +
    (r.assigned_donor_name || "the donor") +
    " can come on " +
    longDay(on) +
    "."
  );
}
