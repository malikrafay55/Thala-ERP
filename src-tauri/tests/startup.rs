//! Startup policy that does not need the desktop shell: automatic license
//! mode changes in the audit log and the packaged content security policy.
use ring::signature::{Ed25519KeyPair, KeyPair};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    sync::{
        atomic::{AtomicI64, Ordering},
        Arc,
    },
};
use thalas::{
    core::{
        db,
        licensing::{self, Policy},
        storage::LocalFsStorage,
        SYSTEM_ACTOR,
    },
    App,
};

const DAY: i64 = 86400;

fn pair() -> Ed25519KeyPair {
    Ed25519KeyPair::from_pkcs8(
        Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new())
            .unwrap()
            .as_ref(),
    )
    .unwrap()
}

fn grant(signer: &Ed25519KeyPair, machine: &str, issued: i64) -> Vec<u8> {
    let payload = json!({
        "machine_id": machine,
        "license_id": "synthetic-license",
        "modules": ["profile", "registration"],
        "organization": "Synthetic Organization",
        "logo": "iVBORw0KGgo=",
        "renewal_on": null,
        "issued_at": issued
    })
    .to_string();
    let signature = hex::encode(signer.sign(payload.as_bytes()).as_ref());
    json!({"payload": payload, "signature": signature})
        .to_string()
        .into_bytes()
}

async fn rows(app: &App) -> Vec<(String, String, String)> {
    sqlx::query_as(
        "SELECT created_by, action, coalesce(reason,'') FROM audit_logs WHERE record_id=? ORDER BY created_at, rowid",
    )
    .bind(licensing::MODE_RECORD)
    .fetch_all(&app.db)
    .await
    .unwrap()
}

#[tokio::test]
async fn automatic_license_mode_changes_are_audited_once_without_identifiers() {
    let dir = tempfile::tempdir().unwrap();
    let key = "cd".repeat(32);
    let pool = db::open(&dir.path().join("clinic.db"), &key).await.unwrap();
    let mut app = App::new(
        pool,
        LocalFsStorage::new(dir.path().join("media"), &key).unwrap(),
    );
    let signer = pair();
    let time = Arc::new(AtomicI64::new(chrono::Utc::now().timestamp()));
    let start = |app: &mut App| {
        let clock = time.clone();
        app.policy = Arc::new(Policy::with_clock(
            Some(dir.path().into()),
            "synthetic-machine-identifier".into(),
            signer.public_key().as_ref().to_vec(),
            vec![],
            key.as_bytes(),
            false,
            Arc::new(move || clock.load(Ordering::SeqCst)),
        ));
    };
    start(&mut app);
    let t0 = time.load(Ordering::SeqCst);

    // Not activated yet: one row, repeated checks add nothing.
    assert!(licensing::audit_transition(&app).await.unwrap());
    for _ in 0..3 {
        assert!(!licensing::audit_transition(&app).await.unwrap());
    }
    // Activation (the import itself is audited by the administration route).
    app.policy
        .import(&grant(&signer, "synthetic-machine-identifier", t0))
        .unwrap();
    assert!(licensing::audit_transition(&app).await.unwrap());
    assert!(!licensing::audit_transition(&app).await.unwrap());

    // The offline grace period ends with no user action.
    time.store(t0 + 46 * DAY, Ordering::SeqCst);
    app.policy.checkpoint().unwrap();
    assert!(licensing::audit_transition(&app).await.unwrap());
    // A restart that reads the same state does not write the change again.
    start(&mut app);
    assert!(!licensing::audit_transition(&app).await.unwrap());
    // The clock moved back below the high-water mark: still emergency, so
    // nothing new is written.
    time.store(t0 + DAY, Ordering::SeqCst);
    assert_eq!(app.policy.summary().mode, "emergency");
    assert_eq!(
        app.policy.status().1,
        "the computer clock is behind the last trusted time"
    );
    assert!(!licensing::audit_transition(&app).await.unwrap());
    // A fresh grant restores access and the change is recorded once.
    app.policy
        .import(&grant(
            &signer,
            "synthetic-machine-identifier",
            time.load(Ordering::SeqCst),
        ))
        .unwrap();
    assert!(licensing::audit_transition(&app).await.unwrap());
    assert!(!licensing::audit_transition(&app).await.unwrap());

    let written = rows(&app).await;
    let reasons: Vec<&str> = written.iter().map(|r| r.2.as_str()).collect();
    assert_eq!(
        reasons,
        [
            "license mode emergency: no license is installed on this computer (first record)",
            "license mode active: the license is active (was emergency)",
            "license mode emergency: the offline grace period ended (was active)",
            "license mode active: the license is active (was emergency)",
        ]
    );
    for (actor, action, reason) in &written {
        assert_eq!(actor, SYSTEM_ACTOR);
        assert_eq!(action, "STATUS_CHANGE");
        for secret in [
            "synthetic-machine",
            "synthetic-license",
            "Synthetic Organization",
            &key,
        ] {
            assert!(!reason.contains(secret), "{reason}");
        }
    }
    // Earlier history stays as written.
    let all: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_logs")
        .fetch_one(&app.db)
        .await
        .unwrap();
    assert_eq!(all, 4 + other_rows(&app).await);
    db::close(app.db.clone()).await;
}

