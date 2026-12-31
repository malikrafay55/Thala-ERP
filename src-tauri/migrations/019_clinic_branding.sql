-- Public display identity is independent of signed licence entitlements.
CREATE TABLE clinic_branding (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND substr(id,15,1)='4' AND substr(id,20,1) IN ('8','9','a','b')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  updated_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT,
  organization TEXT NOT NULL CHECK(length(trim(organization)) BETWEEN 1 AND 160),
  logo BLOB CHECK(logo IS NULL OR length(logo) BETWEEN 1 AND 262144)
);
CREATE UNIQUE INDEX single_clinic_brand ON clinic_branding((1)) WHERE deleted_at IS NULL;
