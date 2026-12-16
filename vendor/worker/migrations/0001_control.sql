CREATE TABLE licenses(id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by TEXT NOT NULL, license_id TEXT NOT NULL UNIQUE, machine_id TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','renewal_notice','suspended')), last_seen TEXT, app_version TEXT, health TEXT);
CREATE TABLE history(id TEXT PRIMARY KEY,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,created_by TEXT NOT NULL,license_id TEXT NOT NULL,status TEXT NOT NULL);
CREATE TRIGGER immutable_history BEFORE UPDATE ON history BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER preserve_history BEFORE DELETE ON history BEGIN SELECT RAISE(ABORT,'immutable'); END;
