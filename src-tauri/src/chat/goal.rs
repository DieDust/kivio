use crate::host::{AppHandle, Manager, State};
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

use crate::chat::model::ModelUsage;
use crate::chat::types::{Conversation, GoalCriterion, GoalEvidenceKind, GoalState, GoalStatus};
use crate::mcp::native_registry::NativeToolFuture;
use crate::mcp::registry::NativeToolContext;
use crate::mcp::types::McpToolCallResult;
use crate::mcp::ChatToolDefinition;
use crate::state::AppState;

mod evidence;

pub const GET_GOAL_TOOL: &str = "get_goal";
pub const INIT_GOAL_CRITERIA_TOOL: &str = "initialize_goal_criteria";
pub const REPORT_GOAL_PROGRESS_TOOL: &str = "report_goal_progress";
pub const COMPLETE_GOAL_TOOL: &str = "goal_complete";
pub const BLOCK_GOAL_TOOL: &str = "goal_blocked";
pub const WAIT_GOAL_TOOL: &str = "goal_wait";

pub fn is_goal_tool_name(name: &str) -> bool {
    matches!(
        name,
        GET_GOAL_TOOL
            | INIT_GOAL_CRITERIA_TOOL
            | REPORT_GOAL_PROGRESS_TOOL
            | COMPLETE_GOAL_TOOL
            | BLOCK_GOAL_TOOL
            | WAIT_GOAL_TOOL
    )
}

pub fn is_running(status: GoalStatus) -> bool {
    matches!(status, GoalStatus::Active | GoalStatus::Verifying)
}

/// A reply may refresh its conversation while committing the last message.
/// Only the revision that started that reply can inherit its outcome.
pub(super) fn owns_reply(goal: &GoalState, owner: Option<&(String, u64)>) -> bool {
    is_running(goal.status)
        && owner.is_some_and(|(id, version)| goal.id == *id && goal.version == *version)
}

pub fn start(conversation: &mut Conversation, objective: &str) -> Result<GoalState, String> {
    if !matches!(
        conversation.agent_runtime.kind,
        crate::chat::types::AgentRuntimeKind::Builtin
    ) {
        return Err("Goal mode is available only for Kivio Agent".into());
    }
    if conversation.reply_models.len() >= 2 {
        return Err("Goal mode requires a single reply model".into());
    }
    let objective = validated_objective(objective)?;
    // Goal owns the execution mode; entering it from Plan uses Act.
    conversation.agent_plan_state = crate::chat::plan::with_mode(
        &conversation.agent_plan_state,
        crate::chat::types::AgentPlanMode::Act,
    );
    let now = chrono::Local::now().timestamp();
    let state = GoalState {
        id: format!("goal_{}", Uuid::new_v4()),
        version: 1,
        objective: objective.to_string(),
        status: GoalStatus::Active,
        criteria: Vec::new(),
        status_reason: None,
        progress_summary: None,
        progress_revision: 0,
        last_recorded_progress_revision: 0,
        active_run_id: None,
        automatic_runs: 0,
        no_progress_runs: 0,
        last_response_fingerprint: None,
        input_tokens: None,
        output_tokens: None,
        total_tokens: None,
        completed_at: None,
        completed_message_id: None,
        created_at: now,
        updated_at: now,
    };
    conversation.goal_state = Some(state.clone());
    Ok(state)
}

pub fn format_prompt(goal: Option<&GoalState>) -> Option<String> {
    let goal = goal.filter(|g| is_running(g.status))?;
    Some(format!(
        "Goal mode is active. Keep working autonomously toward the objective; do not stop at a plan or partial result. Use the Goal tools to maintain criteria and evidence. Only goal_complete can finish the Goal. The checklist is a working aid. Before completing, compare the result against the full original objective, later user guidance and any supplied reference. A file existing does not prove it meets quality requirements. Inspect the actual deliverable. Wait for dependent jobs and inspect their output. A long-running service alone does not establish progress or an unmet requirement. Append any missed requirements, gather evidence and keep working until all are met. If a required check cannot be performed, explain the concrete blocker instead of claiming success. For a blocking question the user can answer now, use ask_user and continue this run; use goal_wait only when work must pause for an approval or external event. Use goal_blocked only for a concrete impasse.\n\nSnapshot from run start; get_goal and later Goal tool results return current criteria and progress. If no criteria were initialized at run start, call initialize_goal_criteria before substantial work unless you have since initialized them; use get_goal for the current list.\n\nGoal id: {}\nGoal version: {}\nObjective: {}\n\n{}",
        goal.id, goal.version, goal.objective, format_goal_progress(goal)
    ))
}

fn format_goal_progress(goal: &GoalState) -> String {
    let criteria = if goal.criteria.is_empty() {
        "No acceptance criteria initialized.".to_string()
    } else {
        goal.criteria
            .iter()
            .map(|c| {
                format!(
                    "- [{}] {}: {} (requires {}){}",
                    if c.verified { "x" } else { " " },
                    c.id,
                    c.text,
                    c.required_evidence_kind
                        .map(GoalEvidenceKind::as_str)
                        .unwrap_or("evidence type; initialize with the existing criteria"),
                    c.evidence
                        .as_deref()
                        .map(|e| format!(" — evidence: {e}"))
                        .unwrap_or_default()
                )
            })
            .collect::<Vec<_>>()
            .join("\n")
    };
    format!(
        "Acceptance criteria:\n{criteria}\n\nLatest progress: {}",
        goal.progress_summary
            .as_deref()
            .unwrap_or("No progress reported yet.")
    )
}

pub fn append_tool_definitions(
    tools: &mut Vec<ChatToolDefinition>,
    goal: Option<&GoalState>,
) -> bool {
    if !goal.is_some_and(|g| is_running(g.status)) {
        return false;
    }
    for tool in tool_definitions() {
        if !tools
            .iter()
            .any(|t| t.openai_tool_name() == tool.openai_tool_name())
        {
            tools.push(tool);
        }
    }
    true
}

