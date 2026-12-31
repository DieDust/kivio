use super::estimate::{json_escaped_bytes, IMAGE_PART_TYPES, TEXT_PART_TYPES};
use crate::agent::history::RuntimeMessage;
use crate::model::MessagePart;
use serde_json::{json, Value};
const IMAGE_PART_PLACEHOLDER: &str = "[image attachment omitted]";

const DUPLICATE_IMAGE_PLACEHOLDER: &str = "[同一张图片已在上下文中提供，此处不重复上传]";

/// Request-copy media limit. When active unique images exceed it, evict the
/// oldest batch down to 60% of the budget so the prompt prefix stays frozen
/// across subsequent turns for provider Prompt Caches.
pub const IMAGE_BYTES_BUDGET: usize = 16 * 1024 * 1024;

/// Target active bytes after a batch eviction (60% of budget, leaving >= 40% headroom).
fn batch_eviction_target(budget: usize) -> usize {
    budget.saturating_mul(3) / 5
}

/// Bound media bytes and deduplicate against images retained in this request copy.
pub fn prune_image_parts(messages: &mut [Value], budget: usize) -> usize {
    use std::hash::{BuildHasher, BuildHasherDefault, DefaultHasher};

    let hasher = BuildHasherDefault::<DefaultHasher>::default();

    let images = messages
        .iter_mut()
        .filter_map(|message| message.get_mut("content").and_then(Value::as_array_mut))
        .flat_map(|parts| parts.iter_mut())
        .filter(|part| {
            part.get("type")
                .and_then(Value::as_str)
                .is_some_and(|kind| IMAGE_PART_TYPES.contains(&kind))
        })
        .map(|part| {
            let serialized = part.to_string();
            let hash = hasher.hash_one(&serialized);
            (part, hash, serialized.len())
        })
        .collect();
    prune_images(images, budget, |part, text| {
        *part = json!({"type": "text", "text": text});
    })
}

pub fn prune_runtime_images(messages: &mut [RuntimeMessage], budget: usize) -> usize {
    use std::hash::{BuildHasher, BuildHasherDefault, DefaultHasher};

    const IMAGE_URL_ENVELOPE: &str = r#"{"type":"image_url","image_url":{"url":""}}"#;
    let hasher = BuildHasherDefault::<DefaultHasher>::default();
    let optional_bytes = |key: &str, value: &Option<String>| {
        value.as_ref().map_or(0, |value| {
            key.len() + ",\"\":\"\"".len() + json_escaped_bytes(value)
        })
    };
    let images = messages
        .iter_mut()
        .filter_map(RuntimeMessage::model_message_mut)
        .flat_map(|message| &mut message.content)
        .filter_map(|part| {
            let (hash, bytes) = match &*part {
                MessagePart::Image {
                    mime_type,
                    data,
                    detail,
                    path,
                } if !data.is_empty() || path.is_some() => (
                    // Local attachment `path` is never sent on the wire; when base64
                    // `data` is present, ignore `path` so pre-externalize and rehydrated
                    // copies hash and measure identically across turns.
                    hasher.hash_one((
                        mime_type,
                        data,
                        detail,
                        data.is_empty().then_some(path.as_deref()),
                    )),
                    IMAGE_URL_ENVELOPE.len()
                        + "data:;base64,".len()
                        + mime_type.len()
                        + data.len()
                        + optional_bytes("detail", detail),
                ),
                // Signed parts must remain byte-for-byte intact on same-provider replay.
                MessagePart::GeminiNativePart {
                    part: native,
                    source_model,
                    source_provider_id,
                    ..
                } if native.get("thoughtSignature").is_none()
                    && native["inlineData"]["mimeType"]
                        .as_str()
                        .is_some_and(|mime| mime.starts_with("image/")) =>
                {
                    let data = native["inlineData"]["data"]
                        .as_str()
                        .filter(|data| !data.is_empty())?;
                    (
                        hasher.hash_one((data, source_model, source_provider_id)),
                        data.len(),
                    )
                }
                MessagePart::ImageUrl { url, detail } => (
                    hasher.hash_one((url, detail)),
                    IMAGE_URL_ENVELOPE.len()
                        + json_escaped_bytes(url)
                        + optional_bytes("detail", detail),
                ),
                _ => return None,
            };
            Some((part, hash, bytes))
        })
        .collect();
    prune_images(images, budget, |part, text| {
        *part = MessagePart::Text { text };
    })
}

