import { request, all } from "../../shared/api/client";
import type { Intake, Patient, Family, Location } from "./types";
export const submit = (body: Intake) =>
  request<Patient>("/patients", "POST", body);
export const choices = () =>
  Promise.all([
    all<Location>("/districts"),
    all<Location>("/tehsils"),
    all<Location>("/villages"),
    all<Family>("/families"),
  ]);
