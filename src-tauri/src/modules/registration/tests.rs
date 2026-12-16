use super::service::*;
#[test]
fn normalization() {
    assert_eq!(digits("03-012 34"), "0301234");
    assert_eq!(normalized("  A  B  "), "a b");
}
