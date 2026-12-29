use super::*;
use rmcp::{RoleClient, service::RunningService};
use std::{fs, os::unix::fs::symlink};

const REVIEWED: &str = "\
# vapi 1.0.1 | operation method path request-fingerprint policy
assistants.list\tGET\t/assistant\tfixture\tread
assistants.get\tGET\t/assistant/{id}\tfixture\tread
assistants.update\tPATCH\t/assistant/{id}\tfixture\twrite
assistants.get-version\tGET\t/assistant/{id}/versions/{version}\tfixture\tread
calls.create\tPOST\t/call\tfixture\tact
skills.list\tGET\t/fixture/skills\tfixture\tread
widgets.list\tGET\t/fixture/widgets\tfixture\tread
campaigns.list\tGET\t/fixture/campaigns\tfixture\tread
gadgets.list\tGET\t/fixture/gadgets\tfixture\talpha\tlistFixtureGadgets\tread
";

struct Fixture {
    directory: PathBuf,
    executable: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let directory = std::env::temp_dir().join(format!("mcp-scoped-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&directory).unwrap();
        let executable = directory.join("vapi");
        let id = json!({"name":"id","in":"path"});
        let operations = json!({"operations": [
            {"operation":"assistants.list","httpMethod":"GET","path":"/assistant"},
            {"operation":"assistants.get","httpMethod":"GET","path":"/assistant/{id}"},
            {"operation":"assistants.update","httpMethod":"PATCH","path":"/assistant/{id}"},
            {"operation":ASSISTANT_VERSION_READ,"httpMethod":"GET","path":ASSISTANT_VERSION_PATH},
            {"operation":"calls.create","httpMethod":"POST","path":"/call"},
            {"operation":"skills.list","httpMethod":"GET","path":"/fixture/skills"},
            {"operation":"widgets.list","httpMethod":"GET","path":"/fixture/widgets"},
            {"operation":"campaigns.list","httpMethod":"GET","path":"/fixture/campaigns"},
            {"operation":"gadgets.list","httpMethod":"GET","path":"/fixture/gadgets"}
        ]});
        let spec = json!({"paths": {
            "/assistant":{"get":{"operationId":"listFixtureAssistants"}},
            "/assistant/{id}":{
                "get":{"operationId":"getFixtureAssistant","parameters":[id]},
                "patch":{"operationId":"updateFixtureAssistant","parameters":[id],"requestBody":{
                    "content":{"application/json":{"schema":{"$ref":"#/components/schemas/HiddenUpdate"}}}
                }}
            },
            ASSISTANT_VERSION_PATH:{"get":{
                "operationId":"getFixtureVersion","x-fern-availability":"preview",
                "parameters":[id,{"name":"version","in":"path"},{"name":"includeDeleted","in":"query"}]
            }},
            "/call":{"post":{"operationId":"createFixtureCall","requestBody":{}}},
            "/fixture/skills":{"get":{"operationId":"listFixtureSkills","responses":{
                "200":{"content":{"application/json":{"schema":{"$ref":"#/components/schemas/FixtureSkill"}}}}
            }}},
            "/fixture/widgets":{"get":{"operationId":"listFixtureWidgets","x-fern-availability":"beta"}},
            "/fixture/campaigns":{"get":{"operationId":"listFixtureCampaigns","x-fern-availability":"beta"}},
            "/fixture/gadgets":{"get":{"operationId":"listFixtureGadgets","x-fern-availability":"alpha"}}
        },"components":{"schemas":{
            "FixtureSkill":{"properties":{
                "shared":{"$ref":"#/components/schemas/FixtureShared"},
                "hiddenPath":{"$ref":"#/paths/~1assistant~1{id}/patch"},
                "partialHidden":{"$ref":"#/components/schemas/HiddenUpdate/type"}
            }},
            "FixtureShared":{"type":"string"},
            "HiddenUpdate":{"type":"object"}
        }}});
        // Parallel tests launch subprocesses while other fixtures are being written.
        // Keep the executable immutable and give each symlink its own data and log.
        fs::write(directory.join("vapi.schema"), operations.to_string()).unwrap();
        fs::write(directory.join("vapi.spec"), spec.to_string()).unwrap();
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("test/fixtures/scoped-cli.sh");
        symlink(script, &executable).unwrap();
        Self {
            directory,
            executable,
        }
    }

    async fn server(&self, scope: CatalogScope<'_>, read_only: bool) -> Server {
        let catalog = Catalog::load_with(
            self.executable.clone(),
            REVIEWED,
            false,
            scope,
            read_only,
            None,
        )
        .await
        .unwrap();
        Server {
            catalog,
            snapshots: Default::default(),
            pending: Default::default(),
        }
    }

    fn dispatches(&self) -> String {
        fs::read_to_string(self.directory.join("vapi.log")).unwrap_or_default()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.directory);
    }
}

