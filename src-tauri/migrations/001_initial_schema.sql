-- Initial schema. Application generates UUID v4, UTC timestamps and actor IDs.
-- created_by is the acting user, including support changes and approvals where applicable.
PRAGMA foreign_keys=ON;

CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('super_admin','manager')),
  active INTEGER NOT NULL CHECK(active IN (0,1))
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE TABLE user_permissions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  user_id TEXT NOT NULL REFERENCES users(id),
  module TEXT NOT NULL CHECK(module IN ('registration','profile','transfusions','labs','consultations','medicines','aid','demand','blood_donors','alerts','locations','dashboard','donations','accounting','hr','administration')),
  level TEXT NOT NULL CHECK(level IN ('none','view','edit','full_void')),
  UNIQUE(user_id,module)
);

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  module TEXT NOT NULL,
  record_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('CREATE','UPDATE','STATUS_CHANGE','VOID','RESTORE','VENDOR_SUPPORT')),
  reason TEXT,
  changes_json TEXT,
  trace_id TEXT NOT NULL
);

CREATE TABLE code_counters (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  prefix TEXT NOT NULL,
  year INTEGER NOT NULL,
  last_number INTEGER NOT NULL,
  UNIQUE(prefix,year)
);

CREATE TABLE districts (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE tehsils (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  district_id TEXT NOT NULL REFERENCES districts(id),
  name TEXT NOT NULL,
  UNIQUE(district_id,name)
);

CREATE TABLE villages (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  tehsil_id TEXT NOT NULL REFERENCES tehsils(id),
  name TEXT NOT NULL,
  UNIQUE(tehsil_id,name)
);

CREATE TABLE families (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  family_code TEXT NOT NULL UNIQUE,
  father_name TEXT NOT NULL,
  father_cnic TEXT,
  father_alive INTEGER NOT NULL CHECK(father_alive IN (0,1)),
  occupation TEXT,
  work_details TEXT,
  mother_name TEXT,
  mother_occupation TEXT,
  income_paisa INTEGER NOT NULL CHECK(income_paisa>=0),
  members INTEGER NOT NULL CHECK(members>0),
  earners INTEGER NOT NULL CHECK(earners>=0),
  affected_children INTEGER NOT NULL CHECK(affected_children>=0),
  housing TEXT NOT NULL CHECK(housing IN ('owned','rented')),
  tier TEXT NOT NULL CHECK(tier IN ('zakat_eligible','partial','self_sustaining')),
  verification_notes TEXT,
  CHECK(earners<=members AND affected_children<=members)
);

CREATE TABLE patients (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  reg_no TEXT NOT NULL UNIQUE,
  family_id TEXT NOT NULL REFERENCES families(id),
  full_name TEXT NOT NULL,
  dob TEXT NOT NULL,
  gender TEXT NOT NULL,
  blood_group TEXT NOT NULL CHECK(blood_group IN ('A+','A-','B+','B-','O+','O-','AB+','AB-')),
  b_form TEXT,
  village_id TEXT NOT NULL REFERENCES villages(id),
  address TEXT NOT NULL,
  phone TEXT NOT NULL,
  secondary_phone TEXT,
  lifecycle_status TEXT NOT NULL CHECK(lifecycle_status IN ('active','transferred','completed_bmt','deceased')),
  status_date TEXT NOT NULL,
  status_note TEXT,
  diagnosis TEXT NOT NULL,
  diagnosed_on TEXT,
  diagnosis_center TEXT,
  previous_treatments TEXT,
  allergies TEXT,
  hep_b TEXT,
  hep_c TEXT,
  hiv TEXT,
  splenectomy TEXT,
  clinical_notes TEXT,
  extra_data TEXT CHECK(extra_data IS NULL OR json_valid(extra_data))
);

CREATE TABLE patient_support_history (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  patient_id TEXT NOT NULL REFERENCES patients(id),
  effective_on TEXT NOT NULL,
  sequence_no INTEGER NOT NULL CHECK(sequence_no>0),
  reason TEXT NOT NULL,
  free_medicines INTEGER NOT NULL CHECK(free_medicines IN (0,1)),
  free_lab_tests INTEGER NOT NULL CHECK(free_lab_tests IN (0,1)),
  blood_transfusion_support INTEGER NOT NULL CHECK(blood_transfusion_support IN (0,1)),
  financial_assistance INTEGER NOT NULL CHECK(financial_assistance IN (0,1)),
  monthly_stipend_pkr INTEGER CHECK(monthly_stipend_pkr>=0 AND (monthly_stipend_pkr IS NULL OR financial_assistance=1)),
  notes TEXT,
  UNIQUE(patient_id,sequence_no)
);

CREATE TABLE blood_donors (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  name TEXT NOT NULL,
  blood_group TEXT NOT NULL CHECK(blood_group IN ('A+','A-','B+','B-','O+','O-','AB+','AB-')),
  phone TEXT NOT NULL,
  village_id TEXT NOT NULL REFERENCES villages(id),
  dob TEXT NOT NULL,
  gender TEXT NOT NULL,
  last_donation_date TEXT,
  next_eligible_date TEXT GENERATED ALWAYS AS (date(last_donation_date,'+90 days')) STORED,
  status TEXT NOT NULL CHECK(status IN ('eligible','temporarily_deferred','permanently_deferred')),
  reason TEXT
);

CREATE TABLE transfusions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  patient_id TEXT NOT NULL REFERENCES patients(id),
  due_on TEXT,
  arrangement_status TEXT NOT NULL CHECK(arrangement_status IN ('pending','donor_committed','blood_arranged')),
  assigned_donor_id TEXT REFERENCES blood_donors(id),
  performed_on TEXT,
  facility TEXT,
  pre_hb REAL,
  transfused_group TEXT,
  quantity REAL CHECK(quantity>0),
  unit TEXT CHECK(unit IN ('units','ml')),
  actual_donor_id TEXT REFERENCES blood_donors(id),
  reaction TEXT CHECK(reaction IN ('none','mild','severe')),
  reaction_notes TEXT,
  mismatch_reason TEXT,
  next_due_on TEXT,
  CHECK(due_on IS NOT NULL OR performed_on IS NOT NULL),
  CHECK(performed_on IS NULL OR (facility IS NOT NULL AND transfused_group IS NOT NULL AND quantity IS NOT NULL AND unit IS NOT NULL)),
  CHECK(arrangement_status!='donor_committed' OR assigned_donor_id IS NOT NULL)
);

