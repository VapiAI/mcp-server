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

fn policy(name: &str, method: &str, standard: bool) -> Option<&'static str> {
    let (group, verb) = name.split_once('.')?;
    // Only a trusted launcher can opt a dedicated non-Anthropic process in.
    if group == "campaigns" && !standard {
        return None;
    }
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
    pub async fn load() -> Result<Self, Failure> {
        let schema = invoke(&["--schema"], None, false).await?;
        let spec = invoke(&["--spec"], None, false).await?;
        let mut routes = BTreeMap::new();
        let standard = std::env::var("VAPI_MCP_CLIENT").as_deref() == Ok("standard");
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
            if let Some(tool) = policy(name, method, standard) {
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
    ) -> Result<Value, Failure> {
        let (tool, def) = self.routes.get(name).ok_or("Unknown operation")?;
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
                return Err(format!("Provide params.{key} as a single ID").into());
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
        invoke(&args, body, *tool != "read").await
    }
}

pub fn valid_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

async fn invoke(args: &[&str], body: Option<&Value>, write: bool) -> Result<Value, Failure> {
    const MAX: u64 = 16 * 1024 * 1024;
    let mut child = Command::new("vapi")
        .args(args)
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "Install @vapi-ai/cli@1.0.1 and put vapi on PATH")?;
    let mut stdin = child.stdin.take().unwrap();
    let mut stdout = child.stdout.take().unwrap().take(MAX + 1);
    let mut stderr = child.stderr.take().unwrap();
    let mut bytes = Vec::new();
    let mut diagnostic = Vec::new();
    // Drain both streams concurrently even for oversized errors and early
    // rejections where the CLI exits before reading the entire request.
    let send = async move {
        if let Some(body) = body {
            stdin.write_all(body.to_string().as_bytes()).await?;
        }
        Ok::<_, std::io::Error>(())
    };
    let read = async {
        stdout
            .read_to_end(&mut bytes)
            .await
            .map_err(|_| Failure::interrupted("CLI_IO", write))?;
        if bytes.len() as u64 > MAX {
            return Err(Failure::new(
                "RESPONSE_LIMIT",
                None,
                "Response exceeds 16 MiB. Narrow the query.",
                write,
            ));
        }
        Ok(())
    };
    let diagnostics = async {
        (&mut stderr)
            .take(65536)
            .read_to_end(&mut diagnostic)
            .await?;
        tokio::io::copy(&mut stderr, &mut tokio::io::sink()).await?;
        Ok::<_, std::io::Error>(())
    };
    let (sent, (), ()) = tokio::try_join!(async { Ok::<_, Failure>(send.await) }, read, async {
        diagnostics
            .await
            .map_err(|_| Failure::interrupted("CLI_IO", write))
    })?;
    let status = child
        .wait()
        .await
        .map_err(|_| Failure::interrupted("CLI_IO", write))?;
    if !status.success() {
        return Err(Failure::cli(
            status.code(),
            if diagnostic.is_empty() {
                &bytes
            } else {
                &diagnostic
            },
            write,
        ));
    }
    if sent.is_err() {
        return Err(Failure::interrupted("CLI_IO", write));
    }
    if bytes.is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_slice(&bytes).or_else(|_| {
        if !args.starts_with(&["calls", "download-logs"]) {
            return Err(Failure::new(
                "INVALID_RESPONSE",
                None,
                "The CLI returned malformed JSON.",
                write,
            ));
        }
        String::from_utf8(bytes)
            .map(Value::String)
            .map_err(|_| "Expected text or JSON".into())
    })
}

#[test]
fn campaigns_require_a_dedicated_standard_process() {
    for (name, method) in [
        ("campaigns.get", "GET"),
        ("campaigns.list-contacts-v2", "GET"),
        ("campaigns.delete-v2", "DELETE"),
        ("campaigns.create", "POST"),
        ("campaigns.update-v2", "PATCH"),
    ] {
        assert_eq!(policy(name, method, false), None);
    }
    assert_eq!(policy("campaigns.list", "GET", true), Some("read"));
    assert_eq!(policy("campaigns.delete", "DELETE", true), Some("write"));
    assert_eq!(policy("campaigns.create", "POST", true), None);
}