async fn connect(server: Server) -> RunningService<RoleClient, ()> {
    let (server_io, client_io) = tokio::io::duplex(16_384);
    tokio::spawn(async move {
        server
            .serve(server_io)
            .await
            .unwrap()
            .waiting()
            .await
            .unwrap()
    });
    ().serve(client_io).await.unwrap()
}

async fn invoke_tool(
    client: &RunningService<RoleClient, ()>,
    name: &str,
    args: Value,
) -> CallToolResult {
    client
        .call_tool(
            CallToolRequestParams::new(name.to_owned())
                .with_arguments(args.as_object().unwrap().clone()),
        )
        .await
        .unwrap()
}

#[tokio::test]
async fn a_restricted_session_lists_and_reads_only_granted_surfaces() {
    let fixture = Fixture::new();
    let grants = BTreeSet::from([
        "listFixtureSkills".to_owned(),
        "listFixtureWidgets".to_owned(),
        "getFixtureVersion".to_owned(),
        "listFixtureCampaigns".to_owned(),
        "updateFixtureAssistant".to_owned(),
    ]);
    let client = connect(
        fixture
            .server(CatalogScope::Scoped(Some(&grants)), true)
            .await,
    )
    .await;
    let tools = serde_json::to_value(client.list_all_tools().await.unwrap()).unwrap();
    assert_eq!(
        tools[0]["inputSchema"]["properties"]["operation"]["enum"],
        json!([
            "assistants.get-version",
            "skills.list",
            "widgets.list",
            "result.page",
            "result.search"
        ])
    );
    assert_eq!(
        tools[1]["inputSchema"]["properties"]["operation"]["enum"],
        json!(["catalog", "schema"])
    );
    assert_eq!(tools.as_array().unwrap().len(), 2);

    for uri in [
        "vapi://operations/skills.list",
        "vapi://schemas/FixtureSkill",
        "vapi://schemas/FixtureShared",
    ] {
        client
            .read_resource(ReadResourceRequestParams::new(uri))
            .await
            .unwrap();
    }
    for uri in [
        "vapi://operations/assistants.list",
        "vapi://operations/campaigns.list",
        "vapi://schemas/HiddenUpdate",
    ] {
        assert!(
            client
                .read_resource(ReadResourceRequestParams::new(uri))
                .await
                .is_err()
        );
    }
    for (tool, args) in [
        ("read", json!({"operation":"assistants.list"})),
        (
            "write",
            json!({"operation":"assistants.update","params":{"id":"fixture-assistant"},"body":{}}),
        ),
        (
            "learn",
            json!({"operation":"load_skill","params":{"name":"fixture"}}),
        ),
        (
            "learn",
            json!({"operation":"schema","params":{"component":"FixtureSkill","field":"hiddenPath"}}),
        ),
        (
            "learn",
            json!({"operation":"schema","params":{"component":"FixtureSkill","field":"partialHidden"}}),
        ),
    ] {
        assert_eq!(invoke_tool(&client, tool, args).await.is_error, Some(true));
    }
    assert!(fixture.dispatches().is_empty());

    let skill = invoke_tool(&client, "read", json!({"operation":"skills.list"})).await;
    assert_eq!(
        skill.structured_content.unwrap()["data"],
        json!([{"id":"fixture-skill"}])
    );
    for args in [
        json!({"operation":"widgets.list"}),
        json!({"operation":ASSISTANT_VERSION_READ,"params":{"id":"fixture-assistant","version":"v1"}}),
    ] {
        assert_ne!(
            invoke_tool(&client, "read", args).await.is_error,
            Some(true)
        );
    }
    assert_eq!(
        fixture.dispatches(),
        "skills list\nwidgets list\nassistants get-version\n"
    );
    client.cancel().await.unwrap();
}

