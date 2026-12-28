//! External Bot discovery and import (Orca, Hermes, OpenBot, OpenClaw, and generic Markdown folders).
//!
//! All discovery is strictly read-only (`open_external_readonly` for SQLite databases, regular file reads
//! with symlink/credential guards). Source software files and databases are never modified.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::{DateTime, NaiveDateTime, Timelike, Utc};
use kivio_host_core::sqlite::open_external_readonly;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::scheduled_tasks::types::ScheduleRule;

use super::store::{atomic_write_text, BotStore};
use super::types::{BotAvatar, BotRuntimeSelection};

const MAX_READ_BYTES: u64 = 2 * 1024 * 1024;
const MAX_SKILL_FILE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_COPY_FILES_PER_SECTION: usize = 256;
const MAX_COPY_DEPTH: usize = 6;
const SQLITE_BUSY_TIMEOUT: Duration = Duration::from_secs(2);

/// Sensitive file / directory names that must never be read or copied from an external Bot home.
const FORBIDDEN_CREDENTIAL_NAMES: &[&str] = &[
    ".env",
    ".env.local",
    ".envrc",
    "auth.json",
    "auth.lock",
    "npmrc",
    ".npmrc",
    ".anthropic_oauth.json",
    "google_token.json",
    "google_oauth_pending.json",
    "google_client_secret.json",
    "google_chat_user_tokens",
    "google_chat_user_client_secret.json",
    "google_chat_user_oauth_pending.json",
    "google_chat_user_token.json",
    "slack_tokens.json",
    "honcho.json",
    "mem0.json",
    "webhook_subscriptions.json",
    "teams_pipeline_store.json",
    "openbot-central-auth-v1.bin",
    "openbot-watch-relay-key-v1.json",
    "pairing",
    "browser-profile",
    "browser-profiles",
    "browser_profiles",
    "browser_auth",
    "bot-desktop",
    "webapp",
    "vault",
    "cookies",
    "sessions",
    "logs",
    "state.db",
    "state.db-wal",
    "state.db-shm",
    "__pycache__",
    ".git",
    "node_modules",
];

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub enum BotImportSourceKind {
    Orca,
    Hermes,
    OpenBot,
    OpenClaw,
    CustomFolder,
}

