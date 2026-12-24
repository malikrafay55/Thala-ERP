import { all, request } from "../../shared/api/client";
import type { Profile, PatientHit } from "./types";
export const profile = (id: string) => request<Profile>("/patients/" + id);
/** Longest directory query the server accepts, in characters. */
export const DIRECTORY_QUERY_MAX = 100;
export const search = (q: string, signal?: AbortSignal) =>
  request<PatientHit[]>(
    "/patients?q=" + encodeURIComponent(q.trim().slice(0, DIRECTORY_QUERY_MAX)),
    "GET",
    undefined,
    undefined,
    undefined,
    signal,
  );
export const directory = (
  q: string,
  cursor?: string | null,
  signal?: AbortSignal,
  lifecycle?: string,
  village?: string,
) =>
  request<PatientHit[]>(
    "/patients?limit=100&q=" +
      encodeURIComponent(q.slice(0, DIRECTORY_QUERY_MAX)) +
      (lifecycle ? "&lifecycle=" + encodeURIComponent(lifecycle) : "") +
      (village ? "&village_id=" + encodeURIComponent(village) : "") +
      (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
    "GET",
    undefined,
    undefined,
    undefined,
    signal,
  );
export const archive = (id: string, revision: string, reason: string) =>
  request("/patients/" + id, "DELETE", { reason }, revision);

/** Profile lists the server caps at its most recent entries (counts gives the full numbers). */
export type HistoryKey =
  | "transfusions"
  | "consultations"
  | "reports"
  | "orders"
  | "issues"
  | "assistance"
  | "documents"
  | "activity";
const HISTORY: Record<HistoryKey, (id: string) => [string, boolean]> = {
  transfusions: (id) => ["/transfusions?patient_id=" + id, true],
  consultations: (id) => ["/consultations?patient_id=" + id, true],
  reports: (id) => ["/lab-reports?patient_id=" + id, true],
  orders: (id) => ["/lab-orders?patient_id=" + id, true],
  issues: (id) => ["/issues?patient_id=" + id, true],
  assistance: (id) => ["/aid?patient_id=" + id, true],
  documents: (id) => ["/patients/" + id + "/documents", false],
  activity: (id) => ["/patients/" + id + "/timeline", false],
};
/** One child's whole history for a profile list, read page by page from its own endpoint. */
export async function history<K extends HistoryKey>(
  id: string,
  key: K,
): Promise<NonNullable<Profile[K]>> {
  const [path, paged] = HISTORY[key](encodeURIComponent(id));
  type Rows = NonNullable<Profile[K]>;
  return paged ? ((await all(path)) as Rows) : (await request<Rows>(path)).data;
}
