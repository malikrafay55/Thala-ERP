use base64::{engine::general_purpose::STANDARD, Engine};
use ring::{
    rand::SystemRandom,
    signature::{Ed25519KeyPair, KeyPair},
};
use std::{fs, io::Write, path::Path};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
fn write_new(path: &Path, data: &[u8]) -> Result<()> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut f = options.open(path)?;
    f.write_all(data)?;
    f.sync_all()?;
    Ok(())
}
/// Reads the signing key only when other users cannot read it. On Windows the
/// key must sit in a folder restricted to the signing account; the ACL is not
/// inspected here.
fn read_private(path: &Path) -> Result<Vec<u8>> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(path)?.permissions().mode();
        if mode & 0o077 != 0 {
            return Err(
                "private key file is readable by other users; restrict it to the owner".into(),
            );
        }
    }
    Ok(fs::read(path)?)
}
fn run(args: &[String]) -> Result<()> {
    match args {
        [cmd, key] if cmd == "keygen" => {
            let der = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new())
                .map_err(|_| "key generation")?;
            let pair = Ed25519KeyPair::from_pkcs8(der.as_ref()).map_err(|_| "key format")?;
            write_new(Path::new(key), der.as_ref())?;
            println!("{}", hex::encode(pair.public_key().as_ref()));
        }
        [cmd, key, input, out] if cmd == "sign" => {
            let pair = Ed25519KeyPair::from_pkcs8(&read_private(Path::new(key))?)
                .map_err(|_| "key format")?;
            let mut data: serde_json::Value = serde_json::from_slice(&fs::read(input)?)?;
            let fields = data.as_object_mut().ok_or("license object required")?;
            for field in ["machine_id", "organization", "logo", "license_id"] {
                if fields
                    .get(field)
                    .and_then(|x| x.as_str())
                    .is_none_or(|s| s.trim().is_empty())
                {
                    return Err("required license field".into());
                }
            }
            let modules = fields
                .get("modules")
                .and_then(|m| m.as_array())
                .ok_or("modules required")?;
            let known = [
                "registration",
                "profile",
                "transfusions",
                "labs",
                "consultations",
                "medicines",
                "aid",
                "demand",
                "blood_donors",
                "alerts",
                "locations",
                "dashboard",
                "donations",
                "accounting",
                "hr",
                "administration",
            ];
            if modules
                .iter()
                .any(|m| !known.contains(&m.as_str().unwrap_or_default()))
            {
                return Err("unknown module".into());
            }
            let logo = STANDARD.decode(fields["logo"].as_str().ok_or("logo required")?)?;
            let org = fields["organization"]
                .as_str()
                .ok_or("organization required")?;
            if logo.len() > 262144
                || !logo.starts_with(b"\x89PNG\r\n\x1a\n")
                || org.len() > 160
                || org.chars().any(char::is_control)
                || fields.get("renewal_on").is_some_and(|v| {
                    !v.is_null()
                        && v.as_str()
                            .is_none_or(|s| s.parse::<chrono::NaiveDate>().is_err())
                })
                || fields.keys().any(|k| {
                    !matches!(
                        k.as_str(),
                        "license_id"
                            | "machine_id"
                            | "organization"
                            | "logo"
                            | "modules"
                            | "renewal_on"
                            | "issued_at"
                    )
                })
            {
                return Err("invalid grant fields".into());
            }
            fields.insert("issued_at".into(), chrono::Utc::now().timestamp().into());
            let payload = data.to_string();
            let signature = hex::encode(pair.sign(payload.as_bytes()).as_ref());
            write_new(
                Path::new(out),
                serde_json::json!({"payload":payload,"signature":signature})
                    .to_string()
                    .as_bytes(),
            )?;
        }
        _ => {
            return Err(
                "license-gen keygen PRIVATE.der | sign PRIVATE.der INPUT.json OUTPUT.lic".into(),
            )
        }
    }
    Ok(())
}
fn main() -> Result<()> {
    run(&std::env::args().skip(1).collect::<Vec<_>>())
}
#[test]
fn signer_roundtrip_without_overwrite() {
    let d = tempfile::tempdir().unwrap();
    let path = |n: &str| d.path().join(n).to_str().unwrap().to_owned();
    let k = path("key");
    let input = path("input");
    let out = path("out");
    let cmd = ["keygen".to_owned(), k.clone()];
    run(&cmd).unwrap();
    assert!(run(&cmd).is_err());
    fs::write(&input,br#"{"license_id":"sample","machine_id":"demo","organization":"Test","logo":"demo","modules":[]}"#).unwrap();
    assert!(run(&["sign".into(), k.clone(), input.clone(), out.clone()]).is_err());
    assert!(!Path::new(&out).exists());
    fs::write(&input,br#"{"license_id":"sample","machine_id":"demo","organization":"Test","logo":"iVBORw0KGgo=","modules":["profile"]}"#).unwrap();
    run(&["sign".into(), k.clone(), input, out.clone()]).unwrap();
    let data: serde_json::Value = serde_json::from_slice(&fs::read(out).unwrap()).unwrap();
    let pair = Ed25519KeyPair::from_pkcs8(&fs::read(k).unwrap()).unwrap();
    let public = ring::signature::UnparsedPublicKey::new(
        &ring::signature::ED25519,
        pair.public_key().as_ref(),
    );
    let sig = hex::decode(data["signature"].as_str().unwrap()).unwrap();
    public
        .verify(data["payload"].as_str().unwrap().as_bytes(), &sig)
        .unwrap();
    assert!(public.verify(b"changed", &sig).is_err())
}
#[cfg(unix)]
#[test]
fn signing_refuses_a_key_file_other_users_can_read() {
    use std::os::unix::fs::PermissionsExt;
    let d = tempfile::tempdir().unwrap();
    let path = |n: &str| d.path().join(n).to_str().unwrap().to_owned();
    let input = path("input");
    fs::write(&input,br#"{"license_id":"sample","machine_id":"demo","organization":"Test","logo":"iVBORw0KGgo=","modules":["profile"]}"#).unwrap();
    // Dummy content: the permission check runs before the key is parsed.
    let dummy = path("dummy.der");
    fs::write(&dummy, b"dummy key material for a permission test").unwrap();
    for mode in [0o644, 0o640, 0o604, 0o660] {
        fs::set_permissions(&dummy, fs::Permissions::from_mode(mode)).unwrap();
        let err = run(&["sign".into(), dummy.clone(), input.clone(), path("out")]).unwrap_err();
        assert!(
            err.to_string().contains("readable by other users"),
            "{mode:o}"
        );
    }
    fs::set_permissions(&dummy, fs::Permissions::from_mode(0o600)).unwrap();
    let err = run(&["sign".into(), dummy.clone(), input.clone(), path("out")]).unwrap_err();
    assert_eq!(err.to_string(), "key format");
    assert!(!Path::new(&path("out")).exists());
    // A generated key is private, and loosening it stops signing.
    let key = path("key");
    run(&["keygen".to_owned(), key.clone()]).unwrap();
    assert_eq!(
        fs::metadata(&key).unwrap().permissions().mode() & 0o777,
        0o600
    );
    run(&["sign".into(), key.clone(), input.clone(), path("ok")]).unwrap();
    assert_eq!(
        fs::metadata(path("ok")).unwrap().permissions().mode() & 0o777,
        0o600
    );
    fs::set_permissions(&key, fs::Permissions::from_mode(0o644)).unwrap();
    assert!(run(&["sign".into(), key, input, path("late")]).is_err());
    assert!(!Path::new(&path("late")).exists());
}