impl BotImportSourceKind {
    pub fn label(self) -> &'static str {
        match self {
            Self::Orca => "Orca",
            Self::Hermes => "Hermes",
            Self::OpenBot => "OpenBot",
            Self::OpenClaw => "OpenClaw",
            Self::CustomFolder => "本地文件夹",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImportableBotSkill {
    pub id: String,
    pub name: String,
    pub description: String,
    pub source_path: String,
    pub bundled: bool,
    pub file_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImportableBotSchedule {
    pub id: String,
    pub name: String,
    pub prompt: String,
    pub schedule: ScheduleRule,
    pub schedule_display: String,
    pub original_enabled: bool,
    pub precheck_warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportableBotCandidate {
    pub candidate_id: String,
    pub source: BotImportSourceKind,
    pub source_label: String,
    pub source_path: String,
    pub name: String,
    pub summary: Option<String>,
    pub suggested_agent_cli: Option<String>,
    pub suggested_color: Option<String>,
    pub has_soul: bool,
    pub soul_markdown: String,
    pub has_memory: bool,
    pub memory_fact_count: usize,
    pub memory_markdown: String,
    pub memory_subdir_path: Option<String>,
    pub memory_subdir_files: usize,
    pub skills: Vec<ImportableBotSkill>,
    pub schedules: Vec<ImportableBotSchedule>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotImportDiscoverResult {
    pub candidates: Vec<ImportableBotCandidate>,
    pub scanned_sources: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotImportExecuteInput {
    pub candidate_id: String,
    pub source: BotImportSourceKind,
    pub source_path: String,
    pub name: String,
    #[serde(default)]
    pub avatar: Option<BotAvatar>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub runtime: Option<BotRuntimeSelection>,
    #[serde(default = "default_true")]
    pub include_soul: bool,
    #[serde(default)]
    pub soul_override: Option<String>,
    #[serde(default = "default_true")]
    pub include_memory: bool,
    #[serde(default)]
    pub selected_skill_ids: Vec<String>,
    #[serde(default)]
    pub selected_schedule_ids: Vec<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterializedImportStats {
    pub imported_skills: usize,
    pub imported_memory_files: usize,
    pub warnings: Vec<String>,
}

/// Discovers importable Bots from all known local installations, or inspects a specific folder.
pub fn discover_importable_bots(
    custom_dir: Option<&Path>,
) -> Result<BotImportDiscoverResult, String> {
    if let Some(dir) = custom_dir {
        if !dir.is_dir() {
            return Err(format!("所选目录不存在: {}", dir.display()));
        }
        let candidate = inspect_custom_folder(dir)?;
        return Ok(BotImportDiscoverResult {
            candidates: vec![candidate],
            scanned_sources: vec![dir.display().to_string()],
        });
    }

    let mut candidates = Vec::new();
    let mut scanned_sources = Vec::new();

    if let Some(home) = user_home_dir() {
        let orca_bots = discover_orca_bots(&home, &mut scanned_sources);
        candidates.extend(orca_bots);

        let hermes_bots = discover_hermes_bots(&home, &mut scanned_sources);
        candidates.extend(hermes_bots);

        let openbot_bots = discover_openbot_bots(&home, &mut scanned_sources);
        candidates.extend(openbot_bots);

        let openclaw_bots = discover_openclaw_bots(&home, &mut scanned_sources);
        candidates.extend(openclaw_bots);
    }

    Ok(BotImportDiscoverResult {
        candidates,
        scanned_sources,
    })
}

/// Resolves a candidate again fresh from disk at execution time so imports always reflect real
/// files and cannot be spoofed with arbitrary paths outside the candidate.
pub fn resolve_candidate_for_execute(
    input: &BotImportExecuteInput,
) -> Result<ImportableBotCandidate, String> {
    if input.source == BotImportSourceKind::CustomFolder {
        let dir = PathBuf::from(input.source_path.trim());
        if !dir.is_dir() {
            return Err(format!("导入源目录不存在: {}", dir.display()));
        }
        return inspect_custom_folder(&dir);
    }

    let discovered = discover_importable_bots(None)?;
    if let Some(found) = discovered
        .candidates
        .into_iter()
        .find(|c| c.candidate_id == input.candidate_id && c.source == input.source)
    {
        return Ok(found);
    }

    // Fallback: user may have selected a folder directly that was classified as Orca/Hermes/OpenClaw.
    let path = PathBuf::from(input.source_path.trim());
    if path.is_dir() {
        let inspected = inspect_custom_folder(&path)?;
        if inspected.candidate_id == input.candidate_id || inspected.source == input.source {
            return Ok(inspected);
        }
    }

    Err("未找到待导入的 Bot，源目录或数据库可能已移动或删除，请重新扫描。".into())
}

/// Writes the transformed SOUL.md, MEMORY.md, memory/**, and selected skills/<id>/** into a
/// freshly created Kivio Bot home directory, then ends first_run and regenerates Kivio AGENTS.md.
pub fn materialize_imported_bot_home(
    store: &BotStore,
    bot_id: &str,
    candidate: &ImportableBotCandidate,
    input: &BotImportExecuteInput,
) -> Result<MaterializedImportStats, String> {
    let bot = store.get_bot(bot_id)?;
    let home_dir = store.bot_home_dir(&bot);
    if !home_dir.is_dir() {
        return Err("新建 Bot 家目录不存在".into());
    }

    let mut warnings = candidate.warnings.clone();

    if input.include_soul {
        let soul_text = input
            .soul_override
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ensure_trailing_newline)
            .unwrap_or_else(|| {
                if !candidate.soul_markdown.trim().is_empty() {
                    ensure_trailing_newline(&candidate.soul_markdown)
                } else {
                    format!("# {}\n", bot.name)
                }
            });
        atomic_write_text(&home_dir.join("SOUL.md"), &soul_text)?;
    }

    let mut imported_memory_files = 0usize;
    if input.include_memory {
        if !candidate.memory_markdown.trim().is_empty() {
            atomic_write_text(
                &home_dir.join("MEMORY.md"),
                &ensure_trailing_newline(&candidate.memory_markdown),
            )?;
        }
        if let Some(mem_subdir) = candidate.memory_subdir_path.as_deref() {
            let src_mem = Path::new(mem_subdir);
            if src_mem.is_dir() {
                let dst_mem = home_dir.join("memory");
                fs::create_dir_all(&dst_mem)
                    .map_err(|e| format!("创建 Bot memory 目录失败: {e}"))?;
                let mut copied = 0usize;
                copy_safe_tree(src_mem, &dst_mem, 0, &mut copied, &mut warnings)?;
                imported_memory_files = copied;
            }
        }
    }

    let selected_skills: HashSet<&str> = input
        .selected_skill_ids
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    let mut imported_skills = 0usize;
    if !selected_skills.is_empty() {
        let dst_skills_root = home_dir.join("skills");
        fs::create_dir_all(&dst_skills_root)
            .map_err(|e| format!("创建 Bot skills 目录失败: {e}"))?;
        let mut used_ids: HashSet<String> = HashSet::new();
        for skill in &candidate.skills {
            if !selected_skills.contains(skill.id.as_str()) {
                continue;
            }
            let src_dir = Path::new(&skill.source_path);
            if !src_dir.is_dir() || is_symlink_path(src_dir) {
                continue;
            }
            let target_id = allocate_unique_skill_id(&skill.id, &mut used_ids);
            let dst_dir = dst_skills_root.join(&target_id);
            fs::create_dir_all(&dst_dir)
                .map_err(|e| format!("创建技能目录 {target_id} 失败: {e}"))?;
            let mut copied = 0usize;
            copy_safe_tree(src_dir, &dst_dir, 0, &mut copied, &mut warnings)?;
            if copied > 0 {
                imported_skills += 1;
            }
        }
    }

    store.refresh_imported_home(&bot.id)?;

    Ok(MaterializedImportStats {
        imported_skills,
        imported_memory_files,
        warnings,
    })
}

// ============================================================================
// 1. Orca Bot discovery & parsing
// ============================================================================

#[derive(Debug, Default)]
struct OrcaProfileBotMeta {
    id: String,
    name: Option<String>,
    folder: Option<PathBuf>,
    agent: Option<String>,
}

fn discover_orca_bots(
    user_home: &Path,
    scanned_sources: &mut Vec<String>,
) -> Vec<ImportableBotCandidate> {
    let mut results = Vec::new();
    let mut seen_dirs: HashSet<PathBuf> = HashSet::new();

    // 1. Read optional Orca profile-state.db (bots + automations domains).
    let (profile_bots_by_folder, profile_bots_by_id, automations_by_bot) =
        load_orca_profile_state(user_home, scanned_sources);

    // 2. Scan ~/.orca/bots/*
    let orca_bots_dir = user_home.join(".orca").join("bots");
    let mut candidate_dirs: Vec<PathBuf> = Vec::new();
    if orca_bots_dir.is_dir() {
        scanned_sources.push(orca_bots_dir.display().to_string());
        if let Ok(entries) = fs::read_dir(&orca_bots_dir) {
            let mut dirs: Vec<PathBuf> = entries
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.is_dir() && !is_symlink_path(p))
                .collect();
            dirs.sort();
            candidate_dirs.extend(dirs);
        }
    }

    // Include any Orca bot directories registered in profile-state.db outside ~/.orca/bots.
    for meta in profile_bots_by_id.values() {
        if let Some(folder) = meta.folder.as_ref() {
            if folder.is_dir() && !is_symlink_path(folder) {
                candidate_dirs.push(folder.clone());
            }
        }
    }

    for dir in candidate_dirs {
        let canon = canonical_key(&dir);
        if !seen_dirs.insert(canon.clone()) {
            continue;
        }
        let meta_from_dir = profile_bots_by_folder.get(&canon);
        if let Some(candidate) = parse_orca_bot_dir(
            &dir,
            meta_from_dir,
            &profile_bots_by_id,
            &automations_by_bot,
        ) {
            results.push(candidate);
        }
    }

    results
}

fn load_orca_profile_state(
    user_home: &Path,
    scanned_sources: &mut Vec<String>,
) -> (
    HashMap<PathBuf, OrcaProfileBotMeta>,
    HashMap<String, OrcaProfileBotMeta>,
    HashMap<String, Vec<Value>>,
) {
    let mut by_folder: HashMap<PathBuf, OrcaProfileBotMeta> = HashMap::new();
    let mut by_id: HashMap<String, OrcaProfileBotMeta> = HashMap::new();
    let mut automations_by_bot: HashMap<String, Vec<Value>> = HashMap::new();

    for db_path in orca_profile_db_paths(user_home) {
        if !db_path.is_file() {
            continue;
        }
        scanned_sources.push(db_path.display().to_string());
        let Ok(conn) = open_external_readonly(&db_path, SQLITE_BUSY_TIMEOUT) else {
            continue;
        };

        if let Ok(raw) = conn.query_row(
            "SELECT payload FROM profile_state_documents WHERE domain = 'bots'",
            [],
            |r| r.get::<_, String>(0),
        ) {
            if let Ok(Value::Array(items)) = serde_json::from_str::<Value>(&raw) {
                for item in items {
                    let Some(id) = item.get("id").and_then(Value::as_str).map(str::trim) else {
                        continue;
                    };
                    if id.is_empty() {
                        continue;
                    }
                    let name = item
                        .get("name")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    let folder = item
                        .get("folder")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(PathBuf::from);
                    let agent = item
                        .get("agent")
                        .or_else(|| item.get("chatAgent"))
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);

                    let meta = OrcaProfileBotMeta {
                        id: id.to_string(),
                        name: name.clone(),
                        folder: folder.clone(),
                        agent: agent.clone(),
                    };
                    if let Some(ref f) = folder {
                        by_folder.insert(
                            canonical_key(f),
                            OrcaProfileBotMeta {
                                id: id.to_string(),
                                name,
                                folder: Some(f.clone()),
                                agent,
                            },
                        );
                    }
                    by_id.insert(id.to_string(), meta);
                }
            }
        }

        if let Ok(raw) = conn.query_row(
            "SELECT payload FROM profile_state_documents WHERE domain = 'automations'",
            [],
            |r| r.get::<_, String>(0),
        ) {
            if let Ok(Value::Array(items)) = serde_json::from_str::<Value>(&raw) {
                for item in items {
                    let bot_key = item
                        .get("bot")
                        .and_then(|b| {
                            b.as_str()
                                .or_else(|| b.get("id").and_then(Value::as_str))
                                .or_else(|| b.get("botId").and_then(Value::as_str))
                        })
                        .or_else(|| item.get("executionTargetId").and_then(Value::as_str));
                    if let Some(bid) = bot_key.map(str::trim).filter(|s| !s.is_empty()) {
                        automations_by_bot
                            .entry(bid.to_string())
                            .or_default()
                            .push(item);
                    }
                }
            }
        }
    }

    (by_folder, by_id, automations_by_bot)
}

fn parse_orca_bot_dir(
    dir: &Path,
    meta_by_folder: Option<&OrcaProfileBotMeta>,
    meta_by_id: &HashMap<String, OrcaProfileBotMeta>,
    automations_by_bot: &HashMap<String, Vec<Value>>,
) -> Option<ImportableBotCandidate> {
    let bot_json_path = dir.join("bot.json");
    let soul_path = dir.join("SOUL.md");
    let memory_path = dir.join("MEMORY.md");
    if !bot_json_path.is_file() && !soul_path.is_file() && !memory_path.is_file() {
        return None;
    }

    let bot_json = read_json_file(&bot_json_path);
    let bot_id = bot_json
        .as_ref()
        .and_then(|v| v.get("id").and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| meta_by_folder.map(|m| m.id.clone()));

    let linked_meta = bot_id
        .as_deref()
        .and_then(|id| meta_by_id.get(id))
        .or(meta_by_folder);

    let fallback_name = dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Orca Bot")
        .to_string();
    let name = bot_json
        .as_ref()
        .and_then(|v| v.get("name").and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| linked_meta.and_then(|m| m.name.clone()))
        .unwrap_or(fallback_name);

    let suggested_agent_cli = bot_json
        .as_ref()
        .and_then(|v| v.get("agent").and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| linked_meta.and_then(|m| m.agent.clone()))
        .and_then(|a| normalize_known_cli_id(&a));

    let soul_markdown = read_text_bounded(&soul_path).unwrap_or_default();
    let has_soul = !soul_markdown.trim().is_empty();
    let summary = extract_markdown_summary(&soul_markdown);

    let raw_memory = read_text_bounded(&memory_path).unwrap_or_default();
    let memory_fact_count = count_markdown_bullets(&raw_memory);
    let mem_subdir = dir.join("memory");
    let (memory_subdir_path, memory_subdir_files) =
        if mem_subdir.is_dir() && !is_symlink_path(&mem_subdir) {
            let count = count_safe_files(&mem_subdir, 0);
            if count > 0 {
                (Some(mem_subdir.display().to_string()), count)
            } else {
                (None, 0)
            }
        } else {
            (None, 0)
        };
    let has_memory = memory_fact_count > 0 || memory_subdir_files > 0;

    // Only scan real `skills/` directory; ignore `.claude/skills` & `.agents/skills` symlinks.
    let skills = scan_skills_directory(&dir.join("skills"), None, 2);

    let mut warnings = Vec::new();
    let mut schedules = Vec::new();
    if let Some(ref bid) = bot_id {
        if let Some(auto_list) = automations_by_bot.get(bid) {
            for item in auto_list {
                if let Some(sched) = parse_orca_automation(item) {
                    if let Some(ref w) = sched.precheck_warning {
                        warnings.push(w.clone());
                    }
                    schedules.push(sched);
                }
            }
        }
    }

    // Detect Orca `.orca/bot-tools.json` local MCP bridges (warn only, never auto-execute).
    let bot_tools_path = dir.join(".orca").join("bot-tools.json");
    if let Some(tools_json) = read_json_file(&bot_tools_path) {
        if let Some(servers) = tools_json.get("servers").and_then(Value::as_array) {
            let names: Vec<&str> = servers
                .iter()
                .filter_map(|s| s.get("name").and_then(Value::as_str))
                .collect();
            if !names.is_empty() {
                warnings.push(format!(
                    "检测到 {} 个 Orca 本地 MCP 工具配置（{}），出于安全考虑不会自动启用，导入后可按需在 MCP 设置中核对挂载。",
                    names.len(),
                    names.join("、")
                ));
            }
        }
    }

    let candidate_id = format!(
        "orca:{}",
        stable_hash(&canonical_key(dir).to_string_lossy())
    );
    Some(ImportableBotCandidate {
        candidate_id,
        source: BotImportSourceKind::Orca,
        source_label: BotImportSourceKind::Orca.label().to_string(),
        source_path: dir.display().to_string(),
        name,
        summary,
        suggested_agent_cli,
        suggested_color: None,
        has_soul,
        soul_markdown,
        has_memory,
        memory_fact_count,
        memory_markdown: raw_memory,
        memory_subdir_path,
        memory_subdir_files,
        skills,
        schedules,
        warnings,
    })
}

fn parse_orca_automation(item: &Value) -> Option<ImportableBotSchedule> {
    let name = item
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_string();
    let prompt = item
        .get("prompt")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_string();
    let rrule = item
        .get("rrule")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    let dtstart = item.get("dtstart");
    let (schedule, schedule_display) = parse_rrule_to_schedule(rrule, dtstart)?;
    let id = item
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("orca_sched_{}", stable_hash(&format!("{name}:{prompt}"))));
    let original_enabled = item
        .get("enabled")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let precheck_warning = item
        .get("precheck")
        .and_then(|v| match v {
            Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
            Value::Object(map) => map
                .get("command")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string),
            _ => None,
        })
        .map(|cmd| format!("定时任务「{name}」原带有预检命令（{cmd}），导入时未自动保留，需在任务设置中手动确认。"));

    Some(ImportableBotSchedule {
        id,
        name,
        prompt,
        schedule,
        schedule_display,
        original_enabled,
        precheck_warning,
    })
}

// ============================================================================
// 2. Hermes Bot discovery & parsing
// ============================================================================

fn discover_hermes_bots(
    user_home: &Path,
    scanned_sources: &mut Vec<String>,
) -> Vec<ImportableBotCandidate> {
    let mut results = Vec::new();
    let mut seen_profiles: HashSet<PathBuf> = HashSet::new();

    for root in hermes_root_candidates(user_home) {
        if !root.is_dir() {
            continue;
        }
        scanned_sources.push(root.display().to_string());

        // Default profile at root
        let root_key = canonical_key(&root);
        if seen_profiles.insert(root_key) {
            if let Some(c) = parse_hermes_profile_dir(&root, None) {
                results.push(c);
            }
        }

        // Named profiles under <root>/profiles/<id>/
        let profiles_dir = root.join("profiles");
        if profiles_dir.is_dir() && !is_symlink_path(&profiles_dir) {
            if let Ok(entries) = fs::read_dir(&profiles_dir) {
                let mut dirs: Vec<PathBuf> = entries
                    .flatten()
                    .map(|e| e.path())
                    .filter(|p| p.is_dir() && !is_symlink_path(p))
                    .collect();
                dirs.sort();
                for pdir in dirs {
                    let Some(dir_name) = pdir.file_name().and_then(|n| n.to_str()) else {
                        continue;
                    };
                    if !is_valid_hermes_profile_id(dir_name) {
                        continue;
                    }
                    // Skip tombstoned / deleted profiles.
                    if pdir.join(".deleted").exists() || pdir.join(".delete_in_progress").exists() {
                        continue;
                    }
                    let key = canonical_key(&pdir);
                    if !seen_profiles.insert(key) {
                        continue;
                    }
                    if let Some(c) = parse_hermes_profile_dir(&pdir, Some(dir_name)) {
                        results.push(c);
                    }
                }
            }
        }
    }

    dedup_empty_hermes_default_stubs(&mut results);
    results
}

/// On Windows, both `%LOCALAPPDATA%\hermes` (the active home) and a legacy/empty `~/.hermes`
/// stub can exist simultaneously. When an active default Hermes home has real memories, schedules,
/// or custom skills, drop empty default-only stubs with the same generic name.
fn dedup_empty_hermes_default_stubs(candidates: &mut Vec<ImportableBotCandidate>) {
    let has_rich_default = candidates.iter().any(|c| {
        c.source == BotImportSourceKind::Hermes
            && c.source_label == "Hermes"
            && (c.has_memory || !c.schedules.is_empty() || c.skills.iter().any(|s| !s.bundled))
    });
    if !has_rich_default {
        return;
    }
    candidates.retain(|c| {
        if c.source != BotImportSourceKind::Hermes || c.source_label != "Hermes" {
            return true;
        }
        c.has_memory || !c.schedules.is_empty() || c.skills.iter().any(|s| !s.bundled)
    });
}

fn parse_hermes_profile_dir(
    dir: &Path,
    named_profile_id: Option<&str>,
) -> Option<ImportableBotCandidate> {
    let soul_path = dir.join("SOUL.md");
    let mem_file = dir.join("memories").join("MEMORY.md");
    let user_file = dir.join("memories").join("USER.md");
    let cron_file = dir.join("cron").join("jobs.json");
    let profile_yaml = dir.join("profile.yaml");

    if !soul_path.is_file() && !mem_file.is_file() && !profile_yaml.is_file() {
        return None;
    }

    let (yaml_display_name, yaml_description, yaml_bot_title) =
        parse_hermes_profile_yaml(&profile_yaml);

    let name = yaml_display_name
        .or(yaml_bot_title)
        .or_else(|| named_profile_id.map(str::to_string))
        .unwrap_or_else(|| "Hermes".to_string());

    // 1. SOUL.md (strip legacy `## Messaging other agents` section) + merge USER.md if present.
    let raw_soul = read_text_bounded(&soul_path).unwrap_or_default();
    let mut soul_markdown = strip_hermes_legacy_protocol(&raw_soul);

    let raw_user = read_text_bounded(&user_file).unwrap_or_default();
    let user_facts = split_hermes_section_entries(&raw_user);
    if !user_facts.is_empty() {
        if !soul_markdown.trim().is_empty() {
            soul_markdown.push_str("\n\n");
        }
        soul_markdown.push_str("## 主人背景与偏好\n\n");
        for fact in &user_facts {
            soul_markdown.push_str(&format!("- {}\n", collapse_fact_multiline(fact)));
        }
    }
    if soul_markdown.trim().is_empty() {
        if let Some(desc) = yaml_description.as_deref().filter(|s| !s.trim().is_empty()) {
            soul_markdown = format!("# {name}\n\n{}\n", desc.trim());
        }
    }

    let has_soul = !soul_markdown.trim().is_empty();
    let summary = yaml_description
        .filter(|s| !s.trim().is_empty())
        .or_else(|| extract_markdown_summary(&soul_markdown));

    // 2. memories/MEMORY.md (§-delimited -> Kivio `- ` bullet lines)
    let raw_memory = read_text_bounded(&mem_file).unwrap_or_default();
    let memory_facts = split_hermes_section_entries(&raw_memory);
    let memory_fact_count = memory_facts.len();
    let memory_markdown = if memory_facts.is_empty() {
        String::new()
    } else {
        let mut out = String::from("# Memory\n\n");
        for fact in &memory_facts {
            out.push_str(&format!("- {}\n", collapse_fact_multiline(fact)));
        }
        out
    };
    let has_memory = memory_fact_count > 0;

    // 3. skills/ + .bundled_manifest classification (custom checked, bundled unchecked)
    let skills_root = dir.join("skills");
    let bundled_set = load_hermes_bundled_manifest(&skills_root.join(".bundled_manifest"));
    let skills = scan_skills_directory(&skills_root, Some(&bundled_set), 2);

    // 4. cron/jobs.json
    let mut warnings = Vec::new();
    let schedules = parse_hermes_cron_jobs(&cron_file, &mut warnings);

    if dir.join(".env").is_file() || dir.join("auth.json").is_file() {
        warnings.push(
            "已自动跳过 Hermes 的 .env / auth.json 等敏感凭据与密钥文件，导入后将使用 Kivio 当前配置的模型与渠道。".to_string(),
        );
    }

    let candidate_id = format!(
        "hermes:{}",
        stable_hash(&canonical_key(dir).to_string_lossy())
    );
    Some(ImportableBotCandidate {
        candidate_id,
        source: BotImportSourceKind::Hermes,
        source_label: match named_profile_id {
            Some(pid) => format!("Hermes · {pid}"),
            None => "Hermes".to_string(),
        },
        source_path: dir.display().to_string(),
        name,
        summary,
        suggested_agent_cli: Some("hermes".to_string()),
        suggested_color: None,
        has_soul,
        soul_markdown,
        has_memory,
        memory_fact_count,
        memory_markdown,
        memory_subdir_path: None,
        memory_subdir_files: 0,
        skills,
        schedules,
        warnings,
    })
}

/// Strips legacy `## Messaging other agents` protocol blocks appended by older Hermes desktop builds.
pub fn strip_hermes_legacy_protocol(text: &str) -> String {
    if !text.contains("## Messaging other agents") {
        return text.trim().to_string();
    }
    let re = Regex::new(r"(?s)\n*## Messaging other agents[ \t]*\n.*?(?:\n## |\z)").unwrap();
    let mut out = String::new();
    let mut last = 0usize;
    for m in re.find_iter(text) {
        out.push_str(&text[last..m.start()]);
        let matched = m.as_str();
        if matched.ends_with("\n## ") {
            out.push_str("\n\n## ");
        }
        last = m.end();
    }
    out.push_str(&text[last..]);
    out.trim().to_string()
}

/// Splits Hermes `memories/MEMORY.md` or `USER.md` on standalone `§` lines.
/// Falls back to bullet lines when no `§` delimiter is present.
pub fn split_hermes_section_entries(raw: &str) -> Vec<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let has_section_delim = trimmed.lines().any(|line| line.trim() == "§");
    if has_section_delim {
        let mut entries = Vec::new();
        let mut current = Vec::new();
        for line in trimmed.lines() {
            if line.trim() == "§" {
                let block = current.join("\n").trim().to_string();
                if !block.is_empty() {
                    entries.push(block);
                }
                current.clear();
            } else {
                current.push(line);
            }
        }
        let tail = current.join("\n").trim().to_string();
        if !tail.is_empty() {
            entries.push(tail);
        }
        return entries;
    }

    // No § delimiter: parse as plain lines / bullets, ignoring `#` headings.
    let mut entries = Vec::new();
    for line in trimmed.lines() {
        let l = line.trim();
        if l.is_empty() || l.starts_with('#') {
            continue;
        }
        let cleaned = l
            .strip_prefix("- ")
            .or_else(|| l.strip_prefix("* "))
            .unwrap_or(l)
            .trim();
        if !cleaned.is_empty() {
            entries.push(cleaned.to_string());
        }
    }
    entries
}

fn load_hermes_bundled_manifest(path: &Path) -> HashSet<String> {
    let mut set = HashSet::new();
    let Some(raw) = read_text_bounded(path) else {
        return set;
    };
    for line in raw.lines() {
        let l = line.trim();
        if l.is_empty() || l.starts_with('#') {
            continue;
        }
        let name = l.split(':').next().unwrap_or("").trim();
        if !name.is_empty() {
            set.insert(name.to_ascii_lowercase());
        }
    }
    set
}

fn parse_hermes_cron_jobs(path: &Path, warnings: &mut Vec<String>) -> Vec<ImportableBotSchedule> {
    let Some(root) = read_json_file(path) else {
        return Vec::new();
    };
    let jobs = match root.get("jobs").and_then(Value::as_array) {
        Some(arr) => arr,
        None => match root.as_array() {
            Some(arr) => arr,
            None => return Vec::new(),
        },
    };

    let mut out = Vec::new();
    for job in jobs {
        let Some(name) = job
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let raw_prompt = job
            .get("prompt")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        if raw_prompt.is_empty() {
            continue;
        }

        let Some((schedule, schedule_display)) = parse_hermes_schedule(job.get("schedule")) else {
            continue;
        };

        let mut prompt = raw_prompt.to_string();
        if let Some(skills) = job.get("skills").and_then(Value::as_array) {
            let skill_names: Vec<&str> = skills.iter().filter_map(Value::as_str).collect();
            if !skill_names.is_empty() {
                prompt = format!("[依赖技能: {}]\n\n{}", skill_names.join(", "), prompt);
            }
        }

        let id = job
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| format!("hermes_cron_{}", stable_hash(&format!("{name}:{prompt}"))));

        let original_enabled = job.get("enabled").and_then(Value::as_bool).unwrap_or(false);
        let precheck_warning = job
            .get("monitor_script")
            .or_else(|| job.get("script"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|_| format!("Hermes 定时任务「{name}」包含外部脚本配置，导入时未自动挂载脚本，请在 Kivio 定时任务页核对。"));
        if let Some(ref w) = precheck_warning {
            warnings.push(w.clone());
        }

        out.push(ImportableBotSchedule {
            id,
            name: name.to_string(),
            prompt,
            schedule,
            schedule_display,
            original_enabled,
            precheck_warning,
        });
    }
    out
}

fn parse_hermes_schedule(val: Option<&Value>) -> Option<(ScheduleRule, String)> {
    let obj = val?.as_object()?;
    let kind = obj.get("kind").and_then(Value::as_str).unwrap_or("");
    let display = obj
        .get("display")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    match kind {
        "cron" => {
            let expr = obj
                .get("expr")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())?;
            Some((
                ScheduleRule::Cron {
                    expr: expr.to_string(),
                },
                display.unwrap_or_else(|| expr.to_string()),
            ))
        }
        "interval" => {
            let minutes = obj
                .get("minutes")
                .and_then(Value::as_u64)
                .or_else(|| {
                    obj.get("every_seconds")
                        .or_else(|| obj.get("seconds"))
                        .and_then(Value::as_u64)
                        .map(|s| (s / 60).max(1))
                })
                .unwrap_or(60)
                .clamp(1, 525_600) as u32;
            Some((
                ScheduleRule::Interval {
                    minutes,
                    anchor_at: None,
                },
                display.unwrap_or_else(|| format!("每 {minutes} 分钟")),
            ))
        }
        "once" => {
            let at = obj.get("at").and_then(Value::as_i64).or_else(|| {
                obj.get("run_at")
                    .and_then(Value::as_str)
                    .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
                    .map(|dt| dt.timestamp())
            })?;
            Some((
                ScheduleRule::Once { at },
                display.unwrap_or_else(|| "单次执行".to_string()),
            ))
        }
        _ => None,
    }
}

