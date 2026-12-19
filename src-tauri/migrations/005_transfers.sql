
CREATE TABLE transfers (
 id TEXT PRIMARY KEY NOT NULL, incoming_id TEXT NOT NULL UNIQUE,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES users(id),
 voucher_no TEXT NOT NULL UNIQUE, posted_on TEXT NOT NULL,
 source TEXT NOT NULL REFERENCES accounts(id), destination TEXT NOT NULL REFERENCES accounts(id),
 fund TEXT NOT NULL CHECK(fund IN ('general','zakat','sadaqah')),
 amount_paisa INTEGER NOT NULL CHECK(amount_paisa>0), notes TEXT,
 CHECK(source<>destination)
);
CREATE TABLE transfer_voids (
 id TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 created_by TEXT NOT NULL REFERENCES users(id), voucher_id TEXT NOT NULL UNIQUE REFERENCES transfers(id),
 reason TEXT NOT NULL CHECK(length(trim(reason))>0)
);
CREATE VIEW transfer_entries AS
 SELECT id, id transfer_id, source account_id, destination other_id, 'transfer_out' kind FROM transfers
 UNION ALL SELECT incoming_id,id,destination,source,'transfer_in' FROM transfers;
CREATE TRIGGER transfers_UPDATE BEFORE UPDATE ON transfers BEGIN SELECT RAISE(ABORT,'immutable transfer'); END;
CREATE TRIGGER transfers_DELETE BEFORE DELETE ON transfers BEGIN SELECT RAISE(ABORT,'immutable transfer'); END;
CREATE TRIGGER transfer_voids_UPDATE BEFORE UPDATE ON transfer_voids BEGIN SELECT RAISE(ABORT,'immutable transfer'); END;
CREATE TRIGGER transfer_voids_DELETE BEFORE DELETE ON transfer_voids BEGIN SELECT RAISE(ABORT,'immutable transfer'); END;
