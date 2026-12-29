use crate::*;
use rmcp::transport::StreamableHttpClientTransport;

fn public(path: &str) -> Result<String, String> {
    match std::env::var("KNOWLEDGE_MIRROR_URL") {
        Ok(base) => {
            let port = base
                .strip_prefix("http://127.0.0.1:")
                .and_then(|s| s.parse::<u16>().ok())
                .ok_or("KNOWLEDGE_MIRROR_URL requires an HTTP loopback address and port")?;
            Ok(format!("http://127.0.0.1:{port}/{path}"))
        }
        Err(_) => Ok(format!("https://{path}")),
    }
}

async fn fetch(path: &str) -> Result<String, String> {
    let mut response = http()
        .get(public(path)?)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| "Skills repository unavailable")?;
    let mut buf = vec![];
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Skill read interrupted")?
    {
        if buf.len() + chunk.len() > 2_000_000 {
            return Err("Skill too large".into());
        }
        buf.extend_from_slice(&chunk);
    }
    String::from_utf8(buf).map_err(|_| "Expected UTF-8 skill".into())
}

async fn skills(op: &str, p: &Value) -> Result<Value, String> {
    let api = "api.github.com/repos/VapiAI/skills";
    let commit: Value = serde_json::from_str(&fetch(&format!("{api}/commits/main")).await?)
        .map_err(|_| "Invalid commit")?;
    let sha = commit["sha"]
        .as_str()
        .filter(|s| s.len() == 40 && s.bytes().all(|c| c.is_ascii_hexdigit()))
        .ok_or("Invalid revision")?;
    let tree: Value =
        serde_json::from_str(&fetch(&format!("{api}/git/trees/{sha}?recursive=1")).await?)
            .map_err(|_| "Invalid tree")?;
    let files: Vec<_> = tree["tree"]
        .as_array()
        .ok_or("Missing tree")?
        .iter()
        .filter(|e| e["type"] == "blob" && matches!(e["mode"].as_str(), Some("100644" | "100755")))
        .filter_map(|e| e["path"].as_str())
        .collect();
    let names: Vec<_> = files
        .iter()
        .filter_map(|f| f.strip_suffix("/SKILL.md"))
        .filter(|n| cli::valid_id(n))
        .collect();
    if op == "search_skills" {
        let query = p["query"].as_str().unwrap_or("").to_lowercase();
        let mut names = names;
        names.sort_by_key(|name| {
            std::cmp::Reverse(
                query
                    .split_whitespace()
                    .filter(|q| name.contains(q))
                    .count(),
            )
        });
        return Ok(json!({"skills":names,"revision":sha}));
    }
    let name = p["name"]
        .as_str()
        .filter(|n| names.contains(n))
        .ok_or("Use search_skills to choose a skill name")?;
    let path = p["path"].as_str().unwrap_or("SKILL.md");
    let file = format!("{name}/{path}");
    if !files.contains(&file.as_str())
        || !path.split('/').all(|s| {
            !matches!(s, "." | ".." | "")
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        })
    {
        return Err("Unknown skill file".into());
    }
    let content = fetch(&format!(
        "raw.githubusercontent.com/VapiAI/skills/{sha}/{file}"
    ))
    .await?;
    let files: Vec<_> = files
        .iter()
        .filter_map(|s| s.strip_prefix(&format!("{name}/")))
        .collect();
    Ok(
        json!({"content":content,"files":files,"sourceUrl":format!("https://github.com/VapiAI/skills/blob/{sha}/{file}")}),
    )
}

async fn docs(op: &str, p: &Value) -> Result<Value, String> {
    let (name, key) = match op {
        "search_docs" => ("searchDocs", "query"),
        "keyword_search" => ("keywordSearch", "query"),
        "fetch_page" => ("fetchPage", "path"),
        "ask_docs" => ("askDocs", "query"),
        _ => return Err("Unknown learn operation".into()),
    };
    let text = p[key]
        .as_str()
        .ok_or_else(|| format!("Supply params.{key}"))?;
    if key == "path"
        && !(text.starts_with("https://docs.vapi.ai/")
            || text.starts_with('/') && !text.starts_with("//"))
    {
        return Err("Expected a docs.vapi.ai path".into());
    }
    let mut args = json!({(key):text});
    if matches!(op, "search_docs" | "keyword_search") {
        args["topK"] = json!(5)
    }
    let transport = StreamableHttpClientTransport::from_uri(public("docs.vapi.ai/_mcp/server")?);
    let client = ().serve(transport).await.map_err(|_| "Docs server unavailable")?;
    let result = client
        .call_tool(
            CallToolRequestParams::new(name).with_arguments(args.as_object().unwrap().clone()),
        )
        .await
        .map_err(|_| "Docs request failed")?;
    if result.is_error == Some(true) {
        return Err("Docs server rejected request".into());
    }
    Ok(result
        .structured_content
        .unwrap_or_else(|| json!(result.content)))
}