fn parse_hermes_profile_yaml(path: &Path) -> (Option<String>, Option<String>, Option<String>) {
    let Some(raw) = read_text_bounded(path) else {
        return (None, None, None);
    };
    let mut display_name = None;
    let mut description = None;
    let mut bot_title = None;
    let mut in_hermes_bots = false;
    let mut hermes_bots_indent = 0usize;

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let indent = line.len() - line.trim_start().len();
        if indent == 0 {
            in_hermes_bots = false;
            if let Some(v) = extract_yaml_scalar(trimmed, "display_name") {
                display_name = Some(v);
            } else if let Some(v) = extract_yaml_scalar(trimmed, "description") {
                description = Some(v);
            }
            continue;
        }
        if trimmed.starts_with("hermes-bots:") {
            in_hermes_bots = true;
            hermes_bots_indent = indent;
            continue;
        }
        if in_hermes_bots {
            if indent <= hermes_bots_indent {
                in_hermes_bots = false;
            } else if let Some(v) = extract_yaml_scalar(trimmed, "title") {
                bot_title = Some(v);
            }
        }
    }
    (display_name, description, bot_title)
}

// ============================================================================
// 3. OpenBot discovery & parsing
// ============================================================================

fn discover_openbot_bots(
    user_home: &Path,
    scanned_sources: &mut Vec<String>,
) -> Vec<ImportableBotCandidate> {
    let mut results = Vec::new();
    for db_path in openbot_db_paths(user_home) {
        if !db_path.is_file() {
            continue;
        }
        scanned_sources.push(db_path.display().to_string());
        let Ok(conn) = open_external_readonly(&db_path, SQLITE_BUSY_TIMEOUT) else {
            continue;
        };

        let Ok(mut stmt) =
            conn.prepare("SELECT agent_id, agent_json FROM projection_agents ORDER BY sort_order ASC, updated_at DESC")
        else {
            continue;
        };
        let rows: Vec<(String, String)> = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .ok()
            .map(|iter| iter.flatten().collect())
            .unwrap_or_default();

        for (agent_id, agent_json_raw) in rows {
            let Ok(agent_json) = serde_json::from_str::<Value>(&agent_json_raw) else {
                continue;
            };
            let name = agent_json
                .get("name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&agent_id)
                .to_string();
            let title = agent_json
                .get("title")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let description = agent_json
                .get("description")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let setup_guide = agent_json
                .get("setupGuide")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let workspace_path = agent_json
                .get("workspacePath")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(PathBuf::from);
            let suggested_color = agent_json
                .get("avatarColor")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| is_valid_hex_color(s))
                .map(str::to_string);

            // Build SOUL.md from workspace SOUL.md (if present) or OpenBot metadata fields.
            let mut soul_parts = Vec::new();
            if let Some(ws_soul) = workspace_path
                .as_deref()
                .and_then(|p| read_text_bounded(&p.join("SOUL.md")))
                .filter(|s| !s.trim().is_empty())
            {
                soul_parts.push(ws_soul.trim().to_string());
            } else {
                soul_parts.push(format!("# {name}"));
                if let Some(t) = title {
                    soul_parts.push(format!("**{t}**"));
                }
                if let Some(d) = description {
                    soul_parts.push(d.to_string());
                }
                if let Some(g) = setup_guide {
                    soul_parts.push(format!("## 工作规范\n\n{g}"));
                }
            }
            let soul_markdown = soul_parts.join("\n\n");
            let has_soul = !soul_markdown.trim().is_empty();
            let summary = title
                .or(description)
                .map(|s| truncate_chars(s, 120))
                .or_else(|| extract_markdown_summary(&soul_markdown));

            // Load unarchived memories from projection_agent_memories.
            let mut memory_lines = Vec::new();
            if let Ok(mut mstmt) = conn.prepare(
                "SELECT text, updated_at FROM projection_agent_memories \
                 WHERE agent_id = ?1 AND archived_at IS NULL \
                 ORDER BY updated_at DESC LIMIT 500",
            ) {
                if let Ok(mrows) = mstmt.query_map([&agent_id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, Option<i64>>(1)?))
                }) {
                    for (text, ts) in mrows.flatten() {
                        let cleaned = collapse_fact_multiline(&text);
                        if cleaned.is_empty() {
                            continue;
                        }
                        if let Some(date) = format_unix_date(ts) {
                            memory_lines.push(format!("- {date} {cleaned}"));
                        } else {
                            memory_lines.push(format!("- {cleaned}"));
                        }
                    }
                }
            }
            let memory_fact_count = memory_lines.len();
            let memory_markdown = if memory_lines.is_empty() {
                String::new()
            } else {
                format!("# Memory\n\n{}\n", memory_lines.join("\n"))
            };
            let has_memory = memory_fact_count > 0;

            // Optional skills inside workspacePath/skills
            let skills = workspace_path
                .as_deref()
                .map(|ws| scan_skills_directory(&ws.join("skills"), None, 2))
                .unwrap_or_default();

            // Load routines from projection_agent_routines
            let mut warnings = Vec::new();
            let schedules = load_openbot_routines(&conn, &agent_id, &mut warnings);

            let candidate_id = format!(
                "openbot:{}",
                stable_hash(&format!(
                    "{}:{}",
                    canonical_key(&db_path).to_string_lossy(),
                    agent_id
                ))
            );
            results.push(ImportableBotCandidate {
                candidate_id,
                source: BotImportSourceKind::OpenBot,
                source_label: BotImportSourceKind::OpenBot.label().to_string(),
                source_path: db_path.display().to_string(),
                name,
                summary,
                suggested_agent_cli: None,
                suggested_color,
                has_soul,
                soul_markdown,
                has_memory,
                memory_fact_count,
                memory_markdown,
                memory_subdir_path: None,
                memory_subdir_files: 0,
                skills,
                schedules,
                warnings,
            });
        }
    }
    results
}

