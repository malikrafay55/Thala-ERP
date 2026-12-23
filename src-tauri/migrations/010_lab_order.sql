-- Lab catalogue order and the empty legacy LFT/RFT category.
-- Updates only; nothing is deleted. A clinic without these rows (a new database before setup)
-- is left unchanged. Audit rows use the first Super Admin, or the system actor from 003.
CREATE TEMP TABLE m010_actor AS
SELECT coalesce((SELECT id FROM users WHERE role='super_admin' AND deleted_at IS NULL ORDER BY created_at,id LIMIT 1),
                '00000000-0000-4000-8000-000000000000') id;

-- 1. CBC readings in the order clinicians read them: Hb, WBC, Platelets, RBC, HCT / PCV, MCV, MCH, MCHC.
-- Matched by name inside the CBC category, live and retired rows alike. Other CBC metrics keep their place after these.
CREATE TEMP TABLE m010_order AS
WITH wanted(label,position) AS (VALUES ('hb',1),('wbc',2),('platelets',3),('rbc',4),('hct/pcv',5),('mcv',6),('mch',7),('mchc',8))
SELECT m.id, m.display_order old_order, w.position new_order
FROM lab_metrics m JOIN lab_test_types t ON t.id=m.test_type_id AND lower(trim(t.name))='cbc'
JOIN wanted w ON w.label=replace(lower(trim(m.name)),' ','')
WHERE m.display_order<>w.position;
INSERT INTO audit_logs(id,created_at,updated_at,created_by,module,record_id,action,reason,changes_json,trace_id)
SELECT lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))),
       strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'),a.id,'labs',o.id,'UPDATE',
       'Migration 010: CBC reading order',json_object('display_order',o.old_order),
       lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))
FROM m010_order o CROSS JOIN m010_actor a;
UPDATE lab_metrics SET display_order=(SELECT new_order FROM m010_order WHERE m010_order.id=lab_metrics.id),
       updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE id IN (SELECT id FROM m010_order);
DROP TABLE temp.m010_order;

-- 2. The combined "LFT/RFT" category created by setup before 0.1.5. Retired only when no lab report
-- and no lab order uses it; its metrics are retired with it only when no reading uses them.
CREATE TEMP TABLE m010_retire AS
SELECT t.id FROM lab_test_types t
WHERE replace(lower(t.name),' ','')='lft/rft' AND t.deleted_at IS NULL
  AND NOT EXISTS(SELECT 1 FROM lab_reports r WHERE r.test_type_id=t.id)
  AND NOT EXISTS(SELECT 1 FROM lab_orders o WHERE o.test_type_id=t.id)
  AND NOT EXISTS(SELECT 1 FROM lab_metrics m JOIN lab_report_values v ON v.metric_id=m.id WHERE m.test_type_id=t.id);
CREATE TEMP TABLE m010_metrics AS
SELECT m.id FROM lab_metrics m WHERE m.deleted_at IS NULL AND m.test_type_id IN (SELECT id FROM m010_retire);
INSERT INTO audit_logs(id,created_at,updated_at,created_by,module,record_id,action,reason,trace_id)
SELECT lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))),
       strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'),a.id,'labs',x.id,'UPDATE',
       'Migration 010: empty legacy LFT/RFT category retired',
       lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))
FROM (SELECT id FROM m010_metrics UNION ALL SELECT id FROM m010_retire) x CROSS JOIN m010_actor a;
UPDATE lab_metrics SET deleted_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE id IN (SELECT id FROM m010_metrics);
UPDATE lab_test_types SET deleted_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE id IN (SELECT id FROM m010_retire);
DROP TABLE temp.m010_metrics;
DROP TABLE temp.m010_retire;
DROP TABLE temp.m010_actor;
