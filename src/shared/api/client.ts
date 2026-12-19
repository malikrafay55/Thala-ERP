import type { Envelope } from "./generated";
declare global {
  interface Window {
    __CLINIC__?: {
      url: string;
      setup: string;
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
  CANCELLED: "Selection cancelled.",
  INSUFFICIENT_STOCK:
    "The batch is expired or has too few units. Check current stock.",
  RULE_VIOLATION:
    "Check the batch source, dates, payment account and fund policy. Nothing was saved.",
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
  STALE_VERSION: "This entry changed. Refresh and try again.",
  RATE_LIMITED: "Too many attempts. Wait a minute before trying again.",
};
let token = "";
export function authorize(value: string) {
  token = value;
}
/** Current session token, for the desktop update command only. */
export const bearer = () => token;
export async function request<T>(
  path: string,
  method = "GET",
  data?: unknown,
  revision?: string,
  submissionId?: string,
): Promise<Envelope<T>> {
  const config = window.__CLINIC__;
  if (!config)
    throw Error("Open Thalas from the desktop application to connect.");
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (method === "POST")
    headers["Idempotency-Key"] = submissionId ?? crypto.randomUUID();
  if (path === "/setup" && method === "POST") headers["X-Setup"] = config.setup;
  if (data && !(data instanceof FormData))
    headers["Content-Type"] = "application/json";
  if (revision) headers["If-Match"] = revision;
  const r = await fetch(config.url + path, {
    method,
    headers,
    body: data instanceof FormData ? data : JSON.stringify(data),
    cache: "no-store",
  });
  const body = await r.json().catch(() => null);
  if (body?.error?.code === "EMERGENCY_MODE")
    window.dispatchEvent(new Event("policy"));
  if (
    r.status === 401 &&
    token &&
    path !== "/backup/recovery" &&
    path !== "/auth/login" &&
    headers.Authorization === "Bearer " + token
  ) {
    window.dispatchEvent(new Event("signed-out"));
  }

  if (!r.ok)
    throw Error(
      messages[body?.error?.code] ?? "Unable to complete the request.",
    );
  if (method !== "GET" && !path.startsWith("/auth/"))
    window.dispatchEvent(new Event("records-changed"));
  return body;
}
export async function all<T>(path: string) {
  const rows: T[] = [];
  let cursor: string | null = null;
  do {
    const r: Envelope<T[]> = await request<T[]>(
      path +
        (path.includes("?") ? "&" : "?") +
        "limit=100" +
        (cursor ? "&cursor=" + cursor : ""),
    );
    rows.push(...r.data);
    cursor = r.meta.next_cursor;
  } while (cursor);
  return rows;
}

export async function media(id: string) {
  const res = await fetch(window.__CLINIC__!.url + "/media/" + id, {
    headers: { Authorization: "Bearer " + token },
    cache: "no-store",
  });
  if (res.status === 401) window.dispatchEvent(new Event("signed-out"));
  if (!res.ok)
    throw Error("The attachment is unavailable or could not be verified.");
  return res.blob();
}
export async function csv(path: string, name: string) {
  const response = await fetch(window.__CLINIC__!.url + path, {
    headers: { Authorization: "Bearer " + token },
    cache: "no-store",
  });
  if (response.status === 401) window.dispatchEvent(new Event("signed-out"));
  if (!response.ok) throw Error("Report unavailable.");
  const url = URL.createObjectURL(await response.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