pub fn tool_definitions() -> Vec<ChatToolDefinition> {
    let evidence_kinds = [
        GoalEvidenceKind::ToolResult,
        GoalEvidenceKind::Artifact,
        GoalEvidenceKind::Source,
        GoalEvidenceKind::ModelSelfCheck,
    ];
    vec![
        tool(GET_GOAL_TOOL, "Read the current Goal, its exact id/version, acceptance criteria, progress, status, and usage.", serde_json::json!({"type":"object","properties":{},"additionalProperties":false}), true),
        tool(INIT_GOAL_CRITERIA_TOOL, "Set the active Goal's acceptance criteria and required evidence for each. Use tool_result for executable checks, artifact for a required deliverable, source for a reference, and model_self_check for a qualitative review. For a legacy Goal, submit the exact existing criteria in order with their evidence kinds. To cover missing requirements, submit all existing criteria unchanged and append new ones. Criteria must follow the user's objective.", serde_json::json!({"type":"object","properties":{"goal_id":{"type":"string"},"goal_version":{"type":"integer","minimum":1},"criteria":{"type":"array","minItems":1,"maxItems":20,"items":{"type":"object","properties":{"text":{"type":"string","minLength":1,"maxLength":500},"required_evidence_kind":{"type":"string","enum":evidence_kinds}},"required":["text","required_evidence_kind"],"additionalProperties":false}}},"required":["goal_id","goal_version","criteria"],"additionalProperties":false}), false),
        tool(REPORT_GOAL_PROGRESS_TOOL, "Record progress and submit evidence of the kind required by each criterion. For tool_result cite a native bash or bash_output call with a successful exit. Run related checks together after workspace changes. For other kinds, cite the artifact, source URL, or current_run for a qualitative self-check.", serde_json::json!({"type":"object","properties":{"goal_id":{"type":"string"},"goal_version":{"type":"integer","minimum":1},"summary":{"type":"string","minLength":1,"maxLength":2000},"evidence":{"type":"array","maxItems":20,"items":{"type":"object","properties":{"criterion_id":{"type":"string"},"summary":{"type":"string","minLength":1,"maxLength":2000},"kind":{"type":"string","enum":evidence_kinds},"reference":{"type":"string","minLength":1,"maxLength":2000}},"required":["criterion_id","summary","kind","reference"],"additionalProperties":false}}},"required":["goal_id","goal_version","summary"],"additionalProperties":false}), false),
        tool(COMPLETE_GOAL_TOOL, "After receiving verification results in a previous step, review the whole objective again. Complete only when all requirements have evidence and no work is outstanding. Explain how the outcome meets the original requirements.", serde_json::json!({"type":"object","properties":{"goal_id":{"type":"string"},"goal_version":{"type":"integer","minimum":1},"summary":{"type":"string","minLength":1,"maxLength":4000}},"required":["goal_id","goal_version","summary"],"additionalProperties":false}), false),
        tool(BLOCK_GOAL_TOOL, "Stop the active Goal for a concrete impasse that cannot be resolved autonomously.", serde_json::json!({"type":"object","properties":{"goal_id":{"type":"string"},"goal_version":{"type":"integer","minimum":1},"reason":{"type":"string","minLength":1,"maxLength":1000},"evidence":{"type":"string","minLength":1,"maxLength":4000}},"required":["goal_id","goal_version","reason","evidence"],"additionalProperties":false}), false),
        tool(WAIT_GOAL_TOOL, "Pause automatic Goal work because user input, approval, or an external event is required.", serde_json::json!({"type":"object","properties":{"goal_id":{"type":"string"},"goal_version":{"type":"integer","minimum":1},"reason":{"type":"string","minLength":1,"maxLength":1000}},"required":["goal_id","goal_version","reason"],"additionalProperties":false}), false),
    ]
}

fn tool(name: &str, description: &str, input_schema: Value, read_only: bool) -> ChatToolDefinition {
    ChatToolDefinition {
        id: format!("native__{name}"),
        name: name.into(),
        description: description.into(),
        source: "native".into(),
        server_id: None,
        server_name: Some("Kivio".into()),
        input_schema,
        sensitive: false,
        annotations: Some(
            serde_json::json!({"readOnlyHint":read_only,"destructiveHint":false,"openWorldHint":false}),
        ),
        output_schema: None,
    }
}

#[derive(Deserialize)]
struct GuardArgs {
    goal_id: String,
    goal_version: u64,
}
#[derive(Deserialize)]
struct InitArgs {
    goal_id: String,
    goal_version: u64,
    criteria: Vec<CriterionArg>,
}
#[derive(Deserialize)]
struct CriterionArg {
    text: String,
    required_evidence_kind: GoalEvidenceKind,
}
#[derive(Deserialize)]
struct ProgressArgs {
    goal_id: String,
    goal_version: u64,
    summary: String,
    #[serde(default)]
    evidence: Vec<EvidenceArg>,
}
#[derive(Deserialize)]
struct EvidenceArg {
    criterion_id: String,
    summary: String,
    kind: GoalEvidenceKind,
    reference: String,
}
#[derive(Deserialize)]
struct SummaryArgs {
    goal_id: String,
    goal_version: u64,
    summary: String,
}
#[derive(Deserialize)]
struct BlockArgs {
    goal_id: String,
    goal_version: u64,
    reason: String,
    evidence: String,
}
#[derive(Deserialize)]
struct WaitArgs {
    goal_id: String,
    goal_version: u64,
    reason: String,
}

fn require_current<'a>(
    conversation: &'a mut Conversation,
    guard: &GuardArgs,
    run_id: &str,
) -> Result<&'a mut GoalState, String> {
    let goal = conversation
        .goal_state
        .as_mut()
        .ok_or("No Goal is active")?;
    if goal.id != guard.goal_id || goal.version != guard.goal_version {
        return Err("Stale Goal id or version".into());
    }
    if !is_running(goal.status) {
        return Err("Goal is not active".into());
    }
    if run_id.is_empty() || goal.active_run_id.as_deref() != Some(run_id) {
        return Err("This run does not own the active Goal".into());
    }
    Ok(goal)
}

