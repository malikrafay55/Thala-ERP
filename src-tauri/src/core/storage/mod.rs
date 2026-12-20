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
pub struct LocalFsStorage(pub PathBuf);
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
        file.write_all(data)?;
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
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let present: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='media')")
            .fetch_one(copy)
            .await?;
    if present {
        let rows:Vec<Stored>=sqlx::query_as("SELECT * FROM media WHERE patient_id IS NOT NULL OR report_id IS NOT NULL OR consultation_id IS NOT NULL OR transfusion_id IS NOT NULL OR aid_id IS NOT NULL OR voucher_id IS NOT NULL OR staff_id IS NOT NULL").fetch_all(copy).await?;
        tokio::task::spawn_blocking(move || -> io::Result<()> {
            let store = LocalFsStorage(root);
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
        f.write_all(data)?;
        f.sync_all()?;
        drop(f);
        self.commit(obj.owner, obj)
    }
}
pub mod r2;
