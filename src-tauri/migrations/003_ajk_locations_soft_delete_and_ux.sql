-- AJK locations, safe delete and form vocabulary.
-- Runs inside the migration transaction. Tables whose CHECK or UNIQUE rules change are rebuilt
-- with every row copied verbatim through scratch tables inside the encrypted database; foreign keys are deferred to the commit, where SQLite verifies
-- that every child row still finds its parent.
PRAGMA defer_foreign_keys=ON;

-- Designated system actor for seeded reference data and background work. It can never sign in:
-- it is inactive, soft deleted and its password hash is not a valid Argon2 string.
INSERT INTO users(id,created_at,updated_at,created_by,deleted_at,username,password_hash,role,active)
SELECT '00000000-0000-4000-8000-000000000000','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z',
       '00000000-0000-4000-8000-000000000000','2026-01-01T00:00:00Z','system','disabled','manager',0
WHERE NOT EXISTS(SELECT 1 FROM users WHERE id='00000000-0000-4000-8000-000000000000');

-- Guard used after each rebuild: inserting a non-zero difference aborts the migration.
CREATE TABLE migration_guard (difference INTEGER CHECK(difference=0));

-- 1. Audit log gains SOFT_DELETE and MERGE actions.
CREATE TABLE audit_copy AS SELECT * FROM audit_logs;
DROP TABLE audit_logs;
CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  module TEXT NOT NULL,
  record_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('CREATE','UPDATE','STATUS_CHANGE','VOID','RESTORE','VENDOR_SUPPORT','SOFT_DELETE','MERGE')),
  reason TEXT,
  changes_json TEXT,
  trace_id TEXT NOT NULL
);
INSERT INTO audit_logs(id,created_at,updated_at,created_by,module,record_id,action,reason,changes_json,trace_id)
SELECT id,created_at,updated_at,created_by,module,record_id,action,reason,changes_json,trace_id FROM audit_copy;
INSERT INTO migration_guard SELECT (SELECT count(*) FROM audit_copy)-(SELECT count(*) FROM audit_logs);
DROP TABLE audit_copy;
CREATE INDEX audit_history ON audit_logs(module,record_id,created_at);
CREATE TRIGGER protect_audit_logs_UPDATE BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER protect_audit_logs_DELETE BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT,'immutable'); END;

-- 2. Villages gain an optional Union Council / Post Office / Mohalla qualifier. Uniqueness moves
-- from the exact name to (tehsil, trimmed case-insensitive name, trimmed case-insensitive qualifier)
-- among active villages, so a merged (retired) duplicate never blocks its survivor.
CREATE TABLE village_copy AS SELECT * FROM villages;
DROP TABLE villages;
CREATE TABLE villages (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  tehsil_id TEXT NOT NULL REFERENCES tehsils(id),
  name TEXT NOT NULL,
  sub_area TEXT,
  merged_into TEXT REFERENCES villages(id)
);
INSERT INTO villages(id,created_at,updated_at,created_by,deleted_at,tehsil_id,name)
SELECT id,created_at,updated_at,created_by,deleted_at,tehsil_id,name FROM village_copy;
INSERT INTO migration_guard SELECT (SELECT count(*) FROM village_copy)-(SELECT count(*) FROM villages);
DROP TABLE village_copy;
-- Earlier builds compared names exactly, so "Dhanna" and "dhanna " could coexist in one tehsil.
-- Keep the oldest as is and label the others so the unique rule holds and staff can merge them.
UPDATE villages SET sub_area='Possible duplicate '||(
  SELECT count(*) FROM villages o
  WHERE o.tehsil_id=villages.tehsil_id AND o.deleted_at IS NULL
    AND lower(trim(o.name))=lower(trim(villages.name))
    AND (o.created_at<villages.created_at OR (o.created_at=villages.created_at AND o.id<villages.id))
)
WHERE deleted_at IS NULL AND EXISTS(
  SELECT 1 FROM villages o
  WHERE o.tehsil_id=villages.tehsil_id AND o.deleted_at IS NULL
    AND lower(trim(o.name))=lower(trim(villages.name))
    AND (o.created_at<villages.created_at OR (o.created_at=villages.created_at AND o.id<villages.id))
);
CREATE INDEX ix_villages_tehsil_id ON villages(tehsil_id);
CREATE UNIQUE INDEX village_identity ON villages(tehsil_id,lower(trim(name)),lower(trim(coalesce(sub_area,''))))
  WHERE deleted_at IS NULL;