#[tokio::test]
async fn missing_or_empty_grants_cannot_activate_legacy_fallback() {
    let fixture = Fixture::new();
    let empty = BTreeSet::new();
    let cli_name_only = BTreeSet::from(["skills.list".to_owned()]);
    for ids in [None, Some(&empty), Some(&cli_name_only)] {
        let server = fixture.server(CatalogScope::Scoped(ids), false).await;
        assert!(server.catalog.routes.is_empty());
        assert_eq!(
            server.catalog.assistant_versions,
            AssistantVersionLookup::Unavailable
        );
        assert!(
            server
                .catalog
                .assistant_version("fixture-assistant", "v1")
                .await
                .is_err()
        );
        assert!(
            resources::templates(&server.catalog)
                .resource_templates
                .is_empty()
        );
        let client = connect(server).await;
        assert_eq!(
            invoke_tool(&client, "read", json!({"operation":"skills.list"}))
                .await
                .is_error,
            Some(true)
        );
        client.cancel().await.unwrap();
    }
    assert!(fixture.dispatches().is_empty());
}

#[tokio::test]
#[ignore = "requires the pinned CLI installed by the stdio CI step"]
async fn scoped_pinned_cli_lists_assistants() {
    let fixture = Fixture::new();
    let api = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    fs::write(
        fixture.directory.join("vapi.url"),
        format!("http://{}", api.local_addr().unwrap()),
    )
    .unwrap();
    let grants = BTreeSet::from(["AssistantController_findAll".to_owned()]);
    let catalog = Catalog::load_with(
        fixture.executable.clone(),
        OPERATIONS,
        false,
        CatalogScope::Scoped(Some(&grants)),
        true,
        None,
    )
    .await
    .unwrap();
    assert_eq!(catalog.routes.len(), 1);
    assert!(!catalog.alpha);
    let receiver = tokio::spawn(async move {
        let (mut stream, _) = api.accept().await.unwrap();
        let mut reader = tokio::io::BufReader::new(&mut stream);
        use tokio::io::AsyncBufReadExt;
        let mut line = String::new();
        reader.read_line(&mut line).await.unwrap();
        assert!(line.starts_with("GET /assistant "));
        while !line.ends_with("\r\n\r\n") {
            assert_ne!(reader.read_line(&mut line).await.unwrap(), 0);
        }
        stream
            .write_all(
                b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n[]",
            )
            .await
            .unwrap();
    });
    let result = catalog
        .prepare_read("assistants.list", &json!({}))
        .unwrap()
        .send()
        .await
        .unwrap();
    assert_eq!(result, json!([]));
    receiver.await.unwrap();
}

#[tokio::test]
async fn scoped_calls_require_both_preflight_reads() {
    let fixture = Fixture::new();
    for (assistant, version) in [(false, false), (true, false), (false, true), (true, true)] {
        let mut ids = BTreeSet::from(["createFixtureCall".to_owned()]);
        if assistant {
            ids.insert("getFixtureAssistant".to_owned());
        }
        if version {
            ids.insert("getFixtureVersion".to_owned());
        }
        let server = fixture
            .server(CatalogScope::Scoped(Some(&ids)), false)
            .await;
        let enabled = assistant && version;
        let tools = serde_json::to_string(&server.tools()).unwrap();
        assert_eq!(tools.contains("calls.create"), enabled);
        let catalog = learn::reference(&server.catalog, "catalog", &json!({})).unwrap();
        assert_eq!(catalog.get("calls.create").is_some(), enabled);
        assert_eq!(
            resources::read(&server, "vapi://operations/calls.create".into()).is_ok(),
            enabled
        );
    }
    assert!(fixture.dispatches().is_empty());
}

