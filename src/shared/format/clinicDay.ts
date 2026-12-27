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
