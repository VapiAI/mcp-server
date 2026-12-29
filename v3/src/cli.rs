use crate::*;
use env_bearer::EnvBearer;
use std::{
    collections::{BTreeMap, BTreeSet},
    path::{Path, PathBuf},
    process::Stdio,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
};

#[cfg(all(test, unix))]
mod alpha_tests;
mod env_bearer;
mod schema_scope;
#[cfg(all(test, unix))]
mod scoped_tests;

#[derive(Clone, Copy)]
pub enum CatalogScope<'a> {
    Legacy,
    #[allow(
        dead_code,
        reason = "The preview has no verified capability source yet"
    )]
    Scoped(Option<&'a BTreeSet<String>>),
}

pub struct Route {
    pub tool: &'static str,
    pub approval: bool,
    pub def: Value,
}

pub struct Catalog {
    pub spec: Value,
    pub routes: BTreeMap<String, Route>,
    scoped: bool,
    alpha: bool,
    read_only: bool,
    executable: PathBuf,
    assistant_versions: AssistantVersionLookup,
    bearer: Option<EnvBearer>,
}

#[derive(Debug, PartialEq, Eq)]
enum AssistantVersionLookup {
    Cli,
    LegacyHttp,
    Unavailable,
}

const OPERATIONS: &str = include_str!("../operations.tsv");
const ASSISTANT_VERSION_READ: &str = "assistants.get-version";
const ASSISTANT_VERSION_PATH: &str = "/assistant/{id}/versions/{version}";

fn catalog_cli_version(reviewed: &str) -> &str {
    reviewed
        .strip_prefix("# vapi ")
        .and_then(|header| header.split_once(" | "))
        .expect("expected a CLI version in the reviewed catalog header")
        .0
}

fn cli_install_hint() -> String {
    format!(
        "Install @vapi-ai/cli@{} or put the matching native vapi on PATH.",
        catalog_cli_version(OPERATIONS)
    )
}

// Unknown operations and changed routes stay unavailable until regeneration.
fn policy(
    reviewed: &str,
    name: &str,
    method: &str,
    path: &str,
    standard: bool,
    alpha_id: Option<&str>,
) -> Option<(&'static str, bool)> {
    if !standard && name.starts_with("campaigns.") {
        return None;
    }
    let row = reviewed
        .lines()
        .skip(1)
        .find(|row| row.split_once('\t').is_some_and(|(op, _)| op == name))?;
    let mut fields = row.split('\t').skip(1);
    if fields.next()? != method || fields.next()? != path {
        return None;
    }
    let scope_or_tool = fields.nth(1)?;
    let policy = match (scope_or_tool, alpha_id) {
        ("alpha", Some(id)) if fields.next() == Some(id) => fields.next()?,
        (tool, None) => tool,
        _ => return None,
    };
    if fields.next().is_some() {
        return None;
    }
    match policy {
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
    /// The server selects scope once at startup. Only verified capabilities may populate it.
    pub async fn load(scope: CatalogScope<'_>, read_only: bool) -> Result<Self, Failure> {
        let standard = std::env::var("VAPI_MCP_CLIENT").as_deref() == Ok("standard");
        Self::load_with(
            PathBuf::from("vapi"),
            OPERATIONS,
            standard,
            scope,
            read_only,
            EnvBearer::load()?,
        )
        .await
    }

    async fn load_with(
        executable: PathBuf,
        reviewed: &str,
        standard: bool,
        scope: CatalogScope<'_>,
        read_only: bool,
        bearer: Option<EnvBearer>,
    ) -> Result<Self, Failure> {
        let version = invoke(
            &executable,
            bearer.as_ref(),
            false,
            &["--version"],
            None,
            false,
        )
        .await?;
        if version != format!("vapi {}", catalog_cli_version(reviewed)) {
            return Err(format!("Incompatible CLI. {}", cli_install_hint()).into());
        }
        let scoped = matches!(scope, CatalogScope::Scoped(_));
        // 1.0.1 accepts --alpha for discovery but rejects it on commands.
        // Only select the inclusive view for a grant in the reviewed alpha catalog.
        let alpha = matches!(scope, CatalogScope::Scoped(Some(ids)) if reviewed.lines().any(|row| {
            let mut fields = row.split('\t').skip(4);
            fields.next() == Some("alpha") && fields.next().is_some_and(|id| ids.contains(id))
        }));
        let (schema, spec) = match scope {
            CatalogScope::Scoped(ids) if ids.is_none_or(BTreeSet::is_empty) => {
                (json!({"operations": []}), Value::Null)
            }
            _ => discovery(&executable, bearer.as_ref(), alpha).await?,
        };
        let mut routes = discover_routes(reviewed, &schema, &spec, standard, scope, read_only)?;
        if !scoped && !routes.contains_key("assistants.list") {
            return Err("Incompatible CLI catalog".into());
        }
        let assistant_versions = assistant_version_lookup(reviewed, &schema, &routes, scoped);
        if scoped
            && (assistant_versions != AssistantVersionLookup::Cli
                || !routes
                    .get("assistants.get")
                    .is_some_and(|route| route.tool == "read"))
        {
            routes.remove("calls.create");
        }
        let spec = if scoped {
            schema_scope::project(&spec, routes.values())
        } else {
            spec
        };
        Ok(Self {
            spec,
            routes,
            scoped,
            alpha,
            read_only,
            executable,
            assistant_versions,
            bearer,
        })
    }

    pub fn is_scoped(&self) -> bool {
        self.scoped
    }

    pub fn is_read_only(&self) -> bool {
        self.read_only
    }

    pub fn allows(&self, name: &str, tool: &str) -> bool {
        self.routes
            .get(name)
            .is_some_and(|route| route.tool == tool)
    }

    pub fn prepare_read<'a>(
        &'a self,
        name: &'a str,
        params: &'a Value,
    ) -> Result<Request<'a>, Failure> {
        if self.scoped && !self.allows(name, "read") {
            return Err("Unknown operation".into());
        }
        self.prepare(name, params, None)
    }

    pub async fn assistant(&self, id: &str) -> Result<Value, Failure> {
        self.prepare_read("assistants.get", &json!({"id":id}))?
            .send()
            .await
    }

    pub async fn assistant_version(&self, id: &str, version: &str) -> Result<Value, Failure> {
        match self.assistant_versions {
            AssistantVersionLookup::Cli => {
                let params = json!({"id": id, "version": version, "includeDeleted": false});
                self.prepare(ASSISTANT_VERSION_READ, &params, None)?
                    .send()
                    .await
            }
            AssistantVersionLookup::LegacyHttp => {
                let bearer = self
                    .bearer
                    .as_ref()
                    .ok_or("Set VAPI_TOKEN to verify published assistant versions")?;
                legacy_assistant_version(bearer, id, version).await
            }
            AssistantVersionLookup::Unavailable => Err(
                "Published assistant version lookup is unavailable in the reviewed CLI catalog"
                    .into(),
            ),
        }
    }

    pub fn prepare<'a>(
        &'a self,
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
            // The command must run against the same CLI view that defined it.
            alpha: self.alpha,
            executable: &self.executable,
            bearer: self.bearer.as_ref(),
        })
    }
}

