use super::*;

/// Operation references may resolve shared components, but never hidden paths.
pub(super) fn project<'a>(spec: &'a Value, routes: impl Iterator<Item = &'a Route>) -> Value {
    let mut projected = json!({"components": {}});
    let mut pending: Vec<_> = routes.map(|route| &route.def).collect();
    let mut visited = BTreeSet::new();
    while let Some(node) = pending.pop() {
        match node {
            Value::Array(values) => pending.extend(values),
            Value::Object(fields) => {
                pending.extend(fields.values());
                let references = ["$ref", "$dynamicRef"]
                    .into_iter()
                    .filter_map(|key| node[key].as_str())
                    .chain(
                        node["discriminator"]["mapping"]
                            .as_object()
                            .into_iter()
                            .flat_map(|mapping| mapping.values().filter_map(Value::as_str)),
                    );
                for reference in references {
                    let Some(location) = reference.strip_prefix("#/components/") else {
                        continue;
                    };
                    let Some((section, name)) = location.split_once('/') else {
                        continue;
                    };
                    if name.contains('/') {
                        continue;
                    }
                    let pointer = format!("/components/{section}/{name}");
                    if visited.insert(pointer.clone())
                        && let Some(component) = spec.pointer(&pointer)
                    {
                        let key = name.replace("~1", "/").replace("~0", "~");
                        projected["components"][section][key] = component.clone();
                        pending.push(component);
                    }
                }
            }
            _ => {}
        }
    }
    projected
}
