import { request } from "../../shared/api/client";
import type { Intake, Patient, Family } from "./types";
export const submit = (body: Intake) =>
  request<Patient>("/patients", "POST", body);
/** One family by id (a sibling's, or the one a draft linked). */
export const family = (id: string) =>
  request<Family>("/families/" + encodeURIComponent(id));
