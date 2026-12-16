#[test]
fn whitelist() {
    assert!(super::repo::parent("users").is_err());
}