// Select one field or discriminator branch without expanding recursive DTOs.
fn select<'a>(spec: &'a Value, mut schema: &'a Value, p: &Value) -> Result<&'a Value, String> {
    if let Some(field) = p.get("field") {
        schema = schema["properties"]
            .get(field.as_str().ok_or("Expected a field name")?)
            .ok_or("Unknown field")?;
        if let Some(reference) = schema["$ref"].as_str().and_then(|s| s.strip_prefix('#')) {
            schema = spec.pointer(reference).ok_or("Unknown field reference")?;
        }
    }
    if let Some(variant) = p.get("variant") {
        let mapping = &schema["discriminator"]["mapping"];
        let reference = mapping
            .get(variant.as_str().ok_or("Expected a variant name")?)
            .and_then(Value::as_str)
            .and_then(|s| s.strip_prefix('#'))
            .ok_or("Unknown variant. Inspect the discriminator mapping.")?;
        schema = spec.pointer(reference).ok_or("Unknown variant reference")?;
    }
    Ok(schema)
}

pub fn reference(c: &cli::Catalog, op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "catalog" => Ok(json!(
            c.routes
                .iter()
                .filter(|(_, route)| !c.is_read_only() || route.tool == "read")
                .map(|(n, route)| (n, route.tool))
                .collect::<std::collections::BTreeMap<_, _>>()
        )),
        "schema" => {
            if let Some(key) = p["component"].as_str() {
                if p.get("operation").is_some() {
                    return Err("Choose one operation or component".into());
                }
                let component = c.spec["components"]["schemas"]
                    .get(key)
                    .ok_or("Unknown component")?;
                return select(&c.spec, component, p).cloned();
            }
            let name = p["operation"].as_str().ok_or("Supply params.operation")?;
            let route = c.routes.get(name).ok_or("Unknown operation")?;
            let tool = route.tool;
            let def = &route.def;
            if c.is_read_only() && tool != "read" {
                return Err("Operation unavailable in read-only mode".into());
            }
            if name == "calls.create" {
                return Ok(
                    json!({"tool":tool,"approvalRequired":route.approval,"body":{"required":["assistantId","phoneNumberId","number","callerName"],"optional":["firstMessage","scheduledAt"]}}),
                );
            }
            let schema = &def["requestBody"]["content"]["application/json"]["schema"];
            let spec = &c.spec;
            let body = schema["$ref"]
                .as_str()
                .and_then(|r| spec.pointer(r.trim_start_matches('#')))
                .unwrap_or(schema);
            if p.get("field").is_some() || p.get("variant").is_some() {
                return select(spec, body, p).cloned();
            }
            let fields = body["properties"]
                .as_object()
                .map(|o| o.keys().collect::<Vec<_>>());
            let mut info = json!({"tool":tool,"approvalRequired":route.approval,"description":def["summary"],"params":def["parameters"],"body":schema,"fields":fields,"required":body["required"]});
            if let Some(variants) = body["discriminator"]["mapping"].as_object() {
                info["variants"] = json!(variants.keys().collect::<Vec<_>>());
            }
            if name == "assistants.update" {
                info["warning"] = json!(assistant::model_warning(c));
            }
            Ok(info)
        }
        _ => Err("Unknown reference".into()),
    }
}

pub async fn run(c: &cli::Catalog, op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "catalog" | "schema" => reference(c, op, p),
        _ if c.is_scoped() => Err("Unknown learn operation".into()),
        "search_skills" | "load_skill" => skills(op, p).await,
        _ => docs(op, p).await,
    }
}
