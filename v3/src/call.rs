use crate::*;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Dial {
    assistant_id: String,
    phone_number_id: String,
    number: String,
    caller_name: String,
    first_message: Option<String>,
    scheduled_at: Option<String>,
}

fn text(v: &Value) -> Result<String, String> {
    let parts = match v {
        Value::Null => return Ok(String::new()),
        Value::Array(a) => a.as_slice(),
        _ => std::slice::from_ref(v),
    };
    let mut out = vec![];
    for part in parts {
        let s = part.as_str().ok_or("Expected text greeting")?.trim();
        let lower = s.to_ascii_lowercase();
        if lower.starts_with("http://") || lower.starts_with("https://") {
            return Err("Audio openers cannot carry the required disclosure".into());
        }
        if !s.is_empty() {
            out.push(s)
        }
    }
    Ok(out.join(" "))
}

const UNVERIFIED_VOICEMAIL: &str = "Cannot verify voicemail for this assistant version. Choose a published version with verifiable voicemail.";

fn voicemail_items(value: &Value) -> Result<&[Value], &'static str> {
    match value {
        Value::Null => Ok(&[]),
        Value::Array(items) => Ok(items),
        _ => Err(UNVERIFIED_VOICEMAIL),
    }
}

fn inline_tool_allows_voicemail_check(tool: &Value) -> bool {
    tool["type"]
        .as_str()
        .is_some_and(|kind| !matches!(kind, "" | "voicemail" | "mcp"))
}

fn voicemail_text(assistant: &Value) -> Result<String, String> {
    let model = &assistant["model"];
    if (!model.is_null() && !model.is_object())
        || !voicemail_items(&model["toolIds"])?.is_empty()
        || !voicemail_items(&model["toolRefs"])?.is_empty()
        || !voicemail_items(&model["tools"])?
            .iter()
            .all(inline_tool_allows_voicemail_check)
    {
        return Err(UNVERIFIED_VOICEMAIL.into());
    }
    for hook in voicemail_items(&assistant["hooks"])? {
        if !hook.is_object() {
            return Err(UNVERIFIED_VOICEMAIL.into());
        }
        for action in voicemail_items(&hook["do"])? {
            if !action.is_object()
                || !action["toolId"].is_null()
                || (!action["tool"].is_null()
                    && !inline_tool_allows_voicemail_check(&action["tool"]))
            {
                return Err(UNVERIFIED_VOICEMAIL.into());
            }
        }
    }
    text(&assistant["voicemailMessage"])
}

impl Dial {
    fn build(self, assistant: &Value, version: &str) -> Result<Value, String> {
        if !assistant.is_object() {
            return Err("Could not verify assistant".into());
        }
        let name = self.caller_name.trim();
        if !(2..=120).contains(&name.encode_utf16().count())
            || name.contains(['{', '}', '<', '>'])
            || name.chars().any(char::is_control)
        {
            return Err("Ask who the call is on behalf of. Supply a plain callerName.".into());
        }
        let disclose = |s: String| -> Result<String, String> {
            let message = format!("This is an AI assistant calling on behalf of {name}. {s}");
            if message.encode_utf16().count() > 1000 {
                return Err("Shorten the message including disclosure to 1000 characters".into());
            }
            Ok(message.trim_end().to_owned())
        };
        let greeting = text(
            &self
                .first_message
                .map(Value::String)
                .unwrap_or_else(|| assistant["firstMessage"].clone()),
        )?;
        if greeting.encode_utf16().count() > 1000 {
            return Err("Greeting too long".into());
        }
        let consent = &assistant["compliancePlan"]["recordingConsentPlan"];
        let mut overrides = json!({"firstMessageMode":"assistant-speaks-first","firstMessageInterruptionsEnabled":false});
        if consent.is_null() {
            overrides["firstMessage"] = json!(disclose(greeting)?);
        } else {
            let kind = consent["type"]
                .as_str()
                .ok_or("Invalid recording consent plan")?;
            overrides["firstMessage"] = json!(greeting);
            overrides["compliancePlan"] = json!({"recordingConsentPlan":{"type":kind,"message":disclose(text(&consent["message"])?)?}});
        }
        let voicemail = voicemail_text(assistant)?;
        if !voicemail.is_empty() {
            overrides["voicemailMessage"] = json!(disclose(voicemail)?);
        }
        let mut dto = json!({
            "assistantId": self.assistant_id,
            "assistantVersion": version,
            "phoneNumberId": self.phone_number_id,
            "customer": {"number": self.number},
            "assistantOverrides": overrides,
        });
        if let Some(at) = self.scheduled_at {
            dto["schedulePlan"] = json!({"earliestAt":at});
        }
        Ok(dto)
    }
}

