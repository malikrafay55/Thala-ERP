-- Audited cancellation of an open transfusion booking.
-- A cancelled booking stays in the child's history (it is not soft deleted) but no longer counts as
-- the open booking: the one-open-booking and one-assignment rules and the demand index skip it.
ALTER TABLE transfusions ADD COLUMN cancelled_at TEXT;
ALTER TABLE transfusions ADD COLUMN cancelled_by TEXT REFERENCES users(id);
ALTER TABLE transfusions ADD COLUMN cancel_reason TEXT;
DROP INDEX one_due;
DROP INDEX one_assignment;
DROP INDEX demand;
CREATE UNIQUE INDEX one_due ON transfusions(patient_id) WHERE performed_on IS NULL AND deleted_at IS NULL AND cancelled_at IS NULL;
CREATE UNIQUE INDEX one_assignment ON transfusions(assigned_donor_id) WHERE performed_on IS NULL AND deleted_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX demand ON transfusions(due_on,arrangement_status) WHERE performed_on IS NULL AND deleted_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX ix_transfusions_cancelled_by ON transfusions(cancelled_by);
-- A cancelled booking was never performed, names who cancelled it and why, and holds no donor.
CREATE TRIGGER transfusion_cancel_insert BEFORE INSERT ON transfusions
WHEN NEW.cancelled_at IS NOT NULL AND (NEW.performed_on IS NOT NULL OR NEW.cancelled_by IS NULL
  OR length(trim(coalesce(NEW.cancel_reason,'')))=0 OR NEW.assigned_donor_id IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'cancelled booking'); END;
CREATE TRIGGER transfusion_cancel_update BEFORE UPDATE ON transfusions
WHEN (NEW.cancelled_at IS NOT NULL AND (NEW.performed_on IS NOT NULL OR NEW.cancelled_by IS NULL
  OR length(trim(coalesce(NEW.cancel_reason,'')))=0 OR NEW.assigned_donor_id IS NOT NULL))
  OR (OLD.cancelled_at IS NOT NULL AND (NEW.cancelled_at IS NOT OLD.cancelled_at
  OR NEW.cancelled_by IS NOT OLD.cancelled_by OR NEW.cancel_reason IS NOT OLD.cancel_reason))
BEGIN SELECT RAISE(ABORT,'cancelled booking'); END;
