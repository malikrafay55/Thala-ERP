use super::super::backup::archive::{dependencies, Fallible};
use rusty_s3::{
    actions::{DeleteObject, GetObject, ListObjectsV2, PutObject, S3Action},
    Bucket, Credentials, UrlStyle,
};
use serde::{Deserialize, Serialize};
use std::{path::Path, time::Duration};
/// What one cloud attachment cleanup did.
#[derive(Debug, Default, PartialEq)]
pub struct Pruned {
    /// Attachment object names removed from the cloud.
    pub removed: Vec<String>,
    /// Backups in the cloud with no readable local copy. While any exist nothing is removed,
    /// because the attachments they need are unknown.
    pub unknown: usize,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Remote {
    pub account: String,
    pub bucket: String,
    pub access: String,
    pub secret: String,
}
use reqwest::{
    header::{ETAG, IF_NONE_MATCH},
    StatusCode,
};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, sync::Mutex};

// Process-local hints only. Never infer content integrity from an opaque ETag.
#[derive(Default)]
pub struct Verified(Mutex<HashMap<[u8; 32], String>>);
impl Verified {
    fn remember(&self, key: [u8; 32], tag: &str) {
        if tag.len() > 256
            || tag.len() < 3
            || !tag.starts_with('"')
            || !tag.ends_with('"')
            || !tag[1..tag.len() - 1]
                .bytes()
                .all(|b| b.is_ascii_graphic() && b != b'"')
        {
            return;
        }
        let mut map = self.0.lock().unwrap();
        if map.len() >= 8192 {
            map.clear();
        }
        map.insert(key, tag.to_owned());
    }
    fn lookup(&self, key: &[u8; 32]) -> Option<String> {
        self.0.lock().unwrap().get(key).cloned()
    }
}
fn cache_key(account: &str, bucket: &str, object: &str, data: &[u8]) -> [u8; 32] {
    Sha256::new()
        .chain_update(format!("{account}/{bucket}/{object}\0"))
        .chain_update(data)
        .finalize()
        .into()
}
async fn matches_remote(
    mut response: reqwest::Response,
    data: &[u8],
    cache: &Verified,
    key: [u8; 32],
) -> Fallible<bool> {
    if response.status() == StatusCode::NOT_FOUND {
        return Ok(false);
    }
    if response.status() != StatusCode::OK {
        return Err("remote read".into());
    }
    let tag = response.headers().get(ETAG).cloned();
    let mut remaining = data;
    while let Some(chunk) = response.chunk().await.map_err(|_| "remote read")? {
        let Some(rest) = remaining.strip_prefix(chunk.as_ref()) else {
            return Ok(false);
        };
        remaining = rest;
    }
    if !remaining.is_empty() {
        return Ok(false);
    }
    if let Some(tag) = tag.and_then(|v| v.to_str().ok().map(str::to_owned)) {
        cache.remember(key, &tag)
    }
    Ok(true)
}
type Sending<'a> =
    std::pin::Pin<Box<dyn std::future::Future<Output = Fallible<reqwest::Response>> + Send + 'a>>;
