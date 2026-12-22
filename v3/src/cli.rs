use crate::*;
use std::{collections::BTreeMap, process::Stdio};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
};

pub struct Catalog {
    pub spec: Value,
    pub routes: BTreeMap<String, (&'static str, Value)>,
}

fn policy(name: &str, method: &str) -> Option<&'static str> {
    let (group, verb) = name.split_once('.')?;
    if method == "GET"
        && matches!(
            verb,
            "get"
                | "list"
                | "get-v2"
                | "list-v2"
                | "get-item"
                | "list-items"
                | "get-run"
                | "list-runs"
                | "get-concurrency"
                | "get-latest"
                | "get-metrics"
                | "get-metrics-overview"
                | "list-contacts-v2"
                | "download-logs"
        )
    {
        return Some("read");
    }
    // Never expose campaign dialing, live call modification or local file upload.
    match (group, verb) {
        ("campaigns" | "calls", "delete" | "delete-v2") => Some("write"),
        ("calls", "create")
        | ("chats", "create" | "createResponse")
        | ("phone-numbers", "create" | "update")
        | ("simulation-runs", "create" | "generate-improvement-suggestions")
        | ("simulation-suites", "generate" | "draft-requirements" | "revise")
        | ("structured-outputs", "run")
        | ("evals", "create-run")
        | ("insights", "preview" | "run")
        | ("simulations", "create" | "update")
        | ("provider-resources", "create" | "update") => Some("act"),
        ("simulation-runs", "cancel" | "cancel-item")
        | ("simulation-suites", "duplicate")
        | ("evals", "delete-run") => Some("write"),
        (
            "assistants"
            | "squads"
            | "tools"
            | "structured-outputs"
            | "evals"
            | "simulation-personalities"
            | "simulation-scenarios"
            | "simulation-suites"
            | "sessions"
            | "boards"
            | "scorecards",
            "create" | "update" | "delete",
        )
        | (
            "files" | "phone-numbers" | "provider-resources" | "chats" | "simulations" | "insights",
            "delete",
        ) => Some("write"),
        _ => None,
    }
}

impl Catalog {
    pub async fn load() -> Result<Self, String> {
        let schema = invoke(&["--schema"], None).await?;
        let spec = invoke(&["--spec"], None).await?;
        let mut routes = BTreeMap::new();
        for op in schema["operations"]
            .as_array()
            .ok_or("Expected Vapi CLI 1.0.1 --schema")?
        {
            let (Some(name), Some(method), Some(path)) = (
                op["operation"].as_str(),
                op["httpMethod"].as_str(),
                op["path"].as_str(),
            ) else {
                continue;
            };
            if let Some(tool) = policy(name, method) {
                let def = &spec["paths"][path][method.to_lowercase()];
                if def.is_object() {
                    routes.insert(name.to_owned(), (tool, def.clone()));
                }
            }
        }
        if !routes.contains_key("assistants.list") {
            return Err("Incompatible CLI catalog".into());
        }
        Ok(Self { spec, routes })
    }
    pub async fn execute(
        &self,
        name: &str,
        mut params: Value,
        body: Option<&Value>,
    ) -> Result<Value, String> {
        let (_, def) = self.routes.get(name).ok_or("Unknown operation")?;
        let fields = def["parameters"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let map = params.as_object_mut().ok_or("params must be an object")?;
        if map.keys().any(|key| {
            !fields
                .iter()
                .any(|f| f["name"] == *key && matches!(f["in"].as_str(), Some("query" | "path")))
        }) {
            return Err("Unknown parameter. Use learn schema for this operation.".into());
        }
        for field in fields {
            let key = field["name"].as_str().ok_or("Invalid CLI parameter")?;
            if field["in"] == "path" && !map.get(key).and_then(Value::as_str).is_some_and(valid_id)
            {
                return Err(format!("Provide params.{key} as a single ID"));
            }
            if key == "limit" {
                map.entry("limit").or_insert(json!(10));
            }
        }
        if let Some(limit) = map.get("limit")
            && !matches!(limit.as_u64(), Some(1..=100))
        {
            return Err("limit must be 1–100".into());
        }
        if body.is_some() && def["requestBody"].is_null() {
            return Err("This command takes params only".into());
        }
        if body.is_none() && def["requestBody"]["required"] == true {
            return Err("Missing body".into());
        }
        let (group, verb) = name.split_once('.').unwrap();
        let params = params.to_string();
        let mut args = vec![
            group,
            verb,
            "--format",
            "json",
            "--no-retry",
            "--user-agent-suffix",
            "vapi-mcp/3",
        ];
        if params != "{}" {
            args.extend(["--params", &params])
        }
        if body.is_some() {
            args.extend(["--json", "-"])
        }
        invoke(&args, body).await
    }
}

pub fn valid_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

async fn invoke(args: &[&str], body: Option<&Value>) -> Result<Value, String> {
    const MAX: u64 = 16 * 1024 * 1024;
    let mut child = Command::new("vapi")
        .args(args)
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Install @vapi-ai/cli@1.0.1 and put vapi on PATH")?;
    let mut stdin = child.stdin.take().unwrap();
    if let Some(body) = body {
        stdin
            .write_all(body.to_string().as_bytes())
            .await
            .map_err(|_| "CLI rejected request body")?;
    }
    drop(stdin);
    let mut bytes = Vec::new();
    child
        .stdout
        .take()
        .unwrap()
        .take(MAX + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| "CLI output interrupted")?;
    if bytes.len() as u64 > MAX {
        return Err("Response exceeds 16 MiB. Narrow the query.".into());
    }
    let status = child.wait().await.map_err(|_| "CLI interrupted")?;
    if !status.success() {
        return Err(format!(
            "Vapi CLI failed ({status}). Check authentication, ID, permissions and learn schema. Verify state before retrying."
        ));
    }
    if bytes.is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_slice(&bytes).or_else(|_| {
        String::from_utf8(bytes)
            .map(Value::String)
            .map_err(|_| "Expected text or JSON".into())
    })
}
