// One date format for every screen: "22 Dec 2026", times "22 Dec 2026, 3:40 pm" in
// Asia/Karachi (UTC+05:00, no daylight saving). Mirrors src-tauri/src/core/text.rs.
// CSV data columns keep ISO dates so files re-import; only display text uses these.

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const MONTH_NAMES = [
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
const KARACHI_MS = 5 * 60 * 60 * 1000;

function validDay(y: number, m: number, d: number) {
  const t = new Date(Date.UTC(y, m - 1, d));
  return (
    t.getUTCFullYear() === y &&
    t.getUTCMonth() === m - 1 &&
    t.getUTCDate() === d
  );
}

/** "2026-12-22" (or a longer ISO string) to "22 Dec 2026". Other text is returned unchanged. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return value;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (!validDay(y, mo, d)) return value;
  return `${d} ${MONTHS[mo - 1]} ${y}`;
}

/** Milliseconds since the epoch for an RFC 3339 stamp or the API's "Tue 2026-12-22 3:40 PM PKT (UTC+05:00)". */
function instant(value: string): number | undefined {
  const api =
    /(\d{4})-(\d{2})-(\d{2}) (\d{1,2}):(\d{2}) (AM|PM) \w+ \(UTC([+-])(\d{2}):(\d{2})\)/.exec(
      value,
    );
  if (api) {
    let hour = Number(api[4]) % 12;
    if (api[6] === "PM") hour += 12;
    const offset =
      (api[7] === "-" ? -1 : 1) *
      (Number(api[8]) * 60 + Number(api[9])) *
      60000;
    return (
      Date.UTC(
        Number(api[1]),
        Number(api[2]) - 1,
        Number(api[3]),
        hour,
        Number(api[5]),
      ) - offset
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return undefined;
  const t = Date.parse(value);
  return Number.isNaN(t) ? undefined : t;
}

/** A timestamp in Karachi time: "22 Dec 2026, 3:40 pm". A plain date gives "22 Dec 2026". */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "";
  const t = instant(value);
  if (t === undefined) return formatDate(value);
  const local = new Date(t + KARACHI_MS);
  const hour24 = local.getUTCHours();
  const hour = hour24 % 12 || 12;
  const minute = String(local.getUTCMinutes()).padStart(2, "0");
  return `${formatDate(local.toISOString())}, ${hour}:${minute} ${hour24 < 12 ? "am" : "pm"}`;
}

/** "2026-12" to "December 2026". Other text is returned unchanged. */
export function formatMonth(value: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(value);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return value;
  return `${MONTH_NAMES[Number(m[2]) - 1]} ${m[1]}`;
}

/** Today's calendar day in Karachi as "2026-12-22", for file names and form defaults. */
export function isoToday(now = Date.now()): string {
  return new Date(now + KARACHI_MS).toISOString().slice(0, 10);
}
