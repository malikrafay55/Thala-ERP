#[test]
fn manager_defaults() {
    let m = crate::core::rbac::defaults(false);
    assert_eq!(m.len(), 16);
    assert_eq!(m["administration"], "none");
}
