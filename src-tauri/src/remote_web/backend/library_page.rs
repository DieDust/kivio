//! Bounded responses for the paired-device library. No path is supplied by the
//! remote client. The caller resolves a registered document or media output.
use base64::{engine::general_purpose::STANDARD, Engine as _};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

const PAGE: usize = 192 * 1024;
const MAX_CHUNK_BYTES: usize = 4 * 1024 * 1024;
const CHUNKS: usize = 64;
const CHANGED: &str = "Library item changed. Refresh the list.";
const INVALID: &str = "Invalid library request";
const UNAVAILABLE: &str = "Library item unavailable";

fn validate_offset(offset: u64, revision: Option<&str>, actual: &str) -> Result<(), String> {
    if revision.is_some_and(|r| r != actual) || (offset != 0 && revision.is_none()) {
        return Err(CHANGED.into());
    }
    Ok(())
}

pub(super) fn validate_id(doc: &str) -> Result<(), String> {
    if !(5..=128).contains(&doc.len())
        || !doc.starts_with("doc_")
        || !doc.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
    {
        return Err(INVALID.into());
    }
    Ok(())
}

pub(super) fn registered(conn: &Connection, doc: &str, hash: &str) -> Result<(), String> {
    validate_id(doc)?;
    let found: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM documents WHERE id=?1 AND hash=?2 AND status='ready')",
            params![doc, hash],
            |r| r.get(0),
        )
        .map_err(|_| UNAVAILABLE)?;
    if !found || hash.is_empty() {
        return Err(CHANGED.into());
    }
    Ok(())
}

/// A page is read from a single DB snapshot. Reindexing also changes the
/// revision when the source file's own hash did not change.
pub(super) fn document(
    conn: &Connection,
    doc: &str,
    hash: &str,
    offset: u64,
    expected: Option<&str>,
) -> Result<Value, String> {
    let tx = conn.unchecked_transaction().map_err(|_| UNAVAILABLE)?;
    registered(&tx, doc, hash)?;
    let (total, latest): (i64, i64) = tx
        .query_row(
            "SELECT d.chunk_count,COALESCE((SELECT MAX(c.id) FROM chunks c WHERE c.doc_id=d.id),0)
         FROM documents d WHERE d.id=?1",
            [doc],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| UNAVAILABLE)?;
    if total <= 0 || offset >= total as u64 || total > 1_000_000 || latest == 0 {
        return Err(UNAVAILABLE.into());
    }
    let revision = format!("{hash}:{total}:{latest}");
    validate_offset(offset, expected, &revision)?;
    let offset = offset as i64;
    let mut stmt = tx
        .prepare(
            "SELECT order_index,char_start,char_end,text FROM chunks
         WHERE doc_id=?1 AND order_index>=?2 ORDER BY order_index LIMIT ?3",
        )
        .map_err(|_| UNAVAILABLE)?;
    let mut entries = stmt
        .query(params![doc, offset, CHUNKS as i64])
        .map_err(|_| UNAVAILABLE)?;
    let mut rows = Vec::new();
    let mut bytes = 0;
    while let Some(row) = entries.next().map_err(|_| UNAVAILABLE)? {
        let value = row
            .get_ref(3)
            .map_err(|_| UNAVAILABLE)?
            .as_str()
            .map_err(|_| UNAVAILABLE)?;
        if value.len() > MAX_CHUNK_BYTES {
            return Err(UNAVAILABLE.into());
        }
        if !rows.is_empty() && bytes + value.len() > PAGE {
            break;
        }
        let i: i64 = row.get(0).map_err(|_| UNAVAILABLE)?;
        let start: i64 = row.get(1).map_err(|_| UNAVAILABLE)?;
        let end: i64 = row.get(2).map_err(|_| UNAVAILABLE)?;
        if i != offset + rows.len() as i64 || i >= total || start < 0 || start > end {
            return Err(CHANGED.into());
        }
        bytes += value.len();
        rows.push(json!({"index":i,"start":start,"end":end,"text":value}));
    }
    if rows.is_empty() {
        return Err(UNAVAILABLE.into());
    }
    let end = offset + rows.len() as i64;
    Ok(
        json!({"offset":offset,"revision":revision, "next": (end<total).then_some(end), "total":total, "chunks":rows}),
    )
}

