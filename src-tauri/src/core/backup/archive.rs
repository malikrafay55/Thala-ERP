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
    collections::{HashMap, HashSet},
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
    /// Edition that wrote the archive ("standard" or "review"). Archives from before 0.1.8
    /// carry none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    edition: Option<String>,
    /// Media record ids whose attachment file was missing or damaged when the archive was
    /// written. They have no entry in `objects`; a restore brings their records back without a
    /// file, as they were. Archives from before 0.1.8 carry none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    missing: Vec<String>,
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
    let mut seen = HashSet::new();
    Ok(header(&mut File::open(path)?, key)?
        .objects
        .iter()
        .filter(|x| seen.insert(*x))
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
    decode_object(key, name, encoded_object(&dir.join("objects").join(name))?)
}
/// Opens an archived object without following a link, then checks the open handle, so a link
/// or special file swapped in between a check and the open is never read.
fn open_object(path: &Path) -> Fallible<File> {
    let mut options = fs::OpenOptions::new();
    options.read(true);
    // A link fails to open (ELOOP); a FIFO opens without waiting for a writer.
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::custom_flags(
        &mut options,
        libc::O_NOFOLLOW | libc::O_NONBLOCK,
    );
    // FILE_FLAG_OPEN_REPARSE_POINT: a link or junction is opened as itself, so the handle
    // check below sees a link rather than its target.
    #[cfg(windows)]
    std::os::windows::fs::OpenOptionsExt::custom_flags(&mut options, 0x0020_0000);
    let file = match options.open(path) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(e.into()),
        Err(_) => return Err("invalid object".into()),
    };
    let meta = file.metadata()?;
    if !meta.is_file() || meta.file_type().is_symlink() || reparse_point(&meta) {
        return Err("invalid object".into());
    }
    Ok(file)
}
/// FILE_ATTRIBUTE_REPARSE_POINT: junctions, mount points and other reparse points that Windows
/// does not report as symbolic links. Never set on other systems.
const REPARSE_POINT: u32 = 0x400;
#[cfg(windows)]
fn reparse_point(meta: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    meta.file_attributes() & REPARSE_POINT != 0
}
#[cfg(not(windows))]
fn reparse_point(_: &fs::Metadata) -> bool {
    let _ = REPARSE_POINT;
    false
}
fn encoded_object(path: &Path) -> Fallible<Vec<u8>> {
    let mut buf = Vec::new();
    open_object(path)?
        .take((18 * CHUNK + 1) as u64)
        .read_to_end(&mut buf)?;
    if buf.len() > 18 * CHUNK {
        return Err("object too large".into());
    }
    Ok(buf)
}
fn decode_object(key: &[u8], name: &str, buf: Vec<u8>) -> Fallible<Vec<u8>> {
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
/// Only reuse a full verification for identical encrypted bytes under the
/// same object name. Size and timestamps cannot establish file integrity.
#[derive(Default)]
pub struct Sealed(std::sync::Mutex<std::collections::HashMap<String, [u8; 32]>>);
impl Sealed {
    fn verify(&self, path: &Path, name: &str, key: &[u8], expected: usize) -> Fallible<()> {
        let encoded = encoded_object(path)?;
        let hash: [u8; 32] = Sha256::digest(&encoded).into();
        if self.0.lock().unwrap().get(name) == Some(&hash) {
            return Ok(());
        }
        if decode_object(key, name, encoded)?.len() != expected {
            return Err("media length".into());
        }
        let mut map = self.0.lock().unwrap();
        if map.len() >= 200_000 {
            map.clear();
        }
        map.insert(name.to_owned(), hash);
        Ok(())
    }
}
pub async fn create(pool: &SqlitePool, ctx: &super::Config, path: PathBuf) -> Fallible<()> {
    create_with(pool, ctx, path, std::sync::Arc::default())
        .await
        .map(|_| ())
}
/// Writes and verifies an archive of the database and every linked attachment. An attachment
/// whose file is missing or damaged is left out and its media id returned, so one lost file never
/// stops every backup; the archive records it and still holds everything else.
pub async fn create_with(
    pool: &SqlitePool,
    ctx: &super::Config,
    path: PathBuf,
    sealed: std::sync::Arc<Sealed>,
) -> Fallible<Vec<String>> {
    let temp = tempfile::tempdir_in(&ctx.root)?;
    let dbfile = temp.path().join("clinic.db");
    sqlx::query("VACUUM INTO ?")
        .bind(dbfile.to_str().ok_or("path")?)
        .execute(pool)
        .await?;
    let rows = db::inspect(&dbfile, &ctx.db_key).await?;
    let key = ctx.recovery;
    let db_key = ctx.db_key.clone();
    let store = LocalFsStorage::new(ctx.root.join("media"), &ctx.db_key)?;
    tokio::task::spawn_blocking(move || -> Fallible<Vec<String>> {
        let _temp = temp;
        let dir = path.parent().ok_or("path")?;
        let objects = dir.join("objects");
        fs::create_dir_all(&objects)?;
        // Each distinct content (sha256) is read from the live media folder and verified once
        // per archive; further records with the same content reuse that object. A missing or
        // damaged file is the clinic's problem to look into, not a reason to stop backing up
        // everything else: when no record's file for a content opens, its records are listed
        // as missing instead.
        let mut stored: HashMap<String, bool> = HashMap::new();
        let mut opened = vec![];
        let mut keys = Vec::with_capacity(rows.len());
        for row in &rows {
            let obj = row.object()?;
            let name = object_key(&key, &obj.sha256);
            keys.push(name.clone());
            if stored.get(&name) == Some(&true) {
                continue;
            }
            let Ok(raw) = store.open(obj.owner, &obj) else {
                stored.entry(name).or_insert(false);
                continue;
            };
            opened.push(obj.clone());
            let target = objects.join(&name);
            if sealed.verify(&target, &name, &key, obj.bytes).is_err() {
                let mut f = tempfile::NamedTempFile::new_in(&objects)?;
                f.write_all(&seal(&key, &name, &raw)?)?;
                f.as_file().sync_all()?;
                f.persist(&target)?;
                sealed.verify(&target, &name, &key, obj.bytes)?;
            }
            stored.insert(name, true);
        }
        let mut names = vec![];
        let mut missing = vec![];
        for (row, name) in rows.iter().zip(keys) {
            if stored.get(&name) == Some(&true) {
                names.push(name);
            } else {
                missing.push(row.id.clone());
            }
        }
        let hash = digest(&mut File::open(&dbfile)?)?;
        let parts = (fs::metadata(&dbfile)?.len() as usize).div_ceil(CHUNK);
        let m = Manifest {
            version: 1,
            hash,
            db_key,
            parts,
            objects: names,
            edition: Some(super::EDITION.into()),
            missing: missing.clone(),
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
        output.persist_noclobber(&path)?;
        for obj in opened {
            store.protect_legacy(&obj)?;
        }
        Ok(missing)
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
/// Error text for an archive written by the other edition (Standard against Review).
pub const OTHER_EDITION: &str = "archive from another edition";
/// Whether an archive stamped `archive` may be restored by `current`. Another edition is refused;
/// an archive with no stamp (written before 0.1.8) is allowed and reported with `true`, so the
/// restore can carry a warning.
pub fn edition_check(archive: Option<&str>, current: &str) -> Fallible<bool> {
    match archive {
        None => Ok(true),
        Some(e) if e == current => Ok(false),
        Some(_) => Err(OTHER_EDITION.into()),
    }
}
pub async fn stage(
    path: PathBuf,
    key: [u8; 32],
    ctx: &super::Config,
) -> Fallible<tempfile::TempDir> {
    Ok(stage_checked(path, key, ctx, super::EDITION).await?.0)
}
/// Unpacks and verifies an archive into a disposable folder for `edition`. Returns the folder and
/// whether the archive carried no edition stamp.
pub async fn stage_checked(
    path: PathBuf,
    key: [u8; 32],
    ctx: &super::Config,
    edition: &str,
) -> Fallible<(tempfile::TempDir, bool)> {
    stage_source(path, key, ctx, edition, false).await
}

pub(super) async fn stage_source(
    path: PathBuf,
    key: [u8; 32],
    ctx: &super::Config,
    edition: &str,
    import_review: bool,
) -> Fallible<(tempfile::TempDir, bool)> {
    let check = |source: Option<&str>| {
        if import_review {
            if edition != "standard" || source != Some("review") {
                return Err(OTHER_EDITION.into());
            }
            Ok(false)
        } else {
            edition_check(source, edition)
        }
    };
    check(header(&mut File::open(&path)?, &key)?.edition.as_deref())?;
    let dir = tempfile::tempdir_in(&ctx.root)?;
    let dbfile = dir.path().join("clinic.db");
    let media = LocalFsStorage::new(dir.path().join("media"), &ctx.db_key)?;
    fs::create_dir(&media.0)?;
    let mut file = File::create_new(&dbfile)?;
    let source = path.clone();
    let m = tokio::task::spawn_blocking(move || -> Fallible<_> {
        let m = unpack(&source, &key, &mut file)?;
        file.sync_all()?;
        Ok(m)
    })
    .await??;
    // Bind the decision to the actual unpacked manifest, even if the file changed.
    let unstamped = check(m.edition.as_deref())?;
    if import_review && !m.missing.is_empty() {
        return Err("incomplete Review archive".into());
    }
    let missing: HashSet<String> = m.missing.iter().cloned().collect();
    // Records whose file was missing when the archive was written come back without it.
    let rows: Vec<_> = db::inspect_archive(&dbfile, &m.db_key)
        .await?
        .into_iter()
        .filter(|r| !missing.contains(&r.id))
        .collect();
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
    db::close(db::open(&dbfile, &ctx.db_key).await?).await;
    db::inspect(&dbfile, &ctx.db_key).await?;
    Ok((dir, unstamped))
}
pub fn expired_daily(dir: &Path, key: &[u8]) -> Fallible<Vec<PathBuf>> {
    let mut expired = Vec::new();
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
                // Keep unreadable files for recovery, without blocking healthy generations.
                if File::open(&path)
                    .ok()
                    .is_none_or(|mut f| header(&mut f, key).is_err())
                {
                    continue;
                }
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
            expired.push(p);
        }
    }
    Ok(expired)
}

/// Objects named by the archives in `dir`, or None when an archive there cannot be read with
/// `key` (then nothing may be pruned, because its references are unknown).
pub fn referenced(dir: &Path, key: &[u8]) -> Fallible<Option<HashSet<String>>> {
    let mut names = HashSet::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.ends_with(".thalas") {
            continue;
        }
        let meta = fs::symlink_metadata(entry.path())?;
        if !meta.is_file() {
            return Ok(None);
        }
        match File::open(entry.path())
            .map_err(Into::into)
            .and_then(|mut f| header(&mut f, key))
        {
            Ok(m) => names.extend(m.objects),
            Err(_) => return Ok(None),
        }
    }
    Ok(Some(names))
}
/// Objects older than this are the only ones retention may remove, so an object written for an
/// archive that is still being made is never taken.
pub const OBJECT_GRACE: std::time::Duration = std::time::Duration::from_secs(3600);
/// Removes files in `dir/objects` that no archive in `dir` names. Does nothing when an archive
/// cannot be read. Only plain files named like an object are removed; links, folders and
/// temporary files are left. Returns the names removed.
pub fn prune_objects(dir: &Path, key: &[u8], now: std::time::SystemTime) -> Fallible<Vec<String>> {
    let objects = dir.join("objects");
    if !fs::symlink_metadata(&objects).is_ok_and(|m| m.is_dir()) {
        return Ok(vec![]);
    }
    let Some(keep) = referenced(dir, key)? else {
        return Ok(vec![]);
    };
    let mut removed = vec![];
    for entry in fs::read_dir(&objects)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.len() != 64 || !name.bytes().all(|b| b.is_ascii_hexdigit()) || keep.contains(&name)
        {
            continue;
        }
        let meta = fs::symlink_metadata(entry.path())?;
        let old = meta
            .modified()
            .ok()
            .and_then(|m| now.duration_since(m).ok())
            .is_some_and(|age| age >= OBJECT_GRACE);
        if meta.is_file() && !meta.file_type().is_symlink() && !reparse_point(&meta) && old {
            // A file that cannot be removed now is left for the next pass.
            if fs::remove_file(entry.path()).is_ok() {
                removed.push(name);
            }
        }
    }
    Ok(removed)
}

/// An archive header with sealed objects and no database frames, for
/// transfer tests that only read dependencies and raw bytes.
#[cfg(test)]
pub(crate) fn transfer_fixture(path: &Path, key: &[u8; 32], objects: &[&[u8]]) {
    let dir = path.parent().unwrap().join("objects");
    fs::create_dir_all(&dir).unwrap();
    let mut names = vec![];
    for raw in objects {
        let name = object_key(key, &hex::encode(Sha256::digest(raw)));
        fs::write(dir.join(&name), seal(key, &name, raw).unwrap()).unwrap();
        names.push(name);
    }
    let m = Manifest {
        version: 1,
        db_key: String::new(),
        hash: hex::encode(Sha256::digest(b"")),
        parts: 0,
        objects: names,
        edition: None,
        missing: vec![],
    };
    let mut file = File::create(path).unwrap();
    frame(
        &mut file,
        seal(key, "thalas-v1", &serde_json::to_vec(&m).unwrap()).unwrap(),
    )
    .unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn archived_schema_two_restores_to_current_with_a_new_key() {
        use sqlx::{migrate::Migrate, sqlite::SqliteConnectOptions, Connection, SqliteConnection};
        let dir = tempfile::tempdir().unwrap();
        let old_key = hex::encode(rand::random::<[u8; 32]>());
        let src = dir.path().join("prior.db");
        let opts = SqliteConnectOptions::new()
            .filename(&src)
            .create_if_missing(true)
            .pragma("key", format!("\"x'{old_key}'\""));
        let mut conn = SqliteConnection::connect_with(&opts).await.unwrap();
        conn.ensure_migrations_table("_sqlx_migrations")
            .await
            .unwrap();
        for step in sqlx::migrate!().iter().take(2) {
            conn.apply("_sqlx_migrations", step).await.unwrap();
        }
        conn.close().await.unwrap();
        let ctx = crate::core::backup::Config {
            root: dir.path().into(),
            db_key: hex::encode(rand::random::<[u8; 32]>()),
            recovery: rand::random(),
        };
        let bytes = fs::read(&src).unwrap();
        let archive = dir.path().join("legacy.thalas");
        let m = Manifest {
            version: 1,
            db_key: old_key,
            hash: hex::encode(Sha256::digest(&bytes)),
            parts: bytes.len().div_ceil(CHUNK),
            objects: vec![],
            edition: None,
            missing: vec![],
        };
        let mut file = File::create_new(&archive).unwrap();
        frame(
            &mut file,
            seal(&ctx.recovery, "thalas-v1", &serde_json::to_vec(&m).unwrap()).unwrap(),
        )
        .unwrap();
        for (i, part) in bytes.chunks(CHUNK).enumerate() {
            frame(
                &mut file,
                seal(&ctx.recovery, &format!("{}-{i}", m.hash), part).unwrap(),
            )
            .unwrap();
        }
        drop(file);
        let restored = stage(archive, ctx.recovery, &ctx).await.unwrap();
        let dbfile = restored.path().join("clinic.db");
        db::inspect(&dbfile, &ctx.db_key).await.unwrap();
        assert!(db::inspect(&dbfile, &m.db_key).await.is_err());
        assert_eq!(fs::read(src).unwrap(), bytes);
    }
    /// Writes a database file into an archive in the released format, as an
    /// earlier version would have, with its media sealed under `objects`.
    fn write_archive(
        archive: &Path,
        recovery: &[u8; 32],
        db_key: &str,
        db: &Path,
        media: &[(String, Vec<u8>)],
        edition: Option<&str>,
    ) -> Manifest {
        let bytes = fs::read(db).unwrap();
        let objects = archive.parent().unwrap().join("objects");
        fs::create_dir_all(&objects).unwrap();
        let mut names = vec![];
        for (sha, raw) in media {
            let name = object_key(recovery, sha);
            fs::write(objects.join(&name), seal(recovery, &name, raw).unwrap()).unwrap();
            names.push(name);
        }
        let m = Manifest {
            version: 1,
            db_key: db_key.into(),
            hash: hex::encode(Sha256::digest(&bytes)),
            parts: bytes.len().div_ceil(CHUNK),
            objects: names,
            edition: edition.map(str::to_owned),
            missing: vec![],
        };
        let mut file = File::create(archive).unwrap();
        frame(
            &mut file,
            seal(recovery, "thalas-v1", &serde_json::to_vec(&m).unwrap()).unwrap(),
        )
        .unwrap();
        for (i, part) in bytes.chunks(CHUNK).enumerate() {
            frame(
                &mut file,
                seal(recovery, &format!("{}-{i}", m.hash), part).unwrap(),
            )
            .unwrap();
        }
        m
    }
    /// A synthetic clinic at the first `prefix` released migrations. From 002 on it
    /// holds a patient with one linked document and an open session.
    async fn legacy_clinic(path: &Path, key: &str, prefix: usize) -> Vec<(String, Vec<u8>)> {
        use crate::core::{id, storage::StorageService};
        use sqlx::{migrate::Migrate, sqlite::SqliteConnectOptions, Connection, SqliteConnection};
        let opts = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .pragma("key", format!("\"x'{key}'\""))
            .foreign_keys(true);
        let mut conn = SqliteConnection::connect_with(&opts).await.unwrap();
        conn.ensure_migrations_table("_sqlx_migrations")
            .await
            .unwrap();
        let steps: Vec<_> = sqlx::migrate!().iter().collect();
        for step in steps.iter().take(prefix.min(2)) {
            conn.apply("_sqlx_migrations", step).await.unwrap();
        }
        let mut media = vec![];
        if prefix >= 2 {
            let actor = uuid::Uuid::new_v4();
            let user = actor.to_string();
            let (d, t, v, f, p) = (id(), id(), id(), id(), id());
            sqlx::query("INSERT INTO users(id,created_at,updated_at,created_by,username,password_hash,role,active) VALUES(?1,'t','t',?1,'legacy','fixture','super_admin',1)").bind(&user).execute(&mut conn).await.unwrap();
            sqlx::query("INSERT INTO sessions(id,created_at,updated_at,created_by,user_id,expires_at) VALUES(?1,'t','t',?2,?2,'2999-01-01T00:00:00Z')").bind(id()).bind(&user).execute(&mut conn).await.unwrap();
            sqlx::query("INSERT INTO districts(id,created_at,updated_at,created_by,name) VALUES(?,'t','t',?,'Legacy')").bind(&d).bind(&user).execute(&mut conn).await.unwrap();
            sqlx::query("INSERT INTO tehsils(id,created_at,updated_at,created_by,district_id,name) VALUES(?,'t','t',?,?,'Legacy')").bind(&t).bind(&user).bind(&d).execute(&mut conn).await.unwrap();
            sqlx::query("INSERT INTO villages(id,created_at,updated_at,created_by,tehsil_id,name) VALUES(?,'t','t',?,?,'Legacy Village')").bind(&v).bind(&user).bind(&t).execute(&mut conn).await.unwrap();
            sqlx::query("INSERT INTO families(id,created_at,updated_at,created_by,family_code,father_name,father_alive,income_paisa,members,earners,affected_children,housing,tier) VALUES(?,'t','t',?,'TF-1','Test Parent',1,0,3,1,1,'rented','partial')").bind(&f).bind(&user).execute(&mut conn).await.unwrap();
            sqlx::query("INSERT INTO patients(id,created_at,updated_at,created_by,reg_no,family_id,full_name,dob,gender,blood_group,village_id,address,phone,lifecycle_status,status_date,diagnosis) VALUES(?,'t','t',?,'TEST-1',?,'Test Child','2019-01-01','female','A+',?,'Test','00000000000','active','2026-01-01','Test')").bind(&p).bind(&user).bind(&f).bind(&v).execute(&mut conn).await.unwrap();
            let raw = [b"%PDF-legacy-".as_slice(), &rand::random::<[u8; 32]>()].concat();
            let scratch = tempfile::tempdir().unwrap();
            let obj = LocalFsStorage::new(scratch.path().into(), key)
                .unwrap()
                .stage(actor, "application/pdf", &raw)
                .unwrap();
            sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose,patient_id) VALUES(?,'t','t',?,?,?,?,?,'identity',?)").bind(obj.id.to_string()).bind(&user).bind(format!("{actor}/{}.media",obj.id)).bind(&obj.sha256).bind(&obj.mime).bind(obj.bytes as i64).bind(&p).execute(&mut conn).await.unwrap();
            media.push((obj.sha256, raw));
        }
        for step in steps.iter().take(prefix).skip(2) {
            conn.apply("_sqlx_migrations", step).await.unwrap();
        }
        conn.close().await.unwrap();
        media
    }
    fn pre_migration_copies(dir: &Path) -> Vec<PathBuf> {
        fs::read_dir(dir)
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with("pre-migration-") && n.ends_with(".db"))
            })
            .collect()
    }
    #[tokio::test]
    async fn every_supported_schema_prefix_restores_with_a_verified_snapshot() {
        let total = sqlx::migrate!().iter().count();
        assert_eq!(total, 19);
        for prefix in 1..=total {
            let dir = tempfile::tempdir().unwrap();
            let old_key = hex::encode(rand::random::<[u8; 32]>());
            let src = dir.path().join("prior.db");
            let media = legacy_clinic(&src, &old_key, prefix).await;
            let ctx = crate::core::backup::Config {
                root: dir.path().join("live"),
                db_key: hex::encode(rand::random::<[u8; 32]>()),
                recovery: rand::random(),
            };
            fs::create_dir(&ctx.root).unwrap();
            let archive = dir.path().join("drive").join("legacy.thalas");
            fs::create_dir(archive.parent().unwrap()).unwrap();
            let before = fs::read(&src).unwrap();
            write_archive(&archive, &ctx.recovery, &old_key, &src, &media, None);
            let staged = stage(archive.clone(), ctx.recovery, &ctx).await;
            if prefix < 2 {
                assert!(staged.is_err(), "prefix {prefix}");
                continue;
            }
            let staged = staged.unwrap_or_else(|e| panic!("prefix {prefix}: {e}"));
            let dbfile = staged.path().join("clinic.db");
            let rows = db::inspect(&dbfile, &ctx.db_key).await.unwrap();
            assert!(db::inspect(&dbfile, &old_key).await.is_err());
            assert_eq!(rows.len(), 1);
            let store = LocalFsStorage::new(staged.path().join("media"), &ctx.db_key).unwrap();
            let obj = rows[0].object().unwrap();
            assert_eq!(store.open(obj.owner, &obj).unwrap(), media[0].1);
            let copies = pre_migration_copies(staged.path());
            if prefix < total {
                // The staged copy was existing data, so it was snapshotted and verified first.
                assert_eq!(copies.len(), 1, "prefix {prefix}");
                assert_eq!(
                    db::inspect_archive(&copies[0], &ctx.db_key)
                        .await
                        .unwrap()
                        .len(),
                    1
                );
            } else {
                assert!(copies.is_empty());
            }
            let pool = db::open(&dbfile, &ctx.db_key).await.unwrap();
            for (query, expected) in [
                (
                    "SELECT count(*) FROM _sqlx_migrations WHERE success=1",
                    total as i64,
                ),
                ("SELECT count(*) FROM sessions WHERE revoked_at IS NULL", 0),
                ("SELECT count(*) FROM sessions", 1),
                ("SELECT count(*) FROM patients WHERE reg_no='TEST-1'", 1),
            ] {
                let n: i64 = sqlx::query_scalar(query).fetch_one(&pool).await.unwrap();
                assert_eq!(n, expected, "prefix {prefix}: {query}");
            }
            pool.close().await;
            assert_eq!(
                fs::read(&src).unwrap(),
                before,
                "source archive input untouched"
            );
        }
    }
    #[tokio::test]
    async fn altered_or_failed_migration_history_is_refused() {
        for (sql, prefix) in [
            (
                "UPDATE _sqlx_migrations SET checksum=zeroblob(48) WHERE version=2",
                5,
            ),
            ("UPDATE _sqlx_migrations SET success=0 WHERE version=4", 4),
            ("DELETE FROM _sqlx_migrations WHERE version=3", 6),
            ("UPDATE _sqlx_migrations SET version=99 WHERE version=9", 9),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let old_key = hex::encode(rand::random::<[u8; 32]>());
            let src = dir.path().join("prior.db");
            let media = legacy_clinic(&src, &old_key, prefix).await;
            {
                use sqlx::{sqlite::SqliteConnectOptions, Connection, SqliteConnection};
                let opts = SqliteConnectOptions::new()
                    .filename(&src)
                    .pragma("key", format!("\"x'{old_key}'\""));
                let mut conn = SqliteConnection::connect_with(&opts).await.unwrap();
                sqlx::query(sql).execute(&mut conn).await.unwrap();
                conn.close().await.unwrap();
            }
            let ctx = crate::core::backup::Config {
                root: dir.path().into(),
                db_key: hex::encode(rand::random::<[u8; 32]>()),
                recovery: rand::random(),
            };
            let archive = dir.path().join("legacy.thalas");
            write_archive(&archive, &ctx.recovery, &old_key, &src, &media, None);
            assert!(stage(archive, ctx.recovery, &ctx).await.is_err(), "{sql}");
        }
    }
    #[cfg(not(feature = "review"))]
    #[tokio::test]
    async fn review_import_preserves_standard_licence_and_safety_copy() {
        use crate::core::{backup, licensing::Policy};
        use ring::signature::{Ed25519KeyPair, KeyPair};
        use std::sync::Arc;
        let source = tempfile::tempdir().unwrap();
        let src = source.path().join("source.db");
        let original = hex::encode(rand::random::<[u8; 32]>());
        let media = legacy_clinic(&src, &original, 18).await;
        let archive = source.path().join("review.thalas");
        let recovery = rand::random();
        write_archive(&archive, &recovery, &original, &src, &media, Some("review"));
        let dest = tempfile::tempdir().unwrap();
        let (mut app, ctx) = backup::tests::bare_app(dest.path(), Default::default()).await;
        let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE role='super_admin'")
            .fetch_one(&app.db)
            .await
            .unwrap();
        let signer = Ed25519KeyPair::from_seed_unchecked(&rand::random::<[u8; 32]>()).unwrap();
        let policy = || {
            Policy::new(
                Some(ctx.root.clone()),
                "local".into(),
                signer.public_key().as_ref().to_vec(),
                vec![],
                b"synthetic",
                false,
            )
        };
        app.policy = Arc::new(policy());
        let payload=serde_json::json!({"machine_id":"local","license_id":"local","organization":"Local","logo":"iVBORw0KGgo=","modules":["administration"],"issued_at":chrono::Utc::now().timestamp()}).to_string();
        let signature = hex::encode(signer.sign(payload.as_bytes()).as_ref());
        app.policy
            .import(
                &serde_json::to_vec(&serde_json::json!({"payload":payload,"signature":signature}))
                    .unwrap(),
            )
            .unwrap();
        let job = backup::verify(&app, &actor, archive, recovery, true)
            .await
            .unwrap();
        for _ in 0..300 {
            let current = backup::list(&app, Some(&job.id))
                .await
                .unwrap()
                .pop()
                .unwrap();
            if current.status == "verified" {
                break;
            }
            assert_ne!(current.status, "failed");
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }
        let active = std::mem::replace(&mut app.policy, Arc::new(Policy::demo()));
        assert!(backup::apply(&app, &actor, &job.id, true).await.is_err());
        assert!(!ctx.root.join("pending-restore").exists());
        app.policy = active;
        backup::apply(&app, &actor, &job.id, true).await.unwrap();
        let safety = fs::read_dir(app.backup.folder().unwrap())
            .unwrap()
            .flatten()
            .map(|f| f.path())
            .find(|p| {
                p.file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with("safety-")
            })
            .unwrap();
        db::close(app.db).await;
        backup::recover(&ctx).await.unwrap();
        backup::recover(&ctx).await.unwrap();
        assert!(policy().summary().activated);
        let live = db::open(&ctx.root.join("clinic.db"), &ctx.db_key)
            .await
            .unwrap();
        assert_eq!(sqlx::query_scalar::<_,i64>("SELECT count(*) FROM audit_logs WHERE action='RESTORE' AND reason LIKE 'Review import%'").fetch_one(&live).await.unwrap(),1);
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM sessions WHERE revoked_at IS NULL")
                .fetch_one(&live)
                .await
                .unwrap(),
            0
        );
        crate::core::storage::verify_manifest(&live, ctx.root.join("media"), &ctx.db_key)
            .await
            .unwrap();
        db::close(live).await;
        let previous = stage(safety, ctx.recovery, &ctx).await.unwrap();
        let old = db::open(&previous.path().join("clinic.db"), &ctx.db_key)
            .await
            .unwrap();
        assert_eq!(
            sqlx::query_scalar::<_, String>("SELECT username FROM users")
                .fetch_one(&old)
                .await
                .unwrap(),
            "demo"
        );
        db::close(old).await;
    }
    #[tokio::test]
    async fn bad_manifests_damaged_objects_and_wrong_keys_fail_safely() {
        let dir = tempfile::tempdir().unwrap();
        let old_key = hex::encode(rand::random::<[u8; 32]>());
        let src = dir.path().join("prior.db");
        let media = legacy_clinic(&src, &old_key, 9).await;
        let ctx = crate::core::backup::Config {
            root: dir.path().join("live"),
            db_key: hex::encode(rand::random::<[u8; 32]>()),
            recovery: rand::random(),
        };
        fs::create_dir(&ctx.root).unwrap();
        let drive = dir.path().join("drive");
        fs::create_dir(&drive).unwrap();
        let good = drive.join("good.thalas");
        let m = write_archive(&good, &ctx.recovery, &old_key, &src, &media, None);
        let reseal = |name: &str, edit: &dyn Fn(&mut serde_json::Value)| {
            let mut v = serde_json::to_value(&m).unwrap();
            edit(&mut v);
            let mut input = File::open(&good).unwrap();
            read_frame(&mut input, 32 * CHUNK).unwrap();
            let mut rest = vec![];
            input.read_to_end(&mut rest).unwrap();
            let path = drive.join(name);
            let mut out = File::create(&path).unwrap();
            frame(
                &mut out,
                seal(&ctx.recovery, "thalas-v1", &serde_json::to_vec(&v).unwrap()).unwrap(),
            )
            .unwrap();
            out.write_all(&rest).unwrap();
            path
        };
        let review = reseal("review.thalas", &|v| v["edition"] = "review".into());
        let standard = reseal("standard.thalas", &|v| v["edition"] = "standard".into());
        let incomplete = reseal("partial.thalas", &|v| {
            v["edition"] = "review".into();
            v["missing"] = serde_json::json!(["missing"]);
        });
        let source_key = ctx.recovery;
        let destination = crate::core::backup::Config {
            recovery: rand::random(),
            ..ctx.clone()
        };
        for (path, edition, import) in [
            (&standard, "review", true),
            (&standard, "review", false),
            (&review, "standard", false),
            (&review, "review", true),
            (&standard, "standard", true),
            (&good, "standard", true),
            (&incomplete, "standard", true),
        ] {
            assert!(
                stage_source(path.clone(), source_key, &destination, edition, import)
                    .await
                    .is_err()
            );
        }
        assert!(stage_source(
            review.clone(),
            destination.recovery,
            &destination,
            "standard",
            true
        )
        .await
        .is_err());
        let (copy, unknown) = stage_source(review, source_key, &destination, "standard", true)
            .await
            .unwrap();
        assert!(!unknown);
        db::inspect(&copy.path().join("clinic.db"), &destination.db_key)
            .await
            .unwrap();
        drop(copy);
        let other = object_key(&ctx.recovery, &"0".repeat(64));
        let mut bad = vec![
            reseal("version.thalas", &|v| v["version"] = 2.into()),
            reseal("name.thalas", &|v| v["objects"][0] = "../../clinic".into()),
            reseal("extra.thalas", &|v| {
                v["objects"]
                    .as_array_mut()
                    .unwrap()
                    .push(other.clone().into())
            }),
            reseal("missing.thalas", &|v| v["objects"] = serde_json::json!([])),
            reseal("swapped.thalas", &|v| {
                v["objects"][0] = other.clone().into()
            }),
            reseal("parts.thalas", &|v| v["parts"] = (m.parts - 1).into()),
            reseal("hash.thalas", &|v| v["hash"] = "f".repeat(64).into()),
            reseal("key.thalas", &|v| v["db_key"] = "ab".repeat(32).into()),
            reseal("shape.thalas", &|v| v["objects"] = "none".into()),
        ];
        // Header that is not JSON, oversized frame lengths and truncated bodies.
        let raw = fs::read(&good).unwrap();
        for (name, bytes) in [
            ("garbage.thalas", {
                let mut f = vec![];
                frame_bytes(
                    &mut f,
                    seal(&ctx.recovery, "thalas-v1", b"{not json").unwrap(),
                );
                f
            }),
            (
                "length.thalas",
                [&u32::MAX.to_be_bytes()[..], &raw[4..]].concat(),
            ),
            ("truncated.thalas", raw[..raw.len() - 100].to_vec()),
            ("trailing.thalas", [&raw[..], b"x"].concat()),
            ("empty.thalas", vec![]),
        ] {
            let path = drive.join(name);
            fs::write(&path, bytes).unwrap();
            bad.push(path);
        }
        for path in &bad {
            assert!(
                stage(path.clone(), ctx.recovery, &ctx).await.is_err(),
                "{path:?}"
            );
        }
        // Wrong recovery key, then a damaged and a missing object.
        assert!(stage(good.clone(), rand::random(), &ctx).await.is_err());
        let object = drive.join("objects").join(&m.objects[0]);
        let sealed = fs::read(&object).unwrap();
        let mut flipped = sealed.clone();
        let mid = flipped.len() / 2;
        flipped[mid] ^= 0x40;
        fs::write(&object, &flipped).unwrap();
        assert!(stage(good.clone(), ctx.recovery, &ctx).await.is_err());
        fs::write(&object, &sealed[..sealed.len() - 1]).unwrap();
        assert!(stage(good.clone(), ctx.recovery, &ctx).await.is_err());
        // An object sealed for another name cannot stand in for this one.
        fs::write(&object, seal(&ctx.recovery, &other, &media[0].1).unwrap()).unwrap();
        assert!(stage(good.clone(), ctx.recovery, &ctx).await.is_err());
        fs::remove_file(&object).unwrap();
        assert!(stage(good.clone(), ctx.recovery, &ctx).await.is_err());
        fs::write(&object, &sealed).unwrap();
        // Failed attempts leave no staging folders or live files behind.
        assert_eq!(fs::read_dir(&ctx.root).unwrap().count(), 0);
        let staged = stage(good, ctx.recovery, &ctx).await.unwrap();
        assert_eq!(
            db::inspect(&staged.path().join("clinic.db"), &ctx.db_key)
                .await
                .unwrap()
                .len(),
            1
        );
    }
    /// Windows: a junction (a reparse point that is not a symbolic link) or a file link in the
    /// objects folder is never read. Compiled and run only on Windows.
    #[cfg(windows)]
    #[test]
    fn archived_objects_refuse_windows_junctions_and_links() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("target");
        fs::create_dir(&target).unwrap();
        let junction = dir.path().join("junction");
        assert!(std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&junction)
            .arg(&target)
            .status()
            .unwrap()
            .success());
        assert!(reparse_point(&fs::symlink_metadata(&junction).unwrap()));
        assert!(open_object(&junction).is_err());
        let plain = dir.path().join("plain");
        fs::write(&plain, b"synthetic").unwrap();
        assert!(!reparse_point(&fs::symlink_metadata(&plain).unwrap()));
        assert!(open_object(&plain).is_ok());
        // File links need a privilege Windows may not grant; when one can be made it is refused.
        let link = dir.path().join("link");
        if std::os::windows::fs::symlink_file(&plain, &link).is_ok() {
            assert!(open_object(&link).is_err());
        }
    }
    #[cfg(unix)]
    #[test]
    fn archived_objects_open_without_following_links_or_waiting_on_fifos() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("real");
        fs::write(&real, b"sealed bytes").unwrap();
        assert_eq!(encoded_object(&real).unwrap(), b"sealed bytes");
        // A link to a readable file is refused at open, not followed.
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        assert_eq!(
            encoded_object(&link).unwrap_err().to_string(),
            "invalid object"
        );
        // A directory and a FIFO are refused from the open handle; the FIFO does not block.
        assert_eq!(
            encoded_object(dir.path()).unwrap_err().to_string(),
            "invalid object"
        );
        let fifo = dir.path().join("fifo");
        let name = std::ffi::CString::new(fifo.to_str().unwrap()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
        assert_eq!(
            encoded_object(&fifo).unwrap_err().to_string(),
            "invalid object"
        );
        // A missing object still reports not found.
        let missing = encoded_object(&dir.path().join("missing")).unwrap_err();
        assert_eq!(
            missing.downcast_ref::<std::io::Error>().map(|e| e.kind()),
            Some(std::io::ErrorKind::NotFound)
        );
    }
    fn frame_bytes(out: &mut Vec<u8>, bytes: Vec<u8>) {
        out.extend_from_slice(&(bytes.len() as u32).to_be_bytes());
        out.extend_from_slice(&bytes);
    }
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
            edition: None,
            missing: vec![],
        };
        let today = NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();
        let header = seal(&key, "thalas-v1", &serde_json::to_vec(&m).unwrap()).unwrap();
        for i in 0..400 {
            let d = today - chrono::Duration::days(i);
            let path = root.join(format!("daily-{}T010101-demo.thalas", d.format("%Y%m%d")));
            frame(&mut File::create(path).unwrap(), header.clone()).unwrap()
        }
        let broken = root.join("daily-20260101T010101-broken.thalas");
        fs::write(&broken, b"damaged").unwrap();
        for path in expired_daily(root, &key).unwrap() {
            fs::remove_file(path).unwrap();
        }
        assert!(broken.exists());
        fs::remove_file(broken).unwrap();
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