fn load_openbot_routines(
    conn: &rusqlite::Connection,
    agent_id: &str,
    warnings: &mut Vec<String>,
) -> Vec<ImportableBotSchedule> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT routine_id, name, instruction, active, check_script \
         FROM projection_agent_routines \
         WHERE agent_id = ?1 AND ended_at IS NULL \
         ORDER BY created_at ASC",
    ) else {
        return Vec::new();
    };
    let routines: Vec<(String, String, String, i64, Option<String>)> = stmt
        .query_map([agent_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, i64>(3).unwrap_or(0),
                r.get::<_, Option<String>>(4).unwrap_or(None),
            ))
        })
        .ok()
        .map(|it| it.flatten().collect())
        .unwrap_or_default();

    let mut out = Vec::new();
    for (routine_id, name, instruction, active, check_script) in routines {
        let name = name.trim().to_string();
        let prompt = instruction.trim().to_string();
        if name.is_empty() || prompt.is_empty() {
            continue;
        }
        let (schedule, schedule_display) = load_openbot_routine_trigger(conn, &routine_id)
            .unwrap_or_else(|| {
                (
                    ScheduleRule::Daily { hour: 9, minute: 0 },
                    "每天 09:00（默认）".to_string(),
                )
            });
        let precheck_warning = check_script
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|_| format!("OpenBot 定时任务「{name}」原带有检查脚本，导入时未自动保留，请在任务设置中核对。"));
        if let Some(ref w) = precheck_warning {
            warnings.push(w.clone());
        }
        out.push(ImportableBotSchedule {
            id: routine_id,
            name,
            prompt,
            schedule,
            schedule_display,
            original_enabled: active != 0,
            precheck_warning,
        });
    }
    out
}

fn load_openbot_routine_trigger(
    conn: &rusqlite::Connection,
    routine_id: &str,
) -> Option<(ScheduleRule, String)> {
    // Inspect trigger rows flexibly since column naming can vary across OpenBot versions.
    let mut stmt = conn
        .prepare("SELECT * FROM projection_routine_triggers WHERE routine_id = ?1 LIMIT 1")
        .ok()?;
    let col_names: Vec<String> = stmt
        .column_names()
        .into_iter()
        .map(str::to_string)
        .collect();
    let mut rows = stmt.query([routine_id]).ok()?;
    let row = rows.next().ok()??;

    for (idx, col) in col_names.iter().enumerate() {
        let col_low = col.to_ascii_lowercase();
        if let Ok(val) = row.get::<_, String>(idx) {
            let trimmed = val.trim();
            if col_low.contains("cron") && trimmed.split_whitespace().count() == 5 {
                return Some((
                    ScheduleRule::Cron {
                        expr: trimmed.to_string(),
                    },
                    trimmed.to_string(),
                ));
            }
            if col_low.contains("rrule") {
                if let Some(parsed) = parse_rrule_to_schedule(trimmed, None) {
                    return Some(parsed);
                }
            }
            if trimmed.starts_with('{') {
                if let Ok(json) = serde_json::from_str::<Value>(trimmed) {
                    if let Some(expr) = json
                        .get("cron")
                        .or_else(|| json.get("cronExpression"))
                        .or_else(|| json.get("expr"))
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| s.split_whitespace().count() == 5)
                    {
                        return Some((
                            ScheduleRule::Cron {
                                expr: expr.to_string(),
                            },
                            expr.to_string(),
                        ));
                    }
                    if let Some(rrule) = json.get("rrule").and_then(Value::as_str) {
                        if let Some(parsed) = parse_rrule_to_schedule(rrule, None) {
                            return Some(parsed);
                        }
                    }
                    if let Some(kind) = json
                        .get("kind")
                        .or_else(|| json.get("type"))
                        .and_then(Value::as_str)
                    {
                        let hour = json
                            .get("hour")
                            .and_then(Value::as_u64)
                            .filter(|&h| h < 24)
                            .unwrap_or(9) as u8;
                        let minute = json
                            .get("minute")
                            .and_then(Value::as_u64)
                            .filter(|&m| m < 60)
                            .unwrap_or(0) as u8;
                        match kind.to_ascii_lowercase().as_str() {
                            "daily" => {
                                return Some((
                                    ScheduleRule::Daily { hour, minute },
                                    format!("每天 {:02}:{:02}", hour, minute),
                                ));
                            }
                            "weekly" => {
                                let weekdays: Vec<u8> = json
                                    .get("weekdays")
                                    .or_else(|| json.get("daysOfWeek"))
                                    .and_then(Value::as_array)
                                    .map(|arr| {
                                        arr.iter()
                                            .filter_map(Value::as_u64)
                                            .filter(|&d| d <= 6)
                                            .map(|d| d as u8)
                                            .collect()
                                    })
                                    .filter(|v: &Vec<u8>| !v.is_empty())
                                    .unwrap_or_else(|| vec![1]);
                                return Some((
                                    ScheduleRule::Weekly {
                                        weekdays,
                                        hour,
                                        minute,
                                    },
                                    format!("每周 {:02}:{:02}", hour, minute),
                                ));
                            }
                            "monthly" => {
                                let days: Vec<u8> = json
                                    .get("days")
                                    .or_else(|| json.get("daysOfMonth"))
                                    .and_then(Value::as_array)
                                    .map(|arr| {
                                        arr.iter()
                                            .filter_map(Value::as_u64)
                                            .filter(|&d| (1..=31).contains(&d))
                                            .map(|d| d as u8)
                                            .collect()
                                    })
                                    .filter(|v: &Vec<u8>| !v.is_empty())
                                    .unwrap_or_else(|| vec![1]);
                                return Some((
                                    ScheduleRule::Monthly { days, hour, minute },
                                    format!("每月 {:02}:{:02}", hour, minute),
                                ));
                            }
                            _ => {}
                        }
                    }
                    if let Some(mins) = json
                        .get("intervalMinutes")
                        .or_else(|| json.get("everyMinutes"))
                        .or_else(|| json.get("minutes"))
                        .and_then(Value::as_u64)
                    {
                        let minutes = mins.clamp(1, 525_600) as u32;
                        return Some((
                            ScheduleRule::Interval {
                                minutes,
                                anchor_at: None,
                            },
                            format!("每 {minutes} 分钟"),
                        ));
                    }
                }
            }
        }
    }
    None
}