CREATE TABLE blood_donations (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  donor_id TEXT NOT NULL REFERENCES blood_donors(id),
  donated_on TEXT NOT NULL,
  facility TEXT,
  transfusion_id TEXT REFERENCES transfusions(id),
  notes TEXT,
  UNIQUE(donor_id,donated_on)
);

CREATE TABLE lab_test_types (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE lab_metrics (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  test_type_id TEXT NOT NULL REFERENCES lab_test_types(id),
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  UNIQUE(test_type_id,name,unit)
);

CREATE TABLE lab_reports (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  patient_id TEXT NOT NULL REFERENCES patients(id),
  test_type_id TEXT NOT NULL REFERENCES lab_test_types(id),
  test_date TEXT NOT NULL,
  lab_name TEXT NOT NULL,
  notes TEXT,
  extra_data TEXT CHECK(extra_data IS NULL OR json_valid(extra_data))
);

CREATE TABLE lab_report_values (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  report_id TEXT NOT NULL REFERENCES lab_reports(id),
  metric_id TEXT NOT NULL REFERENCES lab_metrics(id),
  value REAL NOT NULL,
  reference_low REAL,
  reference_high REAL,
  reference_source TEXT,
  UNIQUE(report_id,metric_id),
  CHECK(reference_low<=reference_high)
);

CREATE TABLE lab_orders (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  patient_id TEXT NOT NULL REFERENCES patients(id),
  test_type_id TEXT NOT NULL REFERENCES lab_test_types(id),
  due_on TEXT NOT NULL,
  report_id TEXT REFERENCES lab_reports(id)
);

CREATE TABLE doctor_consultations (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  patient_id TEXT NOT NULL REFERENCES patients(id),
  scheduled_on TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('scheduled','completed','missed','rescheduled')),
  doctor TEXT NOT NULL,
  facility TEXT NOT NULL,
  purpose TEXT NOT NULL,
  completed_on TEXT,
  weight_kg REAL CHECK(weight_kg>0),
  height_cm REAL CHECK(height_cm>0),
  instructions TEXT,
  treatment TEXT,
  follow_up_on TEXT,
  previous_id TEXT REFERENCES doctor_consultations(id)
);

