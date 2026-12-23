import { request } from "../../shared/api/client";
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