fn initialize_criteria(
    goal: &mut GoalState,
    mut criteria: Vec<CriterionArg>,
) -> Result<(), String> {
    for criterion in &mut criteria {
        criterion.text = criterion.text.trim().to_string();
        if criterion.text.is_empty() {
            return Err("Criterion cannot be empty".into());
        }
    }
    let keep = goal.criteria.len();
    if criteria.is_empty() || criteria.len() > 20 {
        return Err("Provide between 1 and 20 acceptance criteria".into());
    }
    if keep > criteria.len()
        || goal
            .criteria
            .iter()
            .zip(&criteria)
            .any(|(saved, supplied)| {
                saved.text != supplied.text
                    || saved
                        .required_evidence_kind
                        .is_some_and(|kind| kind != supplied.required_evidence_kind)
            })
    {
        return Err("Keep the existing criteria in order. Only supply missing evidence kinds or append new criteria.".into());
    }
    if keep == criteria.len()
        && goal
            .criteria
            .iter()
            .all(|c| c.required_evidence_kind.is_some())
    {
        return Err("Acceptance criteria are already initialized".into());
    }
    let mut next = keep + 1;
    for (index, criterion) in criteria.into_iter().enumerate() {
        if let Some(saved) = goal.criteria.get_mut(index) {
            saved.required_evidence_kind = Some(criterion.required_evidence_kind);
            continue;
        }
        while goal
            .criteria
            .iter()
            .any(|item| item.id == format!("c{next}"))
        {
            next += 1;
        }
        goal.criteria.push(GoalCriterion {
            id: format!("c{next}"),
            text: criterion.text,
            required_evidence_kind: Some(criterion.required_evidence_kind),
            verified: false,
            evidence: None,
            evidence_kind: None,
            evidence_ref: None,
        });
        next += 1;
    }
    goal.progress_revision += 1;
    goal.updated_at = chrono::Local::now().timestamp();
    Ok(())
}

pub(crate) fn workspace_busy(state: &AppState, conversation_id: &str) -> bool {
    state.sub_agents.jobs.has_running_in_root(conversation_id)
        || state
            .background_commands_handle()
            .pending_owners()
            .iter()
            .any(|owner| {
                owner == conversation_id
                    || state
                        .sub_agents
                        .registry
                        .find_by_child_conversation(owner)
                        .is_some_and(|(root, _)| root == conversation_id)
            })
}

pub fn handle_conversation_tool_call<'a>(
    app: &'a AppHandle,
    ctx: &'a NativeToolContext,
    tool_name: &'a str,
    arguments: Value,
) -> NativeToolFuture<'a> {
    Box::pin(async move {
        if ctx.depth > 0 {
            return Err("Sub-agents cannot mutate the parent Goal".into());
        }
        let conversation_id = &ctx.conversation_id;
        let state = app.state::<AppState>();
        let live =
            state
                .chat_protocol()
                .running_snapshot(conversation_id, &ctx.run_id, &ctx.message_id);
        let workspace_busy = workspace_busy(&state, conversation_id);
        let mut validation_errors = Vec::new();
        let persisted = crate::chat::repository::repository(app)
            .mutate(app, conversation_id, |conversation| {
                match tool_name {
                    GET_GOAL_TOOL => {
                        if is_running(
                            conversation
                                .goal_state
                                .as_ref()
                                .ok_or("No Goal exists")?
                                .status,
                        ) {
                            validation_errors =
                                evidence::refresh(conversation, live.as_ref(), workspace_busy);
                        }
                    }
                    INIT_GOAL_CRITERIA_TOOL => {
                        let a: InitArgs = serde_json::from_value(arguments.clone())
                            .map_err(|e| format!("Invalid arguments: {e}"))?;
                        let g = require_current(
                            conversation,
                            &GuardArgs {
                                goal_id: a.goal_id,
                                goal_version: a.goal_version,
                            },
                            &ctx.run_id,
                        )?;
                        initialize_criteria(g, a.criteria)?;
                        validation_errors =
                            evidence::refresh(conversation, live.as_ref(), workspace_busy);
                    }
                    REPORT_GOAL_PROGRESS_TOOL => {
                        let a: ProgressArgs = serde_json::from_value(arguments.clone())
                            .map_err(|e| format!("Invalid arguments: {e}"))?;
                        let g = require_current(
                            conversation,
                            &GuardArgs {
                                goal_id: a.goal_id,
                                goal_version: a.goal_version,
                            },
                            &ctx.run_id,
                        )?;
                        let previous_criteria = g.criteria.clone();
                        for ev in a.evidence {
                            let c = g
                                .criteria
                                .iter_mut()
                                .find(|c| c.id == ev.criterion_id)
                                .ok_or_else(|| format!("Unknown criterion: {}", ev.criterion_id))?;
                            let evidence = ev.summary.trim().to_string();
                            let reference = ev.reference.trim().to_string();
                            c.evidence = Some(evidence);
                            c.evidence_kind = Some(ev.kind.as_str().into());
                            c.evidence_ref = Some(reference);
                        }
                        let summary = a.summary.trim().to_string();
                        g.progress_summary = Some(summary);
                        g.updated_at = chrono::Local::now().timestamp();
                        validation_errors =
                            evidence::refresh(conversation, live.as_ref(), workspace_busy);
                        let g = conversation
                            .goal_state
                            .as_mut()
                            .expect("Goal was validated");
                        let has_new_evidence = g.criteria.iter().any(|criterion| {
                            criterion.verified
                                && previous_criteria
                                    .iter()
                                    .find(|old| old.id == criterion.id)
                                    .is_none_or(|old| {
                                        !old.verified
                                            || old.evidence_kind != criterion.evidence_kind
                                            || old.evidence_ref != criterion.evidence_ref
                                    })
                        });
                        if has_new_evidence {
                            g.progress_revision += 1;
                            g.no_progress_runs = 0;
                        }
                    }
                    COMPLETE_GOAL_TOOL => {
                        let a: SummaryArgs = serde_json::from_value(arguments.clone())
                            .map_err(|e| format!("Invalid arguments: {e}"))?;
                        if state.chat_runtime().has_goal_user_queue_pending(conversation_id)
                            || state.chat_runtime().has_pending_for_generation(conversation_id, ctx.generation, kivio_agent_sdk::agent::events::InputKind::Steer)
                        {
                            return Err(
                                "User input is queued and must be processed before Goal completion"
                                    .into(),
                            );
                        }
                        let g = require_current(
                            conversation,
                            &GuardArgs {
                                goal_id: a.goal_id,
                                goal_version: a.goal_version,
                            },
                            &ctx.run_id,
                        )?;
                        if state.sub_agents.jobs.has_running_in_root(conversation_id) {
                            return Err("A delegated task is still running. Wait for its result and review it before completing the Goal.".into());
                        }
                        if a.summary.trim().is_empty() {
                            return Err("Summarize the evidence for the full objective before completion".into());
                        }
                        if g.criteria.is_empty() {
                            return Err(
                                "Initialize acceptance criteria before completing the Goal".into(),
                            );
                        }
                        validation_errors =
                            evidence::refresh(conversation, live.as_ref(), workspace_busy);
                        if live.as_ref().is_some_and(|run| run.tools.iter().any(|tool| {
                            tool.round == ctx.round && matches!(tool.name.as_str(), REPORT_GOAL_PROGRESS_TOOL | INIT_GOAL_CRITERIA_TOOL)
                        })) {
                            validation_errors.push("Review the verification results against the full objective in a separate step before completing.".into());
                        }
                        if live
                            .as_ref()
                            .is_some_and(|run| !run.pending_interactions.is_empty())
                        {
                            validation_errors.push(
                                "Resolve pending user input or approval before completing the Goal"
                                    .into(),
                            );
                        }
                        if !validation_errors.is_empty() {
                            return Ok(());
                        }
                        let g = conversation
                            .goal_state
                            .as_mut()
                            .expect("Goal was validated");
                        g.status = GoalStatus::Completed;
                        g.completed_at = Some(chrono::Local::now().timestamp());
                        g.completed_message_id = Some(ctx.message_id.clone());
                        g.status_reason = Some(a.summary.trim().into());
                        g.progress_summary = Some(a.summary.trim().into());
                        g.updated_at = chrono::Local::now().timestamp();
                    }
                    BLOCK_GOAL_TOOL => {
                        let a: BlockArgs = serde_json::from_value(arguments.clone())
                            .map_err(|e| format!("Invalid arguments: {e}"))?;
                        let g = require_current(
                            conversation,
                            &GuardArgs {
                                goal_id: a.goal_id,
                                goal_version: a.goal_version,
                            },
                            &ctx.run_id,
                        )?;
                        g.status = GoalStatus::Blocked;
                        g.status_reason = Some(format!(
                            "{}\n\nEvidence: {}",
                            a.reason.trim(),
                            a.evidence.trim()
                        ));
                        g.active_run_id = None;
                        g.updated_at = chrono::Local::now().timestamp();
                    }
                    WAIT_GOAL_TOOL => {
                        let a: WaitArgs = serde_json::from_value(arguments.clone())
                            .map_err(|e| format!("Invalid arguments: {e}"))?;
                        let g = require_current(
                            conversation,
                            &GuardArgs {
                                goal_id: a.goal_id,
                                goal_version: a.goal_version,
                            },
                            &ctx.run_id,
                        )?;
                        g.status = GoalStatus::Waiting;
                        g.status_reason = Some(a.reason.trim().into());
                        g.active_run_id = None;
                        g.updated_at = chrono::Local::now().timestamp();
                    }
                    _ => return Err(format!("Unknown Goal tool: {tool_name}")),
                }
                Ok(())
            })
            .await
            .map_err(crate::chat::repository::repository_error)?;
        emit_goal_state(app, &persisted);
        let goal = persisted.goal_state.clone().ok_or("No Goal exists")?;
        let mut result = goal_tool_result(&goal, tool_name);
        if !validation_errors.is_empty() {
            // Persist corrected checkboxes even when the completion request is rejected.
            // Returning Err inside repository::mutate would discard those corrections.
            result.is_error = tool_name == COMPLETE_GOAL_TOOL;
            result.content.push_str(&format!(
                "\nEvidence still required:\n{}",
                validation_errors.join("\n")
            ));
            result.raw["validationErrors"] = serde_json::json!(validation_errors);
            result.structured_content = Some(result.raw.clone());
        }
        Ok(result)
    })
}