CREATE TABLE reminders (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  transfusion_id TEXT REFERENCES transfusions(id),
  consultation_id TEXT REFERENCES doctor_consultations(id),
  lab_order_id TEXT REFERENCES lab_orders(id),
  contacted_at TEXT NOT NULL,
  notes TEXT,
  CHECK((transfusion_id IS NOT NULL)+(consultation_id IS NOT NULL)+(lab_order_id IS NOT NULL)=1)
);

CREATE TABLE medicines (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  name TEXT NOT NULL,
  strength TEXT NOT NULL,
  unit TEXT NOT NULL,
  low_threshold INTEGER NOT NULL CHECK(low_threshold>=0),
  UNIQUE(name,strength,unit)
);

CREATE TABLE medicine_stock_batches (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  medicine_id TEXT NOT NULL REFERENCES medicines(id),
  batch_no TEXT NOT NULL,
  expires_on TEXT NOT NULL,
  received_on TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('purchased','in_kind')),
  received INTEGER NOT NULL CHECK(received>0),
  remaining INTEGER NOT NULL CHECK(remaining>=0),
  CHECK(remaining<=received),
  UNIQUE(medicine_id,batch_no)
);

CREATE TABLE medicine_issuances (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  patient_id TEXT NOT NULL REFERENCES patients(id),
  batch_id TEXT NOT NULL REFERENCES medicine_stock_batches(id),
  issued_on TEXT NOT NULL,
  dosage TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity>0),
  duration_days INTEGER NOT NULL CHECK(duration_days>0),
  funding TEXT NOT NULL CHECK(funding IN ('zakat','general','in_kind')),
  issued_by TEXT NOT NULL REFERENCES users(id)
);

CREATE TABLE accounts (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK(kind IN ('cash_in_hand','bank'))
);

CREATE TABLE expense_categories (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  name TEXT NOT NULL UNIQUE,
  classification TEXT NOT NULL CHECK(classification IN ('patient','administrative')),
  zakat_allowed INTEGER NOT NULL CHECK(zakat_allowed IN (0,1)),
  CHECK(classification='patient' OR zakat_allowed=0)
);

CREATE TABLE patient_financial_assistance (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  patient_id TEXT NOT NULL REFERENCES patients(id),
  paid_on TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('stipend','travel','reimbursement','emergency','ration_other')),
  amount_paisa INTEGER NOT NULL CHECK(amount_paisa>0),
  fund TEXT NOT NULL CHECK(fund IN ('zakat','general')),
  method TEXT NOT NULL CHECK(method IN ('cash','bank_transfer','jazzcash','easypaisa')),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  recipient TEXT NOT NULL,
  notes TEXT,
  auto_post INTEGER NOT NULL DEFAULT 1 CHECK(auto_post IN (0,1))
);

CREATE TABLE financial_donors (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  city TEXT,
  country TEXT,
  kind TEXT NOT NULL CHECK(kind IN ('one_time','monthly','institutional')),
  pledge_paisa INTEGER NOT NULL CHECK(pledge_paisa>=0),
  pledge_start TEXT,
  pledge_end TEXT
);

