//! An observed live process might still be stuck. Keep the observation
//! window separate from both a command deadline and the ordinary loop check.
use crate::native_tools::background_registry::BackgroundCommandSnapshot;
use std::collections::{HashMap, VecDeque};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{Read, Seek, SeekFrom};
use std::time::{Duration, Instant};

#[cfg(windows)]
mod windows;

// These are review intervals, never process timeouts. A pause only stops
// model polling. The command and its completion notification stay alive.
const REVIEW: Duration = Duration::from_secs(90);
const ACTIVE_REVIEW: Duration = Duration::from_secs(180);

#[derive(Default)]
pub(super) struct WaitDiagnostics {
    jobs: HashMap<String, Watch>,
    pub reminder: Option<String>,
    pub paused: Option<String>,
}

#[derive(Clone, Copy, Default)]
struct Counters {
    pid: u32,
    born: u64,
    cpu_ms: u64,
    bytes: Option<u64>,
}

#[derive(Default)]
struct Sample {
    processes: Vec<Counters>,
    log: Option<(u64, String)>,
}

fn sample(job: &BackgroundCommandSnapshot, offset: u64) -> Sample {
    // Bound both work and memory even when the command floods stdout.
    let log = (|| -> std::io::Result<_> {
        let mut f = std::fs::File::open(&job.log_path)?;
        let len = f.metadata()?.len();
        let start = if offset > len { 0 } else { offset }.max(len.saturating_sub(8192));
        f.seek(SeekFrom::Start(start))?;
        let mut bytes = Vec::new();
        f.take(8192).read_to_end(&mut bytes)?;
        Ok((
            start + bytes.len() as u64,
            String::from_utf8_lossy(&bytes).into_owned(),
        ))
    })()
    .ok();
    Sample {
        #[cfg(windows)]
        processes: job.pid.map(windows::tree).unwrap_or_default(),
        #[cfg(not(windows))]
        processes: Vec::new(),
        log,
    }
}

struct Watch {
    since: Instant,
    last: Instant,
    reviewed: Option<Instant>,
    last_work: Option<Instant>,
    processes: Vec<Counters>,
    offset: u64,
    lines: VecDeque<u64>,
    repeats: bool,
    input: bool,
}

impl Watch {
    fn new(now: Instant) -> Self {
        Self {
            since: now,
            last: now,
            reviewed: None,
            last_work: None,
            processes: vec![],
            offset: 0,
            lines: VecDeque::new(),
            repeats: false,
            input: false,
        }
    }

    // Keep fingerprints only. No log contents are sent in the reminder or
    // persisted with the pause. Repeated lines cannot buy unlimited time.
    fn log_changed(&mut self, offset: u64, text: &str) -> bool {
        self.offset = offset;
        let mut changed = false;
        for line in text
            .split(['\r', '\n'])
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let mut hash = DefaultHasher::new();
            line.hash(&mut hash);
            let fingerprint = hash.finish();
            if self.lines.contains(&fingerprint) {
                self.repeats = true;
                continue;
            }
            if self.lines.len() == 64 {
                self.lines.pop_front();
            }
            self.lines.push_back(fingerprint);
            self.repeats = false;
            let last = line.to_ascii_lowercase();
            self.input = [
                "[y/n]",
                "(y/n)",
                "press enter",
                "password:",
                "按回车",
                "请输入密码",
            ]
            .iter()
            .any(|s| last.contains(s));
            changed = true;
        }
        changed
    }

    fn observe(&mut self, now: Instant, sample: Sample) -> Option<Review> {
        let mut cpu = 0u64;
        let mut bytes = 0u64;
        let mut new_child = false;
        let mut comparable = false;
        for (index, current) in sample.processes.iter().enumerate() {
            let Some(prev) = self
                .processes
                .iter()
                .find(|p| (p.pid, p.born) == (current.pid, current.born))
            else {
                new_child |= index != 0 && !self.processes.is_empty();
                continue;
            };
            comparable = true;
            cpu = cpu.saturating_add(current.cpu_ms.saturating_sub(prev.cpu_ms));
            if let (Some(before), Some(after)) = (prev.bytes, current.bytes) {
                bytes = bytes.saturating_add(after.saturating_sub(before));
            }
        }
        self.last = now;
        self.processes = sample.processes;
        let fresh = sample
            .log
            .is_some_and(|(offset, text)| self.log_changed(offset, &text));
        if fresh {
            self.since = now;
            self.reviewed = None;
        }
        // Treat combined signals across the review window as activity. A
        // linker can be idle for one sample between busy phases.
        if new_child || (cpu >= 100 && bytes >= 4096) {
            self.last_work = Some(now);
        }
        let quiet = now.saturating_duration_since(self.since);
        if quiet < REVIEW {
            return None;
        }
        let consistent_work = self
            .last_work
            .is_some_and(|at| now.saturating_duration_since(at) < REVIEW);
        let active = cpu >= 100 || bytes >= 4096 || consistent_work;
        let reason = if self.input {
            "input"
        } else if self.repeats {
            "repeated"
        } else if active {
            "active"
        } else if !comparable {
            "unknown"
        } else {
            "quiet"
        };
        // Busy linking/child churn warrants review, not an interruption.
        // CPU alone (a spin) or the same endlessly printed line is weaker.
        let working = consistent_work && !self.repeats && !self.input;
        let grace = if active && !self.repeats && !self.input {
            ACTIVE_REVIEW
        } else {
            REVIEW
        };
        let pause = if let Some(reviewed) = self.reviewed {
            if now.saturating_duration_since(reviewed) < grace {
                return None;
            }
            !working
        } else {
            false
        };
        if !pause {
            self.reviewed = Some(now);
        }
        Some(Review {
            quiet_secs: quiet.as_secs(),
            reason,
            cpu,
            bytes,
            children: self.processes.len().saturating_sub(1),
            pause,
        })
    }
}

