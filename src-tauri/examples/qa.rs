//! Isolated browser test fixture. Never opens desktop data.
#[tokio::main]
async fn main() {
    let dir = tempfile::tempdir().unwrap();
    use std::sync::Arc;
    use thalas::core::{
        backup::{Config, Runtime},
        licensing::Policy,
    };
    let (root, db_key) = fixed_folder().unwrap_or_else(|| {
        (
            dir.path().to_owned(),
            hex::encode(rand::random::<[u8; 32]>()),
        )
    });
    let mut s = thalas::App::new(
        thalas::core::db::open(&root.join("clinic.db"), &db_key)
            .await
            .unwrap(),
        thalas::core::storage::LocalFsStorage::new(root.join("media"), &db_key).unwrap(),
    );
    #[cfg(debug_assertions)]
    if std::env::var_os("TEST_NATIVE_CSV").is_none() {
        s.qa_csv_dir = Some(
            std::env::var_os("QA_CSV_DIR")
                .map(std::path::PathBuf::from)
                .unwrap_or_else(|| root.clone()),
        );
    }
    s.backup = Arc::new(Runtime::configured(
        Config {
            root,
            db_key,
            recovery: rand::random(),
        },
        Default::default(),
        None,
    ));
    if let Ok(k) = std::env::var("QA_PUBLIC") {
        s.policy = Arc::new(Policy::new(
            None,
            "demo".into(),
            hex::decode(k).unwrap(),
            vec![],
            &[],
            true,
        ));
    }
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = listener.local_addr().unwrap().to_string();
    println!("{host} {}", s.setup);
    // Matches the Vite port the e2e modes use (E2E_PORT, default 5173).
    let origin: &'static str = format!(
        "http://localhost:{}",
        std::env::var("E2E_PORT").unwrap_or_else(|_| "5173".into())
    )
    .leak();
    axum::serve(listener, thalas::router(s, host, origin))
        .await
        .unwrap()
}
/// Debug builds only: QA_ROOT and QA_DB_KEY (64 hex characters) reopen one
/// data folder across runs and builds, for the large-data upgrade test.
/// Without them every run gets a fresh temporary folder and key.
fn fixed_folder() -> Option<(std::path::PathBuf, String)> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let root = std::path::PathBuf::from(std::env::var_os("QA_ROOT")?);
    std::fs::create_dir_all(&root).unwrap();
    Some((
        root,
        std::env::var("QA_DB_KEY").expect("QA_ROOT needs QA_DB_KEY"),
    ))
}
