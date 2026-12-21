import type {
  PatientInput,
  FamilyInput,
  SupportInput,
} from "../../../shared/api/generated";
import { diagnosis } from "../../../shared/ui/Fields";
import { toPaisa } from "../../../shared/api/money";
export function values(data: FormData) {
  const text = (k: string) => String(data.get(k) ?? "").trim(),
    opt = (k: string) => text(k) || null;
  const patient: PatientInput = {
    full_name: text("full_name"),
    dob: text("dob"),
    gender: text("gender"),
    blood_group: text("blood_group"),
    village_id: text("village_id"),
    address: text("address"),
    phone: text("phone"),
    lifecycle_status: text("lifecycle_status"),
    status_date: text("status_date"),
    diagnosis: diagnosis(data),
    b_form: opt("b_form"),
    secondary_phone: opt("secondary_phone"),
    status_note: opt("status_note"),
    diagnosed_on: opt("diagnosed_on"),
    diagnosis_center: opt("diagnosis_center"),
    previous_treatments: opt("previous_treatments"),
    allergies: opt("allergies"),
    hep_b: opt("hep_b"),
    hep_c: opt("hep_c"),
    hiv: opt("hiv"),
    splenectomy: opt("splenectomy"),
    clinical_notes: opt("clinical_notes"),
    extra_data: null,
  };
  const family: FamilyInput = {
    father_name: text("father_name"),
    father_alive: text("father_alive") === "alive",
    father_cnic: opt("father_cnic"),
    occupation: opt("occupation"),
    work_details: opt("work_details"),
    mother_name: opt("mother_name"),
    mother_occupation: opt("mother_occupation"),
    verification_notes: opt("verification_notes"),
    housing: text("housing"),
    tier: text("tier"),
    members: Number(text("members")),
    earners: Number(text("earners")),
    affected_children: Number(text("affected_children")),
    income_paisa: toPaisa(text("income_pkr") || "0"),
  };
  const support: SupportInput = {
    effective_on: text("effective_on"),
    reason: text("reason"),
    notes: opt("notes"),
    monthly_stipend_pkr: opt("monthly_stipend_pkr")
      ? Number(text("monthly_stipend_pkr"))
      : null,
    free_medicines: data.has("free_medicines"),
    free_lab_tests: data.has("free_lab_tests"),
    blood_transfusion_support: data.has("blood_transfusion_support"),
    financial_assistance: data.has("financial_assistance"),
  };
  return { patient, family, support };
}
