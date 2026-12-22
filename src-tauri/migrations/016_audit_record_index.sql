-- Two audit-log indexes for clinics with a long history. Index-only change; no rows are touched.
--
-- 1. A repeated save (same Idempotency-Key) is recognised by the earlier CREATE entry for that
-- record id. The only audit index led with module, so every new save read the whole audit log,
-- which grows with every change: about 1 s per save on a clinic with 150,000 entries, long enough
-- for other saves to time out as busy.
CREATE INDEX audit_record ON audit_logs(record_id);

-- 2. The Audit log screen shows the newest entries first; without an index on that order every
-- page sorted the whole log.
CREATE INDEX audit_recent ON audit_logs(created_at DESC,id);
