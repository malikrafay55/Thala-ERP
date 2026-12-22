// Generated from Rust DTOs. Do not edit.
export type Pick = { kind: string, };
export type NativeSelection = { selection_token: string, };
export type Destination = { target: string, selection_token: string | null, account: string | null, bucket: string | null, access: string | null, secret: string | null, };
export type BackupRequest = { target: string, selection_token: string | null, };
export type RestoreRequest = { selection_token: string, recovery_key: string, };
export type ConfirmRestore = { confirmation: boolean, };
export type RecoverySheet = { recovery_key: string, };
export type Reauth = { password: string, };
export type Activation = { request_code: string, };
export type ConsentInput = { consent_ref: string, operator: string, scope: string, expires_at: string, };
export type Consent = { id: string, expires_at: string, };
export type EndConsent = { reason: string, };
export type Ended = { ended_at: string, };
export type Diagnostics = { version: string, health: string, backup_status: BackupStatus, };
export type License = { mode: string, renewal_on: string | null, grace_remaining_days: number, modules: Array<string>, organization: string, logo_url: string | null, activated: boolean, };
export type BackupStatus = { local_at: string | null, cloud_at: string | null, pending: number, local_color: string, cloud_color: string, cloud_configured: boolean, sync_configured: boolean, secondary: boolean, };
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
export type Statement = { donor: string, year: number, donations: Array<Donation>, totals_by_fund: Record<string, number>, in_kind_paisa: number, };
export type Staff = { id: string, created_at: string, updated_at: string, created_by: string, name: string, cnic: string, phone: string, address: string, designation: string, joined_on: string, status: string, base_paisa: number, staff_code: string, media_ids: Array<string>, };
export type StaffInput = { name: string, cnic: string, phone: string, address: string, designation: string, joined_on: string, status: string, base_paisa: number, media_ids: Array<string>, };
export type Attendance = { id: string, created_at: string, updated_at: string, created_by: string, staff_id: string, work_date: string, status: string, };
export type AttendanceInput = { staff_id: string, work_date: string, status: string, };
export type AttendanceBatch = { month: string, entries: Array<AttendanceInput>, };
export type PayrollRun = { id: string, created_at: string, updated_at: string, created_by: string, month: string, status: string, account_id: string, approved_by: string | null, approved_at: string | null, voided: boolean, };
export type PayrollRunInput = { month: string, account_id: string, };
export type PayrollItem = { absence_days: number, possible_partial_month: boolean, id: string, created_at: string, updated_at: string, created_by: string, run_id: string, staff_id: string, name: string, staff_code: string, base_paisa: number, allowance_paisa: number, deduction_paisa: number, advance_paisa: number, net_paisa: number, };
export type Adjustment = { allowance_paisa: number, deduction_paisa: number, advance_paisa: number, };
export type Approval = { confirmation: boolean, };
export type Voucher = { id: string, created_at: string, updated_at: string, created_by: string, voucher_no: string, posted_on: string, kind: string, account_id: string | null, fund: string, amount_paisa: number, category_id: string | null, payee: string | null, notes: string | null, donation_id: string | null, aid_id: string | null, payroll_id: string | null, account: string | null, category: string | null, void_reason: string | null, voided_at: string | null, media_ids: Array<string>, };
export type VoucherInput = { posted_on: string, account_id: string, fund: string, amount_paisa: number, category_id: string, payee: string, notes: string | null, media_ids: Array<string>, };
export type TransferInput = { transfer_date: string, from_account_id: string, to_account_id: string, fund_type: string, amount_pkr: string, notes: string | null, };
export type VoucherVoid = { id: string, created_at: string, updated_at: string, created_by: string, voucher_id: string, reason: string, };
export type VoidInput = { reason: string, };
export type Balance = { account_id: string, account: string, fund: string, balance_paisa: number, };
export type BloodDonor = { id: string, created_at: string, updated_at: string, created_by: string, name: string, blood_group: string, phone: string, village_id: string, dob: string, gender: string, last_donation_date: string | null, next_eligible_date: string | null, status: string, reason: string | null, district_id: string, tehsil_id: string, area: string, reserved: string | null, ready: boolean, };
export type BloodDonorInput = { name: string, blood_group: string, phone: string, village_id: string, dob: string, gender: string, status: string, reason: string | null, 
/**
 * Optional most recent donation before registration. Recorded as a donation history entry,
 * which sets the next eligible date to 90 days later.
 */
last_donation_date?: string | null, };
export type BloodDonation = { id: string, created_at: string, updated_at: string, created_by: string, donor_id: string, donated_on: string, facility: string | null, transfusion_id: string | null, notes: string | null, };
export type BloodDonationInput = { donor_id: string, donated_on: string, facility: string | null, transfusion_id: string | null, notes: string | null, };
export type Deferral = { status: string, reason: string, };
export type DemandRow = { group: string, active: number, unscheduled: number, overdue: number, today_to_7: number, day_8_to_14: number, day_15_to_30: number, gross_bags: number, remaining_bags: number, ready: number, unassigned: number, shortage: boolean, };
export type DemandChild = { patient_id: string, reg_no: string, name: string, blood_group: string, village_id: string, district_id: string, tehsil_id: string, area: string, supported: boolean, due_on: string | null, last_hb: number | null, bags: number, estimated: boolean, arrangement_status: string, transfusion_id: string | null, assigned_donor_id: string | null, updated_at: string | null, };
export type Arrangement = { arrangement_status: string, assigned_donor_id: string | null, reason: string | null, };
export type AlertSource = { kind: string, id: string, };
export type AlertRow = { source: AlertSource, medicine_id: string | null, due_on: string | null, bucket: string, summary: string, patient_id: string | null, updated_at: string, contacts: Array<Reminder>, };
export type AlertSummary = { critical_count: number, warning_count: number, upcoming_count: number, total_count: number, transfusions: number, consultations: number, lab_tests: number, medicine_stock: number, preview: Array<AlertPreview>, };
export type AlertPreview = { title: string, queue: string, severity: string, target: string, };
export type Reminder = { id: string, created_at: string, updated_at: string, created_by: string, transfusion_id: string | null, consultation_id: string | null, lab_order_id: string | null, contacted_at: string, notes: string | null, };
export type Contact = { source: AlertSource, notes: string | null, };
export type Reschedule = { source: AlertSource, due_on: string, reason: string, };
export type Overview = { finance_paisa: { [key in string]?: number } | null, active: number | null, by_support: { [key in string]?: number } | null, overdue: number | null, transfusions: number | null, demand: Array<DemandRow> | null, };
export type Report = { title: string, columns: Array<string>, rows: Array<Array<string>>, totals_paisa: { [key in string]?: number }, };
export type PrintData = { branding: string, as_of: string, sections: Array<Report>, text: string | null, };
export type Medicine = { id: string, created_at: string, updated_at: string, created_by: string, name: string, strength: string, unit: string, low_threshold: number, };
export type MedicineInput = { name: string, strength: string, unit: string, low_threshold: number, };
export type Batch = { id: string, created_at: string, updated_at: string, created_by: string, medicine_id: string, batch_no: string, expires_on: string, received_on: string, source: string, received: number, remaining: number, };
export type BatchInput = { medicine_id: string, batch_no: string, expires_on: string, received_on: string, source: string, received: number, };
export type Issue = { id: string, created_at: string, updated_at: string, created_by: string, patient_id: string, batch_id: string, issued_on: string, dosage: string, quantity: number, duration_days: number, funding: string, issued_by: string, medicine_id: string, name: string, strength: string, unit: string, batch_no: string, issuer: string, };
export type IssueInput = { patient_id: string, batch_id: string, issued_on: string, dosage: string, quantity: number, duration_days: number, funding: string, };
export type Aid = { id: string, created_at: string, updated_at: string, created_by: string, patient_id: string, paid_on: string, kind: string, amount_paisa: number, fund: string, method: string, account_id: string, recipient: string, notes: string | null, auto_post: boolean, media_ids: Array<string>, voided: boolean, voucher_no: string | null, };
export type AidInput = { patient_id: string, paid_on: string, kind: string, amount_paisa: number, fund: string, method: string, account_id: string, recipient: string, notes: string | null, auto_post: boolean, media_ids: Array<string>, };
export type LedgerAccount = { id: string, created_at: string, updated_at: string, created_by: string, name: string, kind: string, };
export type LedgerAccountInput = { name: string, kind: string, };
export type ExpenseCategory = { id: string, created_at: string, updated_at: string, created_by: string, name: string, classification: string, zakat_allowed: boolean, };
export type ExpenseCategoryInput = { name: string, classification: string, zakat_allowed: boolean, };
export type Stock = { medicine_id: string, remaining: number, low: boolean, batches: Array<Batch>, expiring_ids: Array<string>, expired_ids: Array<string>, };
export type Repeat = { month: string, items: Array<IssueInput>, };
export type PaymentAccount = { id: string, name: string, kind: string, };
export type Transfusion = { id: string, created_at: string, updated_at: string, created_by: string, patient_id: string, due_on: string | null, performed_on: string | null, facility: string | null, pre_hb: number | null, transfused_group: string | null, quantity: number | null, unit: string | null, actual_donor_id: string | null, reaction: string | null, reaction_notes: string | null, mismatch_reason: string | null, next_due_on: string | null, arrangement_status: string, assigned_donor_id: string | null, donation_mismatch: boolean, media_ids: Array<string>, };
export type TransfusionInput = { patient_id: string, due_on: string | null, performed_on: string | null, facility: string | null, pre_hb: number | null, transfused_group: string | null, quantity: number | null, unit: string | null, actual_donor_id: string | null, reaction: string | null, reaction_notes: string | null, mismatch_reason: string | null, next_due_on: string | null, media_ids: Array<string>, };
export type Consultation = { id: string, created_at: string, updated_at: string, created_by: string, patient_id: string, scheduled_on: string, status: string, doctor: string, facility: string, purpose: string, completed_on: string | null, weight_kg: number | null, height_cm: number | null, instructions: string | null, treatment: string | null, follow_up_on: string | null, previous_id: string | null, media_ids: Array<string>, };
export type ConsultationInput = { patient_id: string, scheduled_on: string, status: string, doctor: string, facility: string, purpose: string, completed_on: string | null, weight_kg: number | null, height_cm: number | null, instructions: string | null, treatment: string | null, follow_up_on: string | null, media_ids: Array<string>, };
export type LabTestType = { id: string, created_at: string, updated_at: string, created_by: string, name: string, };
export type LabTestTypeInput = { name: string, };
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
 * Next open transfusion due date. Null without transfusions view access.
 */
