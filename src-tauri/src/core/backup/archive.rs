use super::super::{
    db,
    storage::{LocalFsStorage, StorageService},
};
use chrono::{Datelike, NaiveDate};
use ring::{aead::*, hmac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;
use std::{
    collections::HashSet,
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
};
pub type Fallible<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;
const CHUNK: usize = 1024 * 1024;
fn crypt(key: &[u8]) -> Fallible<LessSafeKey> {
    Ok(LessSafeKey::new(
        UnboundKey::new(&AES_256_GCM, key).map_err(|_| "key")?,
    ))
}
fn seal(key: &[u8], label: &str, raw: &[u8]) -> Fallible<Vec<u8>> {
    let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::fast());
    z.write_all(raw)?;
    let mut buf = z.finish()?;
    let nonce = rand::random::<[u8; 12]>();
    crypt(key)?
        .seal_in_place_append_tag(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(label.as_bytes()),
            &mut buf,
        )
        .map_err(|_| "seal")?;
    Ok([nonce.as_slice(), &buf].concat())
}
fn unseal(key: &[u8], label: &str, mut buf: Vec<u8>, max: usize) -> Fallible<Vec<u8>> {
    let (nonce, data) = buf.split_at_mut_checked(12).ok_or("short")?;
    let plain = crypt(key)?
        .open_in_place(
            Nonce::try_assume_unique_for_key(nonce).map_err(|_| "nonce")?,
            Aad::from(label.as_bytes()),
            data,
        )
        .map_err(|_| "invalid archive")?;
    let mut out = vec![];
    flate2::read::ZlibDecoder::new(&*plain)
        .take(max as u64 + 1)
        .read_to_end(&mut out)?;
    if out.len() > max {
        return Err("limit".into());
    }
    Ok(out)
}
#[derive(Serialize, Deserialize)]
struct Manifest {
    version: u32,
    db_key: String,
    hash: String,
    parts: usize,
    objects: Vec<String>,
}
fn frame(file: &mut File, bytes: Vec<u8>) -> Fallible<()> {
    file.write_all(&(bytes.len() as u32).to_be_bytes())?;
    file.write_all(&bytes)?;
    Ok(())
}
fn read_frame(file: &mut File, max: usize) -> Fallible<Vec<u8>> {
    let mut size = [0u8; 4];
    file.read_exact(&mut size)?;
    let n = u32::from_be_bytes(size) as usize;
    if n > max {
        return Err("length".into());
    }
    let mut bytes = vec![0; n];
    file.read_exact(&mut bytes)?;
    Ok(bytes)
}
fn header(file: &mut File, key: &[u8]) -> Fallible<Manifest> {
    let m: Manifest = serde_json::from_slice(&unseal(
        key,
        "thalas-v1",
        read_frame(file, 32 * CHUNK)?,
        32 * CHUNK,
    )?)?;
    if m.version != 1
        || m.objects
            .iter()
            .any(|s| s.len() != 64 || !s.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return Err("version".into());
    }
    Ok(m)
}
pub fn dependencies(path: &Path, key: &[u8]) -> Fallible<Vec<PathBuf>> {
    let root = path.parent().ok_or("path")?.join("objects");
    Ok(header(&mut File::open(path)?, key)?
        .objects
        .iter()
        .map(|x| root.join(x))
        .collect())
}
fn object_key(key: &[u8], hash: &str) -> String {
    hex::encode(hmac::sign(
        &hmac::Key::new(hmac::HMAC_SHA256, key),
        hash.as_bytes(),
    ))
}
fn read_object(key: &[u8], dir: &Path, name: &str) -> Fallible<Vec<u8>> {
    let mut buf = vec![];
    File::open(dir.join("objects").join(name))?
        .take((18 * CHUNK) as u64)
        .read_to_end(&mut buf)?;
    let raw = unseal(key, name, buf, 16 * CHUNK)?;
    if object_key(key, &hex::encode(Sha256::digest(&raw))) != name {
        return Err("media".into());
    }
    Ok(raw)
}
fn digest(file: &mut File) -> Fallible<String> {
    let mut hash = Sha256::new();
    std::io::copy(file, &mut hash)?;
    Ok(hex::encode(hash.finalize()))
}
pub async fn create(pool: &SqlitePool, ctx: &super::Config, path: PathBuf) -> Fallible<()> {
    let temp = tempfile::tempdir_in(&ctx.root)?;
    let dbfile = temp.path().join("clinic.db");
    sqlx::query("VACUUM INTO ?")
        .bind(dbfile.to_str().ok_or("path")?)
        .execute(pool)
        .await?;
    let rows = db::inspect(&dbfile, &ctx.db_key).await?;
    let key = ctx.recovery;
    let db_key = ctx.db_key.clone();
    let store = LocalFsStorage(ctx.root.join("media"));
    tokio::task::spawn_blocking(move || -> Fallible<()> {
        let _temp = temp;
        let dir = path.parent().ok_or("path")?;
        let objects = dir.join("objects");
        fs::create_dir_all(&objects)?;
        let mut names = vec![];
        for row in rows {
            let obj = row.object()?;
            let name = object_key(&key, &obj.sha256);
            let raw = store.open(obj.owner, &obj)?;
            if read_object(&key, dir, &name).is_err() {
                let mut f = tempfile::NamedTempFile::new_in(&objects)?;
                f.write_all(&seal(&key, &name, &raw)?)?;
                f.as_file().sync_all()?;
                f.persist(objects.join(&name))?;
                read_object(&key, dir, &name)?;
            }
            names.push(name)
        }
        let hash = digest(&mut File::open(&dbfile)?)?;
        let parts = (fs::metadata(&dbfile)?.len() as usize).div_ceil(CHUNK);
        let m = Manifest {
            version: 1,
            hash,
            db_key,
            parts,
            objects: names,
        };
        let mut output = tempfile::NamedTempFile::new_in(dir)?;
        frame(
            output.as_file_mut(),
            seal(&key, "thalas-v1", &serde_json::to_vec(&m)?)?,
        )?;
        let mut input = File::open(dbfile)?;
        for i in 0..parts {
            let mut buf = vec![];
            Read::take(&mut input, CHUNK as u64).read_to_end(&mut buf)?;
            frame(
                output.as_file_mut(),
                seal(&key, &format!("{}-{i}", m.hash), &buf)?,
            )?
        }
        output.as_file().sync_all()?;
        unpack(output.path(), &key, std::io::sink())?;
        output.persist_noclobber(path)?;
        Ok(())
    })
    .await?
}
fn unpack(path: &Path, key: &[u8], mut out: impl Write) -> Fallible<Manifest> {
    let mut file = File::open(path)?;
    let m = header(&mut file, key)?;
    let mut hash = Sha256::new();
    for i in 0..m.parts {
        let chunk = unseal(
            key,
            &format!("{}-{i}", m.hash),
            read_frame(&mut file, 2 * CHUNK)?,
            CHUNK,
        )?;
        hash.update(&chunk);
        out.write_all(&chunk)?
    }
    if file.read(&mut [0])? != 0 || hex::encode(hash.finalize()) != m.hash {
        return Err("checksum".into());
    }
    Ok(m)
}
pub async fn stage(
    path: PathBuf,
    key: [u8; 32],
    ctx: &super::Config,
) -> Fallible<tempfile::TempDir> {
    let dir = tempfile::tempdir_in(&ctx.root)?;
    let dbfile = dir.path().join("clinic.db");
    let media = LocalFsStorage(dir.path().join("media"));
    fs::create_dir(&media.0)?;
    let mut file = File::create_new(&dbfile)?;
    let source = path.clone();
    let m = tokio::task::spawn_blocking(move || -> Fallible<_> {
        let m = unpack(&source, &key, &mut file)?;
        file.sync_all()?;
        Ok(m)
    })
    .await??;
    let rows = db::inspect_archive(&dbfile, &m.db_key).await?;
    if rows.len() != m.objects.len() {
        return Err("manifest".into());
    }
    tokio::task::spawn_blocking(move || -> Fallible<()> {
        for (row, name) in rows.into_iter().zip(m.objects) {
            let obj = row.object()?;
            if name != object_key(&key, &obj.sha256) {
                return Err("manifest".into());
            }
            let raw = read_object(&key, path.parent().ok_or("path")?, &name)?;
            media.restore(&obj, &raw)?;
        }
        Ok(())
    })
    .await??;
    db::prepare_restore(&dbfile, &m.db_key, &ctx.db_key).await?;
    // Only migrate the verified disposable copy, after all objects are restored.
    db::open(&dbfile, &ctx.db_key).await?.close().await;
    db::inspect(&dbfile, &ctx.db_key).await?;
    Ok(dir)
}
pub fn rotate(dir: &Path, key: &[u8]) -> Fallible<()> {
    let mut entries = vec![];
    for f in fs::read_dir(dir)? {
        let path = f?.path();
        let Some(name) = path.file_name().and_then(|v| v.to_str()) else {
            continue;
        };
        if let Some(rest) = name
            .strip_prefix("daily-")
            .filter(|x| x.ends_with(".thalas"))
        {
            if let Some(date) = rest
                .get(..8)
                .and_then(|d| NaiveDate::parse_from_str(d, "%Y%m%d").ok())
            {
                header(&mut File::open(&path)?, key)?;
                entries.push((date, path))
            }
        }
    }
    entries.sort();
    let (mut days, mut weeks, mut months) = (HashSet::new(), HashSet::new(), HashSet::new());
    for (d, p) in entries.into_iter().rev() {
        let a = days.len() < 14 && days.insert(d);
        let b = weeks.len() < 8 && weeks.insert(d.iso_week());
        let c = months.len() < 12 && months.insert((d.year(), d.month()));
        if !(a || b || c) {
            fs::remove_file(p)?
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn m7_retention_union_and_dependency_preservation() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let key = rand::random::<[u8; 32]>();
        let obj = "a".repeat(64);
        fs::create_dir(root.join("objects")).unwrap();
        fs::write(root.join("objects").join(&obj), b"test").unwrap();
        let m = Manifest {
            version: 1,
            db_key: String::new(),
            hash: String::new(),
            parts: 0,
            objects: vec![obj.clone()],
        };
        let today = NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();
        let header = seal(&key, "thalas-v1", &serde_json::to_vec(&m).unwrap()).unwrap();
        for i in 0..400 {
            let d = today - chrono::Duration::days(i);
            let path = root.join(format!("daily-{}T010101-demo.thalas", d.format("%Y%m%d")));
            frame(&mut File::create(path).unwrap(), header.clone()).unwrap()
        }
        rotate(root, &key).unwrap();
        let paths = fs::read_dir(root)
            .unwrap()
            .filter_map(|p| {
                let p = p.unwrap().path();
                if p.is_file() {
                    Some(p)
                } else {
                    None
                }
            })
            .collect::<Vec<_>>();
        let dates = paths
            .iter()
            .map(|p| {
                NaiveDate::parse_from_str(
                    &p.file_name().unwrap().to_str().unwrap()[6..14],
                    "%Y%m%d",
                )
                .unwrap()
            })
            .collect::<Vec<_>>();
        assert!(dates.len() <= 34);
        for i in 0..14 {
            assert!(dates.contains(&(today - chrono::Duration::days(i))))
        }
        for i in 0..8 {
            assert!(dates
                .iter()
                .any(|d| d.iso_week() == (today - chrono::Duration::weeks(i)).iso_week()))
        }
        assert_eq!(
            dates
                .iter()
                .map(|d| (d.year(), d.month()))
                .collect::<HashSet<_>>()
                .len(),
            12
        );
        for p in paths {
            assert!(dependencies(&p, &key).unwrap()[0].exists())
        }
    }
}