/// Sends one signed request. The desktop uses [`HttpTransport`]; tests use a
/// local fake, so no provider is contacted.
pub trait Transport: Send + Sync {
    fn send(&self, request: reqwest::Request) -> Sending<'_>;
}
pub struct HttpTransport(std::sync::OnceLock<Option<reqwest::Client>>);
impl Transport for HttpTransport {
    fn send(&self, request: reqwest::Request) -> Sending<'_> {
        Box::pin(async move {
            let client = self
                .0
                .get_or_init(|| {
                    reqwest::Client::builder()
                        .timeout(Duration::from_secs(180))
                        .redirect(reqwest::redirect::Policy::none())
                        .build()
                        .ok()
                })
                .as_ref()
                .ok_or("client")?;
            // Request errors carry the signed URL. Report only the kind of failure.
            client.execute(request).await.map_err(|e| {
                if e.is_timeout() {
                    "remote timeout"
                } else {
                    "remote request"
                }
                .into()
            })
        })
    }
}
/// The transport used by the background transfer task.
pub struct Link(pub std::sync::Arc<dyn Transport>);
impl Default for Link {
    fn default() -> Self {
        Self(std::sync::Arc::new(HttpTransport(Default::default())))
    }
}
fn request(method: reqwest::Method, url: reqwest::Url) -> reqwest::Request {
    reqwest::Request::new(method, url)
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
    fn bucket(&self) -> Fallible<Bucket> {
        Ok(Bucket::new(
            format!("https://{}.r2.cloudflarestorage.com", self.account)
                .parse()
                .map_err(|_| "configuration")?,
            UrlStyle::Path,
            self.bucket.clone(),
            "auto",
        )
        .map_err(|_| "configuration")?)
    }
    /// Removes the archive `name` from the bucket. An archive that is already gone counts as
    /// removed. The attachment objects it shared with other archives stay.
    pub async fn delete(&self, name: &str, transport: &dyn Transport) -> Fallible<()> {
        if !self.valid() || !crate::core::backup::valid_archive_name(name) {
            return Err("configuration".into());
        }
        let bucket = self.bucket()?;
        let cred = Credentials::new(&self.access, &self.secret);
        let object = format!("thalas/{name}");
        let url = DeleteObject::new(&bucket, Some(&cred), &object).sign(Duration::from_secs(300));
        let status = transport
            .send(request(reqwest::Method::DELETE, url))
            .await?
            .status();
        if status.is_success() || status == StatusCode::NOT_FOUND {
            Ok(())
        } else {
            Err("remote delete".into())
        }
    }
    /// Every key under `thalas/` with its last change, following the listing pages.
    async fn list(&self, transport: &dyn Transport) -> Fallible<Vec<(String, String)>> {
        let bucket = self.bucket()?;
        let cred = Credentials::new(&self.access, &self.secret);
        let mut out = vec![];
        let mut token: Option<String> = None;
        // 1,000 keys a page; a bucket of 2,000 pages is far beyond one clinic's backups.
        for _ in 0..2000 {
            let mut list = ListObjectsV2::new(&bucket, Some(&cred));
            list.with_prefix("thalas/");
            if let Some(t) = &token {
                list.with_continuation_token(t.clone());
            }
            let response = transport
                .send(request(
                    reqwest::Method::GET,
                    list.sign(Duration::from_secs(300)),
                ))
                .await?;
            if response.status() != StatusCode::OK {
                return Err("remote list".into());
            }
            let body = response.bytes().await.map_err(|_| "remote list")?;
            let page = ListObjectsV2::parse_response(
                std::str::from_utf8(&body).map_err(|_| "remote list")?,
            )
            .map_err(|_| "remote list")?;
            for object in page.contents {
                out.push((object.key, object.last_modified.ok_or("remote list")?));
            }
            match page.next_continuation_token {
                Some(t) if !t.is_empty() => token = Some(t),
                _ => return Ok(out),
            }
        }
        Err("remote list".into())
    }
    /// Removes attachment objects under `thalas/objects/` that no archive in the bucket names,
    /// like retention does in the backup and sync folders. Each archive in the bucket is read from
    /// its local copy in `folder`; when one has no readable local copy its references are unknown,
    /// so nothing is removed and [`Pruned::unknown`] counts those archives. Objects changed within
    /// [`OBJECT_GRACE`] are kept, so an upload in progress is never taken.
    ///
    /// [`OBJECT_GRACE`]: crate::core::backup::archive::OBJECT_GRACE
    pub async fn prune_objects(
        &self,
        folder: &Path,
        key: &[u8],
        transport: &dyn Transport,
        now: chrono::DateTime<chrono::Utc>,
    ) -> Fallible<Pruned> {
        use crate::core::backup::archive::OBJECT_GRACE;
        if !self.valid() {
            return Err("configuration".into());
        }
        let listed = self.list(transport).await?;
        let mut keep = std::collections::HashSet::new();
        let mut candidates = vec![];
        let mut unknown = 0;
        for (object, modified) in listed {
            let Some(rest) = object.strip_prefix("thalas/") else {
                continue;
            };
            if let Some(name) = rest.strip_prefix("objects/") {
                if name.len() == 64 && name.bytes().all(|b| b.is_ascii_hexdigit()) {
                    candidates.push((name.to_owned(), modified));
                }
            } else if rest.ends_with(".thalas") {
                let deps = crate::core::backup::valid_archive_name(rest)
                    .then(|| dependencies(&folder.join(rest), key).ok())
                    .flatten();
                let Some(deps) = deps else {
                    unknown += 1;
                    continue;
                };
                keep.extend(
                    deps.iter()
                        .filter_map(|p| p.file_name()?.to_str().map(str::to_owned)),
                );
            }
        }
        if unknown > 0 {
            return Ok(Pruned {
                removed: vec![],
                unknown,
            });
        }
        let grace = chrono::Duration::from_std(OBJECT_GRACE).map_err(|_| "grace")?;
        let bucket = self.bucket()?;
        let cred = Credentials::new(&self.access, &self.secret);
        let mut removed = vec![];
        for (name, modified) in candidates {
            let old = chrono::DateTime::parse_from_rfc3339(&modified)
                .is_ok_and(|m| now - m.to_utc() >= grace);
            if keep.contains(&name) || !old {
                continue;
            }
            let object = format!("thalas/objects/{name}");
            let url =
                DeleteObject::new(&bucket, Some(&cred), &object).sign(Duration::from_secs(300));
            let status = transport
                .send(request(reqwest::Method::DELETE, url))
                .await?
                .status();
            if status.is_success() || status == StatusCode::NOT_FOUND {
                removed.push(name);
            } else {
                return Err("remote delete".into());
            }
        }
        Ok(Pruned {
            removed,
            unknown: 0,
        })
    }
    /// Copies the archive and its objects, then reads each copy back. Errors
    /// name the failing step only, never a URL, key or credential.
    pub async fn upload(
        &self,
        path: &Path,
        key: &[u8],
        cache: &Verified,
        transport: &dyn Transport,
    ) -> Fallible<()> {
        if !self.valid() {
            return Err("configuration".into());
        }
        let bucket = self.bucket()?;
        let cred = Credentials::new(&self.access, &self.secret);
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
            let fingerprint = cache_key(&self.account, &self.bucket, &object, &data);
            let mut probe = request(reqwest::Method::GET, get.sign(ttl));
            let known = if p != path {
                cache.lookup(&fingerprint)
            } else {
                None
            };
            if let Some(tag) = &known {
                probe
                    .headers_mut()
                    .insert(IF_NONE_MATCH, tag.parse().map_err(|_| "remote read")?);
            }
            let mut existing = transport.send(probe).await?;
            if existing.status() == StatusCode::NOT_MODIFIED {
                if let Some(tag) = &known {
                    // Trust the 304 only when it names the tag that was verified
                    // in full. Otherwise compare the whole object again.
                    if existing
                        .headers()
                        .get(ETAG)
                        .is_some_and(|v| v.as_bytes() == tag.as_bytes())
                    {
                        continue;
                    }
                    existing = transport
                        .send(request(reqwest::Method::GET, get.sign(ttl)))
                        .await?;
                }
            }
            if matches_remote(existing, &data, cache, fingerprint).await? {
                continue;
            }
            let mut put = request(
                reqwest::Method::PUT,
                PutObject::new(&bucket, Some(&cred), &object).sign(ttl),
            );
            *put.body_mut() = Some(data.clone().into());
            if !transport.send(put).await?.status().is_success() {
                return Err("remote write".into());
            }
            let check = request(reqwest::Method::GET, get.sign(ttl));
            if !matches_remote(transport.send(check).await?, &data, cache, fingerprint).await? {
                return Err("remote verification".into());
            }
        }
        Ok(())
    }
}
/// Removes the archive `name` from the sync folder. Missing counts as removed; a link or a
/// folder under that name is refused.
pub fn unsync(name: &str, dir: &Path) -> Fallible<()> {
    if !crate::core::backup::valid_archive_name(name) {
        return Err("name".into());
    }
    let path = dir.join(name);
    match std::fs::symlink_metadata(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.into()),
        Ok(m) if m.is_file() => Ok(std::fs::remove_file(path)?),
        Ok(_) => Err("not a file".into()),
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

#[test]
fn only_strong_verified_tags_for_identical_targets_and_bytes() {
    let cache = Verified::default();
    let key = cache_key("a", "b", "o", b"data");
    for tag in ["*", "W/\"weak\"", "bad", "\"x\",\"y\""] {
        cache.remember(key, tag);
        assert!(cache.lookup(&key).is_none());
    }
    cache.remember(key, "\"abc\"");
    assert_eq!(cache.lookup(&key).as_deref(), Some("\"abc\""));
    for other in [
        cache_key("a", "b", "o", b"changed"),
        cache_key("a", "c", "o", b"data"),
        cache_key("d", "b", "o", b"data"),
        cache_key("a", "b", "p", b"data"),
    ] {
        assert!(cache.lookup(&other).is_none());
    }
}

#[tokio::test]
async fn remote_comparison_requires_a_complete_match_before_caching() {
    let cache = Verified::default();
    let key = [0; 32];
    let response = |status: u16, body: &'static str| {
        reqwest::Response::from(
            axum::http::Response::builder()
                .status(status)
                .header(ETAG, "\"verified\"")
                .body(body)
                .unwrap(),
        )
    };
    for status in [304, 403, 500] {
        assert!(
            matches_remote(response(status, "data"), b"data", &cache, key)
                .await
                .is_err()
        );
    }
    for (status, body) in [
        (404, "data"),
        (200, "dat"),
        (200, "data extra"),
        (200, "date"),
    ] {
        assert!(
            !matches_remote(response(status, body), b"data", &cache, key)
                .await
                .unwrap()
        );
    }
    assert!(cache.lookup(&key).is_none());
    assert!(matches_remote(response(200, "data"), b"data", &cache, key)
        .await
        .unwrap());
    assert_eq!(cache.lookup(&key).as_deref(), Some("\"verified\""));
}

