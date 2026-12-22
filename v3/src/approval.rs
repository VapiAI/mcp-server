use crate::*;
use std::{collections::HashMap, sync::Mutex, time::Instant};

#[derive(serde::Deserialize, schemars::JsonSchema)]
struct Approval {
    approve: bool,
}
impl rmcp::service::ElicitationSafe for Approval {}

#[derive(Default)]
pub struct Pending(Mutex<HashMap<String, (Instant, String)>>);

impl Pending {
    fn challenge(&self, message: String) -> Result<CallToolResponse, String> {
        let mut pending = self.0.lock().unwrap();
        pending.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(90));
        if pending.len() >= 32 {
            return Err("Too many pending approval requests".into());
        }
        let state = uuid::Uuid::new_v4().to_string();
        pending.insert(state.clone(), (Instant::now(), message.clone()));
        let mut requests = InputRequests::new();
        requests.insert("approval".into(),InputRequest::Elicitation(ElicitRequest::new(ElicitRequestParams::FormElicitationParams{
            meta:None,message,requested_schema:serde_json::from_value(json!({"type":"object","properties":{"approve":{"type":"boolean"}},"required":["approve"]})).unwrap()
        })));
        Ok(InputRequiredResult::new(Some(requests), Some(state)).into())
    }
    fn consume(&self, state: &str, message: &str) -> bool {
        self.0
            .lock()
            .unwrap()
            .remove(state)
            .is_some_and(|(at, original)| {
                at.elapsed() < Duration::from_secs(90) && original == message
            })
    }
    pub async fn require(
        &self,
        ctx: &RequestContext<RoleServer>,
        request: &CallToolRequestParams,
        message: String,
    ) -> Result<Option<CallToolResponse>, String> {
        if message.len() > 4096 {
            return Err("Too large for approval. Save configuration separately.".into());
        }
        let approved = if ctx
            .protocol_version()
            .is_some_and(|version| !version.has_initialize())
        {
            match (&request.request_state, &request.input_responses) {
                (None, None) => return self.challenge(message).map(Some),
                (Some(state), Some(responses)) => {
                    self.consume(state, &message)
                        && responses.get("approval").is_some_and(|r| {
                            r["action"] == "accept" && r["content"]["approve"] == true
                        })
                }
                _ => false,
            }
        } else {
            matches!(
                ctx.peer.elicit::<Approval>(message).await,
                Ok(Some(Approval { approve: true }))
            )
        };
        if !approved {
            return Err(
                "Explicit approval required via MCP form elicitation. Nothing submitted.".into(),
            );
        }
        Ok(None)
    }
}

#[test]
fn approval_is_bound_and_single_use() {
    let pending = Pending::default();
    let CallToolResponse::InputRequired(r) = pending.challenge("call A".into()).unwrap() else {
        panic!()
    };
    let state = r.request_state.unwrap();
    assert!(!pending.consume(&state, "call B"));
    assert!(!pending.consume(&state, "call A"));
    let CallToolResponse::InputRequired(r) = pending.challenge("call A".into()).unwrap() else {
        panic!()
    };
    let state = r.request_state.unwrap();
    assert!(pending.consume(&state, "call A"));
    assert!(!pending.consume(&state, "call A"));
}