#[derive(Clone, Copy)]
enum ImageSlotDecision {
    Keep,
    Duplicate,
    Evicted,
}

/// Forward-simulates chronological image arrivals with high/low-watermark batch
/// eviction so every historical slot evolves monotonically:
/// - Re-reading a still-active image marks the *new* slot duplicate without
///   touching the cached earlier slot.
/// - Re-reading an already-evicted image keeps the new slot while leaving the
///   earlier evicted placeholder unchanged (never flipping between placeholders).
/// - Exceeding `budget` evicts the oldest active batch down to 60% of `budget`,
///   preserving headroom so subsequent turns keep the prompt prefix byte-identical.
fn prune_images<P>(
    images: Vec<(P, u64, usize)>,
    budget: usize,
    replace: impl Fn(P, String),
) -> usize {
    use std::collections::{HashSet, VecDeque};

    let low_watermark = batch_eviction_target(budget);
    let mut decisions = vec![ImageSlotDecision::Keep; images.len()];
    let mut active: VecDeque<(usize, u64, usize)> = VecDeque::new();
    let mut active_hashes: HashSet<u64> = HashSet::new();
    let mut active_bytes = 0usize;

    for (slot, (_, hash, bytes)) in images.iter().enumerate() {
        if active_hashes.contains(hash) {
            decisions[slot] = ImageSlotDecision::Duplicate;
            continue;
        }
        if *bytes > budget {
            decisions[slot] = ImageSlotDecision::Evicted;
            continue;
        }
        active.push_back((slot, *hash, *bytes));
        active_hashes.insert(*hash);
        active_bytes = active_bytes.saturating_add(*bytes);

        if active_bytes > budget {
            while active_bytes > low_watermark && active.len() > 1 {
                let Some((old_slot, old_hash, old_bytes)) = active.pop_front() else {
                    break;
                };
                active_hashes.remove(&old_hash);
                active_bytes = active_bytes.saturating_sub(old_bytes);
                decisions[old_slot] = ImageSlotDecision::Evicted;
            }
        }
    }

    let mut saved = 0usize;
    for ((part, _, bytes), decision) in images.into_iter().zip(decisions) {
        match decision {
            ImageSlotDecision::Keep => {}
            ImageSlotDecision::Duplicate => {
                saved += bytes;
                replace(part, DUPLICATE_IMAGE_PLACEHOLDER.into());
            }
            ImageSlotDecision::Evicted => {
                saved += bytes;
                replace(
                    part,
                    format!(
                        "[图片已从上下文移除以控制请求体积（约 {}KB）。需要时请重新读取该文件。]",
                        bytes / 1024
                    ),
                );
            }
        }
    }
    saved
}

pub(super) fn render_multimodal_content(content: &Value) -> String {
    match content {
        Value::Array(parts) => parts
            .iter()
            .map(render_content_part)
            .collect::<Vec<_>>()
            .join(" "),
        other => render_content_part(other),
    }
}

fn render_content_part(part: &Value) -> String {
    if part.get("type").and_then(Value::as_str) == Some("video_url") {
        return "[video attachment omitted]".into();
    }
    if let Some(kind) = part.get("type").and_then(Value::as_str) {
        if IMAGE_PART_TYPES.contains(&kind) {
            return IMAGE_PART_PLACEHOLDER.to_string();
        }
        if TEXT_PART_TYPES.contains(&kind) {
            return part
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
        }
    }
    part.to_string()
}
