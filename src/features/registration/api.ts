import { request, all } from "../../shared/api/client";
import type { Intake, Patient, Family } from "./types";
export const submit = (body: Intake) =>
  request<Patient>("/patients", "POST", body);
export const families = () => all<Family>("/families");