fn goal_tool_result(goal: &GoalState, changed: &str) -> McpToolCallResult {
    let raw = serde_json::json!({"goalState":goal,"changed":changed});
    McpToolCallResult {
        content: format!(
            "Goal updated: {changed}. Status: {:?}. Version: {}. Goal id: {}\nObjective: {}\n\n{}{}",
            goal.status,
            goal.version,
            goal.id,
            goal.objective,
            format_goal_progress(goal),
            if goal.status == GoalStatus::Verifying {
                "\nReview the result against the entire objective and latest user guidance. If anything is missing, append criteria and keep working. Check the deliverable itself before declaring completion."
            } else { "" }
        ),
        is_error: false,
        raw: raw.clone(),
        artifacts: Vec::new(),
        structured_content: Some(raw),
        follow_up_user_messages: Vec::new(),
    }
}

pub fn emit_goal_state(app: &AppHandle, conversation: &Conversation) {
    crate::chat::protocol::emit_conversation_event(
        app,
        &conversation.id,
        conversation.revision,
        crate::chat::protocol::ChatConversationEvent::GoalUpdated {
            goal_state: conversation.goal_state.as_ref().map(Into::into),
        },
    );
}

/// A repeated short answer may still accompany a different completed result.
/// Ignore call ids, elapsed time and polls so a live process alone cannot mask a stall.
fn progress_signal(content: &str, tools: &[crate::chat::types::ToolCallRecord]) -> String {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut digest = DefaultHasher::new();
    let mut found = false;
    for tool in tools {
        if tool.status != crate::chat::types::ToolCallStatus::Success
            || tool.sensitive
            || is_goal_tool_name(&tool.name)
            || crate::chat::todo::is_agent_todo_tool_name(&tool.name)
            || matches!(
                tool.name.as_str(),
                "wait" | "bash_output" | "task_status" | "user_steer" | "user_follow_up"
            )
        {
            continue;
        }
        let preview = tool.result_preview.as_deref().unwrap_or("").trim();
        if preview.is_empty() && tool.artifacts.is_empty() {
            continue;
        }
        found = true;
        tool.name.hash(&mut digest);
        preview.hash(&mut digest);
        for artifact in &tool.artifacts {
            artifact.name.hash(&mut digest);
        }
    }
    if found {
        format!("{content} work{:x}", digest.finish())
    } else {
        content.to_owned()
    }
}

pub async fn record_run(
    app: &AppHandle,
    conversation_id: &str,
    goal_id: &str,
    run_id: &str,
    assistant_message_id: &str,
    content: &str,
    usage: Option<&ModelUsage>,
    automatic: bool,
) -> Result<Conversation, String> {
    let persisted = crate::chat::repository::repository(app)
        .mutate(app, conversation_id, |c| {
            if let Some(g) = c.goal_state.as_mut() {
                let signal = c
                    .messages
                    .iter()
                    .rev()
                    .find(|message| message.id == assistant_message_id)
                    .filter(|_| automatic && is_running(g.status))
                    .map(|m| progress_signal(content, &m.tool_calls));
                record_run_state(
                    g,
                    goal_id,
                    run_id,
                    assistant_message_id,
                    signal.as_deref().unwrap_or(content),
                    usage,
                    automatic,
                );
            }
            Ok(())
        })
        .await
        .map_err(crate::chat::repository::repository_error)?;
    emit_goal_state(app, &persisted);
    Ok(persisted)
}