fn assistant_version_lookup(
    reviewed: &str,
    schema: &Value,
    routes: &BTreeMap<String, Route>,
    scoped: bool,
) -> AssistantVersionLookup {
    let advertised = schema["operations"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|operation| operation["operation"] == ASSISTANT_VERSION_READ);
    match advertised {
        Some(operation)
            if operation["httpMethod"] == "GET"
                && operation["path"] == ASSISTANT_VERSION_PATH
                && routes
                    .get(ASSISTANT_VERSION_READ)
                    .is_some_and(|route| route.tool == "read") =>
        {
            AssistantVersionLookup::Cli
        }
        // 1.0.1 predates the CLI operation. A reviewed entry that is missing or
        // blocked at runtime must never activate the compatibility path.
        None if !scoped
            && catalog_cli_version(reviewed) == "1.0.1"
            && !reviewed.lines().any(|row| {
                row.split_once('\t')
                    .is_some_and(|(name, _)| name == ASSISTANT_VERSION_READ)
            }) =>
        {
            AssistantVersionLookup::LegacyHttp
        }
        _ => AssistantVersionLookup::Unavailable,
    }
}

async fn legacy_assistant_version(
    bearer: &EnvBearer,
    id: &str,
    version: &str,
) -> Result<Value, Failure> {
    let mut url = bearer.base_url.clone();
    url.path_segments_mut()
        .map_err(|_| "Invalid API URL")?
        .pop_if_empty()
        .extend(["assistant", id, "versions", version]);
    Ok(http()
        .get(url)
        .bearer_auth(&bearer.token)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| "Cannot read published version")?
        .json::<Value>()
        .await
        .map_err(|_| "Invalid published version")?)
}

async fn discovery(
    executable: &Path,
    bearer: Option<&EnvBearer>,
    alpha: bool,
) -> Result<(Value, Value), Failure> {
    let schema = invoke(executable, bearer, alpha, &["--schema"], None, false).await?;
    let spec = invoke(executable, bearer, alpha, &["--spec"], None, false).await?;
    Ok((schema, spec))
}

fn operation_id_counts(spec: &Value) -> BTreeMap<&str, usize> {
    const METHODS: [&str; 8] = [
        "get", "put", "post", "delete", "options", "head", "patch", "trace",
    ];
    let mut counts = BTreeMap::new();
    for section in ["paths", "webhooks"] {
        for path in spec[section]
            .as_object()
            .into_iter()
            .flat_map(|paths| paths.values())
        {
            for method in METHODS {
                if let Some(id) = path[method]["operationId"].as_str() {
                    *counts.entry(id).or_default() += 1;
                }
            }
        }
    }
    counts
}

