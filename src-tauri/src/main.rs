#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::sync::Arc;
use tauri::Manager;
use thalas::core::{
    backup, licensing,
    startup::{self, StartupError},
};
use thalas::{core::storage::LocalFsStorage, App};
#[cfg(debug_assertions)]
#[path = "core/config/mod.rs"]
mod demo;
const REVIEW: bool = cfg!(feature = "review");
const REVIEW_ID: &str = "org.thalas.review";
const STANDARD_ID: &str = "org.thalas.desktop";
/// The reason the last start stopped, shown in the error dialog.
static FAILURE: std::sync::OnceLock<StartupError> = std::sync::OnceLock::new();
/// Records a startup failure and writes the redacted report when the data
/// folder is known and writable.
fn stop(dir: Option<&std::path::Path>, error: StartupError) -> Box<dyn std::error::Error> {
    let _ = FAILURE.set(error);
    if let Some(dir) = dir {
        let _ = startup::report(dir, error);
    }
    Box::new(error)
}

fn storage_namespace(
    identifier: &str,
    review: bool,
    preview: bool,
) -> std::io::Result<&'static str> {
    match (identifier, review, preview) {
        (REVIEW_ID, true, false) => Ok(REVIEW_ID),
        (STANDARD_ID, false, true) => Ok("org.thalas.preview"),
        (STANDARD_ID, false, false) => Ok(STANDARD_ID),
        _ => Err(std::io::Error::other(
            "Build edition and application identifier disagree",
        )),
    }
}