CREATE TABLE donations (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  receipt_no TEXT NOT NULL UNIQUE,
  donor_id TEXT NOT NULL REFERENCES financial_donors(id),
  received_on TEXT NOT NULL,
  amount_paisa INTEGER NOT NULL CHECK(amount_paisa>0),
  fund TEXT NOT NULL CHECK(fund IN ('zakat','sadaqah','general')),
  method TEXT NOT NULL CHECK(method IN ('cash','bank_transfer','jazzcash','easypaisa','cheque','in_kind')),
  account_id TEXT REFERENCES accounts(id),
  reference TEXT,
  notes TEXT,
  CHECK((method='in_kind')=(account_id IS NULL))
);

CREATE TABLE staff (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  staff_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  cnic TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL,
  address TEXT NOT NULL,
  designation TEXT NOT NULL,
  joined_on TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','resigned')),
  base_paisa INTEGER NOT NULL CHECK(base_paisa>=0)
);

CREATE TABLE staff_attendance (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  work_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('present','absent','paid_leave','half_day')),
  UNIQUE(staff_id,work_date)
);

CREATE TABLE payroll_runs (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  month TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('draft','approved')),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  approved_by TEXT REFERENCES users(id),
  approved_at TEXT
);

CREATE TABLE payroll_items (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  run_id TEXT NOT NULL REFERENCES payroll_runs(id),
  staff_id TEXT NOT NULL REFERENCES staff(id),
  base_paisa INTEGER NOT NULL CHECK(base_paisa>=0),
  allowance_paisa INTEGER NOT NULL CHECK(allowance_paisa>=0),
  deduction_paisa INTEGER NOT NULL CHECK(deduction_paisa>=0),
  advance_paisa INTEGER NOT NULL CHECK(advance_paisa>=0),
  net_paisa INTEGER GENERATED ALWAYS AS (base_paisa+allowance_paisa-deduction_paisa-advance_paisa) STORED CHECK(net_paisa>=0),
  UNIQUE(run_id,staff_id)
);

CREATE TABLE accounting_vouchers (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  voucher_no TEXT NOT NULL UNIQUE,
  posted_on TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('income','expense','noncash')),
  account_id TEXT REFERENCES accounts(id),
  fund TEXT NOT NULL CHECK(fund IN ('zakat','sadaqah','general')),
  amount_paisa INTEGER NOT NULL CHECK(amount_paisa>0),
  category_id TEXT REFERENCES expense_categories(id),
  payee TEXT,
  notes TEXT,
  donation_id TEXT REFERENCES donations(id) UNIQUE,
  aid_id TEXT REFERENCES patient_financial_assistance(id) UNIQUE,
  payroll_id TEXT REFERENCES payroll_runs(id) UNIQUE,
  CHECK((kind='noncash')=(account_id IS NULL)),
  CHECK((kind='expense')=(category_id IS NOT NULL)),
  CHECK((donation_id IS NOT NULL)+(aid_id IS NOT NULL)+(payroll_id IS NOT NULL)<=1),
  CHECK(payroll_id IS NULL OR (fund='general' AND kind='expense')),
  CHECK(aid_id IS NULL OR kind='expense'),
  CHECK(donation_id IS NULL OR kind!='expense')
);

CREATE TABLE voucher_voids (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  voucher_id TEXT NOT NULL REFERENCES accounting_vouchers(id) UNIQUE,
  reason TEXT NOT NULL CHECK(length(trim(reason))>0)
);

