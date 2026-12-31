// Generated from Rust DTOs. Do not edit.
export type Branding = { organization: string, logo_url: string | null, mode: string, revision: string, };
export type BrandingInput = { organization: string, logo_png: string | null, remove_logo: boolean, reason: string, };
export type Pick = { kind: string, };
export type NativeSelection = { selection_token: string, };
export type Destination = { target: string, selection_token: string | null, account: string | null, bucket: string | null, access: string | null, secret: string | null, };
export type BackupRequest = { target: string, selection_token: string | null, };
export type RestoreRequest = { selection_token: string, recovery_key: string, import_review: boolean, };
export type ConfirmRestore = { confirmation: boolean, import_review: boolean, };
export type RecoverySheet = { recovery_key: string, };
export type Reauth = { password: string, };
export type Activation = { request_code: string, };
export type ConsentInput = { consent_ref: string, operator: string, scope: string, expires_at: string, };
export type Consent = { id: string, expires_at: string, };
export type EndConsent = { reason: string, };
export type Ended = { ended_at: string, };
export type Diagnostics = { version: string, health: string, backup_status: BackupStatus, };
export type License = { mode: string, renewal_on: string | null, grace_remaining_days: number, modules: Array<string>, organization: string, logo_url: string | null, activated: boolean, };
export type BackupStatus = { local_at: string | null, cloud_at: string | null, pending: number, local_color: string, cloud_color: string, cloud_configured: boolean, sync_configured: boolean, secondary: boolean, 
/**
 * Attachments found missing or damaged by the check before the last upgrade (0 when that
 * check found none or no upgrade has run since 0.1.8).
 */
media_problems: number, 
/**
 * When that check ran.
 */
media_checked_at: string | null, };
export type Job = { id: string, target: string, operation: string, status: string, created_at: string, updated_at: string, created_by: string, finished_at: string | null, error_code: string | null, retries: number, };
export type FinancialDonor = { id: string, created_at: string, updated_at: string, created_by: string, name: string, phone: string | null, email: string | null, city: string | null, country: string | null, kind: string, pledge_paisa: number, pledge_start: string | null, pledge_end: string | null, district_id: string | null, tehsil_id: string | null, village_id: string | null, };
export type FinancialDonorInput = { name: string, phone: string | null, email: string | null, city: string | null, country: string | null, kind: string, pledge_paisa: number, pledge_start: string | null, pledge_end: string | null, 
/**
 * Optional AJK placement for local donors. City and country remain for diaspora donors.
 */
district_id?: string | null, tehsil_id?: string | null, village_id?: string | null, };
export type Donation = { id: string, created_at: string, updated_at: string, created_by: string, donor_id: string, received_on: string, amount_paisa: number, fund: string, method: string, account_id: string | null, reference: string | null, notes: string | null, receipt_no: string, donor: string, voided: boolean, };
export type DonationInput = { donor_id: string, received_on: string, amount_paisa: number, fund: string, method: string, account_id: string | null, reference: string | null, notes: string | null, };
export type Pledge = { donor_id: string, name: string, due_paisa: number, paid_paisa: number, };
export type PledgeDue = { donor_id: string, name: string, due_on: string, amount_paisa: number, owed_paisa: number, months: number, };
export type Statement = { donor: string, year: number, donations: Array<Donation>, totals_by_fund: Record<string, number>, in_kind_paisa: number, };
export type Staff = { id: string, created_at: string, updated_at: string, created_by: string, name: string, cnic: string, phone: string, address: string, designation: string, joined_on: string, status: string, base_paisa: number, staff_code: string, media_ids: Array<string>, };
export type StaffInput = { name: string, cnic: string, phone: string, address: string, designation: string, joined_on: string, status: string, base_paisa: number, media_ids: Array<string>, };
export type Attendance = { id: string, created_at: string, updated_at: string, created_by: string, staff_id: string, work_date: string, status: string, };
export type AttendanceInput = { staff_id: string, work_date: string, status: string, };
export type AttendanceBatch = { month: string, entries: Array<AttendanceInput>, };
export type PayrollRun = { id: string, created_at: string, updated_at: string, created_by: string, month: string, status: string, account_id: string, approved_by: string | null, approved_at: string | null, voided: boolean, 
/**
 * Sum of the run's net salaries in whole paisa, and how many staff it pays.
 */
total_paisa: number, staff_count: number, };
export type PayrollRunInput = { month: string, account_id: string, };
export type PayrollItem = { 
/**
 * Whole days marked absent in the run's month (advisory; salary amounts stay manual).
 */
absent_days: number, 
/**
 * Days marked half day in the run's month; a half day is not a whole absence.
 */
half_days: number, possible_partial_month: boolean, id: string, created_at: string, updated_at: string, created_by: string, run_id: string, staff_id: string, name: string, staff_code: string, base_paisa: number, allowance_paisa: number, deduction_paisa: number, advance_paisa: number, net_paisa: number, };
export type Adjustment = { allowance_paisa: number, deduction_paisa: number, advance_paisa: number, };
export type Approval = { confirmation: boolean, };
export type PayrollUndo = { reason: string, };
export type StaffAttendanceSummary = { staff_id: string, name: string, staff_code: string, 
/**
 * First and last day counted: joining date or the 1st, and the month end, today or (for a
 * resigned member, since no resignation date is stored) the last marked day.
 */
from: string, to: string, present: number, absent: number, paid_leave: number, half_days: number, public_holidays: number, weekly_off: number, 
/**
 * Days in the counted range that are not the weekly off day and have no mark.
 */
unmarked_working_days: number, };
export type AttendanceSummary = { month: string, 
/**
 * True while an approved salary run exists for the month.
 */
locked: boolean, lock_message: string | null, 
/**
 * The clinic's weekly off day (owner decision D5, default "sunday"), or "none".
 */
weekly_off_day: string, rows: Array<StaffAttendanceSummary>, };
export type Voucher = { id: string, created_at: string, updated_at: string, created_by: string, voucher_no: string, posted_on: string, kind: string, account_id: string | null, fund: string, amount_paisa: number, category_id: string | null, payee: string | null, notes: string | null, donation_id: string | null, aid_id: string | null, payroll_id: string | null, account: string | null, category: string | null, void_reason: string | null, voided_at: string | null, media_ids: Array<string>, };
export type VoucherInput = { posted_on: string, account_id: string, fund: string, amount_paisa: number, category_id: string, payee: string, notes: string | null, media_ids: Array<string>, };
export type TransferInput = { transfer_date: string, from_account_id: string, to_account_id: string, fund_type: string, amount_pkr: string, notes: string | null, };
export type VoucherVoid = { id: string, created_at: string, updated_at: string, created_by: string, voucher_id: string, reason: string, };
export type VoidInput = { reason: string, };
export type Balance = { account_id: string, account: string, fund: string, balance_paisa: number, };
export type BloodDonor = { id: string, created_at: string, updated_at: string, created_by: string, name: string, blood_group: string, phone: string, village_id: string, dob: string, gender: string, last_donation_date: string | null, next_eligible_date: string | null, status: string, reason: string | null, district_id: string, tehsil_id: string, area: string, reserved: string | null, ready: boolean, 
/**
 * "Permanently deferred" or "Temporarily deferred" while the donor may not give blood; null
 * when eligible. Owner decision D1: no end date is stored; staff clear a deferral by hand.
 */
eligibility_note: string | null, };
export type BloodDonorInput = { name: string, blood_group: string, phone: string, village_id: string, dob: string, gender: string, status: string, reason: string | null, 
/**
 * Optional most recent donation before registration. Recorded as a donation history entry,
 * which sets the next eligible date to 90 days later.
 */
last_donation_date?: string | null, };
export type BloodDonation = { id: string, created_at: string, updated_at: string, created_by: string, donor_id: string, donated_on: string, facility: string | null, transfusion_id: string | null, notes: string | null, };
export type BloodDonationInput = { donor_id: string, donated_on: string, facility: string | null, transfusion_id: string | null, notes: string | null, 
/**
 * True when staff enter an old donation (dated before today) from paper records. Such an
 * entry may fall within 90 days of another donation of this donor if `reason` says why;
 * the reason is kept in the audit log. Without it, a donation within 90 days is refused
 * with 409 DONOR_COOLDOWN.
 */
historical?: boolean | null, 
/**
 * Why an old donation within 90 days of another is entered. Needed with `historical`.
 */
reason?: string | null, };
export type Deferral = { status: string, reason: string, };
export type DonationReplace = { donor_id: string, reason: string, };
export type DemandRow = { group: string, active: number, unscheduled: number, overdue: number, today_to_7: number, day_8_to_14: number, day_15_to_30: number, gross_bags: number, remaining_bags: number, ready: number, unassigned: number, shortage: boolean, 
/**
 * With `window=7` only: bags needed and bags arranged on each of the next 7 days, today first.
 * Overdue bookings count on today.
 */
by_day: Array<DayDemand>, };
export type DayDemand = { date: string, bags: number, arranged: number, };
export type DemandChild = { patient_id: string, reg_no: string, name: string, blood_group: string, village_id: string, district_id: string, tehsil_id: string, area: string, supported: boolean, due_on: string | null, last_hb: number | null, bags: number, estimated: boolean, arrangement_status: string, transfusion_id: string | null, assigned_donor_id: string | null, 
/**
 * The assigned donor's name, so the board need not read every donor to show it.
 */
assigned_donor_name: string | null, updated_at: string | null, };
export type Arrangement = { arrangement_status: string, assigned_donor_id: string | null, reason: string | null, };
export type AlertSource = { kind: string, id: string, };
export type AlertRow = { source: AlertSource, medicine_id: string | null, due_on: string | null, bucket: string, summary: string, patient_id: string | null, updated_at: string, contacts: Array<Reminder>, 
/**
 * Child's full name, or the medicine's name with its strength.
 */
name: string | null, 
/**
 * Child's registration number.
 */
reg_no: string | null, 
/**
 * What is due in plain words: "Transfusion", "Checkup with Dr X", "Lab test: CBC".
 */
label: string | null, blood_group: string | null, 
/**
 * Village and tehsil of the child.
 */
place: string | null, 
/**
 * Latest photo of the child; only with registration view (owner module of identity media).
 */
photo_id: string | null, 
/**
 * Parent's phone on the registration; only with registration view.
 */
phone: string | null, 
/**
 * Stock rows: batch number of an expiring or expired batch.
 */
batch_no: string | null, 
/**
 * Stock rows: units left (in the batch, or of the item when stock is low).
 */
remaining: number | null, 
/**
 * Low stock rows: the item's low-stock threshold.
 */
threshold: number | null, 
/**
 * Transfusion rows on Home: the child's last pre-transfusion Hb.
 */
last_hb: number | null, 
/**
 * Low stock rows on Home: about how many days the usable units last at recent use, the same
 * figure as Stock's `days_left`; null when nothing was issued in the last 90 days.
 */
days_cover: number | null, 
/**
 * `lab_interval` rows on Home: the last result of the test, when there is one.
 */
last_result: number | null, 
/**
 * Transfusion rows on Home: how far blood is arranged for the booking (`pending`,
 * `donor_committed` or `blood_arranged`).
 */
arrangement_status: string | null, };
export type AlertSummary = { critical_count: number, warning_count: number, upcoming_count: number, total_count: number, transfusions: number, consultations: number, lab_tests: number, medicine_stock: number, preview: Array<AlertPreview>, };
export type AlertPreview = { title: string, 
/**
 * What is due and when, in words: "Transfusion overdue 3 days", "Out of stock".
 */
detail: string, queue: string, severity: string, target: string, };
export type Reminder = { id: string, created_at: string, updated_at: string, created_by: string, transfusion_id: string | null, consultation_id: string | null, lab_order_id: string | null, contacted_at: string, notes: string | null, };
export type Contact = { source: AlertSource, notes: string | null, };
export type Reschedule = { source: AlertSource, due_on: string, reason: string, };
export type Overview = { finance_paisa: { [key in string]?: number } | null, active: number | null, by_support: { [key in string]?: number } | null, overdue: number | null, transfusions: number | null, demand: Array<DemandRow> | null, };
export type Report = { title: string, columns: Array<string>, rows: Array<Array<string>>, totals_paisa: { [key in string]?: number }, };
export type PrintData = { branding: string, as_of: string, sections: Array<Report>, text: string | null, 
/**
 * Footnote sentences printed under the tables.
 */
notes: Array<string>, 
/**
 * Heading of the printed document ("Donation receipt"); empty for a plain report.
 */
title: string, 
/**
 * Label and value pairs printed as a two-column list above the tables.
 */
facts: Array<PrintFact>, 
/**
 * Labels of the signature lines at the foot of a signed document.
 */
signatures: Array<string>, 
/**
 * Parts of the saved PDF file name, joined by `core::export_name::stem`.
 */
file_parts: Array<string>, };
export type PrintFact = { label: string, value: string, };
export type Medicine = { id: string, created_at: string, updated_at: string, created_by: string, name: string, strength: string, unit: string, low_threshold: number, };
export type MedicineInput = { name: string, strength: string, unit: string, low_threshold: number, };
export type Batch = { id: string, created_at: string, updated_at: string, created_by: string, medicine_id: string, batch_no: string, expires_on: string, received_on: string, source: string, received: number, remaining: number, };
export type BatchInput = { medicine_id: string, batch_no: string, expires_on: string, received_on: string, source: string, received: number, };
export type Issue = { id: string, created_at: string, updated_at: string, created_by: string, patient_id: string, batch_id: string, issued_on: string, dosage: string, quantity: number, duration_days: number, funding: string, issued_by: string, medicine_id: string, name: string, strength: string, unit: string, batch_no: string, issuer: string, };
export type IssueInput = { patient_id: string, batch_id: string, issued_on: string, dosage: string, quantity: number, duration_days: number, funding: string, 
/**
 * Why Zakat-funded medicine is issued to a family that is not marked Zakat eligible.
 * Required in that case (409 ZAKAT_NOT_ELIGIBLE without it) and kept in the audit log.
 */
zakat_reason?: string | null, };
export type Aid = { id: string, created_at: string, updated_at: string, created_by: string, patient_id: string, paid_on: string, kind: string, amount_paisa: number, fund: string, method: string, account_id: string, recipient: string, notes: string | null, auto_post: boolean, media_ids: Array<string>, voided: boolean, voucher_no: string | null, };
export type AidInput = { patient_id: string, paid_on: string, kind: string, amount_paisa: number, fund: string, method: string, account_id: string, recipient: string, notes: string | null, auto_post: boolean, media_ids: Array<string>, 
/**
 * Why Zakat is given to a family that is not marked Zakat eligible. Required in that case
 * (409 ZAKAT_NOT_ELIGIBLE without it) and kept in the audit log.
 */
zakat_reason?: string | null, };
export type LedgerAccount = { id: string, created_at: string, updated_at: string, created_by: string, name: string, kind: string, };
export type LedgerAccountInput = { name: string, kind: string, };
export type ExpenseCategory = { id: string, created_at: string, updated_at: string, created_by: string, name: string, classification: string, zakat_allowed: boolean, };
export type ExpenseCategoryInput = { name: string, classification: string, zakat_allowed: boolean, };
export type Stock = { medicine_id: string, remaining: number, low: boolean, batches: Array<Batch>, expiring_ids: Array<string>, expired_ids: Array<string>, 
/**
 * About how many days the usable stock lasts at the last 90 days' issue rate;
 * null when nothing was issued in that time.
 */
days_left: number | null, };
export type Repeat = { month: string, items: Array<IssueInput>, };
export type UsualMedicine = { medicine_id: string, name: string, strength: string, unit: string, last_issued_on: string, dosage: string, quantity: number, duration_days: number, 
/**
 * The last issue's fund, moved to match the batch: "in_kind" for a donated batch, and
 * "general" when the last issue was in kind but the batch now is not.
 */
funding: string, 
/**
 * Null when no batch of the medicine is usable today.
 */
batch_id: string | null, batch_no: string | null, expires_on: string | null, batch_remaining: number, 
/**
 * Units of the medicine usable today, across all batches.
 */
remaining: number, };
export type IssueUsual = { items: Array<IssueInput>, };
export type PaymentAccount = { id: string, name: string, kind: string, };
export type Transfusion = { id: string, created_at: string, updated_at: string, created_by: string, patient_id: string, due_on: string | null, performed_on: string | null, facility: string | null, pre_hb: number | null, transfused_group: string | null, quantity: number | null, unit: string | null, actual_donor_id: string | null, reaction: string | null, reaction_notes: string | null, mismatch_reason: string | null, next_due_on: string | null, arrangement_status: string, assigned_donor_id: string | null, 
/**
 * Set when an open booking was cancelled with a reason; a cancelled booking is history, not
 * the open booking.
 */
cancelled_at: string | null, cancelled_by: string | null, cancel_reason: string | null, 
/**
 * When the child came in for this open booking (UTC timestamp); cleared by an undo.
 */
arrived_at: string | null, 
/**
 * When the transfusion began in the chair; needs `arrived_at`.
 */
started_at: string | null, 
/**
 * When the committed donor came in. Null when the reader may not see donors.
 */
donor_arrived_at: string | null, donation_mismatch: boolean, 
/**
 * The recorded actual donor is temporarily or permanently deferred (owner decision D2: warn,
 * allow). False when the reader may not see donors.
 */
actual_donor_deferred: boolean, media_ids: Array<string>, };
export type TransfusionInput = { patient_id: string, due_on: string | null, performed_on: string | null, facility: string | null, pre_hb: number | null, transfused_group: string | null, quantity: number | null, unit: string | null, actual_donor_id: string | null, reaction: string | null, reaction_notes: string | null, mismatch_reason: string | null, next_due_on: string | null, media_ids: Array<string>, };
export type CancelBooking = { 
/**
 * One of `transfused_elsewhere`, `booked_by_mistake`, `child_stopped`, `other`.
 */
reason: string, 
/**
 * Required when `reason` is `other`; optional extra words otherwise.
 */
note?: string | null, };
export type Stage = { undo?: boolean, reason?: string | null, };
export type CancelReason = { code: string, label: string, note_required: boolean, };
export type Consultation = { id: string, created_at: string, updated_at: string, created_by: string, patient_id: string, scheduled_on: string, status: string, doctor: string, facility: string, purpose: string, completed_on: string | null, weight_kg: number | null, height_cm: number | null, instructions: string | null, treatment: string | null, follow_up_on: string | null, previous_id: string | null, media_ids: Array<string>, };
export type ConsultationInput = { patient_id: string, scheduled_on: string, status: string, doctor: string, facility: string, purpose: string, completed_on: string | null, weight_kg: number | null, height_cm: number | null, instructions: string | null, treatment: string | null, follow_up_on: string | null, media_ids: Array<string>, };
export type LabTestType = { id: string, created_at: string, updated_at: string, created_by: string, name: string, };
export type LabTestTypeInput = { name: string, };
export type LabTypeUsage = { test_type_id: string, reports: number, orders: number, };
export type LabMetric = { deleted_at: string | null, id: string, created_at: string, updated_at: string, created_by: string, test_type_id: string, name: string, unit: string, };
export type LabMetricInput = { test_type_id: string, name: string, unit: string, };
export type LabOrder = { id: string, created_at: string, updated_at: string, created_by: string, patient_id: string, test_type_id: string, due_on: string, report_id: string | null, };
export type LabOrderInput = { patient_id: string, test_type_id: string, due_on: string, };
export type LabReport = { id: string, created_at: string, updated_at: string, created_by: string, patient_id: string, test_type_id: string, test_date: string, lab_name: string, notes: string | null, extra_data: string | null, media_ids: Array<string>, values: Array<Reading>, };
export type LabReportInput = { patient_id: string, test_type_id: string, test_date: string, lab_name: string, notes: string | null, extra_data: string | null, media_ids: Array<string>, values: Array<Reading>, order_id: string | null, };
export type Reading = { metric_id: string, value: number, reference_low: number | null, reference_high: number | null, reference_source: string | null, };
export type Values = { values: Array<Reading>, reason: string, };
export type Comparison = { date: string, metric_id: string, value: number, unit: string, flag: string | null, };
export type Growth = { date: string, weight_kg: number | null, height_cm: number | null, };
export type VisitStatus = { status: string, scheduled_on: string | null, reason: string, completed_on: string | null, weight_kg: number | null, height_cm: number | null, instructions: string | null, treatment: string | null, follow_up_on: string | null, media_ids: Array<string>, };
export type Suggestion = { next_due_on: string | null, interval_days: number | null, };
export type Meta = { request_id: string, next_cursor: string | null, };
export type FamilyInput = { father_name: string, father_cnic: string | null, father_alive: boolean, occupation: string | null, work_details: string | null, mother_name: string | null, mother_occupation: string | null, income_paisa: number, members: number, earners: number, affected_children: number, housing: string, tier: string, verification_notes: string | null, };
export type FamilyChange = { family: FamilyInput, reason: string, };
export type Family = { id: string, created_by: string, created_at: string, updated_at: string, family_code: string, father_name: string, father_cnic: string | null, father_alive: boolean, occupation: string | null, work_details: string | null, mother_name: string | null, mother_occupation: string | null, income_paisa: number, members: number, earners: number, affected_children: number, housing: string, tier: string, verification_notes: string | null, };
export type PatientInput = { full_name: string, dob: string, gender: string, blood_group: string, b_form: string | null, village_id: string, address: string, phone: string, secondary_phone: string | null, lifecycle_status: string, status_date: string, status_note: string | null, diagnosis: string, diagnosed_on: string | null, diagnosis_center: string | null, previous_treatments: string | null, allergies: string | null, hep_b: string | null, hep_c: string | null, hiv: string | null, splenectomy: string | null, clinical_notes: string | null, extra_data: string | null, };
export type Patient = { id: string, created_by: string, created_at: string, updated_at: string, reg_no: string, family_id: string, full_name: string, dob: string, gender: string, blood_group: string, b_form: string | null, village_id: string, address: string, phone: string, secondary_phone: string | null, lifecycle_status: string, status_date: string, status_note: string | null, diagnosis: string, diagnosed_on: string | null, diagnosis_center: string | null, previous_treatments: string | null, allergies: string | null, hep_b: string | null, hep_c: string | null, hiv: string | null, splenectomy: string | null, clinical_notes: string | null, extra_data: string | null, };
export type SupportInput = { effective_on: string, reason: string, free_medicines: boolean, free_lab_tests: boolean, blood_transfusion_support: boolean, financial_assistance: boolean, monthly_stipend_pkr: number | null, notes: string | null, };
export type Support = { actor: string | null, id: string, created_by: string, created_at: string, updated_at: string, patient_id: string, sequence_no: number, effective_on: string, reason: string, free_medicines: boolean, free_lab_tests: boolean, blood_transfusion_support: boolean, financial_assistance: boolean, monthly_stipend_pkr: number | null, notes: string | null, };
export type FamilyLink = { id: string, };
export type FamilyChoice = FamilyLink | FamilyInput;
export type Intake = { patient: PatientInput, family: FamilyChoice, support: SupportInput, confirm_duplicate: boolean | null, media_ids: Array<string>, };
export type PatientHit = { id: string, reg_no: string, full_name: string, father_name: string, village_id: string, blood_group: string, lifecycle_status: string, updated_at: string, 
/**
 * "Village (Sub-area), Tehsil, District"
 */
area: string, free_medicines: boolean, free_lab_tests: boolean, blood_transfusion_support: boolean, financial_assistance: boolean, 
/**
 * Next open transfusion due date. Null without transfusions view access, and null for a
 * child who moved away, completed BMT or died (see `stopped`).
 */
next_due: string | null, 
/**
 * True when the child is no longer active, so no next transfusion is shown.
 */
stopped: boolean, 
/**
 * Hb before the latest recorded transfusion, and its day. Null without transfusions
 * view access, or when no transfusion with an Hb is recorded.
 */
last_hb: number | null, last_hb_on: string | null, 
/**
 * The child's current photo (GET /media/{id}); null when none was saved or the
 * caller may not view registration records.
 */
photo_id: string | null, };
export type PatientMatch = { id: string, reg_no: string, full_name: string, father_name: string, 
/**
 * Why it matched: `name_and_father`, `cnic` or `phone` (the strongest first).
 */
reason: string, };
export type Lifecycle = { lifecycle_status: string, status_date: string, status_note: string | null, };
export type Profile = { issues: Array<Issue> | null, assistance: Array<Aid> | null, transfusions: Array<Transfusion> | null, consultations: Array<Consultation> | null, reports: Array<LabReport> | null, orders: Array<LabOrder> | null, categories: Array<LabTestType>, metrics: Array<LabMetric>, last_hb: number | null, next_due: string | null, next_checkup: string | null, editable: Array<string>, donor_access: boolean, patient: Patient, 
/**
 * Latest live photo id of this child when the caller can view registration documents.
 */
photo_id: string | null, documents: Array<Document>, history: Array<Support>, activity: Array<Activity>, area: string, family: Family | null, siblings: Array<PatientHit>, support: Support | null, age_months: number, warnings: Array<string>, 
/**
 * Set only by GET /patients/{id}: each history list there holds the most recent
 * [`PROFILE_RECENT`] entries, and these are the full counts. The paged list endpoints
 * (transfusions, consultations, lab reports and orders, issues, aid with `patient_id`)
 * and /patients/{id}/timeline and /documents give the rest.
 */
counts: ProfileCounts | null, };
export type ProfileCounts = { 
/**
 * Entries kept per list (PROFILE_RECENT).
 */
recent: number, transfusions: number, consultations: number, reports: number, orders: number, issues: number, assistance: number, documents: number, activity: number, };
export type Document = { original_name: string | null, id: string, purpose: string, mime: string, created_at: string, bytes: number, };
export type Links = { media_ids: Array<string>, };
export type Activity = { date: string, event: string, actor: string, };
export type Output = { father_name: string | null, father_cnic: string | null, 
/**
 * Family code printed on the registration slip; null on other templates.
 */
family_code: string | null, branding: string, as_of: string, sections: Profile, 
/**
 * "full" or "donor_safe".
 */
copy: string, 
/**
 * Plain names of what a donor-safe copy leaves out; empty on a full copy.
 */
hidden: Array<string>, };
export type Envelope<T> = { data: T, meta: Meta, };
export type Login = { username: string, password: string, };
export type Recover = { username: string, 
/**
 * The 64 hexadecimal characters of the recovery sheet; spaces and dashes are ignored.
 */
recovery_key: string, new_password: string, };
export type LeftoverCleanup = { names: Array<string>, };
export type CleanupResult = { removed: Array<Leftover>, remaining: Array<Leftover>, };
export type Acknowledged = { audit_id: string, };
export type Leftover = { 
/**
 * Folder or file name inside the data folder.
 */
name: string, 
/**
 * pre_migration, before_restore or rejected.
 */
kind: string, bytes: number, 
/**
 * Last change, RFC 3339 UTC.
 */
modified_at: string | null, 
/**
 * The newest pre-migration copy, which cleanup always keeps.
 */
keep: boolean, };
export type Inventory = { 
/**
 * before-restore-* and rejected-* folders kept by restore recovery.
 */
restore_evidence: Group, 
/**
 * pending-restore or restore-journal still present outside startup.
 */
interrupted_restore: Group, 
/**
 * Temporary files and folders left by an interrupted backup, restore or conversion.
 */
staging_leftovers: Group, pre_migration_copies: Group, 
/**
 * Files under media with no media record.
 */
orphan_media: Group, 
/**
 * Files for media records that are not linked to any record owner.
 */
unlinked_media: Group, live_media: LiveMedia, 
/**
 * Browser engine profile folders in the data folder.
 */
webview_profiles: Group, 
/**
 * Links and junctions that were counted but not followed.
 */
links_skipped: number, };
export type Group = { count: number, bytes: number, ages: Ages, 
/**
 * Entries whose database opens with this clinic's key and passes integrity checks.
 */
verified: number, unreadable: number, };
export type Ages = { under_7_days: number, under_30_days: number, under_180_days: number, older: number, };
export type LiveMedia = { referenced: number, verified: number, missing: number, damaged: number, 
/**
 * Verified files still stored in the original unencrypted form.
 */
legacy_plaintext: number, };
export type NewUser = { username: string, password: string, role: string, };
export type EditUser = { active: boolean | null, username: string | null, role: string | null, };
export type Password = { current_password: string | null, new_password: string, };
export type User = { id: string, username: string, role: string, active: boolean, created_at: string, created_by: string, updated_at: string, };
export type Account = { user: User, permissions: { [key in string]?: string }, };
export type CurrentAccount = { user: User, permissions: { [key in string]?: string }, license: License, };
export type Session = { token: string, user: User, permissions: { [key in string]?: string }, expires_at: string, mode: string, };
export type AuditLog = { actor_label: string, record_label: string, 
/**
 * Plain sentence of what happened, for example "Backup to this computer, verified".
 */
description: string, 
/**
 * Area the entry belongs to: patients, blood_bank, medicines, accounting, donations, staff,
 * administration or sign_in.
 */
area: string, id: string, created_at: string, created_by: string, module: string, action: string, record_id: string, reason: string | null, trace_id: string, };
export type ClinicSettings = { 
/**
 * D5: weekly off day, "monday" to "sunday" or "none". Default "sunday".
 */
weekly_off: string | null, 
/**
 * D8: reminder line printed on the registration slip; not printed while empty.
 */
slip_reminder: string | null, 
/**
 * D12: Hb reference line on the chart, g/dL; no line while empty.
 */
hb_reference_g_dl: string | null, 
/**
 * D12: range check for a typed Hb reading, g/dL; no check while either end is empty.
 */
hb_check_low_g_dl: string | null, hb_check_high_g_dl: string | null, 
/**
 * Pre-transfusion Hb target band, g/dL (typically 9 to 10.5), drawn on the Hb chart and the
 * Home sparkline; no band while either end is empty.
 */
hb_target_low_g_dl: string | null, hb_target_high_g_dl: string | null, 
/**
 * Months after the last ferritin result when Home lists the test as due; off while empty.
 */
ferritin_every_months: string | null, };
export type ClinicSettingsInput = { settings: ClinicSettings, reason: string, };
export type HomeToday = { date: string, counts: QueueCounts, rows: Array<QueueRow>, 
/**
 * The next day after today with open bookings, for an empty day.
 */
next_booking: NextBooking | null, };
export type QueueCounts = { 
/**
 * Bookings due today, whatever their state.
 */
booked: number, waiting: number, in_chair: number, 
/**
 * Due today and not here yet.
 */
not_here: number, 
/**
 * Due on one of the last 14 days and not here today.
 */
overdue: number, done: number, };
export type NextBooking = { date: string, count: number, };
export type QueueRow = { transfusion_id: string, patient_id: string, name: string, reg_no: string, place: string, blood_group: string, due_on: string | null, arrived_at: string | null, started_at: string | null, performed_on: string | null, arrangement_status: string, 
/**
 * Null without view on blood donors.
 */
assigned_donor_name: string | null, donor_arrived_at: string | null, updated_at: string, 
/**
 * Latest photo; only with registration view.
 */
photo_id: string | null, 
/**
 * Parent's phone; only with registration view.
 */
phone: string | null, state: string, 
/**
 * Up to the last 6 pre-transfusion Hb values, oldest first.
 */
hb_recent: Array<number>, };
export type FollowUp = { rows: Array<AlertRow>, 
/**
 * Records left out because a date on them cannot be read (legacy data): chelator issues and
 * children whose last ferritin or registration date is unreadable. Home tells a manager.
 */
left_out: number, };
export type MonthSoFar = { 
/**
 * "2026-12".
 */
month: string, transfusions: number | null, 
/**
 * Transfusions last month from its first day to the same day of the month.
 */
transfusions_prev_to_date: number | null, 
/**
 * Transfusions in each of the last 8 weeks, Monday first, this week last.
 */
weekly: Array<WeekCount> | null, hb_mix: HbMix | null, active: number | null, registered: number | null, checkups: number | null, lab_tests: number | null, donations_paisa: number | null, spent_paisa: number | null, spend_by_category: Array<CategorySpend> | null, };
export type WeekCount = { week_start: string, count: number, };
export type HbMix = { guide_low: number, under_7: number, from_7_to_8: number, from_8_to_guide: number, guide_and_over: number, };
export type CategorySpend = { category: string, amount_paisa: number, };
export type SetupStep = { step: string, done: boolean, };
export type Location = { id: string, name: string, district_id: string | null, tehsil_id: string | null, 
/**
 * Union Council / Post Office / Mohalla qualifier. Villages only.
 */
sub_area: string | null, created_at: string, updated_at: string, created_by: string, };
export type PlaceInput = { name: string | null, district_id: string | null, tehsil_id: string | null, 
/**
 * Villages only. Omitted keeps the current value on rename; null or blank clears it.
 */
sub_area?: string | null, reason: string | null, };
export type Counts = { id: string, children: number | null, donors: number | null, financial_donors: number | null, by_support: { [key in string]?: number } | null, };
export type MergeInput = { source_village_id: string, target_village_id: string, reason: string, };
export type MergeResult = { target: Location, patients: number, blood_donors: number, financial_donors: number, };
export type AreaSummary = { id: string, name: string, parent_id: string | null, sub_area: string | null, sort_order: bigint, outside_ajk: boolean, active_children: number | null, children_by_support: { [key in string]?: number } | null, blood_donors_total: number | null, blood_donors_eligible_today: number | null, upcoming_blood_demand_30d: number | null, financial_donors_count: number | null, 
/**
 * Whole rupees, non-voided cash and bank donations only.
 */
total_donations_pkr: number | null, };
export type CountryTotal = { country: string, financial_donors: number, total_donations_pkr: number, };
export type OutsideSummary = { active_children: number | null, blood_donors_total: number | null, financial_donors_count: number | null, total_donations_pkr: number | null, by_country: Array<CountryTotal> | null, };
export type MapSummary = { as_of: string, districts: Array<AreaSummary>, tehsils: Array<AreaSummary>, villages: Array<AreaSummary>, outside_ajk_summary: OutsideSummary, };
export type ArchiveInput = { reason: string, };
export type Archived = { id: string, kind: string, deleted_at: string, };
export type DeletedRecord = { id: string, 
/**
 * patient, blood_donor or financial_donor
 */
kind: string, name: string, 
/**
 * Registration number, blood group or donor type, depending on kind.
 */
detail: string, area: string | null, deleted_at: string, deleted_by: string | null, reason: string | null, updated_at: string, };
