//! Diagnostic regression suite for `SimulationEngine` thread liveness and `ThreadSupervisor`
//! registration under both default (`default = []`) and `--features desktop` builds.
//!
//! Unlike `tests/thread_lifecycle_tests.rs`, which asserts only `supervisor.live().len() == 5`,
//! every failure here names the missing thread, classifies why it is absent
//! (`DELAYED_REGISTRATION`, `SPAWNED_AND_EXITED_EARLY`, `NEVER_SPAWNED`, or
//! `UNREGISTERED_WHILE_RUNNING`), prints `running` and active feature flags, and calls
//! `engine.stop()` before panicking so background threads are always reclaimed.
//!
//! No clocks (`Instant::now` / `SystemTime::now`) and no `#[global_allocator]` are used: the dwell
//! window and reappearance probe are counted poll loops (`thread::sleep(5 ms)`), and both tests
//! run unconditionally under both `default` and `desktop` profiles.

use anima_engine_lib::commands::{EvolutionSettings, MapElitesGridState};
use anima_engine_lib::core::simulation_lifecycle::SimulationEngine;
use anima_engine_lib::core::thread_supervisor as sup;
use std::collections::HashMap;
use std::fmt::Write as _;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

const EXPECTED: [&str; 5] = [sup::EMIT, sup::EVO, sup::LEARN, sup::NET, sup::SIM];
const POLL_SLEEP: Duration = Duration::from_millis(5);
const DWELL_POLLS: usize = 50;
const REAPPEAR_POLLS: usize = 20;
const DWELL_CYCLES: usize = 3;
const PARALLEL_WORKERS: usize = 4;
const PARALLEL_CYCLES: usize = 8;

struct Rig {
    engine: SimulationEngine,
    settings: Arc<Mutex<EvolutionSettings>>,
    evo_running: Arc<AtomicBool>,
    grid: Arc<Mutex<MapElitesGridState>>,
}

fn rig() -> Rig {
    Rig {
        engine: SimulationEngine::new(),
        settings: Arc::new(Mutex::new(EvolutionSettings {
            mutation_rate: 0.15,
            selection_bias: 1.5,
            grid_resolution: 50,
        })),
        evo_running: Arc::new(AtomicBool::new(false)),
        grid: Arc::new(Mutex::new(MapElitesGridState {
            grid: HashMap::new(),
            grid_resolution: 50,
        })),
    }
}

impl Rig {
    fn start(&self) {
        self.engine.start::<tauri::test::MockRuntime>(
            None,
            Arc::clone(&self.settings),
            Arc::clone(&self.evo_running),
            Arc::clone(&self.grid),
        );
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum MissingThreadClass {
    DelayedRegistration,
    SpawnedAndExitedEarly,
    NeverSpawned,
    UnregisteredWhileRunning,
}

impl MissingThreadClass {
    const fn as_str(self) -> &'static str {
        match self {
            Self::DelayedRegistration => "DELAYED_REGISTRATION",
            Self::SpawnedAndExitedEarly => "SPAWNED_AND_EXITED_EARLY",
            Self::NeverSpawned => "NEVER_SPAWNED",
            Self::UnregisteredWhileRunning => "UNREGISTERED_WHILE_RUNNING",
        }
    }
}

fn inspect_thread_handle(engine: &SimulationEngine, name: &'static str) -> (bool, Option<bool>) {
    let guard = engine.threads.lock().unwrap_or_else(|e| e.into_inner());
    match guard.as_ref() {
        Some(handles) => match handles.iter().find(|(n, _)| *n == name) {
            Some((_, handle)) => (true, Some(handle.is_finished())),
            None => (false, None),
        },
        None => (false, None),
    }
}

fn finished_thread_names(engine: &SimulationEngine) -> Vec<&'static str> {
    let guard = engine.threads.lock().unwrap_or_else(|e| e.into_inner());
    match guard.as_ref() {
        Some(handles) => handles
            .iter()
            .filter(|(_, handle)| handle.is_finished())
            .map(|(name, _)| *name)
            .collect(),
        None => Vec::new(),
    }
}