pub async fn prepare(catalog: &cli::Catalog, body: Value) -> Result<Value, Failure> {
    let dial:Dial=serde_json::from_value(body).map_err(|_|"Use assistantId, phoneNumberId, number, callerName and optional firstMessage or scheduledAt only")?;
    if !cli::valid_id(&dial.phone_number_id)
        || !dial.number.starts_with('+')
        || !(8..=16).contains(&dial.number.len())
        || !dial.number[1..].bytes().all(|b| b.is_ascii_digit())
    {
        return Err("Provide phoneNumberId and an E.164 number".into());
    }
    let saved = catalog.assistant(&dial.assistant_id).await?;
    if saved["id"] != dial.assistant_id {
        return Err("Assistant lookup mismatch".into());
    }
    let version = saved["latestVersion"]
        .as_str()
        .filter(|version| {
            version
                .strip_prefix('v')
                .and_then(|number| number.as_bytes().split_first())
                .is_some_and(|(first, rest)| {
                    (b'1'..=b'9').contains(first) && rest.iter().all(u8::is_ascii_digit)
                })
        })
        .ok_or("Calls require a published assistant version")?;
    let org_id = saved["orgId"]
        .as_str()
        .filter(|id| !id.is_empty())
        .ok_or("Published assistant version requires a verified organization")?;
    let mut url = reqwest::Url::parse(
        &std::env::var("VAPI_BASE_URL").unwrap_or_else(|_| "https://api.vapi.ai".into()),
    )
    .map_err(|_| "Invalid API URL")?;
    url.path_segments_mut()
        .map_err(|_| "Invalid API URL")?
        .pop_if_empty()
        .extend(["assistant", &dial.assistant_id, "versions", version]);
    let token = std::env::var("VAPI_TOKEN")
        .map_err(|_| "Set VAPI_TOKEN to verify published assistant versions")?;
    let assistant = http()
        .get(url)
        .bearer_auth(token)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| "Cannot read published version")?
        .json::<Value>()
        .await
        .map_err(|_| "Invalid published version")?;
    if assistant["assistantId"] != dial.assistant_id
        || assistant["version"] != version
        || assistant["orgId"] != org_id
        || !assistant["deletedAt"].is_null()
    {
        return Err("Published assistant version lookup mismatch or deleted version".into());
    }
    dial.build(&assistant, version).map_err(Into::into)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn dial() -> Dial {
        Dial {
            assistant_id: "assistant".into(),
            phone_number_id: "phone".into(),
            number: "+14155550166".into(),
            caller_name: "Ava".into(),
            first_message: None,
            scheduled_at: Some("2027-01-01T00:00:00Z".into()),
        }
    }
    #[test]
    fn pinned_consent_precedes_greeting() {
        let saved = json!({"firstMessage":["Hello","there"],"voicemailMessage":"Call back.","compliancePlan":{"recordingConsentPlan":{"type":"stay-on-line","message":"Recording."}}});
        let dto = dial().build(&saved, "v1").unwrap();
        assert_eq!(dto["assistantVersion"], "v1");
        let overrides = &dto["assistantOverrides"];
        assert_eq!(
            overrides["voicemailMessage"],
            "This is an AI assistant calling on behalf of Ava. Call back."
        );
        assert_eq!(overrides["firstMessage"], "Hello there");
        assert_eq!(
            overrides["compliancePlan"]["recordingConsentPlan"]["message"],
            "This is an AI assistant calling on behalf of Ava. Recording."
        );
    }
    #[test]
    fn reject_audio_templates_and_overlong_openers() {
        for message in [" HTTPS://example.org/audio".into(), "x".repeat(990)] {
            assert!(
                dial()
                    .build(&json!({"voicemailMessage":message}), "v1")
                    .is_err()
            );
            assert!(
                dial()
                    .build(&json!({"firstMessage":message}), "v1")
                    .is_err()
            );
        }
        let mut d = dial();
        d.caller_name = "{{user}}".into();
        assert!(d.build(&json!({}), "v1").is_err());
    }
}