// ============================================================================
// 4. OpenClaw & Custom Folder discovery / inspection
// ============================================================================

fn discover_openclaw_bots(
    user_home: &Path,
    scanned_sources: &mut Vec<String>,
) -> Vec<ImportableBotCandidate> {
    let mut results = Vec::new();
    let mut seen: HashSet<PathBuf> = HashSet::new();

    for root_name in [".openclaw", ".clawdbot", ".moltbot"] {
        let root = user_home.join(root_name);
        if !root.is_dir() || is_symlink_path(&root) {
            continue;
        }
        scanned_sources.push(root.display().to_string());

        let workspace = root.join("workspace");
        if workspace.is_dir() && !is_symlink_path(&workspace) {
            let key = canonical_key(&workspace);
            if seen.insert(key) {
                if let Some(c) =
                    parse_markdown_workspace_dir(&workspace, BotImportSourceKind::OpenClaw)
                {
                    results.push(c);
                }
            }
        }

        let agents_dir = root.join("agents");
        if agents_dir.is_dir() && !is_symlink_path(&agents_dir) {
            if let Ok(entries) = fs::read_dir(&agents_dir) {
                let mut dirs: Vec<PathBuf> = entries
                    .flatten()
                    .map(|e| e.path())
                    .filter(|p| p.is_dir() && !is_symlink_path(p))
                    .collect();
                dirs.sort();
                for adir in dirs {
                    // OpenClaw agents may store workspace directly or under `<agent>/workspace`
                    let target = if adir.join("workspace").is_dir() {
                        adir.join("workspace")
                    } else {
                        adir
                    };
                    let key = canonical_key(&target);
                    if !seen.insert(key) {
                        continue;
                    }
                    if let Some(c) =
                        parse_markdown_workspace_dir(&target, BotImportSourceKind::OpenClaw)
                    {
                        results.push(c);
                    }
                }
            }
        }
    }

    results
}

/// Inspects an arbitrary local folder selected by the user, auto-detecting Orca, Hermes, or
/// OpenClaw / generic Markdown layout.
pub fn inspect_custom_folder(dir: &Path) -> Result<ImportableBotCandidate, String> {
    if !dir.is_dir() {
        return Err(format!("目录不存在: {}", dir.display()));
    }

    if dir.join("bot.json").is_file() {
        let empty_id = HashMap::new();
        let empty_auto = HashMap::new();
        if let Some(mut c) = parse_orca_bot_dir(dir, None, &empty_id, &empty_auto) {
            c.source = BotImportSourceKind::CustomFolder;
            c.source_label = "本地文件夹（Orca 格式）".to_string();
            c.candidate_id = format!(
                "folder:{}",
                stable_hash(&canonical_key(dir).to_string_lossy())
            );
            return Ok(c);
        }
    }

    if dir.join("profile.yaml").is_file() || dir.join("memories").join("MEMORY.md").is_file() {
        let dir_name = dir.file_name().and_then(|n| n.to_str());
        if let Some(mut c) = parse_hermes_profile_dir(dir, dir_name) {
            c.source = BotImportSourceKind::CustomFolder;
            c.source_label = "本地文件夹（Hermes 格式）".to_string();
            c.candidate_id = format!(
                "folder:{}",
                stable_hash(&canonical_key(dir).to_string_lossy())
            );
            return Ok(c);
        }
    }

    if let Some(c) = parse_markdown_workspace_dir(dir, BotImportSourceKind::CustomFolder) {
        return Ok(c);
    }

    Err(
        "该目录下未发现 SOUL.md、IDENTITY.md、MEMORY.md、bot.json 或 skills/ 等 Bot 配置文件。"
            .into(),
    )
}

fn parse_markdown_workspace_dir(
    dir: &Path,
    source: BotImportSourceKind,
) -> Option<ImportableBotCandidate> {
    let soul_path = dir.join("SOUL.md");
    let identity_path = dir.join("IDENTITY.md");
    let user_path = dir.join("USER.md");
    let memory_path = dir.join("MEMORY.md");
    let skills_root = dir.join("skills");

    let raw_soul = read_text_bounded(&soul_path).unwrap_or_default();
    let raw_identity = read_text_bounded(&identity_path).unwrap_or_default();
    let raw_user = read_text_bounded(&user_path).unwrap_or_default();
    let raw_memory = read_text_bounded(&memory_path).unwrap_or_default();
    let skills = scan_skills_directory(&skills_root, None, 2);

    if raw_soul.trim().is_empty()
        && raw_identity.trim().is_empty()
        && raw_memory.trim().is_empty()
        && skills.is_empty()
    {
        return None;
    }

    let fallback_name = dir
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| *n != "workspace")
        .or_else(|| {
            dir.parent()
                .and_then(|p| p.file_name())
                .and_then(|n| n.to_str())
                .map(|n| n.trim_start_matches('.'))
        })
        .unwrap_or("Imported Bot")
        .to_string();

    let name = extract_identity_name(&raw_identity)
        .or_else(|| extract_markdown_h1(&raw_soul))
        .unwrap_or(fallback_name);

    let mut soul_parts = Vec::new();
    let cleaned_soul = strip_hermes_legacy_protocol(&raw_soul);
    if !cleaned_soul.is_empty() {
        soul_parts.push(cleaned_soul);
    }
    if !raw_identity.trim().is_empty() {
        soul_parts.push(format!("## 身份设定\n\n{}", raw_identity.trim()));
    }
    if !raw_user.trim().is_empty() {
        soul_parts.push(format!("## 主人背景与偏好\n\n{}", raw_user.trim()));
    }
    let soul_markdown = soul_parts.join("\n\n");
    let has_soul = !soul_markdown.trim().is_empty();
    let summary = extract_markdown_summary(&soul_markdown);

    // Support both standard Markdown bullets and Hermes `§` format if user picked a raw folder.
    let (memory_markdown, memory_fact_count) = if raw_memory.lines().any(|l| l.trim() == "§") {
        let facts = split_hermes_section_entries(&raw_memory);
        let md = if facts.is_empty() {
            String::new()
        } else {
            format!(
                "# Memory\n\n{}\n",
                facts
                    .iter()
                    .map(|f| format!("- {}", collapse_fact_multiline(f)))
                    .collect::<Vec<_>>()
                    .join("\n")
            )
        };
        (md, facts.len())
    } else {
        let count = count_markdown_bullets(&raw_memory);
        (raw_memory, count)
    };

    let mem_subdir = dir.join("memory");
    let (memory_subdir_path, memory_subdir_files) =
        if mem_subdir.is_dir() && !is_symlink_path(&mem_subdir) {
            let count = count_safe_files(&mem_subdir, 0);
            if count > 0 {
                (Some(mem_subdir.display().to_string()), count)
            } else {
                (None, 0)
            }
        } else {
            (None, 0)
        };
    let has_memory = memory_fact_count > 0 || memory_subdir_files > 0;

    let prefix = match source {
        BotImportSourceKind::OpenClaw => "openclaw",
        _ => "folder",
    };
    let candidate_id = format!(
        "{prefix}:{}",
        stable_hash(&canonical_key(dir).to_string_lossy())
    );

    Some(ImportableBotCandidate {
        candidate_id,
        source,
        source_label: source.label().to_string(),
        source_path: dir.display().to_string(),
        name,
        summary,
        suggested_agent_cli: None,
        suggested_color: None,
        has_soul,
        soul_markdown,
        has_memory,
        memory_fact_count,
        memory_markdown,
        memory_subdir_path,
        memory_subdir_files,
        skills,
        schedules: Vec::new(),
        warnings: Vec::new(),
    })
}

// ============================================================================
// Shared Helpers (skills scan, rrule parser, safe copy, OS path helpers)
// ============================================================================

fn scan_skills_directory(
    root: &Path,
    bundled_set: Option<&HashSet<String>>,
    max_depth: usize,
) -> Vec<ImportableBotSkill> {
    if !root.is_dir() || is_symlink_path(root) {
        return Vec::new();
    }
    let mut found = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();
    scan_skills_recursive(root, bundled_set, 0, max_depth, &mut seen_ids, &mut found);
    // Custom skills first, then bundled skills, alphabetically within each group.
    found.sort_by(|a, b| a.bundled.cmp(&b.bundled).then_with(|| a.name.cmp(&b.name)));
    found
}

