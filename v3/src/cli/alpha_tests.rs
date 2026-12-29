use super::*;

const REVIEWED: &str = "\
# vapi 0.0.0-fixture | operation method path request-fingerprint policy
assistants.list\tGET\t/assistant\tfixture\tread
widgets.create\tPOST\t/widgets\tfixture\talpha\twrite
widgets.list\tGET\t/widgets\tfixture\talpha\tread
";

#[tokio::test]
async fn alpha_requires_both_review_and_a_verified_operation_grant() {
    let executable = Path::new(env!("CARGO_MANIFEST_DIR")).join("test/fixtures/alpha-cli.sh");
    let grants = BTreeSet::from(["widgets.create".to_owned(), "widgets.inspect".to_owned()]);
    let catalog = Catalog::load_with(executable, REVIEWED, false, &grants)
        .await
        .unwrap();
    let server = Server {
        catalog,
        snapshots: Default::default(),
        pending: Default::default(),
        read_only: false,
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
    let available = learn::reference(catalog, "catalog", &json!({}), false).unwrap();
    assert_eq!(
        available,
        json!({"assistants.list":"read","widgets.create":"write"})
    );
    let read_only = learn::reference(catalog, "catalog", &json!({}), true).unwrap();
    assert_eq!(read_only, json!({"assistants.list":"read"}));

    let params = json!({"operation":"widgets.create","field":"label"});
    let schema = learn::reference(catalog, "schema", &params, false).unwrap();
    assert_eq!(schema, json!({"type":"string"}));
    assert!(learn::reference(catalog, "schema", &params, true).is_err());
    assert!(resources::read(&server, "vapi://operations/widgets.create".into()).is_ok());
    assert!(resources::read(&server, "vapi://schemas/FixtureWidget".into()).is_err());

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
