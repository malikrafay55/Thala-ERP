import type { Envelope } from "./generated";
declare global {
  interface Window {
    __CLINIC__?: {
      url: string;
      setup: string;
      sessionKey?: string;
      review?: boolean;
      licenseConfigured?: boolean;
    };
  }
}
const messages: Record<string, string> = {
  EMERGENCY_MODE: "Read-only emergency mode. Contact your administrator.",
  INSUFFICIENT_BALANCE: "Insufficient balance in this account and fund.",
  NOT_CONFIGURED: "Service is not configured.",
  OFFLINE: "Unable to connect. Try again when online.",
  CSV_WRITE: "Could not save CSV. Close the file or choose another folder.",
  CANCELLED: "Selection cancelled.",
  INSUFFICIENT_STOCK:
    "The batch is expired or has too few units. Check current stock.",
  RULE_VIOLATION:
    "Check the batch source, dates, payment account and fund policy. Nothing was saved.",
  ATTENDANCE_LOCKED:
    "Salary for this month is approved. Undo it to change attendance.",
  DONOR_DEFERRED:
    "This donor is deferred and cannot donate. Clear the deferral on the donor's record first if it no longer applies.",
  DONOR_AGE:
    "Blood donors must be 18 to 60 years old on the donation day. Check the date of birth.",
  DONOR_COOLDOWN:
    "This donor gave blood less than 90 days ago. For an old paper record, mark it as an old donation and write the reason.",
  DONATION_SAME_DAY:
    "This donor already has a donation on this day. Open that donation instead of adding another.",
  GROUP_NOTE_REQUIRED:
    "This donor has a different but compatible blood group. Write a note saying why this donor is used.",
  ZAKAT_NOT_ELIGIBLE:
    "This family is not marked Zakat eligible. Write the reason for giving Zakat, or choose another fund.",
  LAST_SUPER_ADMIN:
    "This is the last active Super Admin. Give another user the Super Admin role first.",
  FILE_WRITE:
    "Could not save the file. Close it if it is open, or choose another folder.",
  OPEN_TRANSFUSION_CONFLICT:
    "An appointment already exists. Complete that booking or check the due date before importing.",
  MISMATCH_WARNING:
    "Blood groups differ. Verify the external record and enter an acknowledgment.",
  REVISION_REQUIRED: "Refresh the record before making this change.",
  NOT_FOUND: "The linked record was not found.",
  DUPLICATE_WARNING:
    "Possible duplicate. Confirm only if this is a different child.",
  FORBIDDEN: "Your account does not have permission.",
  UNAUTHENTICATED: "Check your username and password.",
  INVALID_INPUT: "Check the required fields.",
  CONFLICT: "This name is already used or the record has linked entries.",
  RETIRED_DIFFERENT:
    "A retired record has this name with different settings. Use another name, or add it with its old settings to bring it back and then edit it.",
  STALE_VERSION: "This entry changed. Refresh and try again.",
  RATE_LIMITED: "Too many attempts. Wait a minute before trying again.",
  BUSY: "The clinic database is busy. Nothing was saved. Wait a moment and try again.",
  INVALID_CURSOR: "The list position is no longer valid. Reload the list.",
  LOCKED: "The screen is locked. Enter your password to continue.",
  DIALOG_OPEN:
    "Another save or open window is already showing. Finish or close it first.",
  KEEP_NEWEST_COPY:
    "The newest copy from before an update is always kept. Leave it out of the cleanup.",
  INCOMPLETE_SAFETY_COPY:
    "Import stopped. The safety copy lacks attachments. Check the files on this computer and verify the archive again.",
  OTHER_EDITION:
    "This backup was made by the other edition of Thalas and cannot be restored here.",
  EDITION_UNKNOWN:
    "This backup was made by an older version that did not record its edition. Restore it only if it came from this clinic.",
  INVALID_NAME:
    "This copy was skipped because the backup file name is not valid.",
  STALE_CURSOR: "The list changed after a restart. Reload the list.",
};
/** A failed API call; `code` is the server's error code when it sent one. */
export class ApiError extends Error {
  readonly code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}
let token = "";
export function authorize(value: string) {
  token = value;
}
// While the screen is locked only the sign-in routes (/auth/...) are called: background
// checks such as backup status and alerts wait, so the locked session is not used for records.
let paused = false;
/** Pauses (true) or resumes record requests while the screen is locked. */
export function pause(value: boolean) {
  paused = value;
}
/** True while the screen is locked. Pollers skip their turn. */
export const isPaused = () => paused;
const locked = () =>
  new ApiError(
    "The screen is locked. Enter your password to continue.",
    "LOCKED",
  );
/** Shown when the local server does not answer at all. */
export const UNREACHABLE_MESSAGE =
  "Thalas could not reach its records on this computer. Try again. If it keeps happening, close and reopen Thalas.";