#[tokio::test]
async fn write_and_call_permissions_do_not_grant_implicit_reads() {
    let fixture = Fixture::new();
    let call = json!({"operation":"calls.create","body":{
        "assistantId":"fixture-assistant","phoneNumberId":"fixture-number","number":"+15555550101","callerName":"Fixture Caller"
    }});
    let mut grants = BTreeSet::from([
        "updateFixtureAssistant".to_owned(),
        "createFixtureCall".to_owned(),
    ]);
    let client = connect(
        fixture
            .server(CatalogScope::Scoped(Some(&grants)), false)
            .await,
    )
    .await;
    let write = client
        .list_all_tools()
        .await
        .unwrap()
        .into_iter()
        .find(|tool| tool.name == "write")
        .unwrap();
    let props = &write.input_schema["properties"];
    assert!(props.get("edit").is_none());
    assert!(props.get("preserveMessages").is_none());
    assert!(
        write
            .description
            .as_deref()
            .unwrap()
            .contains("erase the system prompt")
    );
    let schema_args = json!({"operation":"schema","params":{"operation":"assistants.update"}});
    let schema = invoke_tool(&client, "learn", schema_args).await;
    let info = schema.structured_content.unwrap();
    let warning = info["data"]["warning"].as_str().unwrap();
    assert!(warning.contains("supply all messages"));
    assert!(!warning.contains("assistants.get"));
    assert!(!warning.contains("preserveMessages"));
    let edit = json!({"operation":"assistants.update","params":{"id":"fixture-assistant"},"edit":{"appendSystemPrompt":"fixture suffix"}});
    let result = invoke_tool(&client, "write", edit).await;
    assert_eq!(result.is_error, Some(true));
    assert_eq!(
        result.structured_content.unwrap()["error"],
        "Unknown operation"
    );
    assert_eq!(
        invoke_tool(&client, "act", call.clone()).await.is_error,
        Some(true)
    );
    assert!(fixture.dispatches().is_empty());
    client.cancel().await.unwrap();

    grants.insert("getFixtureAssistant".to_owned());
    let client = connect(
        fixture
            .server(CatalogScope::Scoped(Some(&grants)), false)
            .await,
    )
    .await;
    let write = client
        .list_all_tools()
        .await
        .unwrap()
        .into_iter()
        .find(|tool| tool.name == "write")
        .unwrap();
    let props = &write.input_schema["properties"];
    assert!(props.get("preserveMessages").is_some());
    let variants = props["edit"]["oneOf"].as_array().unwrap();
    assert_eq!(variants.len(), 2);
    assert!(
        variants
            .iter()
            .any(|variant| variant["properties"].get("appendSystemPrompt").is_some())
    );
    assert!(
        variants
            .iter()
            .any(|variant| variant["properties"].get("modelSettings").is_some())
    );
    let response = invoke_tool(&client, "act", call).await;
    assert_eq!(response.is_error, Some(true));
    assert!(fixture.dispatches().is_empty());
    client.cancel().await.unwrap();
}

#[tokio::test]
async fn legacy_keeps_public_reads_and_denies_alpha() {
    let fixture = Fixture::new();
    let server = fixture.server(CatalogScope::Legacy, false).await;
    assert!(server.catalog.routes.contains_key("assistants.list"));
    assert!(!server.catalog.routes.contains_key("gadgets.list"));
    let client = connect(server).await;
    assert_ne!(
        invoke_tool(&client, "read", json!({"operation":"skills.list"}))
            .await
            .is_error,
        Some(true)
    );
    assert_eq!(fixture.dispatches(), "skills list\n");
    client.cancel().await.unwrap();
}
