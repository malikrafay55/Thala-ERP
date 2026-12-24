-- 0.1.8: one live blood donation per donor per day, and three read indexes.
-- Runs inside the migration transaction.
--
-- 1. A donation moved to another donor (014) stays in history, soft deleted, but the table-level
-- UNIQUE(donor_id,donated_on) from 001 still counted it. Moving the donation back to the first donor,
-- or recording that donor's real donation on the same day, was refused. The table is rebuilt with
-- the 012/013 pattern: foreign keys are deferred to the commit, every row is copied back verbatim
-- (replaced_by points inside this table, so the links are restored with the rows), and a guard row
-- aborts the migration on any difference in count or content. The rule becomes a partial unique
-- index over live rows. Indexes and triggers from 001 and 014 are created again.
PRAGMA defer_foreign_keys=ON;
CREATE TABLE m017_guard (difference INTEGER CHECK(difference=0));
CREATE TABLE m017_copy AS SELECT * FROM blood_donations;
DROP TABLE blood_donations;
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
  replaced_by TEXT REFERENCES blood_donations(id),
  replace_reason TEXT
);
INSERT INTO blood_donations(id,created_at,updated_at,created_by,deleted_at,donor_id,donated_on,facility,transfusion_id,notes,replaced_by,replace_reason)
SELECT id,created_at,updated_at,created_by,deleted_at,donor_id,donated_on,facility,transfusion_id,notes,replaced_by,replace_reason FROM m017_copy;
INSERT INTO m017_guard SELECT (SELECT count(*) FROM m017_copy)-(SELECT count(*) FROM blood_donations);
INSERT INTO m017_guard SELECT count(*) FROM m017_copy c LEFT JOIN blood_donations b ON b.id=c.id
 AND b.created_at=c.created_at AND b.updated_at=c.updated_at AND b.created_by=c.created_by
 AND b.deleted_at IS c.deleted_at AND b.donor_id=c.donor_id AND b.donated_on=c.donated_on
 AND b.facility IS c.facility AND b.transfusion_id IS c.transfusion_id AND b.notes IS c.notes
 AND b.replaced_by IS c.replaced_by AND b.replace_reason IS c.replace_reason
WHERE b.id IS NULL;
DROP TABLE m017_copy;
DROP TABLE m017_guard;
CREATE UNIQUE INDEX one_live_donation ON blood_donations(donor_id,donated_on) WHERE deleted_at IS NULL;
CREATE INDEX ix_blood_donations_donor_id ON blood_donations(donor_id);
CREATE INDEX ix_blood_donations_transfusion_id ON blood_donations(transfusion_id);
CREATE INDEX ix_blood_donations_replaced_by ON blood_donations(replaced_by);
CREATE TRIGGER no_delete_blood_donations BEFORE DELETE ON blood_donations BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
CREATE TRIGGER blood_donation_replace BEFORE UPDATE OF replaced_by ON blood_donations
WHEN NEW.replaced_by IS NOT NULL AND (NEW.deleted_at IS NULL OR length(trim(coalesce(NEW.replace_reason,'')))=0
  OR NEW.replaced_by=NEW.id OR OLD.replaced_by IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'replaced donation'); END;

-- 2. Attendance for a month is read by date range on work_date, for every staff member at once.
CREATE INDEX ix_staff_attendance_work_date ON staff_attendance(work_date);

-- 3. The transfusion list pages newest visit or due date first; this index serves that order
-- without sorting every row.
CREATE INDEX ix_transfusions_clinical_day ON transfusions(coalesce(performed_on,due_on) DESC,created_at DESC,id) WHERE deleted_at IS NULL;
