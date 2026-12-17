import { request } from "../../shared/api/client";
import type { Profile, PatientHit } from "./types";
export const profile = (id: string) => request<Profile>("/patients/" + id);
export const search = (q: string) =>
  request<PatientHit[]>("/patients?q=" + encodeURIComponent(q));
export const directory = (q: string, cursor?: string | null) =>
  request<PatientHit[]>(
    "/patients?limit=100&q=" +
      encodeURIComponent(q) +
      (cursor ? "&cursor=" + cursor : ""),
  );
export const archive = (id: string, revision: string, reason: string) =>
  request("/patients/" + id, "DELETE", { reason }, revision);
