-- 0.1.10: the Home screen. Runs inside the migration transaction.
--
-- 1. Where a booked child is on the clinic day. arrived_at is when the child came in, started_at
-- when the transfusion began in the chair, donor_arrived_at when the committed donor came in. All
-- three are clinic local times written by audited actions that can be undone with a reason. A start
-- needs an arrival, and a cancelled or completed booking keeps the times it had.
ALTER TABLE transfusions ADD COLUMN arrived_at TEXT;
ALTER TABLE transfusions ADD COLUMN started_at TEXT;
ALTER TABLE transfusions ADD COLUMN donor_arrived_at TEXT;
CREATE TRIGGER transfusion_arrival BEFORE UPDATE OF arrived_at,started_at,donor_arrived_at ON transfusions
WHEN (NEW.started_at IS NOT NULL AND NEW.arrived_at IS NULL)
  OR ((OLD.cancelled_at IS NOT NULL OR OLD.performed_on IS NOT NULL) AND (NEW.arrived_at IS NOT OLD.arrived_at
  OR NEW.started_at IS NOT OLD.started_at OR NEW.donor_arrived_at IS NOT OLD.donor_arrived_at))
BEGIN SELECT RAISE(ABORT,'arrival'); END;
CREATE INDEX ix_transfusions_open_due ON transfusions(due_on) WHERE performed_on IS NULL AND deleted_at IS NULL AND cancelled_at IS NULL;

-- 2. Three more clinic settings: the pre-transfusion Hb target band (hb_target_low_g_dl and
-- hb_target_high_g_dl, drawn on the Hb chart and the Home sparkline) and ferritin_every_months, the
-- interval after which a child with no ferritin result is listed for the test. The key list is a
-- CHECK constraint, so the table is rebuilt with the 017 pattern: every row is copied back verbatim
-- and a guard row aborts the migration on any difference in count or content.
CREATE TABLE m018_guard (difference INTEGER CHECK(difference=0));
CREATE TABLE m018_copy AS SELECT * FROM clinic_settings;
DROP TABLE clinic_settings;
CREATE TABLE clinic_settings (
  key TEXT PRIMARY KEY NOT NULL CHECK(key IN ('weekly_off','slip_reminder','hb_reference_g_dl','hb_check_low_g_dl','hb_check_high_g_dl','hb_target_low_g_dl','hb_target_high_g_dl','ferritin_every_months')),
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL REFERENCES users(id)
);
INSERT INTO clinic_settings(key,value,updated_at,updated_by) SELECT key,value,updated_at,updated_by FROM m018_copy;
INSERT INTO m018_guard SELECT (SELECT count(*) FROM m018_copy)-(SELECT count(*) FROM clinic_settings);
INSERT INTO m018_guard SELECT count(*) FROM m018_copy c LEFT JOIN clinic_settings s ON s.key=c.key
 AND s.value=c.value AND s.updated_at=c.updated_at AND s.updated_by=c.updated_by
WHERE s.key IS NULL;
DROP TABLE m018_copy;
DROP TABLE m018_guard;
CREATE INDEX ix_clinic_settings_updated_by ON clinic_settings(updated_by);
CREATE TRIGGER no_delete_clinic_settings BEFORE DELETE ON clinic_settings BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
