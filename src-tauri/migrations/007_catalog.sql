ALTER TABLE lab_metrics ADD COLUMN display_order INTEGER NOT NULL DEFAULT 1000;
CREATE TEMP TABLE staff_numbers AS SELECT id,printf('STF-%04d',row_number() OVER(ORDER BY created_at,id)) code FROM staff;
UPDATE staff SET staff_code='temp-'||id;
UPDATE staff SET staff_code=(SELECT code FROM staff_numbers WHERE staff_numbers.id=staff.id),updated_at=CURRENT_TIMESTAMP;
DROP TABLE temp.staff_numbers;
