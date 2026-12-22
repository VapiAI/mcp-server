use crate::*;

const MASK: &str = "[redacted]";

pub fn contains_placeholder(value: &Value) -> bool {
    match value {
        Value::String(s) => {
            s.contains(MASK)
                || s.contains("[REDACTED]")
                || s.to_ascii_lowercase().contains("%5bredacted%5d")
        }
        Value::Array(a) => a.iter().any(contains_placeholder),
        Value::Object(o) => o.values().any(contains_placeholder),
        _ => false,
    }
}

fn sensitive(key: &str) -> bool {
    let key = key.to_ascii_lowercase().replace(['-', '_'], "");
    matches!(key.as_str(), "credential" | "sig" | "auth" | "key")
        || [
            "secret",
            "password",
            "passwd",
            "apikey",
            "subscriptionkey",
            "authorization",
            "token",
            "privatekey",
            "headers",
            "signature",
            "cookie",
        ]
        .iter()
        .any(|s| key.ends_with(s))
}

// Mask the whole URL when it contains userinfo or a signed query. A partial
// URL could be mistaken for a usable webhook destination during an edit.
fn credential_url(text: &str) -> bool {
    if !text.trim_start().to_ascii_lowercase().starts_with("http") {
        return false;
    }
    reqwest::Url::parse(text).is_ok_and(|url| {
        !url.username().is_empty()
            || url.password().is_some()
            || url.query_pairs().any(|(key, _)| sensitive(&key))
    })
}

pub fn apply(value: &mut Value) {
    match value {
        Value::Object(map) => {
            for (key, v) in map {
                if sensitive(key) {
                    *v = json!(MASK)
                } else {
                    apply(v)
                }
            }
        }
        Value::Array(a) => a.iter_mut().for_each(apply),
        Value::String(s) if credential_url(s) => *s = MASK.into(),
        _ => {}
    }
}

#[test]
fn masks_credentials_but_keeps_ids() {
    let mut v = json!({"credentialId":"id","links":["https://user:pass@example.org","https://example.org?X-Amz-Signature=private","https://example.org?api%4Bey=private"],"server":{"headers":{"X-Custom":"private"}}});
    apply(&mut v);
    assert_eq!(v["credentialId"], "id");
    assert_eq!(v["links"], json!([MASK, MASK, MASK]));
    assert!(contains_placeholder(&v));
    assert!(!v.to_string().contains("private"));
}