next_due: string | null, };
export type Lifecycle = { lifecycle_status: string, status_date: string, status_note: string | null, };
export type Profile = { issues: Array<Issue> | null, assistance: Array<Aid> | null, transfusions: Array<Transfusion> | null, consultations: Array<Consultation> | null, reports: Array<LabReport> | null, orders: Array<LabOrder> | null, categories: Array<LabTestType>, metrics: Array<LabMetric>, last_hb: number | null, next_due: string | null, next_checkup: string | null, editable: Array<string>, donor_access: boolean, patient: Patient, documents: Array<Document>, history: Array<Support>, activity: Array<Activity>, area: string, family: Family | null, siblings: Array<PatientHit>, support: Support | null, age_months: number, warnings: Array<string>, };
export type Document = { original_name: string | null, id: string, purpose: string, mime: string, created_at: string, bytes: number, };
export type Links = { media_ids: Array<string>, };
export type Activity = { date: string, event: string, actor: string, };
export type Output = { father_name: string | null, father_cnic: string | null, branding: string, as_of: string, sections: Profile, };
export type Envelope<T> = { data: T, meta: Meta, };
export type Login = { username: string, password: string, };
export type NewUser = { username: string, password: string, role: string, };
export type EditUser = { active: boolean | null, username: string | null, role: string | null, };
export type Password = { current_password: string | null, new_password: string, };
export type User = { id: string, username: string, role: string, active: boolean, created_at: string, created_by: string, updated_at: string, };
export type Account = { user: User, permissions: { [key in string]?: string }, };
export type CurrentAccount = { user: User, permissions: { [key in string]?: string }, license: License, };
export type Session = { token: string, user: User, permissions: { [key in string]?: string }, expires_at: string, mode: string, };
export type AuditLog = { actor_label: string, record_label: string, id: string, created_at: string, created_by: string, module: string, action: string, record_id: string, reason: string | null, trace_id: string, };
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