fn scan_skills_recursive(
    dir: &Path,
    bundled_set: Option<&HashSet<String>>,
    depth: usize,
    max_depth: usize,
    seen_ids: &mut HashSet<String>,
    out: &mut Vec<ImportableBotSkill>,
) {
    if depth > max_depth {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut subdirs: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir() && !is_symlink_path(p))
        .collect();
    subdirs.sort();

    for sub in subdirs {
        let Some(folder_name) = sub.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if folder_name.starts_with('.') || is_forbidden_name(folder_name) {
            continue;
        }
        let skill_md = sub.join("SKILL.md");
        if skill_md.is_file() && !is_symlink_path(&skill_md) {
            let raw = read_text_bounded(&skill_md).unwrap_or_default();
            let (fm_name, fm_desc) = parse_skill_frontmatter(&raw);
            let raw_id = sanitize_skill_id(folder_name);
            let id = allocate_unique_skill_id(&raw_id, seen_ids);
            let name = fm_name.unwrap_or_else(|| folder_name.to_string());
            let description = fm_desc
                .or_else(|| extract_markdown_summary(&raw))
                .unwrap_or_default();
            let bundled = bundled_set
                .map(|set| {
                    set.contains(&folder_name.to_ascii_lowercase())
                        || set.contains(&name.to_ascii_lowercase())
                })
                .unwrap_or(false);
            let file_count = count_safe_files(&sub, 0);
            out.push(ImportableBotSkill {
                id,
                name,
                description,
                source_path: sub.display().to_string(),
                bundled,
                file_count,
            });
        } else if depth + 1 < max_depth {
            scan_skills_recursive(&sub, bundled_set, depth + 1, max_depth, seen_ids, out);
        }
    }
}

fn parse_skill_frontmatter(raw: &str) -> (Option<String>, Option<String>) {
    let trimmed = raw.trim_start();
    if !trimmed.starts_with("---") {
        return (None, None);
    }
    let mut lines = trimmed.lines();
    let _ = lines.next();
    let mut name = None;
    let mut desc = None;
    for line in lines {
        let l = line.trim();
        if l == "---" {
            break;
        }
        if name.is_none() {
            name = extract_yaml_scalar(l, "name");
        }
        if desc.is_none() {
            desc = extract_yaml_scalar(l, "description");
        }
    }
    (name, desc)
}

/// Converts standard RFC 5545 RRULE strings or raw 5-field cron expressions (both used by Orca
/// automations) into Kivio `ScheduleRule`.
pub fn parse_rrule_to_schedule(
    rrule: &str,
    dtstart: Option<&Value>,
) -> Option<(ScheduleRule, String)> {
    let cleaned = rrule.trim().strip_prefix("RRULE:").unwrap_or(rrule.trim());
    if cleaned.is_empty() {
        return None;
    }
    // Orca also stores raw 5-field cron expressions (e.g. `0 */2 * * *`) in the `rrule` column.
    if !cleaned.contains('=') && cleaned.split_whitespace().count() == 5 {
        return Some((
            ScheduleRule::Cron {
                expr: cleaned.to_string(),
            },
            cleaned.to_string(),
        ));
    }
    let mut params: HashMap<String, String> = HashMap::new();
    for part in cleaned.split(';') {
        if let Some((k, v)) = part.split_once('=') {
            params.insert(k.trim().to_ascii_uppercase(), v.trim().to_string());
        }
    }
    let freq = params.get("FREQ")?.to_ascii_uppercase();
    let interval: u32 = params
        .get("INTERVAL")
        .and_then(|s| s.parse().ok())
        .unwrap_or(1)
        .max(1);

    let (dt_hour, dt_min) = parse_dtstart_hm(dtstart).unwrap_or((9, 0));
    let hour = params
        .get("BYHOUR")
        .and_then(|s| s.split(',').next())
        .and_then(|s| s.parse::<u8>().ok())
        .filter(|&h| h < 24)
        .unwrap_or(dt_hour);
    let minute = params
        .get("BYMINUTE")
        .and_then(|s| s.split(',').next())
        .and_then(|s| s.parse::<u8>().ok())
        .filter(|&m| m < 60)
        .unwrap_or(dt_min);

    match freq.as_str() {
        "MINUTELY" => {
            let mins = interval.clamp(1, 525_600);
            Some((
                ScheduleRule::Interval {
                    minutes: mins,
                    anchor_at: None,
                },
                format!("每 {mins} 分钟"),
            ))
        }
        "HOURLY" => {
            let mins = interval.saturating_mul(60).clamp(60, 525_600);
            Some((
                ScheduleRule::Interval {
                    minutes: mins,
                    anchor_at: None,
                },
                format!("每 {interval} 小时"),
            ))
        }
        "DAILY" => {
            if interval > 1 {
                let mins = interval.saturating_mul(1440).clamp(1440, 525_600);
                Some((
                    ScheduleRule::Interval {
                        minutes: mins,
                        anchor_at: None,
                    },
                    format!("每 {interval} 天"),
                ))
            } else {
                Some((
                    ScheduleRule::Daily { hour, minute },
                    format!("每天 {:02}:{:02}", hour, minute),
                ))
            }
        }
        "WEEKLY" => {
            let mut weekdays: Vec<u8> = params
                .get("BYDAY")
                .map(|s| {
                    s.split(',')
                        .filter_map(|tok| match tok.trim().to_ascii_uppercase().as_str() {
                            "SU" => Some(0),
                            "MO" => Some(1),
                            "TU" => Some(2),
                            "WE" => Some(3),
                            "TH" => Some(4),
                            "FR" => Some(5),
                            "SA" => Some(6),
                            _ => None,
                        })
                        .collect()
                })
                .unwrap_or_default();
            if weekdays.is_empty() {
                weekdays.push(1);
            }
            weekdays.sort_unstable();
            weekdays.dedup();
            Some((
                ScheduleRule::Weekly {
                    weekdays: weekdays.clone(),
                    hour,
                    minute,
                },
                format!("每周 {:02}:{:02}", hour, minute),
            ))
        }
        "MONTHLY" => {
            let mut days: Vec<u8> = params
                .get("BYMONTHDAY")
                .map(|s| {
                    s.split(',')
                        .filter_map(|d| d.trim().parse::<u8>().ok())
                        .filter(|&d| (1..=31).contains(&d))
                        .collect()
                })
                .unwrap_or_default();
            if days.is_empty() {
                days.push(1);
            }
            days.sort_unstable();
            days.dedup();
            Some((
                ScheduleRule::Monthly { days, hour, minute },
                format!("每月 {:02}:{:02}", hour, minute),
            ))
        }
        _ => None,
    }
}

fn parse_dtstart_hm(dtstart: Option<&Value>) -> Option<(u8, u8)> {
    let val = dtstart?;
    if let Some(ts) = val.as_i64() {
        let secs = if ts > 10_000_000_000 { ts / 1000 } else { ts };
        let dt = DateTime::<Utc>::from_timestamp(secs, 0)?;
        let local = dt.with_timezone(&chrono::Local);
        return Some((local.hour() as u8, local.minute() as u8));
    }
    let raw = val.as_str()?.trim();
    if let Ok(dt) = DateTime::parse_from_rfc3339(raw) {
        return Some((dt.hour() as u8, dt.minute() as u8));
    }
    for fmt in ["%Y%m%dT%H%M%SZ", "%Y%m%dT%H%M%S", "%Y-%m-%dT%H:%M:%S"] {
        if let Ok(dt) = NaiveDateTime::parse_from_str(raw, fmt) {
            return Some((dt.hour() as u8, dt.minute() as u8));
        }
    }
    None
}

fn copy_safe_tree(
    src: &Path,
    dst: &Path,
    depth: usize,
    copied: &mut usize,
    warnings: &mut Vec<String>,
) -> Result<(), String> {
    if depth > MAX_COPY_DEPTH || *copied >= MAX_COPY_FILES_PER_SECTION {
        return Ok(());
    }
    let entries =
        fs::read_dir(src).map_err(|e| format!("读取源目录失败 {}: {e}", src.display()))?;
    for entry in entries.flatten() {
        if *copied >= MAX_COPY_FILES_PER_SECTION {
            warnings.push(format!(
                "目录 {} 文件数超过上限（{MAX_COPY_FILES_PER_SECTION}），其余文件已跳过。",
                src.display()
            ));
            break;
        }
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if is_forbidden_name(name) || is_symlink_path(&path) {
            continue;
        }
        let meta = match fs::symlink_metadata(&path) {
            Ok(m) => m,
            Err(_) => continue,
        };
        if meta.is_dir() {
            let next_dst = dst.join(name);
            fs::create_dir_all(&next_dst)
                .map_err(|e| format!("创建目标子目录失败 {}: {e}", next_dst.display()))?;
            copy_safe_tree(&path, &next_dst, depth + 1, copied, warnings)?;
        } else if meta.is_file() {
            if meta.len() > MAX_SKILL_FILE_BYTES {
                warnings.push(format!(
                    "已跳过超大文件 {}（>{} MB）。",
                    name,
                    MAX_SKILL_FILE_BYTES / (1024 * 1024)
                ));
                continue;
            }
            let target = dst.join(name);
            fs::copy(&path, &target).map_err(|e| {
                format!(
                    "复制文件失败 {} -> {}: {e}",
                    path.display(),
                    target.display()
                )
            })?;
            *copied += 1;
        }
    }
    Ok(())
}

fn count_safe_files(dir: &Path, depth: usize) -> usize {
    if depth > MAX_COPY_DEPTH || !dir.is_dir() || is_symlink_path(dir) {
        return 0;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    let mut total = 0usize;
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if is_forbidden_name(name) || is_symlink_path(&path) {
            continue;
        }
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.is_dir() {
            total += count_safe_files(&path, depth + 1);
        } else if meta.is_file() {
            total += 1;
        }
        if total >= MAX_COPY_FILES_PER_SECTION {
            break;
        }
    }
    total
}

fn is_forbidden_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    if lower.starts_with(".env.")
        || lower.ends_with(".pyc")
        || lower.ends_with(".pyo")
        || lower.ends_with(".sock")
        || lower.ends_with(".lock")
        || lower.ends_with(".tmp")
        || lower.ends_with(".pem")
        || lower.ends_with(".key")
        || lower.ends_with(".p12")
        || lower.ends_with(".pfx")
        || lower.ends_with(".kdbx")
        || matches!(lower.as_str(), "id_rsa" | "id_ed25519" | "id_ecdsa")
    {
        return true;
    }
    if FORBIDDEN_CREDENTIAL_NAMES
        .iter()
        .any(|f| f.eq_ignore_ascii_case(&lower))
    {
        return true;
    }
    // Block data files carrying secret/token/credential payloads without blocking code/docs like `tokenizer.py`.
    let is_data_ext = lower.ends_with(".json")
        || lower.ends_with(".yaml")
        || lower.ends_with(".yml")
        || lower.ends_with(".toml")
        || lower.ends_with(".bin")
        || lower.ends_with(".ini");
    if is_data_ext {
        let stem = lower.rsplit_once('.').map(|(s, _)| s).unwrap_or(&lower);
        if stem == "secrets"
            || stem == "secret"
            || stem == "credentials"
            || stem == "credential"
            || stem == "tokens"
            || stem == "token"
            || stem.ends_with("_secret")
            || stem.ends_with("-secret")
            || stem.ends_with("_secrets")
            || stem.ends_with("-secrets")
            || stem.ends_with("_token")
            || stem.ends_with("-token")
            || stem.ends_with("_tokens")
            || stem.ends_with("-tokens")
            || stem.ends_with("_credentials")
            || stem.ends_with("-credentials")
        {
            return true;
        }
    }
    false
}

