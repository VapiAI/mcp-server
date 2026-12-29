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

// Echo only a bounded field path and a known constraint. The rest of a
// validator message may include submitted values or credentials.
fn validation_hint(error: &Value) -> Option<String> {
    let detail = &error["details"]["message"];
    let messages = detail
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_else(|| std::slice::from_ref(detail));
    messages
        .iter()
        .chain([&error["message"]])
        .filter_map(Value::as_str)
        .find_map(|line| {
            let cli = line.strip_prefix("Request body failed schema validation:\n- ");
            let (field, reason) = match cli {
                Some(detail) => detail.lines().next()?.split_once(": ")?,
                None => line.split_once(' ')?,
            };
            if field.is_empty()
                || field.len() > 96
                || !field
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._[]".contains(&b))
            {
                return None;
            }
            if cli.is_some() {
                return cli_constraint(reason).map(|hint| format!("{field} {hint}."));
            }
            let constraint = [
                "must be one of",
                "must be a number",
                "must be an integer",
                "must be a string",
                "must be a boolean",
                "must be an array",
                "must be an object",
                "must be a valid",
                "should not be empty",
                "is required",
                "must not be empty",
            ]
            .into_iter()
            .find(|c| reason.starts_with(c))?;
            let hint = match constraint {
                "must be one of" => "must match an allowed value",
                "must be a valid" => "has an invalid format",
                other => other,
            };
            Some(format!(
                "{field} {hint}. Check learn schema for this field."
            ))
        })
}

// The CLI prints rejected inputs in its diagnostics. Only retain schema limits
// or a recognized JSON type, never the submitted value.
fn cli_constraint(reason: &str) -> Option<String> {
    if let Some(expected) = reason.strip_prefix("Expected type '") {
        let (kind, _) = expected.split_once("', found ")?;
        if matches!(
            kind,
            "string" | "number" | "integer" | "boolean" | "array" | "object"
        ) {
            return Some(format!("requires a value of type {kind}"));
        }
    }
    for (delimiter, rule) in [
        (" is greater than the maximum of ", "must be at most"),
        (" is less than the minimum of ", "must be at least"),
    ] {
        if let Some((_, limit)) = reason.split_once(delimiter) {
            let limit = limit.parse::<i64>().ok()?;
            return Some(format!("{rule} {limit}"));
        }
    }
    None
}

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
        if code == "VALIDATION"
            && let Some(hint) = validation_hint(e)
        {
            return Self::new(code, status, &hint, false);
        }
        Self::new(code, status, message, uncertain)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validation_hints_only_echo_field_and_constraint() {
        let bytes = json!({"error":{"code":400,"message":"Bad Request","details":{"message":["voice.voiceId must be one of: private, secret"]}}}).to_string();
        let f = Failure::cli(Some(1), bytes.as_bytes(), true);
        assert_eq!(
            f.error,
            "voice.voiceId must match an allowed value. Check learn schema for this field."
        );
    }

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