fn classify_missing_threads(
    rig: &Rig,
    context: &str,
    live_initial: &[&'static str],
    candidates: &[&'static str],
) -> String {
    let mut reappeared_at: HashMap<&'static str, usize> = HashMap::new();
    for probe in 1..=REAPPEAR_POLLS {
        let live_now = rig.engine.supervisor.live();
        for &name in candidates {
            if live_now.contains(&name) {
                reappeared_at.entry(name).or_insert(probe);
            }
        }
        if reappeared_at.len() == candidates.len() {
            break;
        }
        thread::sleep(POLL_SLEEP);
    }

    let running_now = rig.engine.running.load(Ordering::SeqCst);
    let live_after = rig.engine.supervisor.live();
    let mut report = String::new();
    let _ = writeln!(
        report,
        "{context} | features(networking={}, ml_wgpu={}) | running={running_now} | live_initial={live_initial:?} | live_after_probe={live_after:?}",
        cfg!(feature = "networking"),
        cfg!(feature = "ml-wgpu"),
    );

    for &name in candidates {
        let (in_threads, is_finished) = inspect_thread_handle(&rig.engine, name);
        let class = if reappeared_at.contains_key(name) {
            MissingThreadClass::DelayedRegistration
        } else if !in_threads {
            MissingThreadClass::NeverSpawned
        } else if is_finished == Some(true) {
            MissingThreadClass::SpawnedAndExitedEarly
        } else {
            MissingThreadClass::UnregisteredWhileRunning
        };
        let _ = writeln!(
            report,
            "  missing_thread={name} class={} in_threads={in_threads} is_finished={is_finished:?} reappeared_poll={:?}",
            class.as_str(),
            reappeared_at.get(name),
        );
    }
    report
}

/// Every supervised thread registered by `start` must stay registered and non-finished across a
/// counted 50-poll dwell window (5 ms per poll) while `stop` has not been called.
#[test]
fn diag_all_registered_threads_stay_live_until_stop() {
    let r = rig();
    for cycle in 1..=DWELL_CYCLES {
        r.start();
        let live_t0 = r.engine.supervisor.live();
        if live_t0 != EXPECTED.to_vec() {
            let missing: Vec<&'static str> = EXPECTED
                .iter()
                .copied()
                .filter(|name| !live_t0.contains(name))
                .collect();
            let report = classify_missing_threads(
                &r,
                &format!("cycle {cycle} of {DWELL_CYCLES} at t0 (poll 0 of {DWELL_POLLS})"),
                &live_t0,
                &missing,
            );
            r.engine.stop();
            panic!("thread liveness diagnostic failed:\n{report}");
        }

        for poll in 1..=DWELL_POLLS {
            thread::sleep(POLL_SLEEP);
            let live_now = r.engine.supervisor.live();
            let finished_now = finished_thread_names(&r.engine);
            if live_now != EXPECTED.to_vec() || !finished_now.is_empty() {
                let mut candidates: Vec<&'static str> = EXPECTED
                    .iter()
                    .copied()
                    .filter(|name| !live_now.contains(name) || finished_now.contains(name))
                    .collect();
                candidates.sort_unstable();
                candidates.dedup();
                let report = classify_missing_threads(
                    &r,
                    &format!("cycle {cycle} of {DWELL_CYCLES} at poll {poll} of {DWELL_POLLS}"),
                    &live_now,
                    &candidates,
                );
                r.engine.stop();
                panic!("thread exited early during dwell:\n{report}");
            }
        }

        r.engine.stop();
        let leftover = r.engine.supervisor.live();
        assert!(
            leftover.is_empty(),
            "cycle {cycle} of {DWELL_CYCLES}: stop left threads alive: {leftover:?}"
        );
        assert!(
            !r.engine.running.load(Ordering::SeqCst),
            "cycle {cycle} of {DWELL_CYCLES}: running stayed true after stop"
        );
    }
}

/// Parallel `start` / immediate `live()` / `stop` contention across 4 concurrent engines (matching
/// `thread_lifecycle_tests.rs` concurrency), classifying any missing thread at `t0` and cleaning up
/// before reporting failure.
#[test]
fn diag_parallel_engines_start_stop_classify_missing_threads() {
    let mut workers = Vec::with_capacity(PARALLEL_WORKERS);
    for worker_id in 0..PARALLEL_WORKERS {
        workers.push(thread::spawn(move || -> Option<String> {
            let r = rig();
            for cycle in 1..=PARALLEL_CYCLES {
                r.start();
                let live_t0 = r.engine.supervisor.live();
                if live_t0 != EXPECTED.to_vec() {
                    let missing: Vec<&'static str> = EXPECTED
                        .iter()
                        .copied()
                        .filter(|name| !live_t0.contains(name))
                        .collect();
                    let report = classify_missing_threads(
                        &r,
                        &format!(
                            "worker {worker_id} cycle {cycle} of {PARALLEL_CYCLES} at t0 (poll 0 of {DWELL_POLLS})"
                        ),
                        &live_t0,
                        &missing,
                    );
                    r.engine.stop();
                    return Some(report);
                }

                r.engine.stop();
                let leftover = r.engine.supervisor.live();
                if !leftover.is_empty() {
                    return Some(format!(
                        "worker {worker_id} cycle {cycle} of {PARALLEL_CYCLES}: stop left threads alive: {leftover:?}"
                    ));
                }
            }
            None
        }));
    }

    let mut failures = Vec::new();
    for (worker_id, worker) in workers.into_iter().enumerate() {
        match worker.join() {
            Ok(Some(msg)) => failures.push(msg),
            Ok(None) => {}
            Err(_) => failures.push(format!("worker {worker_id} panicked unexpectedly")),
        }
    }

    assert!(
        failures.is_empty(),
        "parallel engine thread-lifecycle diagnostic failed ({} worker(s)):\n{}",
        failures.len(),
        failures.join("\n---\n")
    );
}
