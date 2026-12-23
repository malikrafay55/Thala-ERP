-- Undo of an approved salary month. The undone run is soft deleted with who and why, its payroll
-- voucher is voided (append-only), and the month may get a new live run. The month is therefore
-- unique only among live runs.
-- Runs inside the migration transaction. payroll_items and accounting_vouchers reference this table,
-- so the rebuild follows the 003 pattern: foreign keys are deferred to the commit, the old table is
-- dropped and a table with the same name is created before the rows are copied back, so every child
-- row finds its parent again when SQLite checks at commit. A guard row aborts on any difference.
PRAGMA defer_foreign_keys=ON;
CREATE TABLE m013_guard (difference INTEGER CHECK(difference=0));
CREATE TABLE m013_copy AS SELECT * FROM payroll_runs;
DROP TABLE payroll_runs;
CREATE TABLE payroll_runs (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  month TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('draft','approved')),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  approved_by TEXT REFERENCES users(id),
  approved_at TEXT,
  deleted_by TEXT REFERENCES users(id),
  delete_reason TEXT
);
INSERT INTO payroll_runs(id,created_at,updated_at,created_by,deleted_at,month,status,account_id,approved_by,approved_at)
SELECT id,created_at,updated_at,created_by,deleted_at,month,status,account_id,approved_by,approved_at FROM m013_copy;
INSERT INTO m013_guard SELECT (SELECT count(*) FROM m013_copy)-(SELECT count(*) FROM payroll_runs);
INSERT INTO m013_guard SELECT count(*) FROM m013_copy c LEFT JOIN payroll_runs r ON r.id=c.id
 AND r.created_at=c.created_at AND r.updated_at=c.updated_at AND r.created_by=c.created_by
 AND r.deleted_at IS c.deleted_at AND r.month=c.month AND r.status=c.status AND r.account_id=c.account_id
 AND r.approved_by IS c.approved_by AND r.approved_at IS c.approved_at
WHERE r.id IS NULL;
DROP TABLE m013_copy;
DROP TABLE m013_guard;
CREATE UNIQUE INDEX one_live_run ON payroll_runs(month) WHERE deleted_at IS NULL;
CREATE INDEX ix_payroll_runs_account_id ON payroll_runs(account_id);
CREATE INDEX ix_payroll_runs_approved_by ON payroll_runs(approved_by);
CREATE INDEX ix_payroll_runs_deleted_by ON payroll_runs(deleted_by);
CREATE TRIGGER no_delete_payroll_runs BEFORE DELETE ON payroll_runs BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
