use crate::*;
use std::{collections::BTreeMap, process::Stdio};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
};

pub struct Route {
    pub tool: &'static str,
    pub approval: bool,
    pub def: Value,
}

pub struct Catalog {
    pub spec: Value,
    pub routes: BTreeMap<String, Route>,
}

const OPERATIONS: &str = include_str!("../operations.tsv");

fn catalog_cli_version() -> &'static str {
    OPERATIONS
        .strip_prefix("# vapi ")
        .and_then(|header| header.split_once(" | "))
        .expect("expected a CLI version in the reviewed catalog header")
        .0
}

fn cli_install_hint() -> String {
    format!(
        "Install @vapi-ai/cli@{} or put the matching native vapi on PATH.",
        catalog_cli_version()
    )
}

// Unknown operations and changed routes stay unavailable until regeneration.
fn policy(name: &str, method: &str, path: &str, standard: bool) -> Option<(&'static str, bool)> {
    if !standard && name.starts_with("campaigns.") {
        return None;
    }
    let row = OPERATIONS
        .lines()
        .skip(1)
        .find(|row| row.split_once('\t').is_some_and(|(op, _)| op == name))?;
    let mut fields = row.split('\t').skip(1);
    if fields.next()? != method || fields.next()? != path {
        return None;
    }
    match fields.nth(1)? {
        "read" if method == "GET" => Some(("read", false)),
        "write" if method != "DELETE" => Some(("write", false)),
        "write-approved" => Some(("write", true)),
        "act" => Some(("act", true)),
        _ => None,
    }
}

pub fn is_list(operation: &str) -> bool {
    operation
        .split_once('.')
        .is_some_and(|(_, verb)| verb == "list" || verb.starts_with("list-"))
}

impl Catalog {
    pub async fn load() -> Result<Self, Failure> {
        let version = invoke(&["--version"], None, false).await?;
        if version != format!("vapi {}", catalog_cli_version()) {
            return Err(format!("Incompatible CLI. {}", cli_install_hint()).into());
        }
        let schema = invoke(&["--schema"], None, false).await?;
        let spec = invoke(&["--spec"], None, false).await?;
        let mut routes = BTreeMap::new();
        let standard = std::env::var("VAPI_MCP_CLIENT").as_deref() == Ok("standard");
        for op in schema["operations"]
            .as_array()
            .ok_or("Expected an operation list from vapi --schema")?
        {
            let (Some(name), Some(method), Some(path)) = (
                op["operation"].as_str(),
                op["httpMethod"].as_str(),
                op["path"].as_str(),
            ) else {
                continue;
            };
            if let Some((tool, approval)) = policy(name, method, path, standard) {
                let def = &spec["paths"][path][method.to_lowercase()];
                if def.is_object() {
                    routes.insert(
                        name.to_owned(),
                        Route {
                            tool,
                            approval,
                            def: def.clone(),
                        },
                    );
                }
            }
        }
        if !routes.contains_key("assistants.list") {
            return Err("Incompatible CLI catalog".into());
        }
        Ok(Self { spec, routes })
    }
    pub async fn assistant(&self, id: &str) -> Result<Value, Failure> {
        self.prepare("assistants.get", &json!({"id":id}), None)?
            .send()
            .await
    }

    pub fn prepare<'a>(
        &self,
        name: &'a str,
        params: &'a Value,
        body: Option<&'a Value>,
    ) -> Result<Request<'a>, Failure> {
        let route = self.routes.get(name).ok_or("Unknown operation")?;
        let def = &route.def;
        let fields = def["parameters"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let map = params.as_object().ok_or("params must be an object")?;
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
        }
        if body.is_some() && def["requestBody"].is_null() {
            return Err("This command takes params only".into());
        }
        if body.is_none() && def["requestBody"]["required"] == true {
            return Err("Missing body".into());
        }
        Ok(Request {
            name,
            params,
            body,
            write: route.tool != "read",
            approval: route.approval,
        })
    }
}

pub struct Request<'a> {
    name: &'a str,
    params: &'a Value,
    body: Option<&'a Value>,
    pub write: bool,
    pub approval: bool,
}

impl Request<'_> {
    pub async fn send(self) -> Result<Value, Failure> {
        let Self {
            name,
            params,
            body,
            write,
            ..
        } = self;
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
        if is_list(name) {
            // The CLI can extract just the rows and discard native pagination metadata.
            args.push("--no-extract");
        }
        if params != "{}" {
            args.extend(["--params", &params])
        }
        if body.is_some() {
            args.extend(["--json", "-"])
        }
        invoke(&args, body, write).await
    }
}

pub fn valid_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

// The npm launcher waits for a native child. Drop both on timeout or cancellation.
#[cfg(unix)]
struct ProcessGroup(Option<u32>);

#[cfg(unix)]
impl Drop for ProcessGroup {
    fn drop(&mut self) {
        if let Some(pid) = self.0 {
            // SAFETY: process_group(0) gives the spawned CLI its own group with this PID.
            unsafe {
                libc::killpg(pid as libc::pid_t, libc::SIGKILL);
            }
        }
    }
}

async fn invoke(args: &[&str], body: Option<&Value>, write: bool) -> Result<Value, Failure> {
    const MAX: u64 = 16 * 1024 * 1024;
    let mut command = Command::new("vapi");
    #[cfg(unix)]
    command.process_group(0);
    let mut child = command
        .args(args)
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| cli_install_hint())?;
    #[cfg(unix)]
    let mut group = ProcessGroup(child.id());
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
    #[cfg(unix)]
    {
        group.0 = None;
    }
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
    if args == ["--version"] {
        return Ok(json!(String::from_utf8_lossy(&bytes).trim()));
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
fn only_reviewed_routes_are_exposed() {
    assert_eq!(
        policy("assistants.delete", "DELETE", "/assistant/{id}", true),
        Some(("write", true))
    );
    assert_eq!(policy("new.list", "GET", "/new", true), None);
    assert_eq!(policy("assistants.get", "GET", "/new", true), None);
    assert_eq!(
        policy("assistants.get", "POST", "/assistant/{id}", true),
        None
    );
    for row in OPERATIONS.lines().filter(|l| l.starts_with("campaigns.")) {
        let mut fields = row.split('\t');
        assert_eq!(
            policy(
                fields.next().unwrap(),
                fields.next().unwrap(),
                fields.next().unwrap(),
                false
            ),
            None
        );
    }
    assert_eq!(
        policy("campaigns.list", "GET", "/campaign", true),
        Some(("read", false))
    );
    assert_eq!(policy("campaigns.create", "POST", "/campaign", true), None);
}
