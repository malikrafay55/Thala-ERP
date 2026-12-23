-- Clinic settings that a Super Admin sets in Settings. Each key is an owner-decision placeholder
-- until confirmed: weekly_off (D5), slip_reminder (D8), hb_reference_g_dl, hb_check_low_g_dl and
-- hb_check_high_g_dl (D12). Only weekly_off is seeded; an absent key means "not set".
CREATE TABLE clinic_settings (
  key TEXT PRIMARY KEY NOT NULL CHECK(key IN ('weekly_off','slip_reminder','hb_reference_g_dl','hb_check_low_g_dl','hb_check_high_g_dl')),
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL REFERENCES users(id)
);
CREATE INDEX ix_clinic_settings_updated_by ON clinic_settings(updated_by);
CREATE TRIGGER no_delete_clinic_settings BEFORE DELETE ON clinic_settings BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
INSERT INTO clinic_settings(key,value,updated_at,updated_by)
VALUES('weekly_off','sunday',strftime('%Y-%m-%dT%H:%M:%fZ','now'),'00000000-0000-4000-8000-000000000000');