fn is_symlink_path(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
}

fn user_home_dir() -> Option<PathBuf> {
    directories::BaseDirs::new().map(|b| b.home_dir().to_path_buf())
}

fn hermes_root_candidates(user_home: &Path) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Ok(env_home) = std::env::var("HERMES_HOME") {
        let trimmed = env_home.trim();
        if !trimmed.is_empty() {
            roots.push(PathBuf::from(trimmed));
        }
    }
    #[cfg(windows)]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let trimmed = local.trim();
            if !trimmed.is_empty() {
                roots.push(PathBuf::from(trimmed).join("hermes"));
            }
        }
        roots.push(user_home.join("AppData").join("Local").join("hermes"));
    }
    roots.push(user_home.join(".hermes"));

    let mut unique = Vec::new();
    let mut seen: HashSet<PathBuf> = HashSet::new();
    for r in roots {
        if r.is_dir() && seen.insert(canonical_key(&r)) {
            unique.push(r);
        }
    }
    unique
}

fn orca_profile_db_paths(user_home: &Path) -> Vec<PathBuf> {
    let mut bases = Vec::new();
    #[cfg(windows)]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            bases.push(PathBuf::from(appdata).join("orca").join("profiles"));
        }
        bases.push(
            user_home
                .join("AppData")
                .join("Roaming")
                .join("orca")
                .join("profiles"),
        );
    }
    #[cfg(target_os = "macos")]
    {
        bases.push(
            user_home
                .join("Library")
                .join("Application Support")
                .join("orca")
                .join("profiles"),
        );
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        bases.push(user_home.join(".config").join("orca").join("profiles"));
    }

    let mut dbs = Vec::new();
    let mut seen: HashSet<PathBuf> = HashSet::new();
    for base in bases {
        if !base.is_dir() {
            continue;
        }
        if let Ok(entries) = fs::read_dir(&base) {
            for entry in entries.flatten() {
                let db = entry.path().join("profile-state.db");
                if db.is_file() && seen.insert(canonical_key(&db)) {
                    dbs.push(db);
                }
            }
        }
    }
    dbs
}

fn openbot_db_paths(user_home: &Path) -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    #[cfg(windows)]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            candidates.push(PathBuf::from(appdata).join("OpenBot").join("openbot.db"));
        }
        candidates.push(
            user_home
                .join("AppData")
                .join("Roaming")
                .join("OpenBot")
                .join("openbot.db"),
        );
    }
    #[cfg(target_os = "macos")]
    {
        candidates.push(
            user_home
                .join("Library")
                .join("Application Support")
                .join("OpenBot")
                .join("openbot.db"),
        );
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        candidates.push(user_home.join(".config").join("OpenBot").join("openbot.db"));
    }

    let mut unique = Vec::new();
    let mut seen: HashSet<PathBuf> = HashSet::new();
    for p in candidates {
        if p.is_file() && seen.insert(canonical_key(&p)) {
            unique.push(p);
        }
    }
    unique
}

