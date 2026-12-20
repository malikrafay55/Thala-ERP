CREATE TEMP TABLE prior_transfusions AS
SELECT p.id,(SELECT c.created_by FROM transfusions c WHERE c.patient_id=p.patient_id
 AND c.deleted_at IS NULL AND c.performed_on>=p.due_on ORDER BY c.performed_on,c.id LIMIT 1) actor
FROM transfusions p WHERE p.deleted_at IS NULL AND p.performed_on IS NULL;
INSERT INTO audit_logs(id,created_at,updated_at,created_by,module,record_id,action,reason,trace_id)
SELECT lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))),CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,actor,'transfusions',id,'STATUS_CHANGE','Migration 006: superseded by completion',lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))
FROM prior_transfusions WHERE actor IS NOT NULL;
UPDATE transfusions SET deleted_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP
WHERE id IN (SELECT id FROM prior_transfusions WHERE actor IS NOT NULL);
DROP TABLE temp.prior_transfusions;
CREATE TEMP TABLE prior_consultations AS
SELECT p.id,(SELECT c.created_by FROM doctor_consultations c WHERE c.patient_id=p.patient_id
 AND c.deleted_at IS NULL AND c.completed_on>=p.scheduled_on ORDER BY c.completed_on,c.id LIMIT 1) actor
FROM doctor_consultations p WHERE p.deleted_at IS NULL AND p.status='scheduled';
INSERT INTO audit_logs(id,created_at,updated_at,created_by,module,record_id,action,reason,trace_id)
SELECT lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))),CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,actor,'consultations',id,'STATUS_CHANGE','Migration 006: superseded by completion',lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))
FROM prior_consultations WHERE actor IS NOT NULL;
UPDATE doctor_consultations SET deleted_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP
WHERE id IN (SELECT id FROM prior_consultations WHERE actor IS NOT NULL);
DROP TABLE temp.prior_consultations;