CREATE TABLE media (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  relative_key TEXT NOT NULL UNIQUE,sha256 T,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK(bytes>0),
  purpose TEXT NOT NULL,
  patient_id TEXT REFERENCES patients(id),
  report_id TEXT REFERENCES lab_reports(id),
  consultation_id TEXT REFERENCES doctor_consultations(id),
  transfusion_id TEXT REFERENCES transfusions(id),
  aid_id TEXT REFERENCES patient_financial_assistance(id),
  voucher_id TEXT REFERENCES accounting_vouchers(id),
  staff_id TEXT REFERENCES staff(id),
  CHECK((patient_id IS NOT NULL)+(report_id IS NOT NULL)+(consultation_id IS NOT NULL)+(transfusion_id IS NOT NULL)+(aid_id IS NOT NULL)+(voucher_id IS NOT NULL)+(staff_id IS NOT NULL)<=1)
);

CREATE TABLE backup_logs (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  target TEXT NOT NULL CHECK(target IN ('local','usb','cloud','sync_folder')),
  operation TEXT NOT NULL CHECK(operation IN ('daily','manual','migration','safety','restore')),
  status TEXT NOT NULL CHECK(status IN ('queued','running','verified','failed')),
  manifest_key TEXT,
  checksum TEXT,
  finished_at TEXT,
  retries INTEGER NOT NULL CHECK(retries>=0),
  next_attempt TEXT,
  error_code TEXT
);

CREATE TABLE media_sync (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  media_id TEXT NOT NULL REFERENCES media(id),
  target TEXT NOT NULL,
  object_key TEXT NOT NULL,
  verified_at TEXT,
  retries INTEGER NOT NULL CHECK(retries>=0),
  next_attempt TEXT,
  UNIQUE(media_id,target)
);

CREATE TABLE license_state (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  license_id TEXT NOT NULL UNIQUE,
  machine_hash TEXT NOT NULL,
  signed_payload TEXT NOT NULL,
  signature TEXT NOT NULL,
  organization TEXT NOT NULL,
  logo_key TEXT NOT NULL,
  logo_hash TEXT NOT NULL,
  modules_json TEXT NOT NULL,
  renewal_on TEXT,
  status TEXT NOT NULL CHECK(status IN ('active','renewal_notice','suspended')),
  last_verified_at TEXT NOT NULL,
  high_water_at TEXT NOT NULL,
  grace_days INTEGER NOT NULL CHECK(grace_days BETWEEN 30 AND 60)
);

