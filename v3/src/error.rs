use crate::*;

/// Never forward CLI diagnostics verbatim. They can include tokens, customer
/// data, URLs or an entire echoed request.
#[derive(Debug, serde::Serialize)]
pub struct Failure {
    error: String,
    code: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    status: Option<u16>,
    outcome: &'static str,
}

impl From<String> for Failure {
    fn from(error: String) -> Self {
        Self {
            error,
            code: "MCP_ERROR",
            status: None,
            outcome: "failed",
        }
    }
}
impl From<&str> for Failure {
    fn from(message: &str) -> Self {
        message.to_owned().into()
    }
}
impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(&self.error)
    }
}
impl std::error::Error for Failure {}

impl Failure {
    pub fn interrupted(code: &'static str, write: bool) -> Self {
        Self::new(code, None, "Execution interrupted.", write)
    }

    pub fn new(code: &'static str, status: Option<u16>, message: &str, uncertain: bool) -> Self {
        let mut error = message.to_owned();
        if uncertain {
            error.push_str(" The operation may have completed. Check Vapi state or call history before retrying.")
        }
        Self {
            error,
            code,
            status,
            outcome: if uncertain { "uncertain" } else { "failed" },
        }
    }

    pub fn cli(exit: Option<i32>, diagnostic: &[u8], write: bool) -> Self {
        // Only exit 1 represents an API response. Other codes can include
        // synthetic HTTP numbers (e.g. a local argument error uses 400).
        let envelope = serde_json::from_slice::<Value>(diagnostic).unwrap_or(Value::Null);
        let e = &envelope["error"];
        let status = e["code"]
            .as_u64()
            .filter(|n| (400..600).contains(n) && exit == Some(1))
            .map(|n| n as u16);
        let (code, message) = match (exit, status) {
            (Some(2), _) | (_, Some(401)) => (
                "AUTHENTICATION",
                "Check VAPI_TOKEN or sign in again with vapi auth login.",
            ),
            (Some(3), _) | (_, Some(400 | 422)) => (
                "VALIDATION",
                "Check required fields, types and allowed values with learn schema.",
            ),
            (_, Some(402)) => (
                "PAYMENT_REQUIRED",
                "Check the organization's balance and billing settings.",
            ),
            (_, Some(403)) => (
                "FORBIDDEN",
                "Check permissions for this organization and operation.",
            ),
            (_, Some(404)) => (
                "NOT_FOUND",
                "Verify the resource ID and active organization.",
            ),
            (_, Some(408)) => ("TIMEOUT", "Vapi timed out."),
            (_, Some(409)) => (
                "CONFLICT",
                "Read the current resource and reconcile the conflicting change.",
            ),
            (_, Some(429)) => ("RATE_LIMITED", "Wait for the rate limit to reset."),
            (_, Some(500..)) => ("UPSTREAM", "Vapi is temporarily unavailable."),
            (_, Some(_)) => ("API_ERROR", "Vapi rejected the request."),
            (Some(5), _) if e["reason"] == "networkError" => {
                ("NETWORK", "Check connectivity to Vapi.")
            }
            _ => (
                "CLI_ERROR",
                "The Vapi CLI failed. Check the installed version and configuration.",
            ),
        };
        let uncertain = write
            && !matches!(exit, Some(2..=4))
            && matches!(status, None | Some(408 | 429 | 500..));
        Self::new(code, status, message, uncertain)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn errors_do_not_echo_untrusted_text() {
        for (exit, status, code, uncertain) in [
            (1, 422, "VALIDATION", false),
            (1, 429, "RATE_LIMITED", true),
            (1, 503, "UPSTREAM", true),
            (2, 401, "AUTHENTICATION", false),
            (3, 400, "VALIDATION", false),
            (5, 500, "NETWORK", true),
        ] {
            let bytes=json!({"error":{"code":status,"reason":"networkError","message":"secret","details":{"key":"secret"}}}).to_string();
            let f = Failure::cli(Some(exit), bytes.as_bytes(), true);
            assert_eq!(f.code, code);
            assert_eq!(f.status, (exit == 1).then_some(status));
            assert_eq!(f.outcome == "uncertain", uncertain);
            assert!(!json!(f).to_string().contains("secret"));
            assert_eq!(
                Failure::cli(Some(exit), bytes.as_bytes(), false).outcome,
                "failed"
            );
        }
        assert_eq!(Failure::cli(None, b"invalid", true).outcome, "uncertain");
    }
}