fn main() {
    if std::panic::catch_unwind(start_desktop).is_err() {
        if !std::env::args().any(|s| s == "--smoke-test") {
            rfd::MessageDialog::new().set_level(rfd::MessageLevel::Error)
                .set_title("Thalas could not run")
                .set_description(match FAILURE.get() {
                    Some(e) => format!("{}\n\nCode: {}. A short report named {} is saved in the Thalas data folder when that folder can be written.", e.message(), e.code(), startup::REPORT),
                    None => "Check for another open copy, available disk space, and access to Windows credentials. Keep the existing clinic folder intact and contact support if the problem continues.".into(),
                })
                .show();
        }
        std::process::exit(1);
    }
}
fn start_desktop() {
    let smoke = std::env::args().any(|s| s == "--smoke-test");
    let scratch = smoke.then(|| tempfile::tempdir().expect("smoke test directory"));
    let smoke_dir = scratch.as_ref().map(|d| d.path().to_owned());
    let ready = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let signal = ready.clone();
    #[cfg(debug_assertions)]
    let synthetic = demo::Demo::detect();
    tauri::Builder::default().plugin(tauri_plugin_updater::Builder::new().build())
        .manage(PendingUpdate::default())
        .invoke_handler(tauri::generate_handler![check_for_update, install_update])
        .setup(move |app| {
            #[cfg(debug_assertions)]
            let isolated = synthetic.is_some();
            #[cfg(not(debug_assertions))]
            let isolated = false;
            let preview = !REVIEW && cfg!(debug_assertions) && option_env!("THALAS_LICENSE_PUBLIC").is_none();
            let service = storage_namespace(&app.config().identifier, REVIEW, preview)
                .map_err(|_| stop(None, StartupError::EditionMismatch))?;
            let local = || app.path().app_local_data_dir().map_err(|_| stop(None, StartupError::StorageUnavailable));
            let dir = if let Some(path) = smoke_dir {
                path
            } else if preview {
                local()?.join("synthetic-preview")
            } else {
                local()?
            };
            #[cfg(debug_assertions)] let dir=synthetic.as_ref().map(|d|d.root.clone()).unwrap_or(dir);
startup::prepare_folder(&dir).map_err(|e| stop(None, e))?;
            let fail = |e: StartupError| stop(Some(&dir), e);
            let lock = std::fs::OpenOptions::new()
                .create(true)
                .truncate(false)
                .read(true)
                .write(true)
                .open(dir.join("instance.lock"))
                .map_err(|_| fail(StartupError::StorageUnavailable))?;
            // Another copy holds the lock and owns the report, so none is written.
            fs2::FileExt::try_lock_exclusive(&lock).map_err(|_| stop(None, StartupError::AlreadyRunning))?;
            app.manage(lock);
            let path = dir.join("clinic.db");
            let vault = startup::KeyringVault::new(service);
            // Keys are created only for a brand new profile; existing data with
            // a missing or unreadable key stops here without writing anything.
            let (key, recovery) = if smoke || isolated {
                (format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple()), rand::random())
            } else {
                let keys = startup::credentials(&vault, &dir).map_err(fail)?;
                (keys.db_key, keys.recovery)
            };
            #[cfg(debug_assertions)]let key=synthetic.as_ref().map(|d|d.key.clone()).unwrap_or(key);
let config=backup::Config{root:dir.clone(),db_key:key.clone(),recovery};
tauri::async_runtime::block_on(backup::recover(&config)).map_err(|_|fail(StartupError::RestoreIncomplete))?;
startup::check_database(&dir).map_err(fail)?;
let settings=if smoke||isolated{Default::default()}else{startup::settings(&vault).map_err(fail)?};
let (db,upgraded)=tauri::async_runtime::block_on(startup::open_database_with_status(&path,&key)).map_err(fail)?;
let mut state=App::new(db,LocalFsStorage::new(dir.join("media"),&key).map_err(|_|fail(StartupError::StorageUnavailable))?);
#[cfg(debug_assertions)]
if smoke && REVIEW { state.qa_csv_dir=Some(dir.clone()); }
let handle=app.handle().clone();
let mut runtime=backup::Runtime::configured(config,settings,Some(Arc::new(move||handle.restart())));
if !isolated{runtime.vault=service.into();}
state.backup=Arc::new(runtime);
if !REVIEW && !preview && !isolated && !smoke {state.policy=Arc::new(licensing::Policy::installed(dir.clone(),&key).map_err(|_|fail(StartupError::LicenseState))?);}
startup::clear_report(&dir);
app.manage(state.clone());if smoke{reject_forgery(app.handle())?;}
let background_state=state.clone();
let background_dir=dir.clone();
let background_key=key.clone();
let listener =
                tauri::async_runtime::block_on(tokio::net::TcpListener::bind("127.0.0.1:0"))?;
            let host = listener.local_addr()?.to_string();
            let init = format!(
                "window.__CLINIC__={{url:'http://{host}/api/v1',setup:'{}',sessionKey:'{}',review:{REVIEW},licenseConfigured:{}}}",
                state.setup, hex::encode(rand::random::<[u8; 32]>()), option_env!("THALAS_LICENSE_PUBLIC").is_some_and(|key| hex::decode(key).is_ok_and(|bytes| bytes.len()==32))
            );
            // The CLI enables the protocol on Tauri directly. Both navigation
            // and the API must use the same mode as the actual webview.
            let origin = if tauri::is_dev() {
                "http://localhost:5173"
            } else {
                "http://tauri.localhost"
            };
            #[cfg(debug_assertions)]if isolated{println!("QA {host} {}",state.setup);}
let api = thalas::router(state, host, origin);
            let (tx, rx) = tokio::sync::oneshot::channel::<()>();
            app.manage(std::sync::Mutex::new(Some(tx)));
            tauri::async_runtime::spawn(async move {
                let _ = axum::serve(listener, api)
                    .with_graceful_shutdown(async {
                        let _ = rx.await;
                    })
                    .await;
            });
            let mut window=tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title(if REVIEW {"Thalas Review - Synthetic data only"} else {"Thalas - NGO Operations"})
            .inner_size(1180., 760.)
            .initialization_script(init)
            .on_navigation(move |url| url.origin().ascii_serialization() == origin);
            if smoke {
                window=window.visible(false).data_directory(dir.join("webview"))
                .initialization_script(if REVIEW && cfg!(debug_assertions) { concat!("window.__CSV_SMOKE__=true;",include_str!("../tests/review-smoke.js")) } else if REVIEW {include_str!("../tests/review-smoke.js")} else { "setInterval(()=>{if(Array.from(document.querySelectorAll('form button:enabled')).some(b=>b.innerText.includes('Create account')))document.title='setup-ready'},250)" })
                .on_document_title_changed(move |w,title|{if title=="setup-ready"{signal.store(true,std::sync::atomic::Ordering::SeqCst);println!("PASS WebView2 setup connected");let _=w.close();}});
                std::thread::spawn(||{std::thread::sleep(std::time::Duration::from_secs(45));std::process::exit(2);});
            }
#[cfg(debug_assertions)]if let Some(d)=synthetic{
let ready=if d.restore{"Sign in"}else{"Create account"};
window=window.visible(false).title("Thalas synthetic demo").data_directory(dir.join("webview")).initialization_script(format!("const testTimer=setInterval(()=>{{if(document.body?.innerText.includes('{ready}')){{clearInterval(testTimer);document.title='demo-ready'}}}},50)")).on_document_title_changed(|_,title|{if title=="demo-ready"{println!("READY")}});
let handle=app.handle().clone();
std::thread::spawn(move||{use std::io::BufRead;for line in std::io::stdin().lock().lines().map_while(Result::ok){match line.as_str(){"PEAK"=>println!("PEAK {}",d.peak()),"SHOW" if !d.benchmark=>{if let Some(w)=handle.get_webview_window("main"){let _=w.eval("location.reload()");let _=w.show();}},"EXIT"=>break,_=>{}}}handle.exit(0);});}
window.build()?;
if !smoke&&!isolated{
let jobs=background_state.clone();
let media=background_dir.join("media");
let db_key=background_key;
// The post-upgrade attachment check can take minutes on a large media folder, so it runs on
// its own and never holds up crash recovery, the start-up daily or the copies.
if upgraded{let pool=jobs.db.clone();let media=media.clone();let db_key=db_key.clone();let db_path=background_dir.join("clinic.db");
tauri::async_runtime::spawn(async move{let _=thalas::core::db::check_pending_attachments(&pool,&db_path,media,&db_key).await;});}
tauri::async_runtime::spawn(async move{
let _=thalas::core::storage::expire_unlinked(&jobs.db,&media,chrono::Utc::now()).await;
let _=backup::resume(&jobs).await;let _=backup::daily(&jobs,false).await;
loop{let _=backup::transfer(&jobs).await;tokio::time::sleep(std::time::Duration::from_secs(30)).await;}
});
let client=background_state;
// The read before the window is capped at 10 seconds; when it failed or ran out of time, read
// again with the longer timeout and retries now that the window can open, then re-check.
if !client.policy.hardware_read(){let audit=client.clone();
std::thread::spawn(move||{if let Ok(id)=licensing::machine_within(licensing::BACKGROUND_READ){let _=audit.policy.reidentify(id);let _=tauri::async_runtime::block_on(licensing::audit_transition(&audit));}});}
tauri::async_runtime::spawn(async move{let mut cycle=0;
loop{
let _=client.policy.checkpoint();
let _=licensing::audit_transition(&client).await;
if cycle%15==0{let _=client.policy.refresh().await;}
cycle=(cycle+1)%1440;
tokio::time::sleep(std::time::Duration::from_secs(60)).await;}});
}
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("desktop initialization")
        .run(|app, event| {
            if let tauri::RunEvent::ExitRequested { api, code, .. } = event {
                // A normal window close can wait off the Win32 message loop.
                // Explicit exits (including updater restarts) retain their exit code.
                if code.is_none() {
                    api.prevent_exit();
                }
                if let Some(tx) = app
                    .state::<std::sync::Mutex<Option<tokio::sync::oneshot::Sender<()>>>>()
                    .lock()
                    .unwrap()
                    .take()
                {
                    let _ = tx.send(());
                    let state = app.state::<App>().inner().clone();
                    let finish = async move {
                        let _freeze = state.backup.gate.write().await;
                        let _ = state.policy.checkpoint();
                        let _ = backup::daily(&state, true).await;
                        thalas::core::db::close(state.db.clone()).await;
                    };
                    if code.is_none() {
                        let handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            finish.await;
                            handle.exit(0);
                        });
                    } else {
                        tauri::async_runtime::block_on(finish);
                    }
                }
            }
        });
    if smoke && !ready.load(std::sync::atomic::Ordering::SeqCst) {
        std::process::exit(3);
    }
}

