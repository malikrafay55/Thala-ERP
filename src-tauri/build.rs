fn main() {
    // Vendored OpenSSL ships static objects without separate MSVC debug symbols.
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        println!("cargo:rustc-link-arg=/IGNORE:4099");
    }
    tauri_build::build()
}
