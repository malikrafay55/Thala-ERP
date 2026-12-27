import { request } from "../../shared/api/client";
import type {
  CancelBooking,
  CancelReason,
  ClinicSettings,
  Suggestion,
  Transfusion,
} from "../../shared/api/generated";

/** The one open booking Record visit links to by default (C1), or null. */
export const openBooking = (patientId: string) =>
  request<Transfusion | null>("/patients/" + patientId + "/open-booking");

/** Next due date suggested from the child's previous interval; never an invented interval. */
export const suggestion = (patientId: string, performedOn: string) =>
  request<Suggestion>(
    "/patients/" +
      patientId +
      "/transfusion-suggestion?performed_on=" +
      encodeURIComponent(performedOn),
  );

let reasons: Promise<CancelReason[]> | undefined;
/** Owner decision D3 reason list, read once from the server. */
export function cancelReasons() {
  reasons ??= request<CancelReason[]>("/transfusion-cancel-reasons")
    .then((r) => r.data)
    .catch((e) => {
      reasons = undefined;
      throw e;
    });
  return reasons;
}

export const cancelBooking = (
  b: Pick<Transfusion, "id" | "updated_at">,
  body: CancelBooking,
) =>
  request<Transfusion>(
    "/transfusions/" + b.id + "/cancel",
    "POST",
    body,
    b.updated_at,
  );

/** Clinic settings (D12 Hb reference and range check), read fresh so a change shows at once. */
export const clinicSettings = () =>
  request<ClinicSettings>("/clinic-settings").then((r) => r.data);
/** A clinic setting in g/dL as a number, or null while it is not set. */
export function grams(v: string | null | undefined) {
  const n = v == null || v.trim() === "" ? NaN : Number(v);
  return Number.isFinite(n) ? n : null;
}