async fn other_rows(app: &App) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM audit_logs WHERE record_id<>?")
        .bind(licensing::MODE_RECORD)
        .fetch_one(&app.db)
        .await
        .unwrap()
}

#[tokio::test]
async fn evaluation_and_review_policies_never_write_license_changes() {
    let dir = tempfile::tempdir().unwrap();
    let app = App::new(
        db::memory().await.unwrap(),
        LocalFsStorage::new(dir.path().join("media"), &"ef".repeat(32)).unwrap(),
    );
    for _ in 0..3 {
        assert!(!licensing::audit_transition(&app).await.unwrap());
    }
    assert!(rows(&app).await.is_empty());
}

fn directives(csp: &str) -> BTreeMap<String, Vec<String>> {
    csp.split(';')
        .map(str::trim)
        .filter(|d| !d.is_empty())
        .map(|d| {
            let mut parts = d.split_whitespace().map(str::to_owned);
            let name = parts.next().unwrap();
            (name, parts.collect())
        })
        .collect()
}

fn config(name: &str) -> Value {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(name);
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

#[test]
fn packaged_csp_keeps_the_loopback_api_and_blocks_remote_content() {
    let base = config("tauri.conf.json");
    let security = &base["app"]["security"];
    let csp = security["csp"].as_str().expect("packaged CSP");
    let d = directives(csp);
    let set = |name: &str| -> Vec<&str> {
        d.get(name)
            .unwrap_or_else(|| panic!("{name} missing"))
            .iter()
            .map(String::as_str)
            .collect()
    };
    assert_eq!(set("default-src"), ["'self'"]);
    // Scripts fall back to default-src: no inline script, eval or remote code.
    assert!(!d.contains_key("script-src") && !d.contains_key("script-src-elem"));
    // The API listens on a random loopback port; nothing else is reachable.
    assert_eq!(
        set("connect-src"),
        [
            "'self'",
            "ipc:",
            "http://ipc.localhost",
            "http://127.0.0.1:*"
        ]
    );
    // The organization logo and attachments are shown from blob: URLs
    // created after an authenticated fetch, never from the API origin.
    assert_eq!(set("img-src"), ["'self'", "data:", "blob:"]);
    assert_eq!(set("media-src"), ["'self'", "blob:"]);
    assert_eq!(set("frame-src"), ["'self'", "blob:"]);
    assert_eq!(set("style-src"), ["'self'", "'unsafe-inline'"]);
    for (name, values) in &d {
        for v in values {
            assert!(
                !matches!(v.as_str(), "*" | "http:" | "https:" | "'unsafe-eval'")
                    && !(v == "'unsafe-inline'" && name != "style-src")
                    && !v.starts_with("https://")
                    && !v.contains("localhost:5173"),
                "{name} {v}"
            );
        }
    }
    // No separate, weaker policy for development or previews, and the
    // packaged policy is not switched off.
    for weaker in ["devCsp", "dangerousDisableAssetCspModification"] {
        assert!(security.get(weaker).is_none(), "{weaker}");
    }
    assert!(base["app"].get("withGlobalTauri").is_none());
    // Edition overlays never replace the security block.
    for overlay in ["tauri.review.conf.json", "tauri.unsigned.conf.json"] {
        assert!(config(overlay).get("app").is_none(), "{overlay}");
    }
    // Only the two desktop update commands are exposed to the page.
    let caps = config("capabilities/default.json");
    assert_eq!(
        caps["permissions"],
        json!(["allow-check-for-update", "allow-install-update"])
    );
    assert_eq!(caps["windows"], json!(["main"]));
}