const unreachable = () => new ApiError(UNREACHABLE_MESSAGE, "UNREACHABLE");
/** Current session token, for the desktop update command only. */
export const bearer = () => token;
export async function request<T>(
  path: string,
  method = "GET",
  data?: unknown,
  revision?: string,
  submissionId?: string,
  signal?: AbortSignal,
): Promise<Envelope<T>> {
  const config = window.__CLINIC__;
  if (!config)
    throw Error("Open Thalas from the desktop application to connect.");
  if (paused && !path.startsWith("/auth/")) throw locked();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (method === "POST")
    headers["Idempotency-Key"] = submissionId ?? crypto.randomUUID();
  if (path === "/setup" && method === "POST") headers["X-Setup"] = config.setup;
  if (data && !(data instanceof FormData))
    headers["Content-Type"] = "application/json";
  if (revision) headers["If-Match"] = revision;
  let r: Response;
  try {
    r = await fetch(config.url + path, {
      method,
      headers,
      body: data instanceof FormData ? data : JSON.stringify(data),
      cache: "no-store",
      signal,
    });
  } catch (e) {
    // A rejected fetch is a TypeError ("Failed to fetch"): the local server did not
    // answer. An abort keeps its own error so callers can tell it apart.
    if (e instanceof TypeError) throw unreachable();
    throw e;
  }
  const body = await r.json().catch(() => null);
  if (body?.error?.code === "EMERGENCY_MODE")
    window.dispatchEvent(new Event("policy"));
  if (
    r.status === 401 &&
    token &&
    path !== "/backup/recovery" &&
    path !== "/auth/login" &&
    path !== "/auth/lock" &&
    path !== "/auth/unlock" &&
    path !== "/auth/recover" &&
    headers.Authorization === "Bearer " + token
  ) {
    window.dispatchEvent(new Event("signed-out"));
  }

  if (!r.ok) {
    const code: unknown = body?.error?.code;
    const said: unknown = body?.error?.message;
    // The server sends the code as the message unless it worded one for staff
    // (for example a locked month with the month named); show that wording as given.
    const worded =
      typeof said === "string" && said.trim() && said !== code
        ? said
        : undefined;
    throw new ApiError(
      worded ??
        (typeof code === "string" ? messages[code] : undefined) ??
        "Unable to complete the request.",
      typeof code === "string" ? code : undefined,
    );
  }
  if (!body || typeof body !== "object" || !("data" in body))
    throw Error("Unexpected response. Check the record before retrying.");
  if (method !== "GET" && !path.startsWith("/auth/"))
    window.dispatchEvent(new Event("records-changed"));
  return body;
}
/** Most pages one `all` call follows: 1,000 pages of 100 rows. */
export const MAX_PAGES = 1000;
/**
 * Every row of a list, following the server's opaque cursors. Stops on abort,
 * refuses a cursor that repeats and a list longer than MAX_PAGES, and starts
 * once more from the first page when the server reports the cursor stale
 * (for example after the application restarted mid-list).
 */
export async function all<T>(path: string, signal?: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    const rows: T[] = [];
    const used = new Set<string>();
    let cursor: string | null = null;
    try {
      for (let page = 0; ; page++) {
        if (page >= MAX_PAGES)
          throw new ApiError(
            "This list is too long to load at once. Narrow the filters and try again.",
            "TOO_MANY_PAGES",
          );
        const r: Envelope<T[]> = await request<T[]>(
          path +
            (path.includes("?") ? "&" : "?") +
            "limit=100" +
            (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
          "GET",
          undefined,
          undefined,
          undefined,
          signal,
        );
        rows.push(...r.data);
        cursor = r.meta.next_cursor;
        if (!cursor) return rows;
        if (used.has(cursor))
          throw new ApiError(
            "Unexpected response. Check the record before retrying.",
            "REPEATED_CURSOR",
          );
        used.add(cursor);
      }
    } catch (e) {
      if (attempt === 0 && e instanceof ApiError && e.code === "STALE_CURSOR")
        continue;
      throw e;
    }
  }
}

export async function media(id: string) {
  if (paused) throw locked();
  const res = await fetch(window.__CLINIC__!.url + "/media/" + id, {
    headers: { Authorization: "Bearer " + token },
    cache: "no-store",
  });
  if (res.status === 401) window.dispatchEvent(new Event("signed-out"));
  if (!res.ok)
    throw Error("The attachment is unavailable or could not be verified.");
  return res.blob();
}
/**
 * Adds a catalog record (account, spending category, medicine, lab category). A new record
 * takes this request's key as its id; when the server instead brings back a retired record
 * of the same name, its old id comes back and `revived` is true.
 */
export async function addRecord<T extends { id: string }>(
  path: string,
  data: unknown,
  key: string = crypto.randomUUID(),
) {
  const r = await request<T>(path, "POST", data, undefined, key);
  return { data: r.data, revived: r.data.id !== key };
}
/** The note shown when an add brought back a retired record. */
export const revivedNote = (name: string) =>
  "Brought back the retired " + name + ".";