struct Review {
    quiet_secs: u64,
    reason: &'static str,
    cpu: u64,
    bytes: u64,
    children: usize,
    pause: bool,
}

impl WaitDiagnostics {
    pub async fn inspect(&mut self, jobs: Vec<BackgroundCommandSnapshot>) {
        self.reminder = None;
        self.paused = None;
        let now = Instant::now();
        let mut requests = HashMap::new();
        for job in jobs {
            let offset = self.jobs.get(&job.job_id).map_or(0, |w| w.offset);
            requests.insert(job.job_id.clone(), (job, offset));
        }
        self.jobs.retain(|id, watch| {
            requests.contains_key(id) || now.duration_since(watch.last) <= ACTIVE_REVIEW * 2
        });
        if requests.is_empty() {
            return;
        }
        let count = requests.len();
        let Ok(samples) = tokio::task::spawn_blocking(move || {
            requests
                .into_values()
                .map(|(job, offset)| {
                    let signals = sample(&job, offset);
                    (job, signals)
                })
                .collect::<Vec<_>>()
        })
        .await
        else {
            return;
        };

        let mut blocked = Vec::new();
        let mut messages = Vec::new();
        for (job, signals) in samples {
            let watch = self
                .jobs
                .entry(job.job_id.clone())
                .or_insert_with(|| Watch::new(now));
            let Some(review) = watch.observe(now, signals) else {
                continue;
            };
            if review.pause {
                blocked.push(serde_json::json!({
                    "jobId": job.job_id,
                    "quietSecs": review.quiet_secs,
                    "elapsedSecs": job.started_at.elapsed().unwrap_or_default().as_secs(),
                    "reason": review.reason
                }));
            } else {
                messages.push(format!(
                    "Job {} is still live. No distinct output for {}s. Signal: {}. Since the last sample: {} ms CPU, {} I/O bytes where available, {} visible children.",
                    job.job_id, review.quiet_secs, review.reason, review.cpu, review.bytes, review.children
                ));
            }
        }
        if blocked.len() == count {
            blocked.sort_by(|a, b| a["jobId"].as_str().cmp(&b["jobId"].as_str()));
            self.paused = Some(serde_json::Value::Array(blocked).to_string());
        } else if !messages.is_empty() {
            self.reminder = Some(format!(
                "<system-reminder>{} Diagnose before polling again. Check the same job's latest output and relevant evidence within scope (build artifacts, child activity, lock or input prompts, network errors, or a service's readiness). A service may be ready without exiting. Background stdin is closed. Missing metrics and silence do not prove a hang. If work is progressing, keep waiting. If blocked, explain the precise blocker. Never kill or restart solely on these signals.</system-reminder>",
                messages.join(" ")
            ));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn poll(watch: &mut Watch, at: Instant, cpu: u64, io: u64, text: &str) -> Option<Review> {
        watch.observe(
            at,
            Sample {
                processes: vec![
                    Counters {
                        pid: 1,
                        born: 1,
                        ..Default::default()
                    },
                    Counters {
                        pid: 2,
                        born: 2,
                        cpu_ms: cpu,
                        bytes: Some(io),
                        ..Default::default()
                    },
                ],
                log: Some((watch.offset + text.len() as u64, text.into())),
            },
        )
    }

    #[test]
    fn silence_triggers_diagnosis_before_a_pause_and_new_output_restores_progress() {
        let start = Instant::now();
        let mut w = Watch::new(start);
        assert!(poll(&mut w, start, 0, 0, "Building").is_none());
        assert!(poll(&mut w, start + REVIEW / 2, 0, 0, "").is_none());
        let review = poll(&mut w, start + REVIEW, 0, 0, "").unwrap();
        assert!(!review.pause);
        assert_eq!(review.reason, "quiet");
        assert!(poll(&mut w, start + REVIEW * 2, 0, 0, "").unwrap().pause);
        assert!(poll(&mut w, start + REVIEW * 3, 0, 0, "Linking").is_none());
        assert!(!poll(&mut w, start + REVIEW * 4, 0, 0, "").unwrap().pause);
    }

    #[test]
    fn silent_working_child_gets_reviews_without_a_fixed_deadline() {
        let start = Instant::now();
        let mut w = Watch::new(start);
        poll(&mut w, start, 0, 0, "");
        for n in 1..=20 {
            let review = poll(
                &mut w,
                start + ACTIVE_REVIEW * n,
                n as u64 * 800,
                n as u64 * 50000,
                "",
            )
            .unwrap();
            assert!(!review.pause);
            assert_eq!(review.reason, "active");
            assert_eq!(review.children, 1);
        }
    }

    #[test]
    fn one_idle_sample_after_a_busy_link_does_not_cause_a_pause() {
        let start = Instant::now();
        let mut w = Watch::new(start);
        poll(&mut w, start, 0, 0, "");
        assert!(!poll(&mut w, start + REVIEW, 0, 0, "").unwrap().pause);
        poll(
            &mut w,
            start + REVIEW * 2 + Duration::from_secs(70),
            5000,
            8000,
            "",
        );
        let idle = poll(&mut w, start + REVIEW * 3, 5000, 8000, "").unwrap();
        assert_eq!(idle.reason, "active");
        assert!(!idle.pause);
    }

    #[test]
    fn cpu_only_is_ambiguous_and_gets_extra_time_to_finish() {
        let start = Instant::now();
        let mut w = Watch::new(start);
        poll(&mut w, start, 0, 0, "");
        assert!(!poll(&mut w, start + REVIEW, 1000, 0, "").unwrap().pause);
        assert!(poll(&mut w, start + REVIEW * 2, 2000, 0, "").is_none());
        assert!(poll(&mut w, start + REVIEW * 3, 3000, 0, "").unwrap().pause);
    }

    #[test]
    fn repeated_output_and_input_prompts_do_not_masquerade_as_new_work() {
        for (line, reason) in [("retrying...\r", "repeated"), ("Continue? [Y/n]", "input")] {
            let start = Instant::now();
            let mut w = Watch::new(start);
            poll(&mut w, start, 0, 0, line);
            let review = poll(&mut w, start + REVIEW, 10000, 50000, line).unwrap();
            assert_eq!(review.reason, reason);
            assert!(!review.pause);
            assert!(
                poll(&mut w, start + REVIEW * 2, 20000, 90000, line)
                    .unwrap()
                    .pause
            );
        }
    }

    #[test]
    fn unavailable_process_counters_are_not_evidence_of_a_deadlock() {
        let start = Instant::now();
        let mut w = Watch::new(start);
        let review = w.observe(start + REVIEW, Sample::default()).unwrap();
        assert_eq!(review.reason, "unknown");
        assert!(!review.pause);
    }
}