/// A local stand-in for the object store. Requests never leave the process.
#[cfg(test)]
pub(crate) mod fake {
    use super::*;
    use std::sync::Arc;
    type Reply = axum::http::Response<Vec<u8>>;
    pub type Rule = Box<dyn Fn(&reqwest::Request, &Store) -> Option<Reply> + Send + Sync>;
    /// Method, object path, If-None-Match, full URL.
    pub type Entry = (String, String, Option<String>, String);
    #[derive(Default)]
    pub struct Store {
        pub objects: Mutex<HashMap<String, (Vec<u8>, String)>>,
        pub log: Mutex<Vec<Entry>>,
        /// Last change by object path for the listing; objects not named here list as old.
        pub modified: Mutex<HashMap<String, String>>,
    }
    pub struct Fake {
        pub store: Arc<Store>,
        pub rule: Mutex<Option<Rule>>,
    }
    impl Fake {
        pub fn new() -> Arc<Self> {
            Arc::new(Self {
                store: Default::default(),
                rule: Mutex::new(None),
            })
        }
        pub fn rule(&self, rule: Rule) {
            *self.rule.lock().unwrap() = Some(rule);
        }
        pub fn clear(&self) {
            *self.rule.lock().unwrap() = None;
            self.store.log.lock().unwrap().clear();
        }
        pub fn count(&self, method: &str) -> usize {
            let log = self.store.log.lock().unwrap();
            log.iter().filter(|x| x.0 == method).count()
        }
    }
    pub fn reply(status: u16, tag: Option<&str>, body: &[u8]) -> Reply {
        let mut r = axum::http::Response::builder().status(status);
        if let Some(tag) = tag {
            r = r.header(ETAG, tag);
        }
        r.body(body.to_vec()).unwrap()
    }
    pub fn path(r: &reqwest::Request) -> String {
        r.url().path().to_owned()
    }
    impl Transport for Fake {
        fn send(&self, r: reqwest::Request) -> Sending<'_> {
            let key = path(&r);
            let tag = r
                .headers()
                .get(IF_NONE_MATCH)
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned);
            self.store.log.lock().unwrap().push((
                r.method().to_string(),
                key.clone(),
                tag.clone(),
                r.url().to_string(),
            ));
            let custom = self
                .rule
                .lock()
                .unwrap()
                .as_ref()
                .and_then(|rule| rule(&r, &self.store));
            let out = custom.unwrap_or_else(|| {
                let mut objects = self.store.objects.lock().unwrap();
                if r.method() == reqwest::Method::GET
                    && r.url().query_pairs().any(|(k, v)| k == "list-type" && v == "2")
                {
                    let prefix: String = r
                        .url()
                        .query_pairs()
                        .find(|(k, _)| k == "prefix")
                        .map(|(_, v)| v.into_owned())
                        .unwrap_or_default();
                    let base = key.trim_end_matches('/').to_owned() + "/";
                    let modified = self.store.modified.lock().unwrap();
                    let mut names: Vec<_> = objects
                        .iter()
                        .filter_map(|(k, (body, tag))| {
                            let name = k.strip_prefix(&base)?;
                            name.starts_with(&prefix).then_some((k, name, body.len(), tag))
                        })
                        .collect();
                    names.sort();
                    let mut xml = String::from(r#"<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">"#);
                    for (k, name, size, tag) in names {
                        let when = modified
                            .get(k)
                            .cloned()
                            .unwrap_or_else(|| "2020-01-01T00:00:00.000Z".into());
                        xml += &format!("<Contents><Key>{name}</Key><LastModified>{when}</LastModified><ETag>{tag}</ETag><Size>{size}</Size></Contents>");
                    }
                    xml += "</ListBucketResult>";
                    return reply(200, None, xml.as_bytes());
                }
                if r.method() == reqwest::Method::DELETE {
                    return match objects.remove(&key) {
                        Some(_) => reply(204, None, b""),
                        None => reply(404, None, b"<Error/>"),
                    };
                }
                if r.method() == reqwest::Method::PUT {
                    let body = r
                        .body()
                        .and_then(|b| b.as_bytes())
                        .unwrap_or_default()
                        .to_vec();
                    let etag = format!("\"{}\"", hex::encode(&Sha256::digest(&body)[..8]));
                    objects.insert(key, (body, etag));
                    return reply(200, None, b"");
                }
                match objects.get(&key) {
                    Some((_, etag)) if tag.as_deref() == Some(etag) => reply(304, Some(etag), b""),
                    Some((body, etag)) => reply(200, Some(etag), body),
                    None => reply(404, None, b"<Error/>"),
                }
            });
            Box::pin(async move {
                if out.status() == 599 {
                    // Stands for a connection that never produced a response.
                    return Err("remote request".into());
                }
                Ok(reqwest::Response::from(out))
            })
        }
    }
}

