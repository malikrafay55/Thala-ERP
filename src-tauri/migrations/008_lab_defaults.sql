CREATE TEMP TABLE defaults_actor AS SELECT id FROM users WHERE role='super_admin' ORDER BY created_at,id LIMIT 1;
WITH categories(label) AS (VALUES ('CBC'),('Serum Ferritin'),('LFTs'),('RFTs'),('Calcium & Endocrine'),('Hb Electrophoresis'),('Viral Screening'))
INSERT OR IGNORE INTO lab_test_types(id,created_at,updated_at,created_by,name)
SELECT lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))),CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,a.id,label FROM categories CROSS JOIN defaults_actor a;
WITH metrics(category,metric,unit_name,position) AS (VALUES
('CBC', 'Hb', 'g/dL', 1),
('CBC', 'WBC', '10^9/L', 2),
('CBC', 'Platelets', '10^9/L', 3),
('CBC', 'MCV', 'fL', 4),
('CBC', 'RBC', '10^12/L', 5),
('CBC', 'HCT / PCV', '%', 6),
('CBC', 'MCH', 'pg', 7),
('CBC', 'MCHC', 'g/dL', 8),
('Serum Ferritin', 'Serum Ferritin', 'ng/mL', 1),
('LFTs', 'Total Bilirubin', 'mg/dL', 1),
('LFTs', 'ALT (SGPT)', 'U/L', 2),
('LFTs', 'AST (SGOT)', 'U/L', 3),
('LFTs', 'Alkaline Phosphatase (ALP)', 'U/L', 4),
('RFTs', 'Serum Creatinine', 'mg/dL', 1),
('RFTs', 'Blood Urea', 'mg/dL', 2),
('Calcium & Endocrine', 'Serum Calcium', 'mg/dL', 1),
('Calcium & Endocrine', 'Vitamin D (25-OH)', 'ng/mL', 2),
('Calcium & Endocrine', 'TSH', 'mIU/L', 3),
('Calcium & Endocrine', 'Fasting Blood Sugar', 'mg/dL', 4),
('Hb Electrophoresis', 'HbA', '%', 1),
('Hb Electrophoresis', 'HbA2', '%', 2),
('Hb Electrophoresis', 'HbF', '%', 3))
INSERT OR IGNORE INTO lab_metrics(id,created_at,updated_at,created_by,test_type_id,name,unit,display_order)
SELECT lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))),CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,a.id,t.id,metric,unit_name,position
FROM metrics JOIN lab_test_types t ON t.name=category CROSS JOIN defaults_actor a
WHERE t.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM lab_metrics l WHERE l.test_type_id=t.id AND lower(l.name)=lower(metric));
DROP TABLE temp.defaults_actor;
