use crate::*;

const MODEL_WARNING: &str = r#"assistants.update replaces body.model. To keep the system prompt, set top-level "preserveMessages":true and omit body.model.messages. Include all other model settings you want to keep. To edit the system prompt, use read with {"operation":"assistants.get","params":{"id":"ASSISTANT_ID"},"pointer":"/model/messages","offset":0}. Continue via result.page with resultId as params.id, same pointer and offset=nextOffset until null. Join data chunks, parse JSON and send all edited messages, keeping other roles."#;

pub fn can_preserve_messages(catalog: &cli::Catalog) -> bool {
    !catalog.is_scoped()
        || (catalog.allows("assistants.update", "write")
            && catalog.allows("assistants.get", "read"))
}

pub fn model_warning(catalog: &cli::Catalog) -> &'static str {
    if !catalog.is_scoped() {
        MODEL_WARNING
    } else if can_preserve_messages(catalog) {
        "Replacing body.model can erase the system prompt and other settings. To keep saved messages, set preserveMessages to true and omit body.model.messages. Supply every other model setting you want to keep."
    } else {
        "Replacing body.model can erase the system prompt and other settings. Omit body.model if it is unchanged. When replacing it, supply all messages and settings you want to keep."
    }
}

/// Only pass through messages. All other model fields retain API replacement semantics.
pub async fn prepare_update(
    catalog: &cli::Catalog,
    params: &Value,
    body: &mut Value,
    preserve: bool,
) -> Result<(), Failure> {
    let Some(model) = body.get_mut("model") else {
        return if preserve {
            Err("preserveMessages requires body.model".into())
        } else {
            Ok(())
        };
    };
    let messages = model.get("messages");
    if !model.is_object() || (!preserve && !messages.is_some_and(Value::is_array)) {
        return Err(Failure::new(
            "MESSAGES_REQUIRED",
            None,
            model_warning(catalog),
            false,
        ));
    }
    if !preserve {
        return Ok(());
    }
    if messages.is_some() {
        return Err("Omit body.model.messages when preserveMessages is true, or remove preserveMessages to replace messages.".into());
    }

    let id = params["id"].as_str().ok_or("Missing params.id")?;
    let mut saved = catalog.assistant(id).await?;
    if saved["id"] != id || !saved["model"].is_object() {
        return Err("Cannot verify the saved assistant model. No update sent.".into());
    }
    // An assistant can have no initial messages. Preserve absence in that case.
    if let Some(original) = saved["model"].get_mut("messages") {
        if !original.is_array() || redact::contains_placeholder(original) {
            return Err("Cannot safely copy the saved messages. No update sent.".into());
        }
        model["messages"] = original.take();
    }
    Ok(())
}
