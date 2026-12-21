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
