fn main() {
    // Vendored OpenSSL ships static objects without separate MSVC debug symbols.
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        println!("cargo:rustc-link-arg=/IGNORE:4099");
    }
    // Desktop commands must be granted explicitly in capabilities/. Business
    // operations stay on the loopback API.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["check_for_update", "install_update"]),
    ))
    .expect("failed to run tauri-build");
}