fn read_text_bounded(path: &Path) -> Option<String> {
    if !path.is_file() || is_symlink_path(path) {
        return None;
    }
    let meta = fs::metadata(path).ok()?;
    if meta.len() > MAX_READ_BYTES {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    Some(text.trim_start_matches('\u{feff}').to_string())
}

fn read_json_file(path: &Path) -> Option<Value> {
    let text = read_text_bounded(path)?;
    serde_json::from_str(&text).ok()
}

fn canonical_key(path: &Path) -> PathBuf {
    fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

fn stable_hash(input: &str) -> String {
    let digest = Sha256::digest(input.as_bytes());
    format!("{:x}", digest)[..16].to_string()
}

fn is_valid_hermes_profile_id(name: &str) -> bool {
    if name.is_empty() || name == "default" || name.starts_with('.') {
        return false;
    }
    name.bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

fn extract_yaml_scalar(line: &str, key: &str) -> Option<String> {
    let rest = line.strip_prefix(key)?.trim_start();
    let val = rest.strip_prefix(':')?.trim();
    if val.is_empty() || val == "null" || val == "~" {
        return None;
    }
    let unquoted = val
        .strip_prefix('"')
        .and_then(|s| s.strip_suffix('"'))
        .or_else(|| val.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')))
        .unwrap_or(val)
        .trim();
    (!unquoted.is_empty()).then(|| unquoted.to_string())
}

fn extract_markdown_h1(raw: &str) -> Option<String> {
    for line in raw.lines() {
        let l = line.trim();
        if let Some(title) = l.strip_prefix("# ") {
            let t = title.trim();
            if !t.is_empty() {
                return Some(t.to_string());
            }
        }
    }
    None
}

fn extract_identity_name(raw: &str) -> Option<String> {
    for line in raw.lines() {
        let l = line
            .trim()
            .trim_start_matches('-')
            .trim_start_matches('*')
            .trim();
        for prefix in [
            "**Name:**",
            "**name:**",
            "Name:",
            "name:",
            "名称：",
            "名字：",
        ] {
            if let Some(rest) = l.strip_prefix(prefix) {
                let cleaned = rest.trim().trim_matches('*').trim();
                if !cleaned.is_empty() {
                    return Some(cleaned.to_string());
                }
            }
        }
    }
    None
}

fn extract_markdown_summary(raw: &str) -> Option<String> {
    for line in raw.lines() {
        let l = line.trim();
        if l.is_empty()
            || l.starts_with('#')
            || l == "---"
            || l.starts_with("```")
            || l.starts_with("name:")
            || l.starts_with("description:")
        {
            continue;
        }
        let cleaned = l.trim_start_matches('-').trim_start_matches('*').trim();
        if !cleaned.is_empty() {
            return Some(truncate_chars(cleaned, 140));
        }
    }
    None
}

fn count_markdown_bullets(raw: &str) -> usize {
    raw.lines()
        .filter(|line| {
            let l = line.trim();
            (l.starts_with("- ") || l.starts_with("* ")) && l.len() > 2
        })
        .count()
}

fn collapse_fact_multiline(fact: &str) -> String {
    fact.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let mut chars = s.chars();
    let head: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{head}…")
    } else {
        head
    }
}

fn sanitize_skill_id(raw: &str) -> String {
    let mut out = String::new();
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_') {
            out.push(ch.to_ascii_lowercase());
        } else if ch.is_whitespace() || ch == '.' {
            out.push('-');
        }
    }
    let cleaned = out.trim_matches('-').to_string();
    if cleaned.is_empty() {
        format!("skill-{}", &stable_hash(raw)[..6])
    } else {
        cleaned
    }
}

fn allocate_unique_skill_id(base: &str, used: &mut HashSet<String>) -> String {
    if used.insert(base.to_string()) {
        return base.to_string();
    }
    for n in 2..=99 {
        let cand = format!("{base}-{n}");
        if used.insert(cand.clone()) {
            return cand;
        }
    }
    let fallback = format!("{base}-{}", &uuid::Uuid::new_v4().simple().to_string()[..6]);
    used.insert(fallback.clone());
    fallback
}

fn normalize_known_cli_id(raw: &str) -> Option<String> {
    let lower = raw.trim().to_ascii_lowercase();
    match lower.as_str() {
        "claude" | "claude-code" => Some("claude".to_string()),
        "codex" => Some("codex".to_string()),
        "gemini" => Some("gemini".to_string()),
        "antigravity" => Some("antigravity".to_string()),
        "opencode" => Some("opencode".to_string()),
        "pi" => Some("pi".to_string()),
        "kimi" | "kimi-code" => Some("kimi".to_string()),
        "grok" => Some("grok".to_string()),
        "hermes" => Some("hermes".to_string()),
        "dsh" => Some("dsh".to_string()),
        _ => None,
    }
}

fn is_valid_hex_color(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

fn format_unix_date(ts: Option<i64>) -> Option<String> {
    let raw = ts?;
    let secs = if raw > 10_000_000_000 {
        raw / 1000
    } else {
        raw
    };
    DateTime::<Utc>::from_timestamp(secs, 0).map(|dt| dt.format("%Y-%m-%d").to_string())
}

fn ensure_trailing_newline(s: &str) -> String {
    if s.ends_with('\n') {
        s.to_string()
    } else {
        format!("{s}\n")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use tempfile::TempDir;

    use crate::bots::types::BotCreateInput;

    #[test]
    fn strip_hermes_legacy_protocol_removes_only_messaging_section() {
        let raw = "# Hermes\n\nBe concise.\n\n## Messaging other agents\n\nUse message_agent.\n\n## Rules\n\nAlways verify.\n";
        let cleaned = strip_hermes_legacy_protocol(raw);
        assert!(cleaned.contains("# Hermes"));
        assert!(cleaned.contains("Be concise."));
        assert!(!cleaned.contains("Messaging other agents"));
        assert!(!cleaned.contains("message_agent"));
        assert!(cleaned.contains("## Rules"));
        assert!(cleaned.contains("Always verify."));
    }

    #[test]
    fn split_hermes_section_entries_parses_section_delimiters() {
        let raw = "Fact one line 1\nline 2\n§\nFact two\n§\nFact three\n";
        let entries = split_hermes_section_entries(raw);
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0], "Fact one line 1\nline 2");
        assert_eq!(entries[1], "Fact two");
        assert_eq!(entries[2], "Fact three");
    }

    #[test]
    fn rrule_parser_maps_daily_weekly_monthly_and_hourly() {
        let (daily, _) = parse_rrule_to_schedule("FREQ=DAILY;BYHOUR=8;BYMINUTE=30", None).unwrap();
        assert_eq!(
            daily,
            ScheduleRule::Daily {
                hour: 8,
                minute: 30
            }
        );

        let (weekly, _) =
            parse_rrule_to_schedule("RRULE:FREQ=WEEKLY;BYDAY=MO,FR;BYHOUR=10;BYMINUTE=0", None)
                .unwrap();
        assert_eq!(
            weekly,
            ScheduleRule::Weekly {
                weekdays: vec![1, 5],
                hour: 10,
                minute: 0
            }
        );

        let (monthly, _) =
            parse_rrule_to_schedule("FREQ=MONTHLY;BYMONTHDAY=5,20;BYHOUR=9;BYMINUTE=15", None)
                .unwrap();
        assert_eq!(
            monthly,
            ScheduleRule::Monthly {
                days: vec![5, 20],
                hour: 9,
                minute: 15
            }
        );

        let (cron, display) = parse_rrule_to_schedule("0 */2 * * *", None).unwrap();
        assert_eq!(
            cron,
            ScheduleRule::Cron {
                expr: "0 */2 * * *".into()
            }
        );
        assert_eq!(display, "0 */2 * * *");
    }

    #[test]
    fn forbidden_name_blocks_credential_files_without_blocking_skill_scripts() {
        assert!(is_forbidden_name(".env"));
        assert!(is_forbidden_name(".env.production"));
        assert!(is_forbidden_name("auth.json"));
        assert!(is_forbidden_name("slack_tokens.json"));
        assert!(is_forbidden_name("api_secret.yaml"));
        assert!(is_forbidden_name("private.pem"));
        assert!(!is_forbidden_name("tokenizer.py"));
        assert!(!is_forbidden_name("token_counter.ts"));
        assert!(!is_forbidden_name("render_card.py"));
        assert!(!is_forbidden_name("SKILL.md"));
    }

    #[test]
    fn dedup_empty_hermes_default_stubs_keeps_rich_home_and_drops_empty_legacy_stub() {
        let rich = ImportableBotCandidate {
            candidate_id: "hermes:rich".into(),
            source: BotImportSourceKind::Hermes,
            source_label: "Hermes".into(),
            source_path: "C:\\Users\\demo\\AppData\\Local\\hermes".into(),
            name: "Hermes".into(),
            summary: None,
            suggested_agent_cli: Some("hermes".into()),
            suggested_color: None,
            has_soul: true,
            soul_markdown: "# Hermes".into(),
            has_memory: true,
            memory_fact_count: 5,
            memory_markdown: "- fact".into(),
            memory_subdir_path: None,
            memory_subdir_files: 0,
            skills: vec![],
            schedules: vec![],
            warnings: vec![],
        };
        let stub = ImportableBotCandidate {
            candidate_id: "hermes:stub".into(),
            source_path: "C:\\Users\\demo\\.hermes".into(),
            has_memory: false,
            memory_fact_count: 0,
            memory_markdown: String::new(),
            ..rich.clone()
        };
        let mut list = vec![rich, stub];
        dedup_empty_hermes_default_stubs(&mut list);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].candidate_id, "hermes:rich");
    }

    #[test]
    fn parse_hermes_profile_classifies_bundled_vs_custom_skills_and_converts_memory_and_cron() {
        let tmp = TempDir::new().unwrap();
        let root = tmp.path();
        fs::create_dir_all(root.join("memories")).unwrap();
        fs::create_dir_all(root.join("cron")).unwrap();
        fs::create_dir_all(root.join("skills/apple/apple-notes")).unwrap();
        fs::create_dir_all(root.join("skills/custom-brief/scripts")).unwrap();

        fs::write(
            root.join("SOUL.md"),
            "# Hermes\n\nDirect answers.\n\n## Messaging other agents\nInternal block.\n",
        )
        .unwrap();
        fs::write(
            root.join("memories/MEMORY.md"),
            "Alpha fact\n§\nBeta fact\n",
        )
        .unwrap();
        fs::write(root.join("memories/USER.md"), "Prefers concise reports\n").unwrap();
        fs::write(
            root.join("skills/.bundled_manifest"),
            "apple-notes:deadbeef\n",
        )
        .unwrap();
        fs::write(
            root.join("skills/apple/apple-notes/SKILL.md"),
            "---\nname: apple-notes\ndescription: Apple Notes\n---\n",
        )
        .unwrap();
        fs::write(
            root.join("skills/custom-brief/SKILL.md"),
            "---\nname: custom-brief\ndescription: Daily briefing\n---\n",
        )
        .unwrap();
        fs::write(
            root.join("skills/custom-brief/scripts/render.py"),
            "print('ok')\n",
        )
        .unwrap();
        fs::write(
            root.join("cron/jobs.json"),
            r#"{"jobs":[{"id":"j1","name":"早报","prompt":"生成早报","schedule":{"kind":"cron","expr":"0 9 * * *"},"enabled":true,"skills":["custom-brief"]}]}"#,
        )
        .unwrap();
        fs::write(root.join(".env"), "SECRET_KEY=topsecret\n").unwrap();

        let cand = parse_hermes_profile_dir(root, None).unwrap();
        assert_eq!(cand.name, "Hermes");
        assert!(!cand.soul_markdown.contains("Messaging other agents"));
        assert!(cand.soul_markdown.contains("Prefers concise reports"));
        assert_eq!(cand.memory_fact_count, 2);
        assert!(cand.memory_markdown.contains("- Alpha fact"));
        assert!(cand.memory_markdown.contains("- Beta fact"));
        assert_eq!(cand.skills.len(), 2);
        assert!(!cand.skills[0].bundled);
        assert_eq!(cand.skills[0].id, "custom-brief");
        assert_eq!(cand.skills[0].file_count, 2);
        assert!(cand.skills[1].bundled);
        assert_eq!(cand.schedules.len(), 1);
        assert_eq!(
            cand.schedules[0].schedule,
            ScheduleRule::Cron {
                expr: "0 9 * * *".into()
            }
        );
        assert!(cand.warnings.iter().any(|w| w.contains(".env")));
    }

    #[test]
    fn materialize_orca_bot_copies_soul_memory_journal_and_skills_without_agents_md() {
        let src_tmp = TempDir::new().unwrap();
        let src = src_tmp.path().join("finance");
        fs::create_dir_all(src.join("memory/journal")).unwrap();
        fs::create_dir_all(src.join("skills/tax-pack/scripts")).unwrap();
        fs::create_dir_all(src.join(".orca")).unwrap();
        fs::write(
            src.join("bot.json"),
            r#"{"id":"b1","name":"财务官","agent":"codex"}"#,
        )
        .unwrap();
        fs::write(src.join("SOUL.md"), "# 财务官\n\n负责报销与记账。\n").unwrap();
        fs::write(
            src.join("MEMORY.md"),
            "# Memory\n\n- 2026-12-28 每月5号算薪。\n",
        )
        .unwrap();
        fs::write(src.join("memory/journal/2026-12.md"), "12月记录\n").unwrap();
        fs::write(src.join("AGENTS.md"), "Orca private instructions\n").unwrap();
        fs::write(
            src.join("skills/tax-pack/SKILL.md"),
            "---\nname: tax-pack\ndescription: Pack tax docs\n---\n",
        )
        .unwrap();
        fs::write(src.join("skills/tax-pack/scripts/pack.py"), "pass\n").unwrap();
        fs::write(
            src.join(".orca/bot-tools.json"),
            r#"{"servers":[{"name":"upseller","command":"python"}]}"#,
        )
        .unwrap();

        let cand = parse_orca_bot_dir(&src, None, &HashMap::new(), &HashMap::new()).unwrap();
        assert_eq!(cand.name, "财务官");
        assert_eq!(cand.suggested_agent_cli.as_deref(), Some("codex"));
        assert_eq!(cand.memory_fact_count, 1);
        assert_eq!(cand.memory_subdir_files, 1);
        assert_eq!(cand.skills.len(), 1);
        assert!(cand.warnings.iter().any(|w| w.contains("upseller")));

        // Materialize into a real Kivio BotStore.
        let store_tmp = TempDir::new().unwrap();
        let store = BotStore::open(store_tmp.path().to_path_buf()).unwrap();
        let (bot, _) = store
            .create_bot(BotCreateInput {
                name: cand.name.clone(),
                ..Default::default()
            })
            .unwrap();
        let exec_input = BotImportExecuteInput {
            candidate_id: cand.candidate_id.clone(),
            source: BotImportSourceKind::Orca,
            source_path: cand.source_path.clone(),
            name: cand.name.clone(),
            avatar: None,
            color: None,
            runtime: None,
            include_soul: true,
            soul_override: None,
            include_memory: true,
            selected_skill_ids: vec!["tax-pack".into()],
            selected_schedule_ids: vec![],
        };
        let stats = materialize_imported_bot_home(&store, &bot.id, &cand, &exec_input).unwrap();
        assert_eq!(stats.imported_skills, 1);
        assert_eq!(stats.imported_memory_files, 1);

        let home = store.bot_home_dir(&bot);
        assert!(fs::read_to_string(home.join("SOUL.md"))
            .unwrap()
            .contains("负责报销与记账"));
        assert!(fs::read_to_string(home.join("MEMORY.md"))
            .unwrap()
            .contains("每月5号算薪"));
        assert!(home.join("memory/journal/2026-12.md").is_file());
        assert!(home.join("skills/tax-pack/SKILL.md").is_file());
        assert!(home.join("skills/tax-pack/scripts/pack.py").is_file());
        // AGENTS.md must be Kivio's generated version, never Orca's private one.
        let agents_md = fs::read_to_string(home.join("AGENTS.md")).unwrap();
        assert!(!agents_md.contains("Orca private instructions"));
        assert!(!store.get_bot(&bot.id).unwrap().first_run);
    }

    #[test]
    fn openbot_sqlite_discovery_reads_agents_memories_and_routines() {
        let tmp = TempDir::new().unwrap();
        let db = tmp.path().join("openbot.db");
        {
            let conn = Connection::open(&db).unwrap();
            conn.execute_batch(
                "CREATE TABLE projection_agents (agent_id TEXT, sort_order INTEGER, updated_at INTEGER, agent_json TEXT);
                 CREATE TABLE projection_agent_memories (agent_id TEXT, text TEXT, updated_at INTEGER, archived_at INTEGER);
                 CREATE TABLE projection_agent_routines (routine_id TEXT, agent_id TEXT, name TEXT, instruction TEXT, active INTEGER, check_script TEXT, created_at INTEGER, ended_at INTEGER);
                 CREATE TABLE projection_routine_triggers (routine_id TEXT, cron_expr TEXT);
                 INSERT INTO projection_agents VALUES ('a1', 0, 1700000000, '{\"name\":\"OpenBot Ops\",\"title\":\"Ops Lead\",\"description\":\"Monitors alerts\",\"avatarColor\":\"#1d6bf0\"}');
                 INSERT INTO projection_agent_memories VALUES ('a1', 'Prod deploys on Tuesdays', 1700000000, NULL);
                 INSERT INTO projection_agent_memories VALUES ('a1', 'Archived old note', 1700000000, 1700000100);
                 INSERT INTO projection_agent_routines VALUES ('r1', 'a1', 'Daily Check', 'Check prod health', 1, NULL, 1700000000, NULL);
                 INSERT INTO projection_routine_triggers VALUES ('r1', '0 9 * * *');",
            )
            .unwrap();
        }
        let conn = open_external_readonly(&db, SQLITE_BUSY_TIMEOUT).unwrap();
        let mut warnings = Vec::new();
        let routines = load_openbot_routines(&conn, "a1", &mut warnings);
        assert_eq!(routines.len(), 1);
        assert_eq!(routines[0].name, "Daily Check");
        assert_eq!(
            routines[0].schedule,
            ScheduleRule::Cron {
                expr: "0 9 * * *".into()
            }
        );
    }
}
