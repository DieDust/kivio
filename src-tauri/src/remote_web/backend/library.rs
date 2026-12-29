//! Paired owner devices can import snapshots. Resolve IDs through the owning
//! service on every read. Never accept a local path, a URL, or an output name.
use super::library_page as page;
use crate::chat::{knowledge_base as kb, media_station};
use crate::host::{AppHandle, Manager};
use serde::Deserialize;
use serde_json::{json, Value};

pub(super) fn catalog(settings: &crate::settings::Settings, include_preferences: bool) -> Value {
    let mut models = Vec::new();
    let mut providers = Vec::new();
    for provider in settings.providers.iter().filter(|p| p.enabled) {
        if provider.authentication_ready() {
            for id in &provider.enabled_models {
                models.push(json!({"id": id, "name": id, "providerId": provider.id}));
            }
        }
        if include_preferences {
            // Never serialize a provider: credentials, headers and endpoints stay on the host.
            providers.push(json!({
                "id": provider.id, "name": provider.name, "models": provider.enabled_models,
            }));
        }
    }
    let mut result = json!({
        "models": models, "timeZone": iana_time_zone::get_timezone().ok(), "libraryVersion": 1,
    });
    if include_preferences {
        result["preferences"] = json!({
            "theme": settings.theme, "color": settings.theme_color, "providers": providers,
        });
    }
    result
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(super) enum Item {
    Document {
        kb_id: String,
        doc_id: String,
        hash: String,
    },
    Source {
        kb_id: String,
        doc_id: String,
        hash: String,
    },
    Media {
        id: String,
        index: usize,
    },
}

pub(super) async fn read(
    app: AppHandle,
    item: Item,
    offset: u64,
    revision: Option<String>,
    info: bool,
) -> Result<Value, String> {
    const INVALID: &str = "Invalid library item";
    const MISSING: &str = "Library item unavailable";
    if revision.as_ref().is_some_and(|s| s.len() > 256) {
        return Err(INVALID.into());
    }
    let op = if matches!(&item, Item::Media { .. }) {
        None
    } else {
        Some(kb::operation_guard().await)
    };
    crate::host::async_runtime::spawn_blocking(move || {
        let _op = op;
        let expected = revision.as_deref();
        let source = matches!(&item, Item::Source { .. });
        match item {
            Item::Media { id, index } => {
                let station = app.state::<media_station::MediaStation>();
                let (root, path) = media_station::registered_output(&app, &station, &id, index)
                    .map_err(|_| MISSING)?;
                page::file(&root, &path, offset, expected, info)
            }
            Item::Document {
                kb_id,
                doc_id,
                hash,
            }
            | Item::Source {
                kb_id,
                doc_id,
                hash,
            } => {
                if kb_id.len() > 128 || hash.len() > 128 || (info && !source) {
                    return Err(INVALID.into());
                }
                kb::validate_kb_id(&kb_id).map_err(|_| INVALID)?;
                page::validate_id(&doc_id)?;
                let _lock = kb::lock_storage();
                let root = kb::kb_root(&app).map_err(|_| MISSING)?;
                let conn = kb::open_kb_at(&root, &kb_id).map_err(|_| MISSING)?;
                if source {
                    page::registered(&conn, &doc_id, &hash)?;
                    let path =
                        kb::ingest::find_source(&app, &kb_id, &doc_id).map_err(|_| MISSING)?;
                    if !kb::parse::is_supported_ext(&path) {
                        return Err(MISSING.into());
                    }
                    page::file(&root, &path, offset, expected, info)
                } else {
                    page::document(&conn, &doc_id, &hash, offset, expected)
                }
            }
        }
    })
    .await
    .map_err(|_| MISSING.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_keeps_legacy_models_and_only_shares_requested_public_fields() {
        let mut settings = crate::settings::Settings::default();
        let provider = |enabled| {
            serde_json::from_value(json!({
                "id": "p", "name": "Example", "enabled": enabled,
                "baseUrl": "https://private.invalid", "apiKeys": ["dummy"],
                "enabledModels": ["demo"], "availableModels": ["extra"]
            }))
            .unwrap()
        };
        settings.providers = vec![provider(true), provider(false)];
        let plain = catalog(&settings, false);
        assert_eq!(plain["libraryVersion"], 1);
        assert!(plain.get("preferences").is_none());
        assert_eq!(
            plain["models"],
            json!([{"id":"demo","name":"demo","providerId":"p"}])
        );
        let requested = catalog(&settings, true);
        assert_eq!(plain["models"], requested["models"]);
        assert_eq!(
            requested["preferences"],
            json!({
                "theme": settings.theme, "color": settings.theme_color,
                "providers": [{"id":"p","name":"Example","models":["demo"]}]
            })
        );
    }

    #[test]
    fn accepts_registered_ids_never_a_path() {
        assert!(serde_json::from_value::<Item>(
            json!({"kind":"document","kbId":"kb_a","docId":"doc_a","hash":"id"})
        )
        .is_ok());
        assert!(serde_json::from_value::<Item>(
            json!({"kind":"media","id":"id","index":0,"path":"secret"})
        )
        .is_err());
        assert!(serde_json::from_value::<Item>(
            json!({"kind":"source","kbId":"kb_x","docId":"doc_x","url":"https://example.org/"})
        )
        .is_err());
        assert!(serde_json::from_value::<Item>(json!({"kind":"settings","id":"vault"})).is_err());
    }
}
