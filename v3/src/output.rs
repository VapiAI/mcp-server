use crate::*;

// Keep previews valid JSON and point back to the exact field for a later read.
fn preview(v: &Value, path: &str, depth: usize) -> Value {
    if depth >= 4 && (v.is_object() || v.is_array()) {
        return json!({"pointer":path});
    }
    match v {
        Value::String(s) if s.len() > 512 => {
            json!({"pointer":path,"preview":s.chars().take(128).collect::<String>(),"chars":s.chars().count()})
        }
        Value::Array(a)
            if a.len() > 10
                && !(a.len() <= 100
                    && a.iter().all(|v| v.as_str().is_some_and(|s| s.len() < 80))) =>
        {
            json!({"pointer":path,"items":a.len()})
        }
        Value::Array(a) => Value::Array(
            a.iter()
                .enumerate()
                .map(|(i, x)| preview(x, &format!("{path}/{i}"), depth + 1))
                .collect(),
        ),
        Value::Object(o) => Value::Object(
            o.iter()
                .map(|(k, x)| {
                    let path = format!("{path}/{}", k.replace('~', "~0").replace('/', "~1"));
                    let item = match k.as_str() {
                        "messages"
                        | "messagesOpenAIFormatted"
                        | "transcript"
                        | "logs"
                        | "log"
                        | "callLogs"
                        | "recording"
                        | "stereoRecording"
                            if !x.is_null() =>
                        {
                            json!({"pointer":path})
                        }
                        _ => preview(x, &path, depth + 1),
                    };
                    (k.clone(), item)
                })
                .collect(),
        ),
        _ => v.clone(),
    }
}

// When even the preview is large, return identifiers and pointers. Never
// fall back to a chunk of the original payload without an explicit request.
fn identity(value: &Value, pointer: String) -> Value {
    let mut out = json!({"pointer":pointer});
    for key in [
        "id",
        "name",
        "status",
        "type",
        "startedAt",
        "endedReason",
        "assistantId",
        "createdAt",
    ] {
        if let Some(s) = value[key].as_str().filter(|s| s.len() <= 120) {
            out[key] = json!(s)
        }
    }
    out
}

// Keep all rows from one upstream request. When a page contains large
// objects, shrink individual rows without changing its boundaries or cursors.
fn list_preview(value: &Value) -> Value {
    match value {
        Value::Array(rows) => list_rows(rows, ""),
        Value::Object(envelope) if value["results"].is_array() => Value::Object(
            envelope
                .iter()
                .map(|(key, field)| {
                    let item = match (key.as_str(), field) {
                        ("results", Value::Array(rows)) => list_rows(rows, "/results"),
                        _ => field.clone(),
                    };
                    (key.clone(), item)
                })
                .collect(),
        ),
        _ => preview(value, "", 0),
    }
}

fn list_items(value: &Value) -> Option<&Vec<Value>> {
    value.as_array().or_else(|| value["results"].as_array())
}

fn list_rows(rows: &[Value], prefix: &str) -> Value {
    let mut items = Vec::with_capacity(rows.len());
    let mut bytes = 0;
    for (i, row) in rows.iter().enumerate() {
        let item = preview(row, &format!("{prefix}/{i}"), 0);
        bytes += item.to_string().len();
        if bytes > 8000 {
            return Value::Array(
                rows.iter()
                    .enumerate()
                    .map(|(i, row)| {
                        let path = format!("{prefix}/{i}");
                        if row.is_object() {
                            identity(row, path)
                        } else {
                            preview(row, &path, 0)
                        }
                    })
                    .collect(),
            );
        }
        items.push(item);
    }
    Value::Array(items)
}

fn page(value: &Value, pointer: Option<&str>, offset: Option<usize>) -> Result<Value, String> {
    let v = value
        .pointer(pointer.unwrap_or(""))
        .ok_or("Unknown JSON pointer")?;
    // Reading settings should not expand a prompt. Explicit messages and raw
    // JSON chunks (offset supplied) still retrieve the exact stored values.
    if pointer == Some("/model") && offset.is_none() && v["messages"].is_array() {
        let settings = preview(v, "/model", 0);
        if settings.to_string().len() <= 8000 {
            return Ok(json!({"data":settings}));
        }
        return Ok(json!({"data":identity(v,"/model".into())}));
    }
    if pointer.is_none() && offset.is_none() {
        let compact = preview(v, "", 0);
        if compact.to_string().len() <= 8000 {
            return Ok(json!({"data":compact}));
        }
        if let Some(rows) = v.as_array() {
            let ids: Vec<_> = rows
                .iter()
                .take(10)
                .enumerate()
                .map(|(i, x)| identity(x, format!("/{i}")))
                .collect();
            if json!(ids).to_string().len() <= 7900 {
                return Ok(json!({"data":ids,"items":rows.len()}));
            }
        }
        return Ok(json!({"data":identity(v,String::new())}));
    }
    let encoded = v.to_string();
    if offset.is_none() && encoded.len() <= 8000 {
        return Ok(json!({"data":v}));
    }
    let start = offset.unwrap_or(0);
    let source = v.as_str().unwrap_or(&encoded);
    let mut chars = source.chars().skip(start).peekable();
    let mut chunk = String::new();
    let mut bytes = 0;
    while let Some(&c) = chars.peek() {
        bytes += match c {
            '\\' | '"' => 2,
            c if c.is_control() => 6,
            _ => c.len_utf8(),
        };
        if bytes > 7900 {
            break;
        }
        chunk.push(chars.next().unwrap());
    }
    let next = chars.peek().map(|_| start + chunk.chars().count());
    Ok(
        json!({"data":chunk,"encoding":if v.is_string(){"text"}else{"json"},"offset":start,"nextOffset":next}),
    )
}

