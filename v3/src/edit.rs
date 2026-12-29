// Narrow read-modify-write operations. Plain body updates retain API semantics.
use crate::*;

#[derive(serde::Deserialize, schemars::JsonSchema)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Edit {
    /// assistants.update only. Append this exact suffix including any leading newline to the sole system message.
    AppendSystemPrompt(String),
    /// assistants.update only. Change these settings on the current model, retaining messages and other settings.
    ModelSettings {
        max_tokens: Option<std::num::NonZeroU32>,
        reasoning_effort: Option<String>,
    },
    /// tools.update only. Replace only the description of a function tool.
    FunctionDescription(String),
}

pub fn schema(catalog: &cli::Catalog) -> Option<Value> {
    let mut schema = json!(schemars::schema_for!(Edit));
    if !catalog.is_scoped() {
        return Some(schema);
    }
    let model_edit = assistant::can_preserve_messages(catalog);
    let function_edit =
        catalog.allows("tools.update", "write") && catalog.allows("tools.get", "read");
    let variants = schema.get_mut("oneOf")?.as_array_mut()?;
    variants.retain(|variant| {
        let props = &variant["properties"];
        (model_edit
            && (props.get("appendSystemPrompt").is_some() || props.get("modelSettings").is_some()))
            || (function_edit && props.get("functionDescription").is_some())
    });
    (!variants.is_empty()).then_some(schema)
}

impl Edit {
    pub async fn prepare(
        self,
        catalog: &cli::Catalog,
        op: &str,
        params: &Value,
    ) -> Result<Value, Failure> {
        let (get, field) = match (&self, op) {
            (Self::AppendSystemPrompt(s), "assistants.update") if valid_text(s) => {
                ("assistants.get", "model")
            }
            (
                Self::ModelSettings {
                    max_tokens,
                    reasoning_effort,
                },
                "assistants.update",
            ) if (max_tokens.is_some() || reasoning_effort.is_some())
                && reasoning_effort.as_deref().is_none_or(valid_text) =>
            {
                ("assistants.get", "model")
            }
            (Self::FunctionDescription(s), "tools.update") if valid_text(s) => {
                ("tools.get", "function")
            }
            _ => return Err("Choose one nonempty edit matching the operation".into()),
        };
        if params.as_object().is_none_or(|p| p.len() != 1) || !params["id"].is_string() {
            return Err("Provide only params.id for an edit".into());
        }
        let mut saved = catalog.prepare_read(get, params)?.send().await?;
        if saved["id"] != params["id"]
            || !saved[field].is_object()
            || (field == "function" && saved["type"] != "function")
        {
            return Err("Cannot verify edit target. No update sent.".into());
        }
        let mut section = saved[field].take();
        redact::apply(&mut section);
        if redact::contains_placeholder(&section) {
            return Err("Cannot copy sensitive or redacted fields. No update sent.".into());
        }
        match self {
            Self::AppendSystemPrompt(suffix) => append(&mut section, &suffix)?,
            Self::ModelSettings {
                max_tokens,
                reasoning_effort,
            } => {
                if let Some(tokens) = max_tokens {
                    section["maxTokens"] = json!(tokens);
                }
                if let Some(effort) = reasoning_effort {
                    section["reasoningEffort"] = json!(effort);
                }
            }
            Self::FunctionDescription(description) => section["description"] = json!(description),
        }
        Ok(json!({(field):section}))
    }
}

fn valid_text(text: &str) -> bool {
    !text.trim().is_empty() && !redact::contains_placeholder(&json!(text))
}

fn append(model: &mut Value, suffix: &str) -> Result<(), Failure> {
    let mut systems = model["messages"]
        .as_array_mut()
        .ok_or("Missing messages")?
        .iter_mut()
        .filter(|m| m["role"] == "system");
    let message = systems.next().ok_or("Missing system message")?;
    if systems.next().is_some() {
        return Err(
            "Multiple system messages. Choose the message explicitly using body.model.".into(),
        );
    }
    let Some(Value::String(content)) = message.get_mut("content") else {
        return Err("Expected a text system prompt".into());
    };
    if content.ends_with(suffix) {
        return Err("Prompt already ends with this suffix. No update sent.".into());
    }
    content.push_str(suffix);
    Ok(())
}

#[test]
fn ambiguous_or_nontext_prompts_are_unchanged() {
    let system = json!({"role":"system","content":"first"});
    for messages in [
        json!([]),
        json!([system, system]),
        json!([{"role":"system","content":[]}]),
        json!([system]),
    ] {
        let mut model = json!({"messages":messages});
        assert!(append(&mut model, "first").is_err());
        assert_eq!(model["messages"], messages);
    }
}
