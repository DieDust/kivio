//! Read-only samples of the registered shell and descendants. Counters are
//! observations, not authority to stop a process or to declare success.
use super::Counters;
use std::collections::HashMap;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use windows_sys::Win32::{
    Foundation::{FILETIME, INVALID_HANDLE_VALUE},
    System::{
        Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        },
        Threading::{
            GetProcessIoCounters, GetProcessTimes, OpenProcess, IO_COUNTERS,
            PROCESS_QUERY_LIMITED_INFORMATION,
        },
    },
};

fn ticks(t: FILETIME) -> u64 {
    (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime)
}

fn counters(pid: u32) -> Option<Counters> {
    // SAFETY: request query-only access. Each successful handle is owned
    // exactly once, and all output buffers live until the calls return.
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let handle = OwnedHandle::from_raw_handle(handle);
        let mut created = FILETIME::default();
        let mut end = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();
        let mut io = IO_COUNTERS::default();
        if GetProcessTimes(
            handle.as_raw_handle(),
            &mut created,
            &mut end,
            &mut kernel,
            &mut user,
        ) == 0
            || ticks(end) != 0
        {
            return None;
        }
        let bytes = (GetProcessIoCounters(handle.as_raw_handle(), &mut io) != 0)
            .then(|| io.ReadTransferCount.saturating_add(io.WriteTransferCount));
        Some(Counters {
            pid,
            born: ticks(created),
            cpu_ms: (ticks(kernel) + ticks(user)) / 10_000,
            bytes,
        })
    }
}

pub(super) fn tree(root: u32) -> Vec<Counters> {
    let mut children = HashMap::<u32, Vec<u32>>::new();
    // SAFETY: PROCESSENTRY32W is initialized with the required size and
    // passed to Toolhelp only while the snapshot handle is open.
    unsafe {
        let handle = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if handle != INVALID_HANDLE_VALUE {
            let handle = OwnedHandle::from_raw_handle(handle);
            let mut entry = PROCESSENTRY32W {
                dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
                ..Default::default()
            };
            let mut ok = Process32FirstW(handle.as_raw_handle(), &mut entry);
            while ok != 0 {
                children
                    .entry(entry.th32ParentProcessID)
                    .or_default()
                    .push(entry.th32ProcessID);
                ok = Process32NextW(handle.as_raw_handle(), &mut entry);
            }
        }
    }
    let mut result = Vec::new();
    let mut pending = vec![(root, 0)];
    while let Some((pid, parent_born)) = pending.pop() {
        let Some(sample) = counters(pid) else {
            continue;
        };
        // Old children of a reused PID do not belong to this job.
        if sample.born < parent_born {
            continue;
        }
        if let Some(ids) = children.remove(&pid) {
            pending.extend(ids.into_iter().map(|id| (id, sample.born)));
        }
        result.push(sample);
    }
    result
}

#[cfg(test)]
#[test]
fn observes_current_process_without_write_access() {
    let pid = std::process::id();
    let sample = tree(pid);
    assert_eq!(sample[0].pid, pid);
    assert!(sample[0].born > 0);
}
