-- Attendance gains public holiday (PH) and weekly off (OFF). H stays half day.
-- Runs inside the migration transaction. The table is rebuilt with every row copied verbatim through
-- a scratch table (pattern of 003); nothing references staff_attendance by foreign key. A guard row
-- aborts the migration when the row count or the content checksum differs after the copy.
PRAGMA defer_foreign_keys=ON;
CREATE TABLE m012_guard (difference INTEGER CHECK(difference=0));
CREATE TABLE m012_copy AS SELECT * FROM staff_attendance;
DROP TABLE staff_attendance;
CREATE TABLE staff_attendance (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  work_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('present','absent','paid_leave','half_day','public_holiday','weekly_off')),
  UNIQUE(staff_id,work_date)
);
INSERT INTO staff_attendance(id,created_at,updated_at,created_by,deleted_at,staff_id,work_date,status)
SELECT id,created_at,updated_at,created_by,deleted_at,staff_id,work_date,status FROM m012_copy;
INSERT INTO m012_guard SELECT (SELECT count(*) FROM m012_copy)-(SELECT count(*) FROM staff_attendance);
INSERT INTO m012_guard SELECT count(*) FROM m012_copy c LEFT JOIN staff_attendance a ON a.id=c.id
 AND a.created_at=c.created_at AND a.updated_at=c.updated_at AND a.created_by=c.created_by
 AND a.deleted_at IS c.deleted_at AND a.staff_id=c.staff_id AND a.work_date=c.work_date AND a.status=c.status
WHERE a.id IS NULL;
DROP TABLE m012_copy;
DROP TABLE m012_guard;
CREATE INDEX ix_staff_attendance_staff_id ON staff_attendance(staff_id);
CREATE TRIGGER no_delete_staff_attendance BEFORE DELETE ON staff_attendance BEGIN SELECT RAISE(ABORT,'soft delete only'); END;
