// Resources and learn share one policy-filtered, offline reference surface.
use crate::*;
use rmcp::ErrorData;

const JSON: &str = "application/json";

pub fn list() -> ListResourcesResult {
    ListResourcesResult::with_all_items(vec![
        Resource::new("vapi://catalog", "Available Vapi operations").with_mime_type(JSON),
    ])
}

pub fn templates(catalog: &cli::Catalog) -> ListResourceTemplatesResult {
    let mut templates = Vec::new();
    if !catalog.is_scoped() || !catalog.routes.is_empty() {
        templates.push(
            ResourceTemplate::new("vapi://operations/{operation}", "Operation schema")
                .with_mime_type(JSON),
        );
    }
    if !catalog.is_scoped()
        || catalog.spec["components"]["schemas"]
            .as_object()
            .is_some_and(|schemas| !schemas.is_empty())
    {
        templates.push(
            ResourceTemplate::new("vapi://schemas/{component}", "Schema component")
                .with_mime_type(JSON),
        );
    }
    ListResourceTemplatesResult::with_all_items(templates)
}

pub fn read(server: &Server, uri: String) -> Result<ReadResourceResponse, ErrorData> {
    let missing = || ErrorData::resource_not_found("Unknown Vapi reference", None);
    let (op, params) = if uri == "vapi://catalog" {
        ("catalog", json!({}))
    } else if let Some(name) = uri.strip_prefix("vapi://operations/") {
        ("schema", json!({"operation":name}))
    } else if let Some(name) = uri.strip_prefix("vapi://schemas/") {
        ("schema", json!({"component":name}))
    } else {
        return Err(missing());
    };
    let value = learn::reference(&server.catalog, op, &params).map_err(|_| missing())?;
    let result = server
        .snapshots
        .render(value, output::Kind::Schema, None, None)
        .map_err(|_| ErrorData::internal_error("Cannot render reference", None))?;
    Ok(ReadResourceResult::new(vec![
        ResourceContents::text(result.to_string(), uri).with_mime_type(JSON),
    ])
    .into())
}