CREATE INDEX ix_sessions_user_id ON sessions(user_id);
CREATE INDEX ix_user_permissions_user_id ON user_permissions(user_id);
CREATE TRIGGER protect_audit_logs_UPDATE BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER protect_audit_logs_DELETE BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE INDEX ix_tehsils_district_id ON tehsils(district_id);
CREATE INDEX ix_villages_tehsil_id ON villages(tehsil_id);
CREATE INDEX ix_patients_family_id ON patients(family_id);
CREATE INDEX ix_patients_village_id ON patients(village_id);
CREATE INDEX ix_patient_support_history_patient_id ON patient_support_history(patient_id);
CREATE TRIGGER protect_patient_support_history_UPDATE BEFORE UPDATE ON patient_support_history BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER protect_patient_support_history_DELETE BEFORE DELETE ON patient_support_history BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE INDEX ix_blood_donors_village_id ON blood_donors(village_id);
CREATE INDEX ix_transfusions_patient_id ON transfusions(patient_id);
CREATE INDEX ix_transfusions_assigned_donor_id ON transfusions(assigned_donor_id);
CREATE INDEX ix_transfusions_actual_donor_id ON transfusions(actual_donor_id);
CREATE INDEX ix_blood_donations_donor_id ON blood_donations(donor_id);
CREATE INDEX ix_blood_donations_transfusion_id ON blood_donations(transfusion_id);
CREATE INDEX ix_lab_metrics_test_type_id ON lab_metrics(test_type_id);
CREATE INDEX ix_lab_reports_patient_id ON lab_reports(patient_id);
CREATE INDEX ix_lab_reports_test_type_id ON lab_reports(test_type_id);
CREATE INDEX ix_lab_report_values_report_id ON lab_report_values(report_id);
CREATE INDEX ix_lab_report_values_metric_id ON lab_report_values(metric_id);
CREATE INDEX ix_lab_orders_patient_id ON lab_orders(patient_id);
CREATE INDEX ix_lab_orders_test_type_id ON lab_orders(test_type_id);
CREATE INDEX ix_lab_orders_report_id ON lab_orders(report_id);
CREATE INDEX ix_doctor_consultations_patient_id ON doctor_consultations(patient_id);
CREATE INDEX ix_doctor_consultations_previous_id ON doctor_consultations(previous_id);
CREATE INDEX ix_reminders_transfusion_id ON reminders(transfusion_id);
CREATE INDEX ix_reminders_consultation_id ON reminders(consultation_id);
CREATE INDEX ix_reminders_lab_order_id ON reminders(lab_order_id);
CREATE INDEX ix_medicine_stock_batches_medicine_id ON medicine_stock_batches(medicine_id);
CREATE INDEX ix_medicine_issuances_patient_id ON medicine_issuances(patient_id);
CREATE INDEX ix_medicine_issuances_batch_id ON medicine_issuances(batch_id);
CREATE INDEX ix_medicine_issuances_issued_by ON medicine_issuances(issued_by);
CREATE INDEX ix_patient_financial_assistance_patient_id ON patient_financial_assistance(patient_id);
CREATE INDEX ix_patient_financial_assistance_account_id ON patient_financial_assistance(account_id);
CREATE INDEX ix_donations_donor_id ON donations(donor_id);
CREATE INDEX ix_donations_account_id ON donations(account_id);
CREATE INDEX ix_staff_attendance_staff_id ON staff_attendance(staff_id);
CREATE INDEX ix_payroll_runs_account_id ON payroll_runs(account_id);
CREATE INDEX ix_payroll_runs_approved_by ON payroll_runs(approved_by);
CREATE INDEX ix_payroll_items_run_id ON payroll_items(run_id);
CREATE INDEX ix_payroll_items_staff_id ON payroll_items(staff_id);
CREATE INDEX ix_accounting_vouchers_account_id ON accounting_vouchers(account_id);
CREATE INDEX ix_accounting_vouchers_category_id ON accounting_vouchers(category_id);
CREATE INDEX ix_accounting_vouchers_donation_id ON accounting_vouchers(donation_id);
CREATE INDEX ix_accounting_vouchers_aid_id ON accounting_vouchers(aid_id);
CREATE INDEX ix_accounting_vouchers_payroll_id ON accounting_vouchers(payroll_id);
CREATE TRIGGER protect_accounting_vouchers_UPDATE BEFORE UPDATE ON accounting_vouchers BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER protect_accounting_vouchers_DELETE BEFORE DELETE ON accounting_vouchers BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE INDEX ix_voucher_voids_voucher_id ON voucher_voids(voucher_id);
CREATE TRIGGER protect_voucher_voids_UPDATE BEFORE UPDATE ON voucher_voids BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER protect_voucher_voids_DELETE BEFORE DELETE ON voucher_voids BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE INDEX ix_media_patient_id ON media(patient_id);
CREATE INDEX ix_media_report_id ON media(report_id);
CREATE INDEX ix_media_consultation_id ON media(consultation_id);
CREATE INDEX ix_media_transfusion_id ON media(transfusion_id);
CREATE INDEX ix_media_aid_id ON media(aid_id);
CREATE INDEX ix_media_voucher_id ON media(voucher_id);
CREATE INDEX ix_media_staff_id ON media(staff_id);
CREATE INDEX ix_media_sync_media_id ON media_sync(media_id);
CREATE UNIQUE INDEX one_due ON transfusions(patient_id) WHERE performed_on IS NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX one_assignment ON transfusions(assigned_donor_id) WHERE performed_on IS NULL AND deleted_at IS NULL;
CREATE INDEX demand ON transfusions(due_on,arrangement_status) WHERE performed_on IS NULL AND deleted_at IS NULL;
CREATE INDEX eligibility ON blood_donors(blood_group,status,next_eligible_date);
CREATE INDEX patient_lookup ON patients(full_name COLLATE NOCASE);
CREATE INDEX patient_phone ON patients(phone);
CREATE INDEX secondary_lookup ON patients(secondary_phone);
CREATE INDEX parent_lookup ON families(father_name COLLATE NOCASE);
CREATE INDEX duplicate_check ON families(father_cnic);
CREATE INDEX active_groups ON patients(lifecycle_status,blood_group);
CREATE INDEX effective_support ON patient_support_history(patient_id,effective_on,sequence_no);
CREATE INDEX lab_dates ON lab_reports(patient_id,test_date);
CREATE INDEX lab_due ON lab_orders(due_on) WHERE report_id IS NULL;
CREATE INDEX visits ON doctor_consultations(status,scheduled_on);
CREATE INDEX followups ON doctor_consultations(follow_up_on);
CREATE INDEX stock_expiry ON medicine_stock_batches(expires_on) WHERE remaining>0;
CREATE INDEX ledger ON accounting_vouchers(account_id,fund,posted_on);
CREATE INDEX receipts ON donations(donor_id,received_on);
CREATE INDEX audit_history ON audit_logs(module,record_id,created_at);
CREATE INDEX backup_state ON backup_logs(target,finished_at);
CREATE TRIGGER restrict_zakat BEFORE INSERT ON accounting_vouchers
WHEN NEW.kind='expense' AND NEW.fund='zakat' AND NOT EXISTS
(SELECT 1 FROM expense_categories WHERE id=NEW.category_id AND classification='patient' AND zakat_allowed=1 AND deleted_at IS NULL)
BEGIN SELECT RAISE(ABORT,'restricted fund'); END;