/// Each installed edition has its own feed and signing key.
/// Debug builds and smoke runs never contact the release feed.
fn updates_enabled() -> bool {
    !cfg!(debug_assertions) && !std::env::args().any(|a| a == "--smoke-test")
}

/// The update found by the last check. Installing always uses this exact
/// release, so the version and notes the administrator approved are the ones
/// that get installed.
#[derive(Default)]
struct PendingUpdate(tokio::sync::Mutex<Option<tauri_plugin_updater::Update>>);

#[derive(serde::Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
enum UpdateCheck {
    /// This edition does not update itself.
    Disabled { current: String },
    /// The installed version is the latest published release.
    Current { current: String },
    #[serde(rename_all = "camelCase")]
    Available {
        current: String,
        version: String,
        notes: Option<String>,
        published: Option<String>,
    },
}

/// Asks the signed GitHub release feed whether a newer version exists. It
/// never downloads or installs anything. Errors are short codes the screen
/// turns into calm messages; being offline is reported as `UPDATE_OFFLINE`.
#[tauri::command]
async fn check_for_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, App>,
    token: String,
    pending: tauri::State<'_, PendingUpdate>,
) -> Result<UpdateCheck, String> {
    use tauri_plugin_updater::UpdaterExt;
    thalas::core::update::authorize(&state, &token)
        .await
        .map_err(|e| e.1.to_string())?;
    let current = app.package_info().version.to_string();
    if !updates_enabled() {
        return Ok(UpdateCheck::Disabled { current });
    }
    let found =
        app.updater_builder()
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .map_err(|_| "UPDATE_NOT_CONFIGURED".to_string())?
            .check()
            .await
            .map_err(|e| match e {
                tauri_plugin_updater::Error::Reqwest(_)
                | tauri_plugin_updater::Error::Network(_) => "UPDATE_OFFLINE".to_string(),
                _ => "UPDATE_CHECK_FAILED".to_string(),
            })?;
    let mut slot = pending.0.lock().await;
    *slot = found.clone();
    Ok(match found {
        None => UpdateCheck::Current { current },
        Some(u) => UpdateCheck::Available {
            current,
            version: u.version.clone(),
            notes: u.body.clone(),
            published: u
                .raw_json
                .get("pub_date")
                .and_then(|v| v.as_str())
                .map(str::to_owned),
        },
    })
}