/// Only a plain file below the owning domain's storage directory is readable.
/// Reject links on every relative component, also on Windows junctions.
pub(super) fn file(
    root: &Path,
    path: &Path,
    offset: u64,
    expected: Option<&str>,
    metadata_only: bool,
) -> Result<Value, String> {
    let relative = path.strip_prefix(root).map_err(|_| INVALID)?;
    let mut parent = root.to_path_buf();
    for component in relative.components() {
        let std::path::Component::Normal(name) = component else {
            return Err(INVALID.into());
        };
        parent.push(name);
        let info = parent.symlink_metadata().map_err(|_| UNAVAILABLE)?;
        if info.file_type().is_symlink() {
            return Err(INVALID.into());
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if info.file_attributes() & 0x400 != 0 {
                return Err(INVALID.into());
            }
        }
    }
    let canonical = path.canonicalize().map_err(|_| UNAVAILABLE)?;
    if !canonical.starts_with(root.canonicalize().map_err(|_| UNAVAILABLE)?) || !canonical.is_file()
    {
        return Err(INVALID.into());
    }
    let mut handle = std::fs::File::open(canonical).map_err(|_| UNAVAILABLE)?;
    let revision_of = |f: &std::fs::File| -> Result<(u64, String), String> {
        let info = f.metadata().map_err(|_| UNAVAILABLE)?;
        let time = info
            .modified()
            .map_err(|_| UNAVAILABLE)?
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| UNAVAILABLE)?
            .as_nanos();
        Ok((info.len(), format!("{}:{time}", info.len())))
    };
    let (total, revision) = revision_of(&handle)?;
    if offset > total || (offset == total && total != 0) || (metadata_only && offset != 0) {
        return Err(INVALID.into());
    }
    validate_offset(offset, expected, &revision)?;
    if metadata_only {
        return Ok(json!({"total":total,"revision":revision}));
    }
    let mut bytes = vec![0; (total - offset).min(PAGE as u64) as usize];
    handle
        .seek(SeekFrom::Start(offset))
        .map_err(|_| UNAVAILABLE)?;
    handle.read_exact(&mut bytes).map_err(|_| CHANGED)?;
    if revision_of(&handle)?.1 != revision {
        return Err(CHANGED.into());
    }
    let end = offset + bytes.len() as u64;
    Ok(
        json!({"offset":offset,"revision":revision,"total":total,"next":(end<total).then_some(end),"base64":STANDARD.encode(bytes)}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    fn docs() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE documents(id TEXT,status TEXT,hash TEXT,chunk_count INTEGER);
            CREATE TABLE chunks(id INTEGER PRIMARY KEY AUTOINCREMENT,doc_id TEXT,order_index INTEGER,char_start INTEGER,char_end INTEGER,text TEXT);
            INSERT INTO documents VALUES('doc_a','ready','rev',65),('doc_b','error','b',1);
            INSERT INTO chunks(doc_id,order_index,char_start,char_end,text) VALUES('doc_b',0,0,6,'hidden');").unwrap();
        for i in 0..65 {
            db.execute("INSERT INTO chunks(doc_id,order_index,char_start,char_end,text) VALUES('doc_a',?1,?1,?1+1,'访')",[i]).unwrap();
        }
        db
    }
    #[test]
    fn pages_are_confined_and_revision_checked() {
        let db = docs();
        let first = document(&db, "doc_a", "rev", 0, None).unwrap();
        assert_eq!(first["chunks"].as_array().unwrap().len(), 64);
        assert_eq!(first["next"], 64);
        assert!(!first.to_string().contains("hidden"));
        let version = first["revision"].as_str();
        let last = document(&db, "doc_a", "rev", 64, version).unwrap();
        assert!(last["next"].is_null());
        assert_eq!(last["chunks"][0]["text"], "访");
        assert!(document(&db, "doc_a", "rev", 64, None).is_err());
        assert!(document(&db, "doc_a", "rev", 65, version).is_err());
        assert!(document(&db, "doc_a", "old", 0, None).is_err());
        assert!(document(&db, "doc_b", "b", 0, None).is_err());
        assert!(document(&db, "doc_../a", "rev", 0, None).is_err());
        db.execute("UPDATE chunks SET id=1000 WHERE order_index=64", [])
            .unwrap();
        assert!(document(&db, "doc_a", "rev", 64, version).is_err());
        db.execute("DELETE FROM documents", []).unwrap();
        assert!(document(&db, "doc_a", "rev", 0, None).is_err());
    }
    #[test]
    fn oversized_single_chunk_still_advances_pagination() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE documents(id TEXT,status TEXT,hash TEXT,chunk_count INTEGER);
            CREATE TABLE chunks(id INTEGER PRIMARY KEY AUTOINCREMENT,doc_id TEXT,order_index INTEGER,char_start INTEGER,char_end INTEGER,text TEXT);
            INSERT INTO documents VALUES('doc_big','ready','rev_big',2);",
        )
        .unwrap();
        let big = "x".repeat(PAGE + 1024);
        db.execute(
            "INSERT INTO chunks(doc_id,order_index,char_start,char_end,text) VALUES('doc_big',0,0,?1,?2)",
            params![big.len() as i64, big],
        )
        .unwrap();
        db.execute(
            "INSERT INTO chunks(doc_id,order_index,char_start,char_end,text) VALUES('doc_big',1,0,4,'tail')",
            [],
        )
        .unwrap();
        let first = document(&db, "doc_big", "rev_big", 0, None).unwrap();
        assert_eq!(first["chunks"].as_array().unwrap().len(), 1);
        assert_eq!(first["next"], 1);
        let version = first["revision"].as_str();
        let second = document(&db, "doc_big", "rev_big", 1, version).unwrap();
        assert_eq!(second["chunks"].as_array().unwrap().len(), 1);
        assert_eq!(second["chunks"][0]["text"], "tail");
        assert!(second["next"].is_null());
    }
    #[test]
    fn only_regular_files_in_the_registered_root_can_be_read() {
        let root = std::env::temp_dir().join(format!(
            "kivio-page-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("data.bin");
        std::fs::write(&path, vec![0xFA; PAGE + 1]).unwrap();
        let info = file(&root, &path, 0, None, true).unwrap();
        assert!(info.get("base64").is_none());
        let revision = info["revision"].as_str();
        let one = file(&root, &path, 0, revision, false).unwrap();
        assert_eq!(one["next"], PAGE);
        assert_eq!(one["base64"].as_str().unwrap().len(), PAGE / 3 * 4);
        let two = file(&root, &path, PAGE as u64, revision, false).unwrap();
        assert!(two["next"].is_null());
        assert_eq!(two["base64"], "+g==");
        assert!(file(&root, &path, PAGE as u64, None, false).is_err());
        assert!(file(&root, &root, 0, None, false).is_err());
        assert!(file(&root, &root.join("../data.bin"), 0, None, false).is_err());
        assert!(file(&root.join("other"), &path, 0, None, false).is_err());
        #[cfg(unix)]
        {
            let link = root.join("link");
            std::os::unix::fs::symlink(&path, &link).unwrap();
            assert!(file(&root, &link, 0, None, false).is_err());
            std::fs::remove_file(link).unwrap();
        }
        std::fs::write(&path, b"changed").unwrap();
        assert!(file(&root, &path, 0, revision, false).is_err());
        std::fs::remove_file(&path).unwrap();
        std::fs::remove_dir(root).unwrap();
    }
}