CREATE UNIQUE INDEX username_lookup ON users(username COLLATE NOCASE);
CREATE INDEX session_user ON sessions(user_id,revoked_at);
CREATE TRIGGER no_delete_users BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_sessions BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_user_permissions BEFORE DELETE ON user_permissions BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_code_counters BEFORE DELETE ON code_counters BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_districts BEFORE DELETE ON districts BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_tehsils BEFORE DELETE ON tehsils BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_villages BEFORE DELETE ON villages BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_families BEFORE DELETE ON families BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_patients BEFORE DELETE ON patients BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_blood_donors BEFORE DELETE ON blood_donors BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_transfusions BEFORE DELETE ON transfusions BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_blood_donations BEFORE DELETE ON blood_donations BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_lab_test_types BEFORE DELETE ON lab_test_types BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_lab_metrics BEFORE DELETE ON lab_metrics BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_lab_reports BEFORE DELETE ON lab_reports BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_lab_report_values BEFORE DELETE ON lab_report_values BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_lab_orders BEFORE DELETE ON lab_orders BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_doctor_consultations BEFORE DELETE ON doctor_consultations BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_reminders BEFORE DELETE ON reminders BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_medicines BEFORE DELETE ON medicines BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_medicine_stock_batches BEFORE DELETE ON medicine_stock_batches BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_medicine_issuances BEFORE DELETE ON medicine_issuances BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_accounts BEFORE DELETE ON accounts BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_expense_categories BEFORE DELETE ON expense_categories BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_patient_financial_assistance BEFORE DELETE ON patient_financial_assistance BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_financial_donors BEFORE DELETE ON financial_donors BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_donations BEFORE DELETE ON donations BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_staff BEFORE DELETE ON staff BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_staff_attendance BEFORE DELETE ON staff_attendance BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_payroll_runs BEFORE DELETE ON payroll_runs BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_payroll_items BEFORE DELETE ON payroll_items BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_media BEFORE DELETE ON media BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_backup_logs BEFORE DELETE ON backup_logs BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_media_sync BEFORE DELETE ON media_sync BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER no_delete_license_state BEFORE DELETE ON license_state BEGIN SELECT RAISE(ABORT,'soft delete only'); END;

