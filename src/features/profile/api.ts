import { request } from "../../shared/api/client";
import type { Profile, PatientHit } from "./types";
export const profile = (id: string) => request<Profile>("/patients/" + id);
export const search = (q: string) =>
  request<PatientHit[]>("/patients?q=" + encodeURIComponent(q));
