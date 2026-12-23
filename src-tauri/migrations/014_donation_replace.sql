-- Change donor on a recorded blood donation: the old row is soft deleted and points at the row that
-- replaced it, with the reason. History is kept; nothing is rewritten.
ALTER TABLE blood_donations ADD COLUMN replaced_by TEXT REFERENCES blood_donations(id);
ALTER TABLE blood_donations ADD COLUMN replace_reason TEXT;
CREATE INDEX ix_blood_donations_replaced_by ON blood_donations(replaced_by);
CREATE TRIGGER blood_donation_replace BEFORE UPDATE OF replaced_by ON blood_donations
WHEN NEW.replaced_by IS NOT NULL AND (NEW.deleted_at IS NULL OR length(trim(coalesce(NEW.replace_reason,'')))=0
  OR NEW.replaced_by=NEW.id OR OLD.replaced_by IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'replaced donation'); END;
