-- Rebuild only the malformed checksum column. Abort on missing or invalid legacy hashes.
ALTER TABLE media RENAME COLUMN sha256 TO legacy_digest;
ALTER TABLE media ADD COLUMN sha256 TEXT NOT NULL DEFAULT '';
UPDATE media SET sha256 = lower(CAST(legacy_digest AS TEXT));
ALTER TABLE media DROP COLUMN legacy_digest;
CREATE TEMP TABLE validate_hash (invalid INTEGER CHECK(invalid=0));
INSERT INTO validate_hash SELECT count(*) FROM media WHERE length(sha256)<>64 OR sha256 GLOB '*[^0-9a-f]*';
DROP TABLE validate_hash;
CREATE TRIGGER validate_media_hash BEFORE INSERT ON media
WHEN length(NEW.sha256)<>64 OR NEW.sha256 GLOB '*[^0-9a-f]*'
BEGIN SELECT RAISE(ABORT,'invalid media checksum'); END;
CREATE TRIGGER protect_media_identity BEFORE UPDATE OF relative_key,created_by,sha256,mime,bytes,purpose ON media
BEGIN SELECT RAISE(ABORT,'immutable media identity'); END;
CREATE INDEX patient_documents ON media(patient_id,purpose,created_at);
