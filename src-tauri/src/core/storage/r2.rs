use super::super::backup::archive::{dependencies, Fallible};
use rusty_s3::{
    actions::{GetObject, PutObject, S3Action},
    Bucket, Credentials, UrlStyle,
};
use serde::{Deserialize, Serialize};
use std::{path::Path, time::Duration};
#[derive(Serialize, Deserialize, Clone)]
pub struct Remote {
    pub account: String,
    pub bucket: String,
    pub access: String,
    pub secret: String,
}
impl Remote {
    pub fn valid(&self) -> bool {
        self.account.len() == 32
            && self.account.bytes().all(|b| b.is_ascii_hexdigit())
            && !self.bucket.is_empty()
            && self
                .bucket
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            && !self.access.is_empty()
            && !self.secret.is_empty()
    }
    pub async fn upload(&self, path: &Path, key: &[u8]) -> Fallible<()> {
        if !self.valid() {
            return Err("configuration".into());
        }
        let bucket = Bucket::new(
            format!("https://{}.r2.cloudflarestorage.com", self.account).parse()?,
            UrlStyle::Path,
            self.bucket.clone(),
            "auto",
        )?;
        let cred = Credentials::new(&self.access, &self.secret);
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(180))
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        let ttl = Duration::from_secs(300);
        let mut files = dependencies(path, key)?;
        files.push(path.to_owned());
        for p in files {
            let name = p.file_name().ok_or("file")?.to_str().ok_or("file")?;
            let object = if p == path {
                format!("thalas/{name}")
            } else {
                format!("thalas/objects/{name}")
            };
            let get = GetObject::new(&bucket, Some(&cred), &object);
            let data = tokio::fs::read(&p).await?;
            let existing = client.get(get.sign(ttl)).send().await?;
            if existing.status().is_success() && existing.bytes().await?.as_ref() == data {
                continue;
            }
            client
                .put(PutObject::new(&bucket, Some(&cred), &object).sign(ttl))
                .body(data.clone())
                .send()
                .await?
                .error_for_status()?;
            if client
                .get(get.sign(ttl))
                .send()
                .await?
                .error_for_status()?
                .bytes()
                .await?
                .as_ref()
                != data
            {
                return Err("remote verification".into());
            }
        }
        Ok(())
    }
}
pub fn sync(path: &Path, key: &[u8], dir: &Path) -> Fallible<()> {
    std::fs::create_dir_all(dir.join("objects"))?;
    let mut files = dependencies(path, key)?;
    files.push(path.to_owned());
    for p in files {
        let dest = if p == path {
            dir.to_owned()
        } else {
            dir.join("objects")
        }
        .join(p.file_name().ok_or("name")?);
        if dest.exists() && std::fs::read(&dest)? == std::fs::read(&p)? {
            continue;
        }
        let mut tmp = tempfile::NamedTempFile::new_in(dest.parent().ok_or("dir")?)?;
        std::io::copy(&mut std::fs::File::open(&p)?, &mut tmp)?;
        tmp.as_file().sync_all()?;
        tmp.persist(&dest)?;
        if std::fs::read(&dest)? != std::fs::read(&p)? {
            return Err("sync check".into());
        }
    }
    Ok(())
}