#[derive(PartialEq)]
pub enum Kind {
    Schema,
    List,
    Resource,
}

// Each stdio process serves one client. Keep a bounded set of redacted snapshots
// so a continuation never replays a mutation or changes under pagination.
#[derive(Default)]
pub struct Snapshots(std::sync::Mutex<std::collections::VecDeque<Snapshot>>);
struct Snapshot {
    id: String,
    value: std::sync::Arc<Value>,
    size: usize,
    at: std::time::Instant,
}

impl Snapshots {
    fn current(&self) -> std::sync::MutexGuard<'_, std::collections::VecDeque<Snapshot>> {
        let mut items = self.0.lock().unwrap();
        items.retain(|item| item.at.elapsed() < Duration::from_secs(300));
        items
    }
    fn lookup(&self, params: &Value) -> Result<std::sync::Arc<Value>, String> {
        self.current()
            .iter()
            .find(|item| params["id"] == item.id)
            .map(|item| item.value.clone())
            .ok_or_else(|| "Unknown or expired result. Do not repeat a mutation.".into())
    }

    // Search just the selected text field. Searching whole objects would also
    // match unrelated configuration, such as an assistant's system prompt.
    pub fn search(&self, params: &Value) -> Result<Value, String> {
        let field = params["field"]
            .as_str()
            .filter(|s| s.starts_with('/'))
            .ok_or("Supply params.field as a JSON pointer relative to each row")?;
        let query = params["query"]
            .as_str()
            .filter(|s| !s.trim().is_empty() && s.len() <= 512)
            .ok_or("Supply a non-empty params.query up to 512 bytes")?
            .to_lowercase();
        let value = self.lookup(params)?;
        let rows = list_items(&value)
            .ok_or("Use the resultId from the list response, not an individual record.")?;
        let mut missing = 0;
        let mut matches = Vec::new();
        for (index, row) in rows.iter().enumerate() {
            let Some(text) = row.pointer(field).and_then(Value::as_str) else {
                missing += 1;
                continue;
            };
            if text.to_lowercase().contains(&query) {
                let id = row["id"].as_str().filter(|s| s.len() <= 128);
                matches.push(json!({"index":index,"id":id}));
            }
        }
        Ok(json!({"data":matches,"rows":rows.len(),"missingOrNonText":missing}))
    }

    pub fn read(
        &self,
        params: &Value,
        pointer: Option<&str>,
        offset: Option<usize>,
    ) -> Result<Value, String> {
        let value = self.lookup(params)?;
        page(
            &value,
            pointer,
            if pointer.is_none() {
                Some(offset.unwrap_or(0))
            } else {
                offset
            },
        )
    }
    pub fn render(
        &self,
        mut value: Value,
        kind: Kind,
        pointer: Option<&str>,
        offset: Option<usize>,
    ) -> Result<Value, String> {
        if kind != Kind::Schema {
            redact::apply(&mut value);
        }
        let mut result = if kind == Kind::List && pointer.is_none() && offset.is_none() {
            json!({"data":list_preview(&value)})
        } else {
            page(&value, pointer, offset)?
        };
        if (offset.is_none() && value.pointer(pointer.unwrap_or("")) != Some(&result["data"]))
            || !result["nextOffset"].is_null()
        {
            let id = uuid::Uuid::new_v4().to_string();
            result["resultId"] = json!(id);
            // Compact list rows hide the transcript. Show how to search the
            // entire cached page before the client starts fetching each call.
            if kind == Kind::List
                && list_items(&value).is_some_and(|rows| {
                    rows.iter()
                        .any(|row| row["artifact"]["transcript"].is_string())
                })
            {
                result["searchTranscripts"] = json!({
                    "operation":"result.search",
                    "params":{"id":id,"field":"/artifact/transcript","query":"<text>"}
                });
            }
            let size = value.to_string().len();
            let mut items = self.current();
            while !items.is_empty()
                && (items.len() >= 8
                    || items.iter().map(|x| x.size).sum::<usize>() + size > 32 * 1024 * 1024)
            {
                items.pop_front();
            }
            items.push_back(Snapshot {
                id,
                value: std::sync::Arc::new(value),
                size,
                at: std::time::Instant::now(),
            });
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn page_unicode_and_redact_before_caching() {
        let cache = Snapshots::default();
        let log = "🎤\n\"".repeat(5000);
        let response = cache
            .render(
                json!({"a/b":{"log":log,"apiKey":"private"}}),
                Kind::Resource,
                None,
                None,
            )
            .unwrap();
        assert_eq!(response["data"]["a/b"]["log"]["pointer"], "/a~1b/log");
        let params = json!({"id":response["resultId"]});
        let mut recovered = String::new();
        let mut offset = 0;
        loop {
            let chunk = cache
                .read(&params, Some("/a~1b/log"), Some(offset))
                .unwrap();
            assert!(chunk.to_string().len() <= 8192);
            recovered.push_str(chunk["data"].as_str().unwrap());
            let Some(next) = chunk["nextOffset"].as_u64() else {
                break;
            };
            offset = next as usize;
        }
        assert_eq!(log, recovered);
        assert_eq!(
            cache.read(&params, Some("/a~1b/apiKey"), None).unwrap()["data"],
            "[redacted]"
        );
    }

    #[test]
    fn transcript_requires_explicit_expansion() {
        let cache = Snapshots::default();
        for extra in [0, 100] {
            let mut call = json!({"id":"123","artifact":{"transcript":"private text","messages":["private text"]}});
            for i in 0..extra {
                call[format!("extra{i}")] = json!("x".repeat(200))
            }
            let result = cache.render(call, Kind::Resource, None, None).unwrap();
            assert_eq!(result["data"]["id"], "123");
            assert!(!result.to_string().contains("private text"));
            let expanded = cache
                .read(
                    &json!({"id":result["resultId"]}),
                    Some("/artifact/transcript"),
                    None,
                )
                .unwrap();
            assert_eq!(expanded["data"], "private text");
        }
    }

    #[test]
    fn list_keeps_every_row_and_native_metadata() {
        let rows:Vec<_>=(0..120).map(|i|json!({"id":format!("id{i}"),"name":format!("name{i}"),"description":"x".repeat(500),"transcript":"hidden"})).collect();
        let metadata = json!({"currentPage":3,"hasNextPage":true,"nextCursor":"opaque"});
        let cache = Snapshots::default();
        let result = cache
            .render(
                json!({"results":rows,"metadata":metadata}),
                Kind::List,
                None,
                None,
            )
            .unwrap();
        assert_eq!(result["data"]["metadata"], metadata);
        assert_eq!(result["data"]["results"].as_array().unwrap().len(), 120);
        assert_eq!(result["data"]["results"][119]["id"], "id119");
        assert_eq!(result["data"]["results"][119]["pointer"], "/results/119");
        assert!(!result.to_string().contains("hidden"));
        assert!(result.get("nextOffset").is_none());
        let expanded = cache
            .read(
                &json!({"id":result["resultId"]}),
                Some("/results/119/transcript"),
                None,
            )
            .unwrap();
        assert_eq!(expanded["data"], "hidden");
    }

    #[test]
    fn search_handles_envelopes_and_skips_missing_fields() {
        let cache = Snapshots::default();
        let page = cache
            .render(
                json!({"results":[
                    {"id":"a","transcript":"Payment REFUNDED","apiKey":"private"},
                    {"id":"b","transcript":null},
                    {"id":"c","messages":["refund"]},
                    {"id":"d","transcript":"other"}
                ]}),
                Kind::List,
                None,
                None,
            )
            .unwrap();
        let id = &page["resultId"];
        let search =
            |field: &str, query: &str| cache.search(&json!({"id":id,"field":field,"query":query}));
        assert_eq!(
            search("/transcript", "refund").unwrap(),
            json!({"data":[{"id":"a","index":0}],"rows":4,"missingOrNonText":2})
        );
        assert_eq!(search("/apiKey", "private").unwrap()["data"], json!([]));
        assert!(search("/transcript", "").is_err());
        assert!(search("transcript", "refund").is_err());
    }

    #[test]
    fn bounded_arrays() {
        let cache = Snapshots::default();
        let response = cache
            .render(
                json!(vec!["log".repeat(5000); 101]),
                Kind::Resource,
                None,
                None,
            )
            .unwrap();
        assert_eq!(response["data"]["items"], 101);
        assert!(response.to_string().len() < 200);
    }
}