fn valid_operation_id(id: &str) -> bool {
    id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
}

fn discover_routes(
    reviewed: &str,
    schema: &Value,
    spec: &Value,
    standard: bool,
    scope: CatalogScope<'_>,
    read_only: bool,
) -> Result<BTreeMap<String, Route>, Failure> {
    let mut routes = BTreeMap::new();
    let scoped = matches!(scope, CatalogScope::Scoped(_));
    let id_counts = if scoped {
        operation_id_counts(spec)
    } else {
        BTreeMap::new()
    };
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
        let def = &spec["paths"][path][method.to_lowercase()];
        let alpha = def["x-fern-availability"] == "alpha";
        if !def.is_object() {
            continue;
        }
        let alpha_id = match scope {
            CatalogScope::Legacy if !alpha => None,
            CatalogScope::Scoped(Some(grants)) => {
                let Some(id) = def["operationId"].as_str().filter(|id| {
                    valid_operation_id(id) && grants.contains(*id) && id_counts.get(id) == Some(&1)
                }) else {
                    continue;
                };
                alpha.then_some(id)
            }
            _ => continue,
        };
        if let Some((tool, approval)) = policy(reviewed, name, method, path, standard, alpha_id) {
            if scoped && read_only && tool != "read" {
                continue;
            }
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
    Ok(routes)
}

pub struct Request<'a> {
    name: &'a str,
    params: &'a Value,
    body: Option<&'a Value>,
    pub write: bool,
    pub approval: bool,
    alpha: bool,
    executable: &'a Path,
    bearer: Option<&'a EnvBearer>,
}

impl Request<'_> {
    pub async fn send(self) -> Result<Value, Failure> {
        let Self {
            name,
            params,
            body,
            write,
            alpha,
            executable,
            bearer,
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
        if is_list(name) || name == ASSISTANT_VERSION_READ {
            // Keep pagination metadata and the identity fields used to verify a version.
            args.push("--no-extract");
        }
        if params != "{}" {
            args.extend(["--params", &params])
        }
        if body.is_some() {
            args.extend(["--json", "-"])
        }
        invoke(executable, bearer, alpha, &args, body, write).await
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

async fn invoke(
    executable: &Path,
    bearer: Option<&EnvBearer>,
    alpha: bool,
    args: &[&str],
    body: Option<&Value>,
    write: bool,
) -> Result<Value, Failure> {
    const MAX: u64 = 16 * 1024 * 1024;
    let mut command = Command::new(executable);
    if let Some(bearer) = bearer {
        bearer.configure(&mut command);
    }
    #[cfg(unix)]
    command.process_group(0);
    let mut child = command
        .args(alpha.then_some("--alpha"))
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
    let policy =
        |name, method, path, standard| policy(OPERATIONS, name, method, path, standard, None);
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

#[test]
fn assistant_version_lookup_requires_the_reviewed_get_route() {
    const LEGACY: &str = "\
# vapi 1.0.1 | operation method path request-fingerprint policy
assistants.list\tGET\t/assistant\tlist-fixture\tread
";
    let reviewed = format!(
        "{LEGACY}{ASSISTANT_VERSION_READ}\tGET\t{ASSISTANT_VERSION_PATH}\tversion-fixture\tread\n"
    );
    let upgraded = reviewed.replacen("# vapi 1.0.1", "# vapi 2.0.0-fixture", 1);
    let preview = json!({"operations": [{
        "operation": ASSISTANT_VERSION_READ,
        "httpMethod": "GET",
        "path": ASSISTANT_VERSION_PATH
    }]});
    let missing = json!({"operations": []});
    let spec =
        json!({"paths": {ASSISTANT_VERSION_PATH: {"get": {"x-fern-availability": "preview"}}}});
    for (catalog, schema, expected) in [
        (LEGACY, &missing, AssistantVersionLookup::LegacyHttp),
        (LEGACY, &preview, AssistantVersionLookup::Unavailable),
        (&reviewed, &missing, AssistantVersionLookup::Unavailable),
        (&upgraded, &missing, AssistantVersionLookup::Unavailable),
        (&upgraded, &preview, AssistantVersionLookup::Cli),
    ] {
        let routes =
            discover_routes(catalog, schema, &spec, false, CatalogScope::Legacy, false).unwrap();
        assert_eq!(
            assistant_version_lookup(catalog, schema, &routes, false),
            expected
        );
        if expected == AssistantVersionLookup::LegacyHttp {
            assert_eq!(
                assistant_version_lookup(catalog, schema, &routes, true),
                AssistantVersionLookup::Unavailable
            );
        }
    }

    let blocked = reviewed.replace("version-fixture\tread", "version-fixture\tblocked");
    let routes = discover_routes(
        &blocked,
        &preview,
        &spec,
        false,
        CatalogScope::Legacy,
        false,
    )
    .unwrap();
    assert_eq!(
        assistant_version_lookup(&blocked, &preview, &routes, false),
        AssistantVersionLookup::Unavailable,
    );
}
