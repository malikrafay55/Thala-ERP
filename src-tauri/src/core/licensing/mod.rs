use super::{error::*, rbac};
use base64::{engine::general_purpose::STANDARD, Engine};
use ring::{hmac, signature};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Instant,
};
const DAY: i64 = 86400;
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Signed {
    payload: String,
    signature: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Grant {
    pub license_id: String,
    pub machine_id: String,
    pub organization: String,
    pub logo: String,
    pub modules: Vec<String>,
    pub renewal_on: Option<String>,
    pub issued_at: i64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reply {
    license_id: String,
    machine_id: String,
    status: String,
    at: i64,
    nonce: String,
}
#[derive(Serialize, ts_rs::TS, Clone)]
pub struct License {
    pub mode: String,
    pub renewal_on: Option<String>,
    pub grace_remaining_days: i32,
    pub modules: Vec<String>,
    pub organization: String,
    pub logo_url: Option<String>,
    pub activated: bool,
}
#[derive(Serialize, Deserialize, Clone, Default)]
struct Disk {
    grant: Option<Signed>,
    high: i64,
    verified: i64,
    status: String,
    /// The licence machine id that last matched with a complete hardware read, for starts where
    /// the read fails. Absent in files written before 0.1.8.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    known: Option<Known>,
}
/// A machine id that matched this computer, bound to its Windows machine GUID and to the
/// 0.1.8 id (GUID and board serial) it had then.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
struct Known {
    machine_id: String,
    anchor: String,
    current: String,
}
/// Hardware serial numbers as Windows reports them. Each value is kept exactly as printed.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Hardware {
    pub baseboard: Vec<String>,
    pub disk0: Vec<String>,
}
/// PowerShell query for [`Hardware`]. It prints OK and one labelled base64 line per value, or
/// ERR when either query fails or times out, so a partial answer is never mistaken for a
/// complete one.
pub const HARDWARE_QUERY: &str = "$ErrorActionPreference='Stop';try{$b=@((Get-CimInstance Win32_BaseBoard -OperationTimeoutSec 15).SerialNumber);$d=@((Get-CimInstance Win32_DiskDrive -Filter 'Index=0' -OperationTimeoutSec 15).SerialNumber);'OK';foreach($x in $b){if($null -ne $x){'B'+[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$x))}};foreach($x in $d){if($null -ne $x){'D'+[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$x))}}}catch{'ERR'}";
impl Hardware {
    /// Reads the output of [`HARDWARE_QUERY`]. None unless the query reported a complete read.
    pub fn parse(stdout: &[u8]) -> Option<Self> {
        let text = std::str::from_utf8(stdout).ok()?;
        let mut lines = text
            .lines()
            .map(|l| l.trim_end_matches('\r'))
            .filter(|l| !l.is_empty());
        if lines.next()? != "OK" {
            return None;
        }
        let mut h = Self::default();
        for line in lines {
            let (list, value) = match line.split_at_checked(1)? {
                ("B", v) => (&mut h.baseboard, v),
                ("D", v) => (&mut h.disk0, v),
                _ => return None,
            };
            list.push(String::from_utf8(STANDARD.decode(value).ok()?).ok()?);
        }
        Some(h)
    }
    /// The bytes the 0.1.7 query printed for the same values: each value and a line break.
    fn legacy_output(&self) -> Vec<u8> {
        self.baseboard
            .iter()
            .chain(&self.disk0)
            .flat_map(|v| format!("{v}\r\n").into_bytes())
            .collect()
    }
}
/// What this computer answers to as a licence machine id.
#[derive(Clone, Debug)]
pub struct Identity {
    /// Request code for a new licence.
    pub primary: String,
    /// Machine ids a licence may carry and still match this computer.
    pub accepted: Vec<String>,
    /// The hardware read completed.
    pub complete: bool,
    /// Hash of the machine GUID alone; binds a last known good id to this computer.
    pub anchor: String,
}
fn id_hash(parts: &[&[u8]]) -> String {
    let mut h = Sha256::new();
    for p in parts {
        h.update(p);
    }
    hex::encode(h.finalize())
}
impl Identity {
    /// A computer known by one id only (tests and the evaluation copy).
    pub fn fixed(id: &str) -> Self {
        Self {
            primary: id.into(),
            accepted: vec![id.into()],
            complete: true,
            anchor: id.into(),
        }
    }
    /// The ids for machine GUID `guid` and a hardware read (None when it failed).
    ///
    /// - The 0.1.8 id hashes the GUID with the board serial only. The disk serial is left out:
    ///   which drive Windows numbers 0 can change when a USB drive is plugged in at startup.
    /// - The 0.1.7 id (GUID, board and disk 0 serials as that version printed them) is still
    ///   accepted, so licences issued before 0.1.8 keep working.
    /// - The 0.1.7 id of a computer whose hardware read failed (GUID alone) is accepted too,
    ///   because a licence may have been issued for it.
    ///
    /// A failed read never produces an id from partial or empty hardware values.
    pub fn from_parts(guid: &str, hardware: Option<&Hardware>) -> Self {
        let guid_only = id_hash(&[b"thalas-v1", guid.as_bytes()]);
        let anchor = id_hash(&[b"thalas-anchor", guid.as_bytes()]);
        match hardware {
            Some(h) => {
                let board = h.baseboard.join("\n");
                let current = id_hash(&[
                    b"thalas-v2",
                    guid.as_bytes(),
                    b"\n",
                    board.trim().as_bytes(),
                ]);
                let legacy = id_hash(&[b"thalas-v1", guid.as_bytes(), &h.legacy_output()]);
                Self {
                    primary: current.clone(),
                    accepted: vec![current, legacy, guid_only],
                    complete: true,
                    anchor,
                }
            }
            None => Self {
                primary: guid_only.clone(),
                accepted: vec![guid_only],
                complete: false,
                anchor,
            },
        }
    }
    /// Whether a licence for `machine_id` belongs to this computer. The id that last matched
    /// with a complete read is also accepted on the same GUID when the hardware read failed, or
    /// when only the disk numbered 0 changed (same GUID and board serial).
    fn matches(&self, known: Option<&Known>, machine_id: &str) -> bool {
        self.accepted.iter().any(|x| x == machine_id)
            || known.is_some_and(|k| {
                k.machine_id == machine_id
                    && k.anchor == self.anchor
                    && (!self.complete || k.current == self.primary)
            })
    }
    /// The record to keep after `machine_id` matched with a complete read.
    fn remember(&self, machine_id: &str) -> Option<Known> {
        (self.complete && self.accepted.iter().any(|x| x == machine_id)).then(|| Known {
            machine_id: machine_id.into(),
            anchor: self.anchor.clone(),
            current: self.primary.clone(),
        })
    }
}
struct State {
    disk: Disk,
    grant: Option<Grant>,
    start: Instant,
    base: i64,
    rollback: bool,
}
pub struct Policy {
    identity: Identity,
    public: Vec<u8>,
    worker: Vec<u8>,
    path: Option<PathBuf>,
    mac: hmac::Key,
    checkpoint_store: Option<keyring::Entry>,
    state: Mutex<State>,
    demo: bool,
    clock: Clock,
}
/// Wall clock in Unix seconds. The installed app uses the system clock;
/// tests pass a controlled clock.
pub type Clock = Arc<dyn Fn() -> i64 + Send + Sync>;
fn utc() -> i64 {
    chrono::Utc::now().timestamp()
}
/// Record that automatic license mode changes are written against.
pub const MODE_RECORD: &str = "license-mode";
fn signed<T: serde::de::DeserializeOwned>(raw: &Signed, key: &[u8]) -> Result<T> {
    signature::UnparsedPublicKey::new(&signature::ED25519, key)
        .verify(
            raw.payload.as_bytes(),
            &hex::decode(&raw.signature).map_err(|_| INVALID)?,
        )
        .map_err(|_| DENIED)?;
    serde_json::from_str(&raw.payload).map_err(|_| INVALID)
}
fn check(raw: &Signed, key: &[u8], id: &Identity, known: Option<&Known>) -> Result<Grant> {
    let g: Grant = signed(raw, key)?;
    let bytes = STANDARD.decode(&g.logo).map_err(|_| INVALID)?;
    if !id.matches(known, &g.machine_id)
        || g.license_id.trim().is_empty()
        || g.organization.trim().is_empty()
        || g.organization.len() > 160
        || g.organization.chars().any(char::is_control)
        || g.issued_at <= 0
        || g.modules
            .iter()
            .any(|x| !rbac::MODULES.contains(&x.as_str()))
        || !bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        || bytes.len() > 262144
        || g.renewal_on
            .as_ref()
            .is_some_and(|v| v.parse::<chrono::NaiveDate>().is_err())
    {
        return Err(INVALID);
    }
    Ok(g)
}
/// This computer's licence identity: its Windows machine GUID and, on Windows, the board and
/// disk serial numbers (read with retries and a longer timeout).
pub fn machine() -> Result<Identity> {
    let guid = machine_uid::get().map_err(|_| INTERNAL)?;
    if guid.trim().is_empty() {
        return Err(INTERNAL);
    }
    Ok(Identity::from_parts(&guid, read_hardware().as_ref()))
}
/// Attempts at the hardware query before the read counts as failed.
pub const HARDWARE_ATTEMPTS: u32 = 3;
#[cfg(windows)]
fn read_hardware() -> Option<Hardware> {
    use std::os::windows::process::CommandExt;
    let exe = std::path::PathBuf::from(std::env::var_os("SystemRoot")?)
        .join("System32/WindowsPowerShell/v1.0/powershell.exe");
    for attempt in 0..HARDWARE_ATTEMPTS {
        if attempt > 0 {
            std::thread::sleep(std::time::Duration::from_secs(2));
        }
        let Ok(out) = std::process::Command::new(&exe)
            .creation_flags(0x08000000)
            .args(["-NoProfile", "-NonInteractive", "-Command", HARDWARE_QUERY])
            .output()
        else {
            continue;
        };
        if out.status.success() {
            if let Some(h) = Hardware::parse(&out.stdout) {
                return Some(h);
            }
        }
    }
    None
}
#[cfg(not(windows))]
fn read_hardware() -> Option<Hardware> {
    // Other systems have no board query; the GUID alone is the complete identity there.
    Some(Hardware::default())
}
impl State {
    fn tick(&mut self, wall: i64) -> i64 {
        let t = self
            .disk
            .high
            .max(self.base + self.start.elapsed().as_secs() as i64);
        self.rollback = wall + 300 < t;
        self.disk.high = t.max(wall);
        self.disk.high
    }
}
impl Policy {
    pub fn demo() -> Self {
        Self::new(None, "demo".into(), vec![], vec![], &[], true)
    }
    pub fn installed(root: PathBuf, key: &str) -> Result<Self> {
        let read = |s: Option<&str>| hex::decode(s.unwrap_or_default()).unwrap_or_default();
        let mut policy = Self::with_identity(
            Some(root),
            machine()?,
            read(option_env!("THALAS_LICENSE_PUBLIC")),
            read(option_env!("THALAS_STATUS_PUBLIC")),
            key.as_bytes(),
            false,
        );
        let entry = keyring::Entry::new("org.thalas.desktop", "validation-checkpoint")
            .map_err(|_| INTERNAL)?;
        let checkpoint = match entry.get_password() {
            Ok(raw) => {
                Some(serde_json::from_str::<(i64, String, i64)>(&raw).map_err(|_| INTERNAL)?)
            }
            Err(keyring::Error::NoEntry) => None,
            Err(_) => return Err(INTERNAL),
        };
        policy.checkpoint_store = Some(entry);
        if let Some((verified, status, high)) = checkpoint {
            policy.restore_checkpoint(verified, status, high)?;
        }
        policy.checkpoint()?;
        Ok(policy)
    }
    // Keep the vendor verification floor outside the replaceable file. A missing
    // grant still requires a new signed grant. Never infer a grant from the floor.
    fn restore_checkpoint(&self, verified: i64, status: String, high: i64) -> Result<()> {
        let mut st = self.state.lock().map_err(|_| INTERNAL)?;
        if verified >= st.disk.verified {
            st.disk.verified = verified;
            st.disk.status = status;
            st.disk.high = st.disk.high.max(high);
            st.base = st.base.max(high);
        }
        Ok(())
    }
    pub fn new(
        path: Option<PathBuf>,
        machine: String,
        public: Vec<u8>,
        worker: Vec<u8>,
        secret: &[u8],
        demo: bool,
    ) -> Self {
        Self::with_clock(path, machine, public, worker, secret, demo, Arc::new(utc))
    }
    /// Same as [`Policy::new`] for a computer with several accepted ids.
    pub fn with_identity(
        path: Option<PathBuf>,
        identity: Identity,
        public: Vec<u8>,
        worker: Vec<u8>,
        secret: &[u8],
        demo: bool,
    ) -> Self {
        Self::build(path, identity, public, worker, secret, demo, Arc::new(utc))
    }
    /// Same as [`Policy::new`] with a given wall clock.
    pub fn with_clock(
        path: Option<PathBuf>,
        machine: String,
        public: Vec<u8>,
        worker: Vec<u8>,
        secret: &[u8],
        demo: bool,
        clock: Clock,
    ) -> Self {
        Self::build(
            path,
            Identity::fixed(&machine),
            public,
            worker,
            secret,
            demo,
            clock,
        )
    }
    fn build(
        path: Option<PathBuf>,
        identity: Identity,
        public: Vec<u8>,
        worker: Vec<u8>,
        secret: &[u8],
        demo: bool,
        clock: Clock,
    ) -> Self {
        let mac = hmac::Key::new(hmac::HMAC_SHA256, secret);
        let disk: Disk = path
            .as_ref()
            .and_then(|root| {
                let data = std::fs::read(root.join("validation.bin")).ok()?;
                let (tag, bytes) = data.split_at_checked(32)?;
                hmac::verify(&mac, bytes, tag).ok()?;
                serde_json::from_slice(bytes).ok()
            })
            .unwrap_or_default();
        let mut disk = disk;
        let grant = disk
            .grant
            .as_ref()
            .and_then(|raw| check(raw, &public, &identity, disk.known.as_ref()).ok());
        // Saved with the next checkpoint, so a later start whose hardware read fails still knows
        // this computer.
        if let Some(known) = grant
            .as_ref()
            .and_then(|g| identity.remember(&g.machine_id))
        {
            disk.known = Some(known);
        }
        let base = clock().max(disk.high);
        Self {
            identity,
            public,
            worker,
            path,
            mac,
            checkpoint_store: None,
            state: Mutex::new(State {
                disk,
                grant,
                start: Instant::now(),
                base,
                rollback: false,
            }),
            demo,
            clock,
        }
    }
    pub fn activation(&self) -> String {
        self.identity.primary.clone()
    }
    fn save(&self, d: &Disk) -> Result<()> {
        if let Some(root) = &self.path {
            use std::io::Write;
            let bytes = serde_json::to_vec(d).map_err(|_| INTERNAL)?;
            let tag = hmac::sign(&self.mac, &bytes);
            let mut temp = tempfile::NamedTempFile::new_in(root).map_err(|_| INTERNAL)?;
            temp.write_all(tag.as_ref())
                .and_then(|_| temp.write_all(&bytes))
                .and_then(|_| temp.as_file().sync_all())
                .map_err(|_| INTERNAL)?;
            if let Some(store) = &self.checkpoint_store {
                let record = serde_json::to_string(&(d.verified, &d.status, d.high))
                    .map_err(|_| INTERNAL)?;
                store.set_password(&record).map_err(|_| INTERNAL)?;
            }
            temp.persist(root.join("validation.bin"))
                .map_err(|_| INTERNAL)?;
        }
        Ok(())
    }
    pub fn checkpoint(&self) -> Result<()> {
        let mut st = self.state.lock().unwrap();
        st.tick((self.clock)());
        self.save(&st.disk)
    }
    pub fn import(&self, bytes: &[u8]) -> Result<()> {
        let raw: Signed = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
        let mut st = self.state.lock().unwrap();
        let g = check(&raw, &self.public, &self.identity, st.disk.known.as_ref())?;
        let wall = (self.clock)();
        let now = st.tick(wall);
        let trusted_reset = st.rollback && g.issued_at.abs_diff(wall) <= 300;
        if g.issued_at > wall + 300
            || g.issued_at <= st.disk.verified
            || st
                .grant
                .as_ref()
                .is_some_and(|x| g.issued_at <= x.issued_at)
        {
            return Err(CONFLICT);
        }
        let new = Disk {
            grant: Some(raw),
            high: if trusted_reset { wall } else { now },
            verified: g.issued_at,
            status: "active".into(),
            known: self
                .identity
                .remember(&g.machine_id)
                .or_else(|| st.disk.known.clone()),
        };
        self.save(&new)?;
        if trusted_reset {
            st.base = wall;
            st.start = Instant::now();
            st.rollback = false;
        }
        st.disk = new;
        st.grant = Some(g);
        Ok(())
    }
    pub fn summary(&self) -> License {
        self.status().0
    }
    /// Current license summary and the plain reason for its mode. The reason
    /// names no license, machine or organization identifiers.
    pub fn status(&self) -> (License, &'static str) {
        let mut st = self.state.lock().unwrap();
        let now = st.tick((self.clock)());
        let g = st.grant.as_ref();
        let renewal_on = g.and_then(|x| x.renewal_on.clone());
        let renewal = renewal_on
            .as_ref()
            .and_then(|v| v.parse::<chrono::NaiveDate>().ok())
            .map(|d| d.and_hms_opt(23, 59, 59).unwrap().and_utc().timestamp())
            .unwrap_or(i64::MAX);
        let demo = self.demo && g.is_none();
        let remain = if demo {
            45 * DAY
        } else {
            st.disk.verified.min(renewal) + 45 * DAY - now
        };
        let (mode, reason) = if demo {
            ("active", "evaluation copy")
        } else if g.is_none() && st.disk.grant.is_some() {
            (
                "emergency",
                "the saved license does not match this computer or signing key",
            )
        } else if g.is_none() {
            ("emergency", "no license is installed on this computer")
        } else if st.rollback {
            (
                "emergency",
                "the computer clock is behind the last trusted time",
            )
        } else if st.disk.status == "suspended" {
            ("emergency", "the license provider suspended the license")
        } else if remain <= 0 {
            ("emergency", "the offline grace period ended")
        } else if st.disk.status == "renewal_notice" {
            (
                "renewal_notice",
                "the license provider sent a renewal notice",
            )
        } else if now >= renewal {
            ("renewal_notice", "the renewal date was reached")
        } else {
            ("active", "the license is active")
        };
        let summary = License {
            mode: mode.into(),
            renewal_on,
            grace_remaining_days: ((remain.max(0) + DAY - 1) / DAY) as i32,
            modules: g
                .map(|x| x.modules.clone())
                .unwrap_or_else(|| rbac::MODULES.map(String::from).to_vec()),
            organization: g.map(|x| x.organization.clone()).unwrap_or_else(|| {
                if demo {
                    "Thalas NGO Operations".into()
                } else {
                    "Thalas: Activation required".into()
                }
            }),
            logo_url: g.map(|_| "/branding/logo".into()),
            activated: g.is_some(),
        };
        (summary, reason)
    }
    pub fn logo(&self) -> Result<Vec<u8>> {
        let st = self.state.lock().unwrap();
        STANDARD
            .decode(&st.grant.as_ref().ok_or(MISSING)?.logo)
            .map_err(|_| INVALID)
    }
    pub fn effective(&self, mut m: rbac::Matrix) -> rbac::Matrix {
        let l = self.summary();
        for (k, v) in &mut m {
            if k != "administration"
                && !l.modules.contains(k)
                && !(l.mode == "emergency"
                    && matches!(
                        k.as_str(),
                        "profile"
                            | "registration"
                            | "labs"
                            | "transfusions"
                            | "consultations"
                            | "aid"
                            | "medicines"
                            | "locations"
                    ))
            {
                *v = "none".into()
            } else if l.mode == "emergency" && v != "none" {
                *v = "view".into()
            }
        }
        m
    }
    fn heartbeat(&self, nonce: &str) -> Result<serde_json::Value> {
        let st = self.state.lock().unwrap();
        let g = st.grant.as_ref().ok_or(MISSING)?;
        Ok(
            serde_json::json!({"license_id":g.license_id,"machine_id":g.machine_id,"app_version":env!("CARGO_PKG_VERSION"),"health":"online","nonce":nonce}),
        )
    }
    fn apply(&self, raw: &Signed, nonce: &str) -> Result<()> {
        let r: Reply = signed(raw, &self.worker)?;
        let mut st = self.state.lock().unwrap();
        if r.machine_id != st.grant.as_ref().ok_or(MISSING)?.machine_id
            || r.license_id != st.grant.as_ref().ok_or(MISSING)?.license_id
            || r.nonce != nonce
            || r.at < st.disk.verified
            || !matches!(r.status.as_str(), "suspended" | "active" | "renewal_notice")
        {
            return Err(DENIED);
        }
        let mut d = st.disk.clone();
        d.verified = r.at;
        d.status = r.status;
        d.high = r.at;
        self.save(&d)?;
        st.disk = d;
        st.start = Instant::now();
        st.base = r.at;
        Ok(())
    }
    pub async fn refresh(&self) -> Result<()> {
        let url = option_env!("THALAS_HEARTBEAT")
            .filter(|url| url.starts_with("https://"))
            .ok_or(Error(503, "NOT_CONFIGURED"))?;
        let nonce = super::id();
        let body = self.heartbeat(&nonce)?;
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(12))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| INTERNAL)?;
        let response = client
            .post(url)
            .json(&body)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|_| Error(503, "OFFLINE"))?;
        self.apply(&response.json().await.map_err(|_| INVALID)?, &nonce)
    }
}
/// Writes one audit row when the license mode differs from the last mode
/// recorded, so automatic changes (grace ending, a clock moved back, a
/// provider suspension, a heartbeat restoring access) leave a trace. Returns
/// whether a row was written. Rows name the old and new mode and a plain
/// reason only; earlier rows are never changed.
pub async fn audit_transition(app: &crate::App) -> Result<bool> {
    let (summary, reason) = app.policy.status();
    let mut tx = app.db.begin_with("BEGIN IMMEDIATE").await?;
    let last: Option<Option<String>> = sqlx::query_scalar(
        "SELECT reason FROM audit_logs WHERE module='administration' AND record_id=? AND created_by=? ORDER BY created_at DESC, rowid DESC LIMIT 1",
    )
    .bind(MODE_RECORD)
    .bind(super::SYSTEM_ACTOR)
    .fetch_optional(&mut *tx)
    .await?;
    let previous = last.flatten().and_then(|r| {
        r.strip_prefix("license mode ")
            .and_then(|rest| rest.split(':').next())
            .map(str::to_owned)
    });
    // With no earlier row an active clinic needs no entry.
    if previous.as_deref().unwrap_or("active") == summary.mode {
        return Ok(false);
    }
    let was = match &previous {
        Some(p) => format!("was {p}"),
        None => "first record".into(),
    };
    super::audit::log(
        &mut tx,
        super::SYSTEM_ACTOR,
        "administration",
        MODE_RECORD,
        "STATUS_CHANGE",
        Some(&format!("license mode {}: {reason} ({was})", summary.mode)),
    )
    .await?;
    tx.commit().await?;
    Ok(true)
}
#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};
    use serde_json::json;
    fn signer() -> Ed25519KeyPair {
        Ed25519KeyPair::from_pkcs8(
            Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new())
                .unwrap()
                .as_ref(),
        )
        .unwrap()
    }
    fn sign(pair: &Ed25519KeyPair, v: serde_json::Value) -> Signed {
        let payload = v.to_string();
        Signed {
            signature: hex::encode(pair.sign(payload.as_bytes()).as_ref()),
            payload,
        }
    }
    #[test]
    fn m7_signed_status_grace_rollback_and_module_intersection() {
        let dir = tempfile::tempdir().unwrap();
        let license = signer();
        let server = signer();
        let fresh = || {
            Policy::new(
                Some(dir.path().into()),
                "test".into(),
                license.public_key().as_ref().to_vec(),
                server.public_key().as_ref().to_vec(),
                b"temp",
                false,
            )
        };
        let p = fresh();
        let grant = |machine: &str, t: i64| {
            serde_json::to_vec(&sign(&license,json!({"machine_id":machine,"license_id":"test-id","modules":["profile"],"organization":"Synthetic","logo":"iVBORw0KGgo=","renewal_on":null,"issued_at":t}))).unwrap()
        };
        assert!(p.import(&grant("other", utc())).is_err());
        let mut forged = grant("test", utc());
        forged[16] ^= 1;
        assert!(p.import(&forged).is_err());
        p.import(&grant("test", utc() - 45 * DAY)).unwrap();
        assert_eq!(p.summary().mode, "emergency");
        p.import(&grant("test", utc() - DAY)).unwrap();
        assert_eq!(p.summary().mode, "active");
        assert_eq!(p.effective(rbac::defaults(true))["accounting"], "none");
        assert_eq!(p.heartbeat("n").unwrap().as_object().unwrap().len(), 5);
        let reply = |status: &str| {
            sign(
                &server,
                json!({"license_id":"test-id","machine_id":"test","at":utc(),"status":status,"nonce":"n"}),
            )
        };
        assert!(p.apply(&reply("suspended"), "bad").is_err());
        p.apply(&reply("suspended"), "n").unwrap();
        assert_eq!(fresh().summary().mode, "emergency");
        assert!(p.import(&grant("test", utc() - DAY)).is_err());
        p.apply(&reply("renewal_notice"), "n").unwrap();
        assert_eq!(p.summary().mode, "renewal_notice");
        p.state.lock().unwrap().tick(utc() + 600);
        p.checkpoint().unwrap();
        assert_eq!(fresh().summary().mode, "emergency");
        let recovered = fresh();
        recovered.import(&grant("test", utc() + 1)).unwrap();
        assert_eq!(fresh().summary().mode, "active");
        std::fs::remove_file(dir.path().join("validation.bin")).unwrap();
        let missing = fresh();
        missing
            .restore_checkpoint(utc(), "suspended".into(), utc())
            .unwrap();
        assert_eq!(missing.summary().mode, "emergency");
        assert!(missing.import(&grant("test", utc() - DAY)).is_err());
    }

    /// Controlled wall clock shared by every policy built in one test.
    struct Fake(Arc<std::sync::atomic::AtomicI64>);
    impl Fake {
        fn new() -> Self {
            Self(Arc::new(std::sync::atomic::AtomicI64::new(utc())))
        }
        fn now(&self) -> i64 {
            self.0.load(std::sync::atomic::Ordering::SeqCst)
        }
        fn set(&self, t: i64) {
            self.0.store(t, std::sync::atomic::Ordering::SeqCst)
        }
        fn clock(&self) -> Clock {
            let c = self.0.clone();
            Arc::new(move || c.load(std::sync::atomic::Ordering::SeqCst))
        }
    }
    struct Rig {
        dir: tempfile::TempDir,
        license: Ed25519KeyPair,
        server: Ed25519KeyPair,
        time: Fake,
    }
    impl Rig {
        fn new() -> Self {
            Self {
                dir: tempfile::tempdir().unwrap(),
                license: signer(),
                server: signer(),
                time: Fake::new(),
            }
        }
        /// A policy as built at application start on `machine`.
        fn start(&self, machine: &str) -> Policy {
            Policy::with_clock(
                Some(self.dir.path().into()),
                machine.into(),
                self.license.public_key().as_ref().to_vec(),
                self.server.public_key().as_ref().to_vec(),
                b"synthetic-secret",
                false,
                self.time.clock(),
            )
        }
        fn grant(&self, machine: &str, issued: i64) -> Vec<u8> {
            serde_json::to_vec(&sign(&self.license,json!({"machine_id":machine,"license_id":"synthetic-id","modules":["profile"],"organization":"Synthetic","logo":"iVBORw0KGgo=","renewal_on":null,"issued_at":issued}))).unwrap()
        }
        fn reply(&self, machine: &str, status: &str, at: i64) -> Signed {
            sign(
                &self.server,
                json!({"license_id":"synthetic-id","machine_id":machine,"at":at,"status":status,"nonce":"n"}),
            )
        }
    }

    #[test]
    fn offline_grace_ends_exactly_45_days_after_the_last_verification() {
        let rig = Rig::new();
        let issued = rig.time.now();
        let p = rig.start("pc");
        assert_eq!(p.status().1, "no license is installed on this computer");
        p.import(&rig.grant("pc", issued)).unwrap();
        assert_eq!(p.status().1, "the license is active");
        for (offset, mode, days) in [
            (44 * DAY, "active", 1),
            (45 * DAY - 1, "active", 1),
            (45 * DAY, "emergency", 0),
            (46 * DAY, "emergency", 0),
        ] {
            rig.time.set(issued + offset);
            // Each reading also holds after a restart that reads the saved state.
            p.checkpoint().unwrap();
            for policy in [&p, &rig.start("pc")] {
                let (l, reason) = policy.status();
                assert_eq!((l.mode.as_str(), l.grace_remaining_days), (mode, days));
                if mode == "emergency" {
                    assert_eq!(reason, "the offline grace period ended");
                }
            }
        }
        // A signed heartbeat from the provider is a new verification.
        let back = rig.time.now();
        p.apply(&rig.reply("pc", "active", back), "n").unwrap();
        assert_eq!(p.summary().mode, "active");
        assert_eq!(p.summary().grace_remaining_days, 45);
    }

    #[test]
    fn clock_rollback_holds_across_restart_until_a_trusted_time_arrives() {
        let rig = Rig::new();
        let start = rig.time.now();
        let p = rig.start("pc");
        p.import(&rig.grant("pc", start)).unwrap();
        // Small adjustments inside five minutes are tolerated.
        rig.time.set(start + 600);
        p.checkpoint().unwrap();
        rig.time.set(start + 360);
        assert_eq!(p.summary().mode, "active");
        // A forward jump raises the high-water mark; going back below it
        // locks data entry until a trusted time arrives.
        rig.time.set(start + 30 * DAY);
        p.checkpoint().unwrap();
        rig.time.set(start + 700);
        assert_eq!(
            p.status().1,
            "the computer clock is behind the last trusted time"
        );
        p.checkpoint().unwrap();
        let restarted = rig.start("pc");
        assert_eq!(restarted.summary().mode, "emergency");
        assert_eq!(
            restarted.status().1,
            "the computer clock is behind the last trusted time"
        );
        // The forward jump also spent grace time: the saved mark is not lowered
        // by the corrected clock.
        let saved_high = restarted.state.lock().unwrap().disk.high;
        assert!(saved_high >= start + 30 * DAY);
        // An old grant cannot clear it, a fresh one issued now can.
        assert!(restarted.import(&rig.grant("pc", start)).is_err());
        restarted
            .import(&rig.grant("pc", rig.time.now() - 10))
            .unwrap();
        assert_eq!(restarted.summary().mode, "active");
        assert_eq!(rig.start("pc").summary().mode, "active");
        // The same holds for a signed provider heartbeat.
        rig.time.set(rig.time.now() + 40 * DAY);
        restarted.checkpoint().unwrap();
        rig.time.set(rig.time.now() - 39 * DAY);
        assert_eq!(restarted.summary().mode, "emergency");
        let now = rig.time.now();
        restarted
            .apply(&rig.reply("pc", "active", now), "n")
            .unwrap();
        assert_eq!(restarted.summary().mode, "active");
        assert_eq!(rig.start("pc").summary().mode, "active");
    }

    #[test]
    fn machine_change_and_missing_or_damaged_state_never_restore_an_old_grant() {
        let rig = Rig::new();
        let t = rig.time.now();
        let p = rig.start("pc");
        p.import(&rig.grant("pc", t - DAY)).unwrap();
        assert_eq!(p.summary().mode, "active");
        let saved = std::fs::read(rig.dir.path().join("validation.bin")).unwrap();
        // A different machine identifier reads the same file as unusable.
        let moved = rig.start("other-pc");
        let (l, reason) = moved.status();
        assert_eq!((l.mode.as_str(), l.activated), ("emergency", false));
        assert_eq!(
            reason,
            "the saved license does not match this computer or signing key"
        );
        assert!(!reason.contains("pc") && !l.organization.contains("Synthetic"));
        assert!(moved.import(&rig.grant("pc", t)).is_err());
        assert_eq!(
            std::fs::read(rig.dir.path().join("validation.bin")).unwrap(),
            saved,
            "reading on another machine rewrites nothing"
        );
        // The machine returning to its old identifier finds the grant again.
        assert_eq!(rig.start("pc").summary().mode, "active");
        // A damaged file counts as missing; the floor kept outside the file
        // still refuses grants issued before the last verification.
        let mut damaged = saved.clone();
        damaged[40] ^= 1;
        std::fs::write(rig.dir.path().join("validation.bin"), &damaged).unwrap();
        for state in ["damaged", "missing"] {
            if state == "missing" {
                std::fs::remove_file(rig.dir.path().join("validation.bin")).unwrap();
            }
            let p = rig.start("pc");
            assert_eq!(p.summary().mode, "emergency", "{state}");
            assert_eq!(p.status().1, "no license is installed on this computer");
            p.restore_checkpoint(t - DAY, "active".into(), t).unwrap();
            assert!(p.import(&rig.grant("pc", t - DAY)).is_err(), "{state}");
            assert!(p.import(&rig.grant("pc", t - 2 * DAY)).is_err(), "{state}");
            assert_eq!(p.summary().mode, "emergency", "{state}");
        }
        // A newer grant for this machine activates it again.
        let p = rig.start("pc");
        p.restore_checkpoint(t - DAY, "active".into(), t).unwrap();
        p.import(&rig.grant("pc", t)).unwrap();
        assert_eq!(rig.start("pc").summary().mode, "active");
    }

    #[test]
    fn provider_suspension_survives_restart_and_file_loss() {
        let rig = Rig::new();
        let t = rig.time.now();
        let p = rig.start("pc");
        p.import(&rig.grant("pc", t - 10)).unwrap();
        // Replies for another machine, an old time or an unknown status are refused.
        assert!(p.apply(&rig.reply("other", "suspended", t), "n").is_err());
        assert!(p
            .apply(&rig.reply("pc", "suspended", t - DAY), "n")
            .is_err());
        assert!(p.apply(&rig.reply("pc", "revoked", t), "n").is_err());
        assert_eq!(p.summary().mode, "active");
        p.apply(&rig.reply("pc", "suspended", t), "n").unwrap();
        assert_eq!(p.status().1, "the license provider suspended the license");
        assert_eq!(p.summary().mode, "emergency");
        assert_eq!(rig.start("pc").summary().mode, "emergency");
        std::fs::remove_file(rig.dir.path().join("validation.bin")).unwrap();
        let fresh = rig.start("pc");
        fresh.restore_checkpoint(t, "suspended".into(), t).unwrap();
        assert_eq!(fresh.summary().mode, "emergency");
        assert!(fresh.import(&rig.grant("pc", t - 10)).is_err());
        // Only a newer grant or a later active reply lifts it.
        rig.time.set(t + 60);
        p.apply(&rig.reply("pc", "active", t + 60), "n").unwrap();
        assert_eq!(rig.start("pc").summary().mode, "active");
    }
    fn sha(parts: &[&[u8]]) -> String {
        id_hash(parts)
    }
    #[test]
    fn machine_ids_keep_0_1_7_licences_and_never_hash_a_partial_read() {
        let guid = "synthetic-guid";
        let hw = Hardware {
            baseboard: vec!["BOARD-1".into()],
            disk0: vec!["   DISK-1 ".into()],
        };
        let full = Identity::from_parts(guid, Some(&hw));
        // The 0.1.7 formula over the bytes that version's query printed.
        let legacy = sha(&[b"thalas-v1", guid.as_bytes(), b"BOARD-1\r\n   DISK-1 \r\n"]);
        let guid_only = sha(&[b"thalas-v1", guid.as_bytes()]);
        assert!(full.complete);
        assert_eq!(full.accepted.len(), 3);
        assert!(full.accepted.contains(&legacy) && full.accepted.contains(&guid_only));
        assert_eq!(full.accepted[0], full.primary);
        // Another drive numbered 0 (a USB drive at startup) keeps the 0.1.8 id.
        let usb = Identity::from_parts(
            guid,
            Some(&Hardware {
                disk0: vec!["USB-1".into()],
                ..hw.clone()
            }),
        );
        assert_eq!(usb.primary, full.primary);
        assert!(!usb.accepted.contains(&legacy));
        // A failed read gives the GUID-only id of 0.1.7 and nothing hashed from partial values.
        let failed = Identity::from_parts(guid, None);
        assert!(!failed.complete);
        assert_eq!(
            (failed.primary.clone(), failed.accepted.clone()),
            (guid_only.clone(), vec![guid_only])
        );
        assert_eq!(failed.anchor, full.anchor);
        // Another computer shares nothing.
        let other = Identity::from_parts("other-guid", Some(&hw));
        assert!(other.accepted.iter().all(|x| !full.accepted.contains(x)));
        assert_ne!(other.anchor, full.anchor);
        // The query's answer is used only when complete.
        let line = |p: &str, v: &str| format!("{p}{}\r\n", STANDARD.encode(v));
        let ok = format!("OK\r\n{}{}", line("B", "BOARD-1"), line("D", "   DISK-1 "));
        assert_eq!(Hardware::parse(ok.as_bytes()), Some(hw));
        assert_eq!(Hardware::parse(b"OK\r\n"), Some(Hardware::default()));
        for bad in [
            "".to_string(),
            "ERR\r\n".into(),
            line("B", "BOARD-1"),
            format!("OK\r\n{}", line("X", "BOARD-1")),
            "OK\r\nB!!!\r\n".into(),
            "Get-CimInstance : timed out\r\n".into(),
        ] {
            assert_eq!(Hardware::parse(bad.as_bytes()), None, "{bad}");
        }
    }
    #[test]
    fn a_licence_survives_a_failed_hardware_read_and_a_new_drive_0_after_one_good_start() {
        let rig = Rig::new();
        let t = rig.time.now();
        let guid = "synthetic-guid";
        let board = |disk: &str| Hardware {
            baseboard: vec!["BOARD-1".into()],
            disk0: vec![disk.into()],
        };
        let at = |id: Identity| {
            Policy::build(
                Some(rig.dir.path().into()),
                id,
                rig.license.public_key().as_ref().to_vec(),
                rig.server.public_key().as_ref().to_vec(),
                b"synthetic-secret",
                false,
                rig.time.clock(),
            )
        };
        let legacy = sha(&[b"thalas-v1", guid.as_bytes(), b"BOARD-1\r\nDISK-1\r\n"]);
        // A licence issued by 0.1.7 (GUID, board and disk 0) is imported on a complete read.
        let first = at(Identity::from_parts(guid, Some(&board("DISK-1"))));
        first.import(&rig.grant(&legacy, t - DAY)).unwrap();
        assert_eq!(first.summary().mode, "active");
        // The heartbeat names the licence's own machine id.
        assert_eq!(first.heartbeat("n").unwrap()["machine_id"], legacy.as_str());
        // A later start whose hardware read fails stays licensed (same GUID).
        assert_eq!(
            at(Identity::from_parts(guid, None)).summary().mode,
            "active"
        );
        // A USB drive took number 0: same GUID and board, so still licensed.
        assert_eq!(
            at(Identity::from_parts(guid, Some(&board("USB-1"))))
                .summary()
                .mode,
            "active"
        );
        // Another computer, or another board on this GUID, is not.
        assert_eq!(
            at(Identity::from_parts("other-guid", None)).summary().mode,
            "emergency"
        );
        let swapped = Hardware {
            baseboard: vec!["BOARD-2".into()],
            disk0: vec!["USB-1".into()],
        };
        assert_eq!(
            at(Identity::from_parts(guid, Some(&swapped)))
                .summary()
                .mode,
            "emergency"
        );
        // A licence issued for the 0.1.8 request code and one issued after a failed 0.1.7 read.
        for id in [first.activation(), sha(&[b"thalas-v1", guid.as_bytes()])] {
            let rig = Rig::new();
            let p = Policy::build(
                Some(rig.dir.path().into()),
                Identity::from_parts(guid, Some(&board("USB-9"))),
                rig.license.public_key().as_ref().to_vec(),
                rig.server.public_key().as_ref().to_vec(),
                b"synthetic-secret",
                false,
                rig.time.clock(),
            );
            p.import(&rig.grant(&id, t - DAY)).unwrap();
            assert_eq!(p.summary().mode, "active");
        }
        // A validation file from before 0.1.8 (no known id) still reads.
        let st = first.state.lock().unwrap();
        let mut plain = serde_json::to_value(&st.disk).unwrap();
        plain.as_object_mut().unwrap().remove("known");
        let back: Disk = serde_json::from_value(plain).unwrap();
        assert!(back.known.is_none());
    }
}