/// Installs the release the administrator reviewed. Order: confirm the
/// session is an active super administrator, download and verify the signed
/// package, stop the API after in-flight requests finish, write a verified
/// local safety snapshot, then start the installer, which closes and reopens
/// Thalas. Any failure before the installer starts leaves the app running.
#[tauri::command]
async fn install_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, App>,
    pending: tauri::State<'_, PendingUpdate>,
    token: String,
    version: String,
) -> Result<(), String> {
    use thalas::core::update;
    if !updates_enabled() {
        return Err("UPDATE_DISABLED".into());
    }
    let actor = update::authorize(&state, &token)
        .await
        .map_err(|e| e.1.to_string())?;
    let release = pending
        .0
        .lock()
        .await
        .clone()
        .filter(|u| u.version == version)
        .ok_or("UPDATE_CHANGED")?;
    let bytes = release
        .download(|_, _| {}, || {})
        .await
        .map_err(|e| match e {
            tauri_plugin_updater::Error::Reqwest(_) | tauri_plugin_updater::Error::Network(_) => {
                "UPDATE_OFFLINE".to_string()
            }
            _ => "UPDATE_SIGNATURE_INVALID".to_string(),
        })?;
    // A session may expire or be revoked during a large download.
    let confirmed = update::authorize(&state, &token)
        .await
        .map_err(|e| e.1.to_string())?;
    if confirmed != actor {
        return Err("FORBIDDEN".into());
    }
    update::prepare(&state, &actor, &release.version)
        .await
        .map_err(|e| match e.1 {
            "RESTARTING" => "RESTARTING".to_string(),
            _ => "UPDATE_BACKUP_FAILED".to_string(),
        })?;
    let _ = state.policy.checkpoint();
    // On Windows a successful install starts the installer and exits this
    // process; the installer reopens Thalas when it finishes.
    if release.install(bytes).is_err() {
        update::reopen(&state);
        return Err("UPDATE_INSTALL_FAILED".into());
    }
    app.restart();
}

fn reject_forgery(handle: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use tauri_plugin_updater::UpdaterExt;
    let key = STANDARD.encode(format!(
        "untrusted comment: demo\n{}",
        STANDARD.encode([b"Ed".as_slice(), &[1; 40]].concat())
    ));
    let sig = STANDARD.encode(format!(
        "untrusted comment: demo\n{}\ntrusted comment: demo\n{}",
        STANDARD.encode([b"Ed".as_slice(), &[1; 72]].concat()),
        STANDARD.encode([1; 64])
    ));
    let u = handle
        .updater_builder()
        .target("demo")
        .endpoints(vec!["https://example.invalid/update".parse()?])?
        .pubkey(key)
        .build()?;
    let m = serde_json::json!({"version":"99.0.0","platforms":{"demo":{"url":"https://example.invalid/package","signature":sig}}});
    let update = u.restore_update(m)?.ok_or("missing test update")?;
    if update.verify(b"forged package").is_ok() {
        return Err("forged update accepted".into());
    }
    println!("PASS forged update rejected");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn review_cannot_open_standard_or_preview_storage() {
        assert_eq!(
            storage_namespace(REVIEW_ID, true, false).unwrap(),
            REVIEW_ID
        );
        assert!(storage_namespace(STANDARD_ID, true, false).is_err());
        assert!(storage_namespace(REVIEW_ID, false, false).is_err());
        assert!(storage_namespace(REVIEW_ID, true, true).is_err());
        assert_ne!(
            storage_namespace(STANDARD_ID, false, true).unwrap(),
            REVIEW_ID
        );
        assert_eq!(
            storage_namespace(STANDARD_ID, false, false).unwrap(),
            STANDARD_ID
        );
    }
}