#[cfg(test)]
mod transfer_tests {
    use super::{fake::*, *};
    use std::sync::Arc;
    const SECRET: &str = "synthetic-secret-value";
    const ACCESS: &str = "synthetic-access-id";
    fn remote(bucket: &str) -> Remote {
        Remote {
            account: "0123456789abcdef0123456789abcdef".into(),
            bucket: bucket.into(),
            access: ACCESS.into(),
            secret: SECRET.into(),
        }
    }
    struct Case {
        _dir: tempfile::TempDir,
        archive: std::path::PathBuf,
        key: [u8; 32],
    }
    fn case() -> Case {
        let dir = tempfile::tempdir().unwrap();
        let key = rand::random();
        let archive = dir.path().join("daily-20261221T000000-demo.thalas");
        crate::core::backup::archive::transfer_fixture(
            &archive,
            &key,
            &[b"%PDF-one", b"%PDF-two", b"%PDF-one"],
        );
        Case {
            _dir: dir,
            archive,
            key,
        }
    }
    fn clean(error: &str) {
        for secret in [
            SECRET,
            ACCESS,
            "0123456789abcdef",
            "Signature",
            "X-Amz",
            "https",
            "thalas/",
        ] {
            assert!(!error.contains(secret), "{error}");
        }
    }
    async fn run(r: &Remote, c: &Case, cache: &Verified, fake: &Arc<Fake>) -> Result<(), String> {
        r.upload(&c.archive, &c.key, cache, &**fake)
            .await
            .map_err(|e| e.to_string())
    }
    fn objects(fake: &Fake) -> usize {
        fake.store.objects.lock().unwrap().len()
    }
    #[tokio::test]
    async fn unused_cloud_objects_are_pruned_only_when_every_archive_is_known() {
        let c = case();
        let (fake, r) = (Fake::new(), remote("bucket-p"));
        run(&r, &c, &Verified::default(), &fake).await.unwrap();
        let folder = c.archive.parent().unwrap().to_owned();
        let put = |name: &str, modified: Option<String>| {
            let path = format!("/bucket-p/thalas/{name}");
            fake.store
                .objects
                .lock()
                .unwrap()
                .insert(path.clone(), (b"x".to_vec(), "\"t\"".into()));
            if let Some(m) = modified {
                fake.store.modified.lock().unwrap().insert(path, m);
            }
        };
        let stale = format!("objects/{}", "a".repeat(64));
        let fresh = format!("objects/{}", "b".repeat(64));
        put(&stale, None);
        put(&fresh, Some(chrono::Utc::now().to_rfc3339()));
        put("objects/not-an-object", None);
        let now = chrono::Utc::now();
        // Only the old object that no archive names goes; the fresh one may belong to an upload.
        let pruned = r.prune_objects(&folder, &c.key, &*fake, now).await.unwrap();
        assert_eq!(
            pruned,
            Pruned {
                removed: vec!["a".repeat(64)],
                unknown: 0
            }
        );
        let left = |fake: &Fake| {
            let mut v: Vec<String> = fake.store.objects.lock().unwrap().keys().cloned().collect();
            v.sort();
            v
        };
        assert_eq!(left(&fake).len(), 5, "{:?}", left(&fake));
        assert!(left(&fake).iter().any(|k| k.ends_with(&fresh)));
        // An archive in the cloud with no readable local copy: its references are unknown.
        put(&stale, None);
        put("daily-20261222T000000-other.thalas", None);
        assert_eq!(
            r.prune_objects(&folder, &c.key, &*fake, now).await.unwrap(),
            Pruned {
                removed: vec![],
                unknown: 1
            }
        );
        assert!(left(&fake).iter().any(|k| k.ends_with(&stale)));
        // A listing the cloud refuses removes nothing.
        fake.rule(Box::new(|req, _| {
            (req.method() == reqwest::Method::GET).then(|| reply(403, None, b"denied"))
        }));
        assert!(r.prune_objects(&folder, &c.key, &*fake, now).await.is_err());
        assert_eq!(fake.count("DELETE"), 1);
    }
    #[tokio::test]
    async fn fresh_copy_then_strong_tag_reuse_then_changed_target() {
        let c = case();
        let (fake, cache, r) = (Fake::new(), Verified::default(), remote("bucket-a"));
        run(&r, &c, &cache, &fake).await.unwrap();
        // Two distinct objects plus the archive, each written once and read back.
        assert_eq!(
            (objects(&fake), fake.count("PUT"), fake.count("GET")),
            (3, 3, 6)
        );
        assert!(fake.store.log.lock().unwrap().iter().all(|x| {
            x.3.starts_with(
            "https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com/bucket-a/thalas/"
        )
        }));
        fake.clear();
        run(&r, &c, &cache, &fake).await.unwrap();
        let log = fake.store.log.lock().unwrap().clone();
        assert_eq!(fake.count("PUT"), 0);
        // Objects revalidate with their verified tag; the archive is compared in full.
        assert_eq!(log.iter().filter(|x| x.2.is_some()).count(), 2);
        assert!(log
            .iter()
            .any(|x| x.1.ends_with(".thalas") && x.2.is_none()));
        // Another bucket on the same account starts without any tag.
        fake.clear();
        let other = remote("bucket-b");
        run(&other, &c, &cache, &fake).await.unwrap();
        assert!(fake.store.log.lock().unwrap().iter().all(|x| x.2.is_none()));
        assert_eq!(fake.count("PUT"), 3);
    }
    #[tokio::test]
    async fn stale_tags_and_unrequested_304_never_count_as_a_match() {
        let c = case();
        let (fake, cache, r) = (Fake::new(), Verified::default(), remote("bucket-a"));
        run(&r, &c, &cache, &fake).await.unwrap();
        // Someone replaced one object; its tag changed, so the old tag no longer matches.
        {
            let mut objects = fake.store.objects.lock().unwrap();
            let entry = objects.values_mut().find(|v| v.0.len() < 200).unwrap();
            *entry = (b"replaced".to_vec(), "\"other\"".into());
        }
        fake.clear();
        run(&r, &c, &cache, &fake).await.unwrap();
        assert_eq!(fake.count("PUT"), 1);
        // A server that answers 304 to a request without a tag is not trusted.
        let fresh = Verified::default();
        fake.clear();
        fake.rule(Box::new(|req, _| {
            (req.method() == reqwest::Method::GET).then(|| reply(304, Some("\"x\""), b""))
        }));
        let err = run(&r, &c, &fresh, &fake).await.unwrap_err();
        clean(&err);
        assert_eq!(fake.count("PUT"), 0);
        // A 304 for a known tag on the archive file is not trusted either.
        fake.clear();
        fake.rule(Box::new(|req, _| {
            (req.method() == reqwest::Method::GET && path(req).ends_with(".thalas"))
                .then(|| reply(304, Some("\"x\""), b""))
        }));
        assert!(run(&r, &c, &cache, &fake).await.is_err());
    }
    #[tokio::test]
    async fn a_304_naming_another_or_no_tag_is_checked_in_full() {
        let c = case();
        let (fake, cache, r) = (Fake::new(), Verified::default(), remote("bucket-a"));
        run(&r, &c, &cache, &fake).await.unwrap();
        for answer in [Some("\"different\""), None] {
            fake.clear();
            fake.rule(Box::new(move |req, _| {
                req.headers()
                    .contains_key(IF_NONE_MATCH)
                    .then(|| reply(304, answer, b""))
            }));
            run(&r, &c, &cache, &fake).await.unwrap();
            let log = fake.store.log.lock().unwrap().clone();
            // Each revalidated object was fetched again without a tag and compared.
            let tagged: Vec<_> = log.iter().filter(|x| x.2.is_some()).collect();
            assert_eq!(tagged.len(), 2, "{answer:?}");
            for probe in tagged {
                assert!(log
                    .iter()
                    .any(|x| x.0 == "GET" && x.1 == probe.1 && x.2.is_none()));
            }
            assert_eq!(fake.count("PUT"), 0);
        }
        // A 304 naming another tag over a changed object leads to a rewrite.
        fake.clear();
        {
            let mut objects = fake.store.objects.lock().unwrap();
            let entry = objects.values_mut().find(|v| v.0.len() < 200).unwrap();
            entry.0 = b"replaced".to_vec();
        }
        fake.rule(Box::new(|req, _| {
            req.headers()
                .contains_key(IF_NONE_MATCH)
                .then(|| reply(304, Some("\"different\""), b""))
        }));
        run(&r, &c, &cache, &fake).await.unwrap();
        assert_eq!(fake.count("PUT"), 1);
    }
    #[tokio::test]
    async fn weak_or_malformed_tags_are_not_remembered() {
        let c = case();
        for tag in ["W/\"weak\"", "unquoted", "\"a\"b\"", "\"\""] {
            let (fake, cache, r) = (Fake::new(), Verified::default(), remote("bucket-a"));
            let label = tag.to_owned();
            fake.rule(Box::new(move |req, store| {
                if req.method() != reqwest::Method::GET {
                    return None;
                }
                let objects = store.objects.lock().unwrap();
                objects
                    .get(&path(req))
                    .map(|(body, _)| reply(200, Some(&label), body))
            }));
            run(&r, &c, &cache, &fake).await.unwrap();
            fake.store.log.lock().unwrap().clear();
            run(&r, &c, &cache, &fake).await.unwrap();
            let log = fake.store.log.lock().unwrap();
            assert!(log.iter().all(|x| x.2.is_none()), "{tag}");
            assert_eq!(log.iter().filter(|x| x.0 == "PUT").count(), 0);
        }
    }
    #[tokio::test]
    async fn denied_missing_failing_and_mismatched_remotes() {
        let c = case();
        type Make = fn() -> Rule;
        let cases: [(&str, Make, usize, bool); 8] = [
            // Permission errors are failures, never treated as a missing object.
            (
                "403 on read",
                || {
                    Box::new(|req, _| {
                        (req.method() == reqwest::Method::GET)
                            .then(|| reply(403, None, b"<Error>AccessDenied</Error>"))
                    })
                },
                0,
                false,
            ),
            (
                "500 on read",
                || {
                    Box::new(|req, _| {
                        (req.method() == reqwest::Method::GET).then(|| reply(500, None, b""))
                    })
                },
                0,
                false,
            ),
            (
                "no response",
                || Box::new(|_, _| Some(reply(599, None, b""))),
                0,
                false,
            ),
            (
                "403 on write",
                || {
                    Box::new(|req, _| {
                        (req.method() == reqwest::Method::PUT).then(|| reply(403, None, b""))
                    })
                },
                1,
                false,
            ),
            (
                "500 on write",
                || {
                    Box::new(|req, _| {
                        (req.method() == reqwest::Method::PUT).then(|| reply(500, None, b""))
                    })
                },
                1,
                false,
            ),
            // The store accepts the write but keeps a truncated copy.
            (
                "truncated read back",
                || {
                    Box::new(|req, store| {
                        if req.method() != reqwest::Method::PUT {
                            return None;
                        }
                        let body = req.body().and_then(|b| b.as_bytes()).unwrap_or_default();
                        store
                            .objects
                            .lock()
                            .unwrap()
                            .insert(path(req), (body[..body.len() - 1].to_vec(), "\"t\"".into()));
                        Some(reply(200, None, b""))
                    })
                },
                1,
                false,
            ),
            // A short body on the first read means the copy is missing and is written again.
            (
                "short body",
                || {
                    Box::new(|req, store| {
                        if req.method() != reqwest::Method::GET
                            || !store.objects.lock().unwrap().is_empty()
                        {
                            return None;
                        }
                        Some(reply(200, Some("\"s\""), b"%PDF"))
                    })
                },
                3,
                true,
            ),
            ("404 for every object", || Box::new(|_, _| None), 3, true),
        ];
        for (name, make, puts, ok) in cases {
            let (fake, cache, r) = (Fake::new(), Verified::default(), remote("bucket-a"));
            fake.rule(make());
            let result = run(&r, &c, &cache, &fake).await;
            assert_eq!(result.is_ok(), ok, "{name}: {result:?}");
            assert_eq!(fake.count("PUT"), puts, "{name}");
            if let Err(e) = result {
                clean(&e);
            }
        }
        // Invalid settings fail before any request.
        let fake = Fake::new();
        let mut bad = remote("Bad Bucket");
        bad.secret.clear();
        let err = run(&bad, &c, &Verified::default(), &fake)
            .await
            .unwrap_err();
        assert_eq!(err, "configuration");
        assert!(fake.store.log.lock().unwrap().is_empty());
    }
}
