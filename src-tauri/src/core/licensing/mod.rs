use super::{error::*, rbac};
use base64::{engine::general_purpose::STANDARD, Engine};
use ring::{hmac, signature};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{path::PathBuf, sync::Mutex, time::Instant};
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
}
struct State {
    disk: Disk,
    grant: Option<Grant>,
    start: Instant,
    base: i64,
    rollback: bool,
}
pub struct Policy {
    machine: String,
    public: Vec<u8>,
    worker: Vec<u8>,
    path: Option<PathBuf>,
    mac: hmac::Key,
    state: Mutex<State>,
    demo: bool,
}
fn utc() -> i64 {
    chrono::Utc::now().timestamp()
}
fn signed<T: serde::de::DeserializeOwned>(raw: &Signed, key: &[u8]) -> Result<T> {
    signature::UnparsedPublicKey::new(&signature::ED25519, key)
        .verify(
            raw.payload.as_bytes(),
            &hex::decode(&raw.signature).map_err(|_| INVALID)?,
        )
        .map_err(|_| DENIED)?;
    serde_json::from_str(&raw.payload).map_err(|_| INVALID)
}
fn check(raw: &Signed, key: &[u8], machine: &str) -> Result<Grant> {
    let g: Grant = signed(raw, key)?;
    let bytes = STANDARD.decode(&g.logo).map_err(|_| INVALID)?;
    if g.machine_id != machine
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
pub fn machine() -> Result<String> {
    let guid = machine_uid::get().map_err(|_| INTERNAL)?;
    if guid.trim().is_empty() {
        return Err(INTERNAL);
    }
    #[cfg(windows)]
    let extra = {
        use std::os::windows::process::CommandExt;
        let exe = std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or(INTERNAL)?)
            .join("System32/WindowsPowerShell/v1.0/powershell.exe");
        std::process::Command::new(exe).creation_flags(0x08000000).args(["-NoProfile","-NonInteractive","-Command","(Get-CimInstance Win32_BaseBoard -OperationTimeoutSec 3).SerialNumber; (Get-CimInstance Win32_DiskDrive -Filter 'Index=0' -OperationTimeoutSec 3).SerialNumber"]).output().map(|o|o.stdout).unwrap_or_default()
    };
    #[cfg(not(windows))]
    let extra = Vec::<u8>::new();
    Ok(hex::encode(
        Sha256::new()
            .chain_update(b"thalas-v1")
            .chain_update(guid)
            .chain_update(extra)
            .finalize(),
    ))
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
        Ok(Self::new(
            Some(root),
            machine()?,
            read(option_env!("THALAS_LICENSE_PUBLIC")),
            read(option_env!("THALAS_STATUS_PUBLIC")),
            key.as_bytes(),
            false,
        ))
    }
    pub fn new(
        path: Option<PathBuf>,
        machine: String,
        public: Vec<u8>,
        worker: Vec<u8>,
        secret: &[u8],
        demo: bool,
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
        let grant = disk
            .grant
            .as_ref()
            .and_then(|raw| check(raw, &public, &machine).ok());
        let base = utc().max(disk.high);
        Self {
            machine,
            public,
            worker,
            path,
            mac,
            state: Mutex::new(State {
                disk,
                grant,
                start: Instant::now(),
                base,
                rollback: false,
            }),
            demo,
        }
    }
    pub fn activation(&self) -> String {
        self.machine.clone()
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
            temp.persist(root.join("validation.bin"))
                .map_err(|_| INTERNAL)?;
        }
        Ok(())
    }
    pub fn checkpoint(&self) -> Result<()> {
        let mut st = self.state.lock().unwrap();
        st.tick(utc());
        self.save(&st.disk)
    }
    pub fn import(&self, bytes: &[u8]) -> Result<()> {
        let raw: Signed = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
        let g = check(&raw, &self.public, &self.machine)?;
        let mut st = self.state.lock().unwrap();
        let now = st.tick(utc());
        if g.issued_at > now + 300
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
            high: now,
            verified: g.issued_at,
            status: "active".into(),
        };
        self.save(&new)?;
        st.disk = new;
        st.grant = Some(g);
        Ok(())
    }
    pub fn summary(&self) -> License {
        let mut st = self.state.lock().unwrap();
        let now = st.tick(utc());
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
        let mode = if !demo
            && (g.is_none() || remain <= 0 || st.rollback || st.disk.status == "suspended")
        {
            "emergency"
        } else if now >= renewal || st.disk.status == "renewal_notice" {
            "renewal_notice"
        } else {
            "active"
        };
        License {
            mode: mode.into(),
            renewal_on,
            grace_remaining_days: ((remain.max(0) + DAY - 1) / DAY) as i32,
            modules: g
                .map(|x| x.modules.clone())
                .unwrap_or_else(|| rbac::MODULES.map(String::from).to_vec()),
            organization: g.map(|x| x.organization.clone()).unwrap_or_else(|| {
                if demo {
                    "Thalas • NGO Operations".into()
                } else {
                    "Thalas • Activation required".into()
                }
            }),
            logo_url: g.map(|_| "/branding/logo".into()),
            activated: g.is_some(),
        }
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
            serde_json::json!({"license_id":g.license_id,"machine_id":self.machine,"app_version":env!("CARGO_PKG_VERSION"),"health":"online","nonce":nonce}),
        )
    }
    fn apply(&self, raw: &Signed, nonce: &str) -> Result<()> {
        let r: Reply = signed(raw, &self.worker)?;
        let mut st = self.state.lock().unwrap();
        if r.machine_id != self.machine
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
    }
}