CREATE TRIGGER no_delete_villages BEFORE DELETE ON villages BEGIN SELECT RAISE(ABORT,'soft delete only'); END;

-- 3. Families: housing adds "shared" (shared / family home).
CREATE TABLE family_copy AS SELECT * FROM families;
DROP TABLE families;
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
  housing TEXT NOT NULL CHECK(housing IN ('owned','rented','shared')),
  tier TEXT NOT NULL CHECK(tier IN ('zakat_eligible','partial','self_sustaining')),
  verification_notes TEXT,
  CHECK(earners<=members AND affected_children<=members)
);
INSERT INTO families SELECT * FROM family_copy;
INSERT INTO migration_guard SELECT (SELECT count(*) FROM family_copy)-(SELECT count(*) FROM families);
DROP TABLE family_copy;
CREATE INDEX parent_lookup ON families(father_name COLLATE NOCASE);
CREATE INDEX duplicate_check ON families(father_cnic);
CREATE TRIGGER no_delete_families BEFORE DELETE ON families BEGIN SELECT RAISE(ABORT,'soft delete only'); END;

-- 4. Staff: status adds "on_leave".
CREATE TABLE staff_copy AS SELECT * FROM staff;
DROP TABLE staff;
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
  status TEXT NOT NULL CHECK(status IN ('active','on_leave','resigned')),
  base_paisa INTEGER NOT NULL CHECK(base_paisa>=0)
);
INSERT INTO staff SELECT * FROM staff_copy;
INSERT INTO migration_guard SELECT (SELECT count(*) FROM staff_copy)-(SELECT count(*) FROM staff);
DROP TABLE staff_copy;
CREATE TRIGGER no_delete_staff BEFORE DELETE ON staff BEGIN SELECT RAISE(ABORT,'soft delete only'); END;

DROP TABLE migration_guard;

-- 5. Safe delete metadata on children and donors. deleted_at already exists on all three.
ALTER TABLE patients ADD COLUMN deleted_by TEXT REFERENCES users(id);
ALTER TABLE patients ADD COLUMN delete_reason TEXT;
ALTER TABLE blood_donors ADD COLUMN deleted_by TEXT REFERENCES users(id);
ALTER TABLE blood_donors ADD COLUMN delete_reason TEXT;
ALTER TABLE financial_donors ADD COLUMN deleted_by TEXT REFERENCES users(id);
ALTER TABLE financial_donors ADD COLUMN delete_reason TEXT;
CREATE INDEX archived_patients ON patients(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX archived_blood_donors ON blood_donors(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX archived_financial_donors ON financial_donors(deleted_at) WHERE deleted_at IS NOT NULL;

-- 6. Optional AJK placement for NGO (financial) donors. City and country stay for diaspora donors.
ALTER TABLE financial_donors ADD COLUMN district_id TEXT REFERENCES districts(id);
ALTER TABLE financial_donors ADD COLUMN tehsil_id TEXT REFERENCES tehsils(id);
ALTER TABLE financial_donors ADD COLUMN village_id TEXT REFERENCES villages(id);
CREATE INDEX ix_financial_donors_village_id ON financial_donors(village_id);
CREATE INDEX ix_financial_donors_tehsil_id ON financial_donors(tehsil_id);
CREATE INDEX ix_financial_donors_district_id ON financial_donors(district_id);

-- 7. Display order for districts and tehsils (lower first, then name).
ALTER TABLE districts ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 500;
ALTER TABLE tehsils ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 500;
