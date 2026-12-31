use sha2::{Digest, Sha256};
use std::{
    io::{self, Write},
    path::PathBuf,
};
#[derive(Clone, Debug)]
pub struct Object {
    pub id: uuid::Uuid,
    pub owner: uuid::Uuid,
    pub sha256: String,
    pub mime: String,
    pub bytes: usize,
}
pub fn write_csv(path: &std::path::Path, bytes: &[u8]) -> io::Result<()> {
    let mut temp =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
    temp.write_all(bytes)?;
    temp.as_file().sync_all()?;
    temp.persist(path)?;
    Ok(())
}
pub trait StorageService: Send + Sync {
    /// Decode and re-encode a bounded PNG before embedding it in encrypted clinic storage.
    /// This strips metadata and trailing data from the public image.
    fn clinic_logo(&self, bytes: &[u8]) -> io::Result<Vec<u8>> {
        let invalid = || io::Error::from(io::ErrorKind::InvalidData);
        if bytes.len() > 262144 {
            return Err(invalid());
        }
        let mut decoder = png::Decoder::new(io::Cursor::new(bytes));
        decoder.set_transformations(png::Transformations::normalize_to_color8());
        let mut reader = decoder.read_info().map_err(|_| invalid())?;
        let info = reader.info();
        if info.width > 1024 || info.height > 1024 || info.animation_control.is_some() {
            return Err(invalid());
        }
        let mut pixels = vec![0; reader.output_buffer_size().ok_or_else(invalid)?];
        let frame = reader.next_frame(&mut pixels).map_err(|_| invalid())?;
        let mut out = vec![];
        {
            let mut encoder = png::Encoder::new(&mut out, frame.width, frame.height);
            encoder.set_color(frame.color_type);
            encoder.set_depth(frame.bit_depth);
            encoder
                .write_header()
                .map_err(|_| invalid())?
                .write_image_data(&pixels[..frame.buffer_size()])
                .map_err(|_| invalid())?;
        }
        if out.len() > 262144 {
            return Err(invalid());
        }
        Ok(out)
    }
    fn stage(&self, owner: uuid::Uuid, mime: &str, data: &[u8]) -> io::Result<Object>;
    fn commit(&self, owner: uuid::Uuid, object: &Object) -> io::Result<()>;
    fn open(&self, owner: uuid::Uuid, object: &Object) -> io::Result<Vec<u8>>;
}
pub struct LocalFsStorage(pub PathBuf, ring::aead::LessSafeKey);
const MEDIA_HEADER: &[u8] = b"THALAS-MEDIA-1";
impl LocalFsStorage {
    pub fn new(root: PathBuf, db_key: &str) -> io::Result<Self> {
        use ring::{aead, hmac};
        let mut raw = [0u8; 32];
        hex::decode_to_slice(db_key, &mut raw).map_err(|_| io::ErrorKind::InvalidInput)?;
        let secret = hmac::sign(
            &hmac::Key::new(hmac::HMAC_SHA256, &raw),
            b"thalas/live-media/v1",
        );
        let key = aead::UnboundKey::new(&aead::AES_256_GCM, secret.as_ref())
            .map_err(|_| io::ErrorKind::InvalidInput)?;
        Ok(Self(root, aead::LessSafeKey::new(key)))
    }
    fn encode(&self, obj: &Object, data: &[u8]) -> io::Result<Vec<u8>> {
        use ring::aead::*;
        let nonce: [u8; 12] = rand::random();
        let mut body = data.to_vec();
        let label = format!("{}/{}", obj.owner, obj.id);
        self.1
            .seal_in_place_append_tag(
                Nonce::assume_unique_for_key(nonce),
                Aad::from(label.as_bytes()),
                &mut body,
            )
            .map_err(|_| io::ErrorKind::InvalidData)?;
        Ok([MEDIA_HEADER, &nonce, &body].concat())
    }
    fn decode(&self, obj: &Object, mut encoded: Vec<u8>) -> io::Result<Vec<u8>> {
        use ring::aead::*;
        let (prefix, data) = encoded
            .split_at_mut_checked(MEDIA_HEADER.len() + 12)
            .ok_or(io::ErrorKind::InvalidData)?;
        if !prefix.starts_with(MEDIA_HEADER) {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let nonce = Nonce::try_assume_unique_for_key(&prefix[MEDIA_HEADER.len()..])
            .map_err(|_| io::ErrorKind::InvalidData)?;
        let label = format!("{}/{}", obj.owner, obj.id);
        Ok(self
            .1
            .open_in_place(nonce, Aad::from(label.as_bytes()), data)
            .map_err(|_| io::ErrorKind::InvalidData)?
            .to_vec())
    }
    /// True when the file at `path` starts with the encrypted media header.
    pub fn encrypted(&self, path: &std::path::Path) -> bool {
        use std::io::Read;
        let mut head = [0u8; MEDIA_HEADER.len()];
        std::fs::File::open(path)
            .and_then(|mut f| f.read_exact(&mut head))
            .is_ok()
            && head == MEDIA_HEADER
    }
    // Called after a verified archive has been written. The original stays in place
    // until its encrypted replacement has been synced and read back successfully.
    pub fn protect_legacy(&self, obj: &Object) -> io::Result<()> {
        let path = self.path(obj.owner, obj, false)?;
        if std::fs::metadata(&path)?.len() != obj.bytes as u64 {
            return Ok(());
        }
        let raw = self.open(obj.owner, obj)?;
        let mut tmp =
            tempfile::NamedTempFile::new_in(path.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
        tmp.write_all(&self.encode(obj, &raw)?)?;
        tmp.as_file().sync_all()?;
        if self.decode(obj, std::fs::read(tmp.path())?)? != raw {
            return Err(io::ErrorKind::InvalidData.into());
        }
        tmp.persist(path)?;
        Ok(())
    }
}
impl LocalFsStorage {
    fn path(&self, owner: uuid::Uuid, obj: &Object, stage: bool) -> io::Result<PathBuf> {
        if owner != obj.owner {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        Ok(self.0.join(owner.to_string()).join(format!(
            "{}.{}",
            obj.id,
            if stage { "stage" } else { "media" }
        )))
    }
    fn verified(&self, owner: uuid::Uuid, obj: &Object, stage: bool) -> io::Result<Vec<u8>> {
        let data = std::fs::read(self.path(owner, obj, stage)?)?;
        let data = if !stage && data.len() == obj.bytes && !data.starts_with(MEDIA_HEADER) {
            data
        } else {
            self.decode(obj, data)?
        };
        if obj.bytes != data.len() || format!("{:x}", Sha256::digest(&data)) != obj.sha256 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(data)
    }
}
impl StorageService for LocalFsStorage {
    fn stage(&self, owner: uuid::Uuid, mime: &str, data: &[u8]) -> io::Result<Object> {
        let magic: &[u8] = match mime {
            "application/pdf" => b"%PDF-",
            "image/jpeg" => b"\xff\xd8\xff",
            "image/png" => b"\x89PNG\r\n\x1a\n",
            _ => return Err(io::ErrorKind::InvalidInput.into()),
        };
        if !data.starts_with(magic) || data.len() > 16 * 1024 * 1024 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let obj = Object {
            id: uuid::Uuid::new_v4(),
            owner,
            mime: mime.into(),
            sha256: format!("{:x}", Sha256::digest(data)),
            bytes: data.len(),
        };
        let path = self.path(owner, &obj, true)?;
        std::fs::create_dir_all(self.0.join(owner.to_string()))?;
        let mut file = std::fs::File::create_new(path)?;
        file.write_all(&self.encode(&obj, data)?)?;
        file.sync_all()?;
        Ok(obj)
    }
    fn commit(&self, owner: uuid::Uuid, obj: &Object) -> io::Result<()> {
        self.verified(owner, obj, true)?;
        std::fs::rename(self.path(owner, obj, true)?, self.path(owner, obj, false)?)
    }
    fn open(&self, owner: uuid::Uuid, obj: &Object) -> io::Result<Vec<u8>> {
        self.verified(owner, obj, false)
    }
}

#[derive(sqlx::FromRow)]
pub struct Stored {
    pub id: String,
    pub created_by: String,
    pub relative_key: String,
    pub sha256: String,
    pub mime: String,
    pub bytes: i64,
}
impl Stored {
    pub fn object(&self) -> io::Result<Object> {
        let owner = self
            .created_by
            .parse()
            .map_err(|_| io::ErrorKind::InvalidData)?;
        let id = self.id.parse().map_err(|_| io::ErrorKind::InvalidData)?;
        if self.relative_key != format!("{owner}/{id}.media") {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(Object {
            id,
            owner,
            sha256: self.sha256.clone(),
            mime: self.mime.clone(),
            bytes: self.bytes as usize,
        })
    }
}
// The encrypted snapshot's media rows are its manifest. Immutable objects stay in place.
pub async fn verify_manifest(
    copy: &sqlx::SqlitePool,
    root: PathBuf,
    key: &str,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let present: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='media')")
            .fetch_one(copy)
            .await?;
    if present {
        let rows:Vec<Stored>=sqlx::query_as("SELECT * FROM media WHERE patient_id IS NOT NULL OR report_id IS NOT NULL OR consultation_id IS NOT NULL OR transfusion_id IS NOT NULL OR aid_id IS NOT NULL OR voucher_id IS NOT NULL OR staff_id IS NOT NULL").fetch_all(copy).await?;
        let store = LocalFsStorage::new(root, key)?;
        tokio::task::spawn_blocking(move || -> io::Result<()> {
            for row in rows {
                let obj = row.object()?;
                store.open(obj.owner, &obj)?;
            }
            Ok(())
        })
        .await??;
    }
    Ok(())
}
/// Counts the linked attachments named in `copy` whose content cannot be read, instead of
/// stopping at the first. Each distinct content (sha256) is opened and verified once, as the
/// backup does: when one record's file for a content opens, every record with that content is
/// covered, and only when none opens are all of that content's records counted.
pub async fn count_damaged(
    copy: &sqlx::SqlitePool,
    root: PathBuf,
    key: &str,
) -> Result<usize, Box<dyn std::error::Error + Send + Sync>> {
    let present: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='media')")
            .fetch_one(copy)
            .await?;
    if !present {
        return Ok(0);
    }
    let rows:Vec<Stored>=sqlx::query_as("SELECT * FROM media WHERE patient_id IS NOT NULL OR report_id IS NOT NULL OR consultation_id IS NOT NULL OR transfusion_id IS NOT NULL OR aid_id IS NOT NULL OR voucher_id IS NOT NULL OR staff_id IS NOT NULL ORDER BY sha256,id").fetch_all(copy).await?;
    let store = LocalFsStorage::new(root, key)?;
    Ok(tokio::task::spawn_blocking(move || {
        let mut groups: Vec<Vec<&Stored>> = vec![];
        for row in &rows {
            match groups.last_mut() {
                Some(g) if g[0].sha256 == row.sha256 => g.push(row),
                _ => groups.push(vec![row]),
            }
        }
        groups
            .into_iter()
            .filter(|g| {
                !g.iter().any(|row| {
                    row.object()
                        .and_then(|obj| store.open(obj.owner, &obj))
                        .is_ok()
                })
            })
            .map(|g| g.len())
            .sum()
    })
    .await?)
}
/// Uploads no record took up within this time are removed at startup.
pub const UNLINKED_EXPIRY_HOURS: i64 = 24;
/// Soft-deletes media rows that were uploaded more than [`UNLINKED_EXPIRY_HOURS`] before `now`
/// and never linked to a record (a form closed without saving, a retaken photo), audits each one,
/// and removes their files under `media`. Rows stay, as every table keeps its history. Returns
/// how many uploads were removed.
pub async fn expire_unlinked(
    db: &sqlx::SqlitePool,
    media: &std::path::Path,
    now: chrono::DateTime<chrono::Utc>,
) -> crate::core::error::Result<usize> {
    use std::path::{Component, Path};
    let cutoff = (now - chrono::Duration::hours(UNLINKED_EXPIRY_HOURS))
        .to_rfc3339_opts(chrono::SecondsFormat::Micros, true);
    let stamp = now.to_rfc3339_opts(chrono::SecondsFormat::Micros, true);
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    let rows: Vec<(String, String)> = sqlx::query_as(
        "UPDATE media SET deleted_at=?1,updated_at=?1 WHERE deleted_at IS NULL AND created_at<?2 AND patient_id IS NULL AND report_id IS NULL AND consultation_id IS NULL AND transfusion_id IS NULL AND aid_id IS NULL AND voucher_id IS NULL AND staff_id IS NULL RETURNING id,relative_key",
    )
    .bind(&stamp)
    .bind(&cutoff)
    .fetch_all(&mut *tx)
    .await?;
    for (id, _) in &rows {
        crate::core::audit::log(
            &mut tx,
            crate::core::SYSTEM_ACTOR,
            "registration",
            id,
            "STATUS_CHANGE",
            Some("Unused upload removed: no record used it within 24 hours"),
        )
        .await?;
    }
    tx.commit().await?;
    for (id, key) in &rows {
        let rel = Path::new(key);
        if rel.components().count() != 2
            || !rel.components().all(|c| matches!(c, Component::Normal(_)))
        {
            continue;
        }
        let file = media.join(rel);
        for path in [file.clone(), file.with_file_name(format!("{id}.stage"))] {
            // A link or folder in its place is left alone; only plain files go.
            if std::fs::symlink_metadata(&path).is_ok_and(|m| m.is_file()) {
                let _ = std::fs::remove_file(&path);
            }
        }
    }
    Ok(rows.len())
}
impl LocalFsStorage {
    pub fn restore(&self, obj: &Object, data: &[u8]) -> io::Result<()> {
        std::fs::create_dir_all(self.0.join(obj.owner.to_string()))?;
        let mut f = std::fs::File::create_new(self.path(obj.owner, obj, true)?)?;
        f.write_all(&self.encode(obj, data)?)?;
        f.sync_all()?;
        drop(f);
        self.commit(obj.owner, obj)
    }
}
pub mod r2;

#[cfg(test)]
mod expiry_tests {
    use super::*;
    #[tokio::test]
    async fn unlinked_uploads_older_than_a_day_are_removed_and_audited() {
        let dir = tempfile::tempdir().unwrap();
        let db = crate::core::db::memory().await.unwrap();
        let key = "cd".repeat(32);
        let store = LocalFsStorage::new(dir.path().to_owned(), &key).unwrap();
        let actor = uuid::Uuid::new_v4();
        let a = actor.to_string();
        sqlx::query("INSERT INTO users(id,created_at,updated_at,created_by,username,password_hash,role,active) VALUES(?1,'t','t',?1,'demo','disabled','super_admin',1)").bind(&a).execute(&db).await.unwrap();
        let staff = crate::core::id();
        sqlx::query("INSERT INTO staff(id,created_at,updated_at,created_by,staff_code,name,cnic,phone,address,designation,joined_on,status,base_paisa) VALUES(?1,'t','t',?2,'STF-0001','Synthetic','00000-0000000-0','0300','Synthetic','Nurse','2026-01-01','active',0)").bind(&staff).bind(&a).execute(&db).await.unwrap();
        let now = chrono::Utc::now();
        let ago = |h: i64| {
            (now - chrono::Duration::hours(h)).to_rfc3339_opts(chrono::SecondsFormat::Micros, true)
        };
        // (age in hours, linked to staff, committed)
        let mut made = vec![];
        for (hours, linked, committed) in [
            (25, false, true),
            (30, false, false),
            (23, false, true),
            (48, true, true),
        ] {
            let o = store
                .stage(actor, "application/pdf", format!("%PDF-{hours}").as_bytes())
                .unwrap();
            if committed {
                store.commit(actor, &o).unwrap();
            }
            sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose,staff_id) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,'identity',?8)")
                .bind(o.id.to_string()).bind(ago(hours)).bind(&a).bind(format!("{actor}/{}.media", o.id)).bind(&o.sha256).bind(&o.mime).bind(o.bytes as i64).bind(linked.then_some(&staff))
                .execute(&db).await.unwrap();
            made.push(o);
        }
        let file = |o: &Object, ext: &str| {
            dir.path()
                .join(actor.to_string())
                .join(format!("{}.{ext}", o.id))
        };
        assert_eq!(expire_unlinked(&db, dir.path(), now).await.unwrap(), 2);
        assert!(!file(&made[0], "media").exists() && !file(&made[1], "stage").exists());
        assert!(file(&made[2], "media").exists() && file(&made[3], "media").exists());
        let gone: Vec<String> = sqlx::query_scalar(
            "SELECT id FROM media WHERE deleted_at IS NOT NULL ORDER BY created_at",
        )
        .fetch_all(&db)
        .await
        .unwrap();
        assert_eq!(gone, vec![made[1].id.to_string(), made[0].id.to_string()]);
        let audited: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_logs WHERE created_by=? AND reason LIKE 'Unused upload removed%'")
            .bind(crate::core::SYSTEM_ACTOR).fetch_one(&db).await.unwrap();
        assert_eq!(audited, 2);
        // Rows are kept (soft delete), and a second start removes nothing more.
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM media")
                .fetch_one(&db)
                .await
                .unwrap(),
            4
        );
        assert_eq!(expire_unlinked(&db, dir.path(), now).await.unwrap(), 0);
        // A removed upload can no longer be attached to a record.
        let r = sqlx::query("UPDATE media SET staff_id=? WHERE id=? AND deleted_at IS NULL")
            .bind(&staff)
            .bind(made[0].id.to_string())
            .execute(&db)
            .await
            .unwrap();
        assert_eq!(r.rows_affected(), 0);
    }
}