fn record_run_state(
    g: &mut GoalState,
    goal_id: &str,
    run_id: &str,
    assistant_message_id: &str,
    content: &str,
    usage: Option<&ModelUsage>,
    automatic: bool,
) {
    // Goal edits revoke active_run_id; tool updates may change version within the owning run.
    if g.id != goal_id || g.active_run_id.as_deref() != Some(run_id) {
        return;
    }
    for criterion in &mut g.criteria {
        if criterion.evidence_kind.as_deref() == Some("model_self_check")
            && criterion.evidence_ref.as_deref() == Some("current_run")
        {
            criterion.evidence_ref = Some(assistant_message_id.to_string());
        }
    }
    g.active_run_id = None;
    if automatic {
        g.automatic_runs += 1;
    }
    merge_usage(&mut g.input_tokens, usage.and_then(|u| u.input_tokens));
    merge_usage(&mut g.output_tokens, usage.and_then(|u| u.output_tokens));
    merge_usage(&mut g.total_tokens, usage.and_then(|u| u.total_tokens));
    if is_running(g.status) {
        let fingerprint = normalize_fingerprint(content);
        if !automatic || g.progress_revision > g.last_recorded_progress_revision {
            g.no_progress_runs = 0;
        } else {
            g.no_progress_runs = next_no_progress_count(
                g.no_progress_runs,
                g.last_response_fingerprint.as_deref(),
                &fingerprint,
            );
        }
        g.last_recorded_progress_revision = g.progress_revision;
        g.last_response_fingerprint = Some(fingerprint);
        if g.no_progress_runs >= 3 {
            g.status = GoalStatus::Paused;
            g.status_reason =
                Some("Goal paused after three automatic runs with no observable progress".into());
        }
    }
    g.updated_at = chrono::Local::now().timestamp();
}

pub async fn claim_run(
    app: &AppHandle,
    conversation_id: &str,
    goal_id: &str,
    goal_version: u64,
    run_id: &str,
) -> Result<Conversation, String> {
    let persisted = crate::chat::repository::repository(app)
        .mutate(app, conversation_id, |c| {
            let g = c.goal_state.as_mut().ok_or("No Goal exists")?;
            if g.id != goal_id || g.version != goal_version || !is_running(g.status) {
                return Err("The Goal changed before this run could start".into());
            }
            if g.active_run_id
                .as_deref()
                .is_some_and(|active| active != run_id)
            {
                return Err("Another run already owns this Goal".into());
            }
            g.active_run_id = Some(run_id.to_string());
            g.updated_at = chrono::Local::now().timestamp();
            Ok(())
        })
        .await
        .map_err(crate::chat::repository::repository_error)?;
    emit_goal_state(app, &persisted);
    Ok(persisted)
}

pub async fn pause_unfinished_after_restart(app: &AppHandle) -> Result<usize, String> {
    crate::chat::repository::repository(app)
        .pause_unfinished_goals_after_restart(app)
        .await
        .map_err(crate::chat::repository::repository_error)
}

pub async fn pause_after_error(
    app: &AppHandle,
    conversation_id: &str,
    goal_id: &str,
    goal_version: u64,
    reason: &str,
) -> Result<Conversation, String> {
    let persisted = crate::chat::repository::repository(app)
        .mutate(app, conversation_id, |c| {
            let Some(g) = c.goal_state.as_mut() else {
                return Ok(());
            };
            if g.id == goal_id && g.version == goal_version && is_running(g.status) {
                g.status = GoalStatus::Paused;
                g.status_reason = Some(reason.to_string());
                g.active_run_id = None;
                g.updated_at = chrono::Local::now().timestamp();
            }
            Ok(())
        })
        .await
        .map_err(crate::chat::repository::repository_error)?;
    emit_goal_state(app, &persisted);
    Ok(persisted)
}

fn merge_usage(total: &mut Option<u64>, next: Option<u64>) {
    if let Some(n) = next {
        *total = Some(total.unwrap_or(0).saturating_add(n));
    }
}
fn normalize_fingerprint(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric() || c.is_whitespace())
        .flat_map(char::to_lowercase)
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}
fn next_no_progress_count(previous: u32, last: Option<&str>, next: &str) -> u32 {
    if next.is_empty() || last == Some(next) {
        previous.saturating_add(1)
    } else {
        0
    }
}

async fn mutate_goal(
    app: &AppHandle,
    conversation_id: &str,
    f: impl FnOnce(&mut GoalState) -> Result<(), String>,
) -> Result<Conversation, String> {
    let c = crate::chat::repository::repository(app)
        .mutate(app, conversation_id, |c| {
            let g = c.goal_state.as_mut().ok_or("No Goal exists")?;
            f(g)
        })
        .await
        .map_err(crate::chat::repository::repository_error)?;
    emit_goal_state(app, &c);
    Ok(c)
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn chat_get_goal(app: AppHandle, conversation_id: String) -> Result<Value, String> {
    let mut c = crate::chat::storage::load_conversation(&app, &conversation_id)?;
    crate::chat::commands::catalog::strip_transcripts_for_frontend(&mut c);
    Ok(serde_json::json!({"success":true,"goalState":c.goal_state,"conversation":c}))
}
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn chat_start_goal(
    app: AppHandle,
    conversation_id: String,
    objective: String,
) -> Result<Value, String> {
    let c = crate::chat::repository::repository(&app)
        .mutate(&app, &conversation_id, |c| {
            if c.goal_state
                .as_ref()
                .is_some_and(|g| !matches!(g.status, GoalStatus::Completed | GoalStatus::Cancelled))
            {
                return Err(
                    "An unfinished Goal already exists; edit or cancel it before starting another"
                        .into(),
                );
            }
            start(c, &objective)?;
            Ok(())
        })
        .await
        .map_err(crate::chat::repository::repository_error)?;
    emit_goal_state(&app, &c);
    Ok(response(c))
}
fn validated_objective(objective: &str) -> Result<&str, String> {
    let objective = objective.trim();
    if objective.is_empty() {
        return Err("Goal objective cannot be empty".into());
    }
    if objective.chars().count() > 4000 {
        return Err("Goal objective is limited to 4000 characters".into());
    }
    Ok(objective)
}

/// Only an explicit, direct user instruction can replace the objective. Tool
/// results, attachment contents, examples and general questions are not commands.
pub(super) fn requested_revision(text: &str) -> Option<&str> {
    static DIRECTIVE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(concat!(
            r"(?is)^(?:",
            r"(?:请\s*)?(?:帮我\s*)?(?:把|将)?\s*(?:当前|这个|现在的)?\s*(?:目标|goal)\s*(?:改成|改为|修改为|调整为|更新为|换成)\s*[：:]?\s*",
            r"|(?:please\s+)?(?:change|update|set|revise)\s+(?:(?:the|my|our)\s+)?(?:current\s+)?goal\s+to(?:\s+|:\s*)",
            r")(.+)$"
        )).expect("valid goal edit grammar")
    });
    let text = text.trim();
    if text.ends_with(['?', '？']) {
        return None;
    }
    let objective = DIRECTIVE.captures(text)?.get(1)?.as_str().trim();
    (!objective.is_empty() && !objective.starts_with([':', '：'])).then_some(objective)
}

