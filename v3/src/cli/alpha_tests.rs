use super::*;

const REVIEWED: &str = "\
# vapi 0.0.0-fixture | operation method path request-fingerprint policy
assistants.list\tGET\t/assistant\tfixture\tread
widgets.create\tPOST\t/widgets\tfixture\talpha\tcreateFixtureWidget\twrite
widgets.list\tGET\t/widgets\tfixture\talpha\tlistFixtureWidgets\tread
";

#[tokio::test]
async fn alpha_requires_both_review_and_a_verified_operation_grant() {
    let executable = Path::new(env!("CARGO_MANIFEST_DIR")).join("test/fixtures/alpha-cli.sh");
    let grants = BTreeSet::from([
        "createFixtureWidget".to_owned(),
        "widgets.list".to_owned(),
        "inspectFixtureWidget".to_owned(),
        "listFixtureAssistants".to_owned(),
    ]);
    let catalog = Catalog::load_with(
        executable,
        REVIEWED,
        false,
        CatalogScope::Scoped(Some(&grants)),
        false,
        None,
    )
    .await
    .unwrap();
    let server = Server {
        catalog,
        snapshots: Default::default(),
        pending: Default::default(),
    };
    let catalog = &server.catalog;
    for hidden in ["widgets.list", "widgets.inspect"] {
        assert!(catalog.prepare(hidden, &json!({}), None).is_err());
        assert!(resources::read(&server, format!("vapi://operations/{hidden}")).is_err());
    }

    let tools = serde_json::to_string(&server.tools()).unwrap();
    assert!(tools.contains("widgets.create"));
    assert!(!tools.contains("widgets.list"));
    assert!(!tools.contains("widgets.inspect"));
    let available = learn::reference(catalog, "catalog", &json!({})).unwrap();
    assert_eq!(
        available,
        json!({"assistants.list":"read","widgets.create":"write"})
    );
    let params = json!({"operation":"widgets.create","field":"label"});
    let schema = learn::reference(catalog, "schema", &params).unwrap();
    assert_eq!(schema, json!({"type":"string"}));
    assert!(resources::read(&server, "vapi://operations/widgets.create".into()).is_ok());
    assert!(resources::read(&server, "vapi://schemas/FixtureWidget".into()).is_ok());

    let result = catalog
        .prepare(
            "widgets.create",
            &json!({}),
            Some(&json!({"label":"local fixture"})),
        )
        .unwrap()
        .send()
        .await
        .unwrap();
    assert_eq!(result, json!({"id":"fixture-widget"}));
    let stable = catalog
        .prepare("assistants.list", &json!({}), None)
        .unwrap()
        .send()
        .await
        .unwrap();
    assert_eq!(stable, json!([]));
}

#[test]
fn alpha_rejects_changed_or_unusable_openapi_ids() {
    let schema = json!({"operations":[{"operation":"widgets.create","httpMethod":"POST","path":"/widgets"}]});
    let grants = BTreeSet::from(["createFixtureWidget".to_owned(), "otherWidget".to_owned()]);
    let mut spec = json!({"paths":{"/widgets":{"post":{
        "x-fern-availability":"alpha", "operationId":"createFixtureWidget"
    }}}});
    let discover = |spec: &Value| {
        discover_routes(
            REVIEWED,
            &schema,
            spec,
            false,
            CatalogScope::Scoped(Some(&grants)),
            false,
        )
        .unwrap()
    };
    assert_eq!(discover(&spec).len(), 1);

    spec["paths"]["/different"]["get"]["operationId"] = json!("createFixtureWidget");
    assert!(discover(&spec).is_empty());
    spec["paths"]["/widgets"]["post"]["operationId"] = json!("otherWidget");
    assert!(discover(&spec).is_empty());

    // Even a matching grant and reviewed row cannot make an invalid ID usable.
    for id in ["", "create Fixture Widget", "createWidget\n"] {
        spec["paths"]["/widgets"]["post"]["operationId"] = json!(id);
        let reviewed = REVIEWED.replace("createFixtureWidget", id);
        let grants = BTreeSet::from([id.to_owned()]);
        assert!(
            discover_routes(
                &reviewed,
                &schema,
                &spec,
                false,
                CatalogScope::Scoped(Some(&grants)),
                false
            )
            .unwrap()
            .is_empty()
        );
    }
    spec["paths"]["/widgets"]["post"]
        .as_object_mut()
        .unwrap()
        .remove("operationId");
    assert!(discover(&spec).is_empty());
}
