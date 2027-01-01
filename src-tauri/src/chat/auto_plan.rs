//! A run-local progress check for the interactive Agent. A long task with
//! fresh tool results does not need a model-call allowance or a checklist quota.

use super::agent::content::{AgentToolCall, AgentToolStatus};
use super::todo::TODO_WRITE_TOOL_NAME;
use std::collections::HashSet;
use std::hash::{DefaultHasher, Hash, Hasher};

const REVIEW_AFTER: u8 = 6;
const PAUSE_AFTER: u8 = 12;

pub(super) const INSTRUCTIONS: &str = "Answer simple questions directly. For complex, multi-step work, use todo_write to plan short, verifiable outcomes in the user's language. Start executing within the user's scope without asking them to manage steps. Update the plan after verification and when new input changes the goal. Preserve completed work. Respect approvals and stop requests. If blocked, report what remains instead of repeating the same actions.";
pub(super) const REVIEW: &str = "<system-reminder>Recent tools yielded no new evidence. Check prior results and try a different approach within scope. If blocked or done, summarize what is known. Do not repeat actions or invent tasks.</system-reminder>";

#[derive(Default)]
pub(super) struct AutoPlan {
    // Retain only local fingerprints, not another copy of tool output.
    seen: HashSet<u64>,
    processed: usize,
    idle: u8,
}

impl AutoPlan {
    pub(super) fn on_input(&mut self) {
        self.idle = 0;
    }

    /// Called after a complete tool round. Multiple parallel calls count once.
    /// A final text answer has no new receipts and is never a stalled round.
    pub(super) fn observe(&mut self, records: &[AgentToolCall]) {
        if records.len() <= self.processed {
            return;
        }
        let mut progress = false;
        for call in &records[self.processed..] {
            if call.status != AgentToolStatus::Success
                || matches!(call.name.as_str(), TODO_WRITE_TOOL_NAME | "ask_user")
            {
                continue;
            }
            let mut fingerprint = DefaultHasher::new();
            (&call.source, &call.server_id, &call.name).hash(&mut fingerprint);
            match serde_json::from_str::<serde_json::Value>(&call.arguments) {
                Ok(args) => args.hash(&mut fingerprint),
                Err(_) => call.arguments.trim().hash(&mut fingerprint),
            }
            call.output.as_deref().map(str::trim).hash(&mut fingerprint);
            call.structured_content.hash(&mut fingerprint);
            progress |= self.seen.insert(fingerprint.finish());
        }
        self.processed = records.len();
        self.idle = if progress {
            0
        } else {
            self.idle.saturating_add(1)
        };
    }

    pub(super) fn review_due(&self) -> bool {
        self.idle == REVIEW_AFTER
    }

    pub(super) fn stalled(&self) -> bool {
        self.idle >= PAUSE_AFTER
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn tool(path: &str) -> AgentToolCall {
        AgentToolCall {
            id: path.into(),
            name: "read_file".into(),
            source: "native".into(),
            server_id: None,
            arguments: json!({"path": path}).to_string(),
            status: AgentToolStatus::Success,
            output: Some("ok".into()),
            output_limit: None,
            error: None,
            duration_ms: None,
            started_at: None,
            completed_at: None,
            round: 1,
            sensitive: false,
            artifacts: vec![],
            structured_content: None,
            draft: None,
        }
    }

    fn checklist(done: &str) -> AgentToolCall {
        AgentToolCall {
            name: TODO_WRITE_TOOL_NAME.into(),
            structured_content: Some(json!({"todoState": {"items": [
                {"id": "1", "content": done, "status": "completed"},
                {"id": "2", "content": "Check", "status": "in_progress"}
            ]}})),
            ..tool("todo")
        }
    }

    #[test]
    fn progress_is_independent_of_total_calls_and_checklist_updates() {
        let mut plan = AutoPlan::default();
        let mut records = vec![];
        for i in 0..500 {
            records.push(tool(&i.to_string()));
            plan.observe(&records);
            assert!(!plan.stalled() && !plan.review_due());
        }
    }

    #[test]
    fn alternating_duplicates_count_once_per_round_and_input_resets_stalls() {
        let mut plan = AutoPlan::default();
        let mut records = vec![tool("a"), tool("b")];
        plan.observe(&records);
        for round in 1..=12 {
            records.extend([
                tool(if round % 2 == 0 { "a" } else { "b" }),
                checklist("Done"),
            ]);
            plan.observe(&records);
            plan.observe(&records);
            assert_eq!(plan.review_due(), round == 6);
            assert_eq!(plan.stalled(), round == 12);
        }
        plan.on_input();
        assert!(!plan.stalled());
        records.push(tool("a"));
        plan.observe(&records);
        assert_eq!(plan.idle, 1);
    }

    #[test]
    fn failures_and_checklist_edits_alone_are_not_progress() {
        let mut plan = AutoPlan::default();
        let mut records = vec![];
        for i in 0..12 {
            let mut failed = tool(&i.to_string());
            failed.status = AgentToolStatus::Error;
            records.extend([failed, checklist(&i.to_string())]);
            plan.observe(&records);
        }
        assert!(plan.stalled());
    }

    #[test]
    fn fresh_result_for_same_query_resets_counter_but_json_whitespace_does_not() {
        let mut plan = AutoPlan::default();
        let mut records = vec![tool("a")];
        plan.observe(&records);
        let mut same = tool("a");
        same.arguments = r#"{ "path" : "a" }"#.into();
        records.push(same);
        plan.observe(&records);
        assert_eq!(plan.idle, 1);
        let mut changed = tool("a");
        changed.output = Some("file changed".into());
        records.push(changed);
        plan.observe(&records);
        assert_eq!(plan.idle, 0);
    }
}