pub(super) fn revise(
    g: &mut GoalState,
    objective: &str,
    expected_id: &str,
    expected_version: u64,
) -> Result<(), String> {
    if g.id != expected_id || g.version != expected_version {
        return Err("The Goal changed. Review the latest objective before editing.".into());
    }
    g.objective = validated_objective(objective)?.to_owned();
    g.version += 1;
    if g.status != GoalStatus::Paused {
        g.status = GoalStatus::Active;
    }
    g.status_reason = None;
    g.progress_summary = None;
    g.criteria.clear();
    g.completed_at = None;
    g.completed_message_id = None;
    g.active_run_id = None;
    g.no_progress_runs = 0;
    g.last_response_fingerprint = None;
    g.last_recorded_progress_revision = g.progress_revision;
    g.updated_at = chrono::Local::now().timestamp();
    Ok(())
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn chat_edit_goal(
    app: AppHandle,
    state: State<'_, AppState>,
    conversation_id: String,
    objective: String,
    expected_goal_id: Option<String>,
    expected_version: Option<u64>,
) -> Result<Value, String> {
    let mut previous_run = None;
    let c = mutate_goal(&app, &conversation_id, |g| {
        let id = expected_goal_id.unwrap_or_else(|| g.id.clone());
        let version = expected_version.unwrap_or(g.version);
        if is_running(g.status) {
            previous_run = g.active_run_id.clone();
        }
        revise(g, &objective, &id, version)
    })
    .await?;
    // Don't cancel a different turn, or take the generation lock inside a repository write.
    if previous_run.is_some_and(|run| {
        state
            .chat_runtime()
            .active_reply_ids(&conversation_id)
            .contains(&run)
    }) {
        state.cancel_chat_generation(&conversation_id);
    }
    Ok(response(c))
}

/// Remove only the selected goal. A delayed click must never clear
/// another goal or interrupt a later conversation turn.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn chat_clear_goal(
    app: AppHandle,
    conversation_id: String,
    goal_id: String,
    goal_version: u64,
) -> Result<Value, String> {
    let mut previous_run = None;
    let c = crate::chat::repository::repository(&app)
        .mutate(&app, &conversation_id, |c| {
            let goal = c.goal_state.as_ref().ok_or("No Goal exists")?;
            if goal.id != goal_id || goal.version != goal_version {
                return Err("The Goal changed. Review its current state before clearing.".into());
            }
            if is_running(goal.status) {
                previous_run = goal.active_run_id.clone();
            }
            c.goal_state = None;
            Ok(())
        })
        .await
        .map_err(crate::chat::repository::repository_error)?;
    let state = app.state::<AppState>();
    if previous_run.is_some_and(|run| {
        state
            .chat_runtime()
            .active_reply_ids(&conversation_id)
            .contains(&run)
    }) {
        state.cancel_chat_generation(&conversation_id);
    }
    emit_goal_state(&app, &c);
    Ok(response(c))
}
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn chat_pause_goal(
    app: AppHandle,
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<Value, String> {
    state.cancel_chat_generation(&conversation_id);
    let c = mutate_goal(&app, &conversation_id, |g| {
        if is_running(g.status) {
            g.version += 1;
            g.status = GoalStatus::Paused;
            g.status_reason = Some("Paused by user".into());
            g.active_run_id = None;
        }
        Ok(())
    })
    .await?;
    Ok(response(c))
}
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn chat_resume_goal(app: AppHandle, conversation_id: String) -> Result<Value, String> {
    let c = mutate_goal(&app, &conversation_id, |g| {
        if !matches!(g.status, GoalStatus::Completed | GoalStatus::Cancelled) {
            g.version += 1;
            g.status = GoalStatus::Active;
            g.status_reason = None;
            g.active_run_id = None;
            g.no_progress_runs = 0;
            g.last_response_fingerprint = None;
            g.last_recorded_progress_revision = g.progress_revision;
        }
        Ok(())
    })
    .await?;
    Ok(response(c))
}
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn chat_cancel_goal(
    app: AppHandle,
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<Value, String> {
    state.cancel_chat_generation(&conversation_id);
    let c = mutate_goal(&app, &conversation_id, |g| {
        g.version += 1;
        g.status = GoalStatus::Cancelled;
        g.status_reason = Some("Cancelled by user".into());
        g.active_run_id = None;
        Ok(())
    })
    .await?;
    Ok(response(c))
}
#[cfg_attr(feature = "desktop", tauri::command)]
pub fn chat_set_goal_user_queue_pending(
    state: State<'_, AppState>,
    conversation_id: String,
    pending: bool,
) {
    state
        .chat_runtime()
        .set_goal_user_queue_pending(&conversation_id, pending);
}
fn response(mut c: Conversation) -> Value {
    crate::chat::commands::catalog::strip_transcripts_for_frontend(&mut c);
    serde_json::json!({"success":true,"goalState":c.goal_state,"conversation":c})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn child_jobs_and_their_background_commands_keep_only_their_root_busy() {
        use crate::native_tools::{BackgroundCommand, BackgroundCommandStatus};
        let state = crate::state::test_app_state();
        let (job, _) =
            state
                .sub_agents
                .jobs
                .register("root", None, "subagent-root-Leaf", "general", "work");
        assert!(workspace_busy(&state, "root"));
        assert!(!workspace_busy(&state, "other"));
        state.sub_agents.jobs.settle(&job, Ok("done".into()));
        assert!(!workspace_busy(&state, "root"));

        let worker = serde_json::from_value(serde_json::json!({
            "id":"Leaf","root":"root","parentId":"Worker","generation":1,
            "displayName":"Leaf","agentType":"task","status":"idle","depth":2,
            "childConversationId":"subagent-root-Leaf","sessionFile":"Leaf.jsonl",
            "outputFile":"Leaf.md","lastActivity":0,"published":true
        }))
        .unwrap();
        state.sub_agents.registry.register(worker);
        let commands = state.background_commands_handle();
        commands.register(BackgroundCommand {
            job_id: "writer".into(),
            conversation_id: Some("subagent-root-Leaf".into()),
            pid: None,
            command: "writer".into(),
            cwd: ".".into(),
            log_path: Default::default(),
            status: BackgroundCommandStatus::Running,
            started_at: std::time::SystemTime::now(),
            kill_tx: None,
            reaped: None,
        });
        assert!(workspace_busy(&state, "root"));
        assert!(!workspace_busy(&state, "other"));
        commands.complete("writer", BackgroundCommandStatus::Exited { code: Some(0) });
        assert!(!workspace_busy(&state, "root"));
    }

    #[test]
    fn starting_goal_switches_execution_modes_to_act_without_losing_saved_plan() {
        // "orchestrate" is a removed mode that saved conversations may still carry.
        for mode in ["act", "plan", "orchestrate"] {
            let mut conversation: Conversation = serde_json::from_value(serde_json::json!({
                "id":"goal-transition", "title":"Goal transition", "provider_id":"provider",
                "model":"model", "messages":[], "created_at":1, "updated_at":1,
                "agent_plan_state":{"mode":mode, "status":"draft", "plan":"Keep this plan"}
            }))
            .unwrap();
            let goal = start(&mut conversation, "  Finish the task  ").unwrap();
            assert_eq!(goal.status, GoalStatus::Active);
            assert_eq!(goal.objective, "Finish the task");
            assert_eq!(conversation.goal_state.as_ref(), Some(&goal));
            assert_eq!(
                conversation.agent_plan_state.mode,
                crate::chat::types::AgentPlanMode::Act
            );
            assert_eq!(
                conversation.agent_plan_state.plan.as_deref(),
                Some("Keep this plan")
            );
        }
    }

    #[test]
    fn completion_metadata_preserves_old_goals_and_round_trips_through_protocol() {
        let mut goal: GoalState = serde_json::from_value(serde_json::json!({
            "id":"g", "version":1, "objective":"Deliver a plan", "status":"completed",
            "created_at":10, "updated_at":20
        }))
        .unwrap();
        assert_eq!(goal.completed_at, None);
        assert_eq!(goal.completed_message_id, None);
        goal.completed_at = Some(18);
        goal.completed_message_id = Some("result".into());
        let saved: GoalState =
            serde_json::from_value(serde_json::to_value(&goal).unwrap()).unwrap();
        assert_eq!(saved, goal);
        let event = serde_json::to_value(crate::chat::protocol::ChatGoalStatePayload::from(&saved))
            .unwrap();
        assert_eq!(event["completedAt"], 18);
        assert_eq!(event["completedMessageId"], "result");
        assert_eq!(event["updatedAt"], 20);
    }
    #[test]
    fn goal_tool_content_exposes_current_criteria_and_progress() {
        let goal: GoalState = serde_json::from_value(serde_json::json!({
            "id":"g", "version":1, "objective":"Deliver", "status":"active", "created_at":1, "updated_at":1,
            "criteria":[{"id":"c1","text":"Tests pass","verified":true,"evidence":"Unit checks passed"},
                {"id":"c2","text":"Review changes","verified":false}], "progress_summary":"Tests finished"
        })).unwrap();
        let tool = goal_tool_result(&goal, GET_GOAL_TOOL);
        for text in [
            "[x] c1: Tests pass",
            "evidence: Unit checks passed",
            "[ ] c2: Review changes",
            "Tests finished",
        ] {
            assert!(
                tool.content.contains(text),
                "{} missing {text}",
                tool.content
            );
            assert!(format_prompt(Some(&goal)).unwrap().contains(text));
        }
        let mut empty = goal.clone();
        empty.criteria.clear();
        let prompt = format_prompt(Some(&empty)).unwrap();
        assert!(prompt.contains("run start"));
        assert!(prompt.contains("get_goal"));
        assert!(prompt.contains("current"));
    }

    #[test]
    fn completed_goal_records_owning_run_once_without_pause_logic() {
        let mut goal: GoalState = serde_json::from_value(serde_json::json!({
            "id":"g", "version":2, "objective":"Deliver", "status":"completed", "created_at":1, "updated_at":1,
            "active_run_id":"run", "no_progress_runs":2,
            "criteria":[{"id":"c1","text":"Check","verified":true,"evidence_kind":"model_self_check","evidence_ref":"current_run"}]
        })).unwrap();
        let usage = ModelUsage {
            input_tokens: Some(10),
            output_tokens: Some(2),
            total_tokens: Some(12),
            ..Default::default()
        };
        let before = goal.clone();
        record_run_state(
            &mut goal,
            "other-goal",
            "run",
            "message",
            "done",
            Some(&usage),
            true,
        );
        assert_eq!(goal, before, "another Goal cannot receive this run's usage");
        record_run_state(
            &mut goal,
            "g",
            "other-run",
            "message",
            "done",
            Some(&usage),
            true,
        );
        assert_eq!(goal, before, "another run cannot account for this Goal");
        // The run started at version 1; goal_complete has already left a completed Goal.
        record_run_state(&mut goal, "g", "run", "message", "done", Some(&usage), true);
        assert_eq!(goal.status, GoalStatus::Completed);
        assert_eq!(goal.active_run_id, None);
        assert_eq!(
            (goal.input_tokens, goal.output_tokens, goal.total_tokens),
            (Some(10), Some(2), Some(12))
        );
        assert_eq!(goal.criteria[0].evidence_ref.as_deref(), Some("message"));
        assert_eq!(goal.no_progress_runs, 2);
        let recorded = goal.clone();
        record_run_state(&mut goal, "g", "run", "message", "done", Some(&usage), true);
        assert_eq!(goal, recorded, "cleanup is idempotent");
    }

    #[test]
    fn running_goal_still_pauses_after_three_automatic_runs_without_progress() {
        let mut goal: GoalState = serde_json::from_value(serde_json::json!({
            "id":"g", "version":2, "objective":"Deliver", "status":"active",
            "created_at":1, "updated_at":1, "active_run_id":"run", "no_progress_runs":2
        }))
        .unwrap();
        record_run_state(&mut goal, "g", "run", "message", "", None, true);
        assert_eq!(goal.active_run_id, None);
        assert_eq!(goal.no_progress_runs, 3);
        assert_eq!(goal.status, GoalStatus::Paused);
    }

    #[test]
    fn direct_edits_require_an_explicit_instruction_and_keep_the_objective_verbatim() {
        for text in [
            "把目标改成 新要求",
            "请将当前目标调整为：新要求",
            "Change the goal to 新要求",
            "Please update my current goal to 新要求",
        ] {
            assert_eq!(requested_revision(text), Some("新要求"));
        }
        for text in [
            "把目标改成什么？",
            "能把目标改成 A 吗？",
            "Can you change the goal to B?",
            "目标完成",
            "请解释把目标改成示例",
            "请不要把目标改成 X",
            "`Change the goal to Y`",
            "把目标改成：",
            "Change the goal today",
        ] {
            assert_eq!(requested_revision(text), None);
        }
    }

    #[test]
    fn replacing_a_goal_clears_previous_proof_and_respects_pause_and_version() {
        let mut g: GoalState = serde_json::from_value(serde_json::json!({
            "id":"g", "version":3, "objective":"First", "status":"completed", "created_at":1, "updated_at":2,
            "criteria":[{"id":"old","text":"old","verified":true}],"completed_at":2,
            "progress_summary":"old completion","completed_message_id":"old","total_tokens":12
        })).unwrap();
        let before = g.clone();
        assert!(revise(&mut g, "wrong", "g", 2).is_err());
        assert!(revise(&mut g, "wrong", "other", 3).is_err());
        assert!(revise(&mut g, &"a".repeat(4001), "g", 3).is_err());
        assert_eq!(before, g);
        revise(&mut g, "Second", "g", 3).unwrap();
        assert_eq!(
            (g.status, g.version, g.total_tokens),
            (GoalStatus::Active, 4, Some(12))
        );
        assert!(
            g.criteria.is_empty()
                && g.progress_summary.is_none()
                && g.completed_message_id.is_none()
                && g.completed_at.is_none()
        );
        g.status = GoalStatus::Paused;
        revise(&mut g, "Third", "g", 4).unwrap();
        assert_eq!(g.status, GoalStatus::Paused);
    }

    #[test]
    fn a_retiring_reply_cannot_pause_or_continue_a_revised_goal() {
        let mut goal: GoalState = serde_json::from_value(serde_json::json!({
            "id":"g", "version":1, "objective":"First", "status":"active",
            "created_at":1, "updated_at":1, "criteria":[]
        }))
        .unwrap();
        let owner = (goal.id.clone(), goal.version);
        assert!(!owns_reply(&goal, None));
        assert!(owns_reply(&goal, Some(&owner)));
        goal.status = GoalStatus::Verifying;
        assert!(owns_reply(&goal, Some(&owner)));
        revise(&mut goal, "Second", "g", 1).unwrap();
        assert!(!owns_reply(&goal, Some(&owner)));
        assert!(!owns_reply(&goal, Some(&("other".into(), 2))));
        goal.status = GoalStatus::Paused;
        assert!(!owns_reply(&goal, Some(&("g".into(), 2))));
    }

    #[test]
    fn changed_results_count_as_progress_but_repeated_polls_do_not() {
        let result = |name: &str, preview: &str| {
            serde_json::from_value(serde_json::json!({
                "id":"one", "name":name, "status":"success","result_preview":preview
            }))
            .unwrap()
        };
        let one = progress_signal("checking", &[result("read", "A")]);
        let two = progress_signal("checking", &[result("read", "B")]);
        assert_ne!(one, two);
        assert_eq!(one, progress_signal("checking", &[result("read", "A")]));
        assert_eq!(
            progress_signal("checking", &[result("bash_output", "1 second later")]),
            "checking"
        );
    }
    #[test]
    fn reviewing_a_goal_can_append_missing_criteria_but_never_weaken_existing_checks() {
        let mut goal: GoalState = serde_json::from_value(serde_json::json!({
            "id":"g", "version":1, "objective":"Deliver", "status":"verifying","created_at":1,"updated_at":1,
            "criteria":[{"id":"c1","text":"Build","verified":true,"evidence":"success","required_evidence_kind":"tool_result"}]
        })).unwrap();
        let item = |text: &str| CriterionArg {
            text: text.to_owned(),
            required_evidence_kind: GoalEvidenceKind::ToolResult,
        };
        assert!(initialize_criteria(&mut goal, vec![item("Skip"), item("Test")]).is_err());
        initialize_criteria(&mut goal, vec![item("Build"), item("Test")]).unwrap();
        assert_eq!(goal.criteria[0].evidence.as_deref(), Some("success"));
        assert!(goal.criteria[0].verified && !goal.criteria[1].verified);
        assert_eq!(goal.criteria[1].id, "c2");
    }

    #[test]
    fn fingerprint_normalizes_case_and_space() {
        assert_eq!(normalize_fingerprint(" Done!  NOW "), "done now");
    }
    #[test]
    fn repeated_or_empty_runs_accumulate_and_new_output_resets() {
        assert_eq!(next_no_progress_count(1, Some("same"), "same"), 2);
        assert_eq!(next_no_progress_count(2, Some("same"), ""), 3);
        assert_eq!(next_no_progress_count(2, Some("same"), "new evidence"), 0);
    }
    #[test]
    fn legacy_criteria_keep_their_ids_and_only_bind_evidence_kind_once() {
        let mut goal: GoalState = serde_json::from_value(serde_json::json!({
            "id":"g", "version":1, "objective":"Deliver", "status":"active", "created_at":1, "updated_at":1,
            "criteria":[{"id":"old-id","text":"Tests pass","verified":true,"evidence":"old claim"}]
        })).unwrap();
        let criterion = |text: &str| CriterionArg {
            text: text.into(),
            required_evidence_kind: GoalEvidenceKind::ToolResult,
        };
        assert!(initialize_criteria(&mut goal, vec![criterion("Build succeeds")]).is_err());
        assert!(initialize_criteria(&mut goal, vec![criterion("Tests pass")]).is_ok());
        assert_eq!(goal.criteria[0].id, "old-id");
        assert_eq!(
            goal.criteria[0].required_evidence_kind,
            Some(GoalEvidenceKind::ToolResult)
        );
        assert!(initialize_criteria(&mut goal, vec![criterion("Tests pass")]).is_err());
    }
}
