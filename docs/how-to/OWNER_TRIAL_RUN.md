---
title: External User Trial Run Guide (Desktop App, 3D Map, Experiment Worlds)
status: active
owner: maintainers
last_reviewed: 2026-12-21
review_cycle: per-release
---

# External User Trial Run Guide

> *Vietnamese version / Bản tiếng Việt: [OWNER_TRIAL_RUN.vi.md](OWNER_TRIAL_RUN.vi.md).*

Updated against trunk `feat/ecological-selection` (`283bd659`, through PR `#347`) for the project owner under decisions `QD-TRIAL`, `QD-REL09`, `QD-SCALE-TRIAL`, and `MP-5.1` (see [`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md) and [`0.9.0.md`](../release/0.9.0.md)). This is an early pre-`1.0` **prototype** preview: the goal is to observe real usage and gather honest feedback, not to claim a production release.

The sequence has three stages, each gating entry to the next:

1. **Solo verification run on the owner's Windows machine** (~30 minutes, §3), verifying launch, 3D rendering, telemetry (`F3`), memory, clean process exit, and save/reload before inviting an external tester. Real packaged desktop builds have already been benchmarked on the Dell Vostro 15 3530 (`Intel Iris Xe`, `1,000` creatures; see [`2026-11-26-wv2-6-iris-xe-runbook.md`](../ai/planning/2026-11-26-wv2-6-iris-xe-runbook.md)), so Stage 1 verifies the specific commit and installer you plan to demo.
2. **Guided demo for your friend on your machine**, with your friend operating the controls (§5).
3. **Installing on your friend's machine** (§6, and `MP-5.1` external-user sessions), only after Stages 1 and 2 finish with no critical bugs.

## 1. Prerequisites and Current Branch Status

All original `QD-TRIAL` prerequisites and the core `0.9` desktop hardening cards are already merged into `feat/ecological-selection` (`283bd659`). Verify any merged PR with `gh pr view <number> --json state -q .state`, which prints `MERGED`.

| Item | Merged PR / Milestone | Status / Role in the Trial |
|---|---|---|
| `B1` continuous creature bodies & 3-tier LOD | `#153` | Articulated `SkinnedMesh` near creatures with decorative eyes at the front |
| `W2-lite` experiment world viewer control | `#159` | Launches a bundled experiment manifest (`SEL2-P selected`) in viewer-only mode |
| `W3-lite` CC0 PBR terrain, flora, & shader fixes | `#162` (plus `#161`, `#172`) | PBR terrain splatting, instanced flora, horizon AO, and river/palette fixes |
| `LAND1` land vs. water navigation | `#166` (plus `#176`) | Constrains desktop creatures and spawns to walkable land |
| `REL09-CI` unsigned release build workflow | `#233` | `.github/workflows/release-build.yml` builds unsigned Windows `.exe`/`.msi` and macOS `.dmg`/`.app` artifacts (`14`-day retention) |
| `WV2-7` + `WV2-BIG-3` desktop World v2 simulation | `#279`, `#332` | Desktop simulation boots bundled `81.92 km` `BIG_4096_v2` `sim_256.anmw3` (`1,445,892` B, `sim_world_identity = 1d313005…`) and refuses mismatched legacy/`C01` saves loudly |
| `v0.9.0-internal` tile pack pre-release | Published `2026-11-27` | Single tile archive `world_v2_1d313005_tiles.tar.gz` (`190,071,986` B, SHA-256 `4fdad1df3acd6ad32075365e754fbb56e5c511ff01ebaa47ae14d9267c7d7d0f`, recorded in [`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md)) |
| `WV2-6-INSTR` in-app `F3` / `Perf` overlay | `#338` | Live `Median FPS`, `p5 FPS`, draw calls (`cur / peak`), and `Record 60s` JSON export inside release builds |
| `APP-EXIT`, `FE-MEM-1`, `FOUNDING-PREY` | `#344`, `#345`, `#346` | Stops engine on last-window close (headless-tested, not yet re-timed on Dell); reduces landing DOM/worker/shadow memory (Chrome-tested, Dell WebView2 re-measurement pending); restores `70%` prey / `30%` predator founding split |

Pause any active Windows build agent before running the desktop app. Never run the simulator concurrently with `cargo`/`rustc` builds, because simultaneous Rust compilation starves RAM and CPU on `16 GB` laptops.

## 2. Obtaining, Building, and Launching the App

### Option A — Download a CI Installer (Recommended; Zero Local Rust Build)

`.github/workflows/release-build.yml` (`Release Build`) produces unsigned bundles (`version: 0.1.0` until release bump per `QD-REL09 G1`) for **both** Windows (`anima-engine-windows-installers`: `Anima-Engine_0.1.0_x64-setup.exe` and `.msi`) and macOS (`anima-engine-macos-bundles`: `.dmg` and `.app`) with a `14`-day artifact retention window (see [`INSTALL.md`](INSTALL.md)).

- **Trunk v1 build `B0` (`88b595a3`) measured Windows sizes:** NSIS setup `~28.8 MB` (`28,771,406` B); installed `anima-engine.exe` `~76.3 MB` (`76,269,568` B).

Because `release-build.yml` runs only on `workflow_dispatch` (or on a pull request that edits the workflow file) and artifacts expire `14` days after the run, start a fresh run if no recent artifact is available: open the repository's **Actions** tab, pick **Release Build**, click **Run workflow** on `feat/ecological-selection`, wait for it to finish, and download `anima-engine-windows-installers` from that run.

Record the workflow run ID, commit SHA, and installer SHA-256 (`Get-FileHash <installer> -Algorithm SHA256`) before installing.

### Option B — Build Locally on Windows 1 (Dedicated Worktree Only)

Use a dedicated worktree, never an agent's active checkout. Run in PowerShell:

```powershell
cd D:\teamwork_projects\Anima-Engine
git fetch origin
git worktree add D:\teamwork_projects\anima-trial origin/feat/ecological-selection
cd D:\teamwork_projects\anima-trial
npm ci
npm run tauri:build
```

- Always use `npm run tauri:build`, **never** bare `tauri build`. Bare commands omit `--features desktop`, silently producing a feature-stripped binary (`default = []`) without failing.
- The initial cold build can take 20–40 minutes; Tauri may download packager tools (NSIS, WiX) on first run.
- Executable: `.\src-tauri\target\release\anima-engine.exe` (or `$env:LOCALAPPDATA\Anima-Engine\Anima-Engine.exe` after running the NSIS installer, or your chosen install folder).
- Installers: under `.\src-tauri\target\release\bundle\` (`nsis\` and `msi\`).
- Bundle budgets on trunk `283bd659` (`scripts/check_bundle_budget.mjs`): `WorldShowcase: 175 KiB`, `TOTAL_BUDGET_KIB: 2022 KiB`.
- As of `2026-12-21`, the `npm audit` gate (`npm run check:audit`) is red on `5` advisories in development-only packages; none ships in the installer.

### Host Pre-Flight and PowerShell Launch

Before launching on any laptop (especially `16 GB` or hybrid-GPU systems):

1. Plug into **AC mains power** and set Windows **Settings → System → Power & battery → Power mode** to **`Balanced`** or better (`Best Power Efficiency` throttled the Dell `i7-1355U` to `~1.7 GHz`).
2. On dual-GPU laptops (e.g., `Intel Iris Xe` + `NVIDIA MX550`), assign `anima-engine.exe` explicitly in **Settings → System → Display → Graphics** (**Power saving** for integrated GPU, **High performance** for discrete GPU), and confirm the active adapter in **Task Manager → GPU engine** (`F3` JSON does not record the GPU name).
3. Close browsers, IDEs, and screen recorders, and verify **`>= 5 GB` free RAM** plus **zero** `cargo`/`rustc` and **zero** leftover `anima-engine.exe` processes.

Launch from PowerShell to capture logs into `trial-log.txt`:

```powershell
# Clean trial run without touching or resuming any existing saves/autosave.json:
$env:ANIMA_FRESH_START = "1"

# Founding population: ~100 is the QD-SCALE-TRIAL shared-trial target (200 for denser demos;
# 1000 for the Iris Xe stress gate; unset defaults to 10; upper cap is 10,000).
# Since #346, genesis spawns 70% prey and 30% predators.
$env:ANIMA_FOUNDING_POPULATION = "100"

# Optional: set ANIMA_MORTALITY="1" if testing 20-minute ecological survival (unset = mortality OFF).
# Optional: set ANIMA_AUTOSTART="1" to begin ticking immediately on launch.
# Optional: set ANIMA_TICK_CAPTURE / ANIMA_TICK_CAPTURE_OUT when capturing backend tick timings.
# Optional: leave ANIMA_FRESH_START UNSET only when specifically testing autosave reload (§3).

.\src-tauri\target\release\anima-engine.exe 2>&1 | Tee-Object -FilePath trial-log.txt
```

## 3. Solo Trial Run (~30 Minutes)

Check off each line. If any item fails, take a screenshot and save `trial-log.txt` (and any `F3` JSON output) for the lead.

**Startup & World Boot**

- [ ] App opens with no error dialog or red error banner.
- [ ] The primary toggle button starts disabled as `"Đang dựng thế giới chung…"` and switches to enabled **`"Bắt đầu mô phỏng"`** once frontend initialization completes.
  - *Trunk `283bd659` world-split note:* Desktop simulation boots the bundled `81.92 km` `BIG_4096_v2` `sim_256.anmw3` (`1,445,892` B, `1d313005…`), while the 3D scene currently generates and caches the legacy `2048²` v1 `supercontinent` terrain.
- [ ] Click **`"Bắt đầu mô phỏng"`**: on the 2D Control Center, `Số Ticks` advances, `Backend FPS > 0`, `Số Agents hoạt động` matches `ANIMA_FOUNDING_POPULATION`, and `Con mồi / Săn mồi` shows ~`70%` prey / `30%` predators (`#346`).

**3D Map** (**`"🏞️ Landscape Showcase"`** button)

- [ ] 3D map renders cleanly (loading message on a cold cache says `'Generating a huge 2048² world… (first run only — cached afterwards)'`).
- [ ] The HUD simulation badge displays **`"Simulated: … lakes · … trees · … food"`**. If it reads **`"Synthetic fixture (not simulation output): …"`**, stop and report to the lead.
- [ ] Creatures stand on walkable land and do not walk across open ocean (`LAND1`).
- [ ] Zoom in close to a creature: continuous articulated body with decorative eyes at the front; crimson/red indicates predators, green indicates prey; clicking a creature opens the **`Selected Agent`** HUD (`agent_id`, `type`, `energy`, `hydration`, `segments`, `tick`).
- [ ] The HUD legend displays **`"Decoration, not simulated: fish, birds, wildlife, caves"`**, and clicking **`"Hide decoration"`** / **`"Show decoration"`** toggles those decorative layers cleanly.
- [ ] **Quality preset & `F3` telemetry:** Default `GPU` selection is **`Tự động`** (`AutoQualityMonitor`). Click an explicit preset — **`Thấp`** (`Low`) on integrated GPUs (e.g., `Intel Iris Xe`) or **`Cao`** (`High`) on discrete GPUs — then press **`F3`** (or click HUD **`Perf`**) to open **`Perf Telemetry (F3)`**. After a `30 s` warm-up, click **`Record 60s`** and save the auto-copied `PerfReportJson` (`median_fps`, `p5_fps`, `draw_calls.peak <= 60` on `Low`). *(Do not rely solely on the EMA-smoothed HUD `{fps} FPS` readout; note `per_system_ms` is `'unavailable'` and record your GPU model manually.)*
  - *Trunk `B0` reference (`Low`, `1,000` creatures, Dell `Intel Iris Xe`, [`2026-11-26-wv2-6-iris-xe-runbook.md`](../ai/planning/2026-11-26-wv2-6-iris-xe-runbook.md)):* `21.51 FPS` median / `7.81 FPS` `p5` / `20` peak draw calls with `1.8–2.1 s` stalls (below the `30 FPS` target at `1,000` creatures).
- [ ] Camera modes (**`🌀 Quay`**, **`🕊 Bay`**, **`🚶 Đi bộ`**, **`🗺 Trên cao`**, **`🎬 Cine`**), **`⟲ Reset`**, weather (`clear`/`rain`/`snow`/`fog`), and **3D sky-clock speeds** (`0.5×`–`4×`, `▶ Play`/`⏸ Pause`, `☀ Luôn ban ngày`) work. *(Note: `0.5×`–`4×` speeds up only the visual day/night sky cycle and ambient audio, **not** the Rust simulation tick rate.)*
- [ ] Click **`"⬅️ Trở về Simulation"`**: the 2D Control Center returns cleanly and displays live agent counts and tick state.

**Sustained Run (~20 Minutes)**

- [ ] Run for 20 minutes with the 3D scene open: no freeze, no crash, no black screen.
- [ ] Monitor **both** `anima-engine.exe` and all **`msedgewebview2.exe`** child processes in Task Manager (record working set at minute 1 and minute 20). *(Known baseline: on Dell `Intel Iris Xe` `16 GB` at `1,000` creatures, one `msedgewebview2.exe` process reached `4.35–4.65 GB`. Trunk includes `FE-MEM-1` `#345` [Chrome-verified]; Dell WebView2 re-measurement is still required.)*
- [ ] **Ecological survival check (only when `$env:ANIMA_MORTALITY = "1"` or inside an experiment manifest):** Confirm the population does not go extinct within 20 minutes. *(If `ANIMA_MORTALITY` is left unset, starvation/dehydration deaths are disabled by design.)*

**Experiment World (`W2-lite`)**

- [ ] On the 2D Control Center toolbar beside `"Bắt đầu mô phỏng"`, the **`Experiment world:`** selector (`SEL2-P selected (16 lakes, scale 0.63, 100 founders)`, seed `780001`, `0` predators) and **`"Open experiment world"`** button are visible.
- [ ] Click **`"Open experiment world"`**: the active manifest banner appears with the viewer-only notice (`Viewer only — background app threads run, so trajectories may differ from a headless experiment and do not reproduce an experiment`), simulation starts with `100` prey founders, and opening 3D Showcase overlays the manifest's `16` lakes, `8` trees, food, and live agents on the 3D map.

**Window Exit, Save, and Reload**

- [ ] Close the app window and verify in Task Manager that **`anima-engine.exe` terminates cleanly** (zero orphaned CPU-burning process; fixed on trunk by `#344` `b93cff07` and headless-tested, not yet re-timed on Dell — on builds pre-`b93cff07`, end it manually in Task Manager).
- [ ] **Autosave & named save check (launch with `ANIMA_FRESH_START` unset):** Run briefly, close the app so it writes `%APPDATA%\com.anima.engine\saves\autosave.json`, then reopen it — the app **auto-resumes silently** (no prompt dialog) without world-identity errors. *(Setting `ANIMA_FRESH_START="1"` intentionally skips writing `autosave.json` on exit.)* Also test **`Save State`** / **`Load State`** on the 2D Control Center using a plain save name (e.g., `trial_check`). *(Pre-World-v2 and legacy `C01` saves are intentionally refused loudly due to `BIG_4096_v2` world-identity checks.)*

If a critical bug occurs (crash, hang, disappearing creatures, black map, or runaway memory), **stop here**. Have the lead fix it before showing an external user.

## 4. What to Tell Your Friend (Honest Framing)

Do say:

- This is an early pre-`1.0` prototype of an artificial-life simulator where creatures evolve over generations.
- Each creature's body shape is constructed from segments, joints, and dimensions in its own "genotype". Colors indicate role (crimson/red = predator, green = prey, modulated by energy), not habitat region.
- Lakes, trees, and food items listed in the `Simulated:` badge belong to the simulation. Fish, birds, background wildlife, and caves are decorative only, and the app labels them with the HUD legend `"Decoration, not simulated: fish, birds, wildlife, caves"`.
- Eyes and breathing motion are decorative. Creature bodies are not drawn at `1:1` physical scale relative to world distances — on trunk v1 they draw at `0.32×` of coordinate spacing (`1.92` render units/sim u against `simScale = 6`) so creatures fit decorative trees and lakes without giant-clipping.
- Formal scientific experiments run headlessly via the `anima-lab` CLI outside the UI. Three preregistered experiments have merged `RESULT.md` reports on trunk (`E2` `#59`: H1 null under energy floor, evolved brains remain opt-in; `E3b` `#252`: `192` confirmation runs, H1/H3 `insufficient_evidence`, H2 `equivalent_to_zero`; `SEL2-P2` `8e047948`: `144` confirmation runs across `48` seeds, H1/H2/H3 `equivalent_to_zero` within `±ln(1.10)`), `SEL2-P` (`#170`) stopped at smoke per protocol, `E3` (`#181`, `36` runs) finished `insufficient_evidence`, and `REPLAY-1` (island rules) and `LAW1` (`#253`) are queued next.

Do not say:

- "Autonomous living AI", "new species", or "realistic evolution". The project has neither measured nor claimed those yet.
- That everything visible on the map is simulated: decorative props are not.
- That clicking `"Open experiment world"` in the desktop UI reproduces a headless scientific experiment bit-for-bit: the UI banner explicitly states it is viewer-only.

## 5. Guided Session (~20 Minutes, Friend at the Controls)

1. **Overview** (`🗺 Trên cao` camera): explore the world's snowy peaks, forests, rivers, lakes, and sea.
2. **Inspect a creature closely**: zoom in and click a creature to open the `Selected Agent` HUD; explain that morphology comes from its genotype and each individual differs.
3. **Feeding, drinking, hunting**: observe creatures moving toward food, water, or prey. *(Use the `0.5×`–`4×` speed bar only to demonstrate the visual day/night lighting cycle, not simulation speed.)*
4. **Population & evolution panels**: switch back via **`"⬅️ Trở về Simulation"`** to show live prey/predator counts (`Hệ Sinh Thái`), `MAP-Elites` (and optional `Start Evolution`), and the `Genotype Lineage Graph`.
5. **Experiment world**: open `SEL2-P selected` from **`Experiment world:`** to preview how a registered manifest's initial conditions (`16` lakes, `100` prey founders) look live, while explaining that **deterministic same-OS-family bit-exact replay** runs headlessly via `anima-lab` rather than inside the interactive viewer.
6. **Gather feedback** (§7).

## 6. Installing on Your Friend's Machine — Possible, with Caveats

Installation is possible on **Windows** (`x64`) and unsigned **macOS** (`arm64`, built by `.github/workflows/release-build.yml` under `QD-M4`), with these caveats:

- **Unsigned installers** (signing decision `QD-M8` remains deferred until before `v1.0.0`). On Windows, Microsoft Defender SmartScreen shows `"Windows protected your PC"` → click **`"More info"`** → **`"Run anyway"`**. On macOS, Gatekeeper blocks unidentified apps → **Control-click `Anima-Engine.app` → Open → Open** (or **System Settings → Privacy & Security → Open Anyway**; see [`INSTALL.md`](INSTALL.md)). Third-party antivirus scanners may quarantine unsigned binaries.
- **Measured hardware floor & integrated GPUs:** On the Dell Vostro 15 3530 (`i7-1355U`, `16 GB` RAM, `Intel Iris Xe`, `Low`, `1,000` creatures), the trunk v1 build (`B0`, `88b595a3`) measured **`21.51 FPS`** median (`p5` `7.81 FPS`, `20` peak draw calls, `1.8–2.1 s` stalls — below the `30 FPS` target at `1,000` creatures), with one `msedgewebview2.exe` reaching `4.35–4.65 GB` ([`2026-11-26-wv2-6-iris-xe-runbook.md`](../ai/planning/2026-11-26-wv2-6-iris-xe-runbook.md)). Advise integrated-GPU users to select **`"Thấp"`** (`Low`), keep `>= 5 GB` free RAM (close Chrome/IDEs), plug into AC power with Windows power mode **`Balanced`** or better, assign the intended GPU in **Settings → System → Display → Graphics** on hybrid-GPU laptops, and use `ANIMA_FOUNDING_POPULATION=100` (`QD-SCALE-TRIAL`).
- **Windows 10 prerequisite:** Requires **Microsoft Edge WebView2 Runtime** (preinstalled on Windows 11; see [`INSTALL.md`](INSTALL.md)).
- **No auto-updater or automatic crash reporting:** Errors and `F3` perf reports must be sent back manually.

Once **Stages 1 and 2 pass**, distribute the verified **GitHub Actions `Release Build`** workflow artifact (or `v0.9.0-rc.1` / `v0.9.0` release installer per [`INSTALL.md`](INSTALL.md) and [`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md) — never publish pre-merge internal `QD-TRIAL-V3` local tile builds externally), along with its commit SHA, installer SHA-256, and four short instructions:

1. Plug in AC power (`Balanced` mode on Windows), close heavy apps (`>= 5 GB` free RAM), and run the installer (`~28.8 MB` NSIS measured on trunk v1 build `B0`, `88b595a3`). Bypass SmartScreen (`More info` → `Run anyway`) or macOS Gatekeeper (`Control-click` → `Open`).
2. Open **Anima-Engine**, wait for **`"Bắt đầu mô phỏng"`** to enable, click it, then click **`"🏞️ Landscape Showcase"`**.
3. On integrated GPUs (or if sluggish), click graphics preset **`"Thấp"`** (`Low`) instead of leaving it on **`"Tự động"`**.
4. If an error or slowdown occurs, press **`F3`** → **`Record 60s`** (if responsive), take a screenshot, check Task Manager after closing, and send everything back.

Double-clicking the installed app defaults to `10` founders unless `ANIMA_FOUNDING_POPULATION` is set. To spawn `100`–`200` founders, guide them to launch from PowerShell as in §2 until an in-app founder-count control ships.

## 7. Feedback and `MP-5.1` Session Evidence to Collect

For informal trials and formal `MP-5.1` external-user sessions ([`RELEASE_CHECKLIST.md` §5.1](RELEASE_CHECKLIST.md#51-mp-51-external-user-session-protocol)), observe without prematurely rescuing and record:

- **Where they stopped or hesitated** (installer, SmartScreen/Gatekeeper, WebView2, waiting for `"Bắt đầu mô phỏng"`, camera/speed confusion, performance drop, crash).
- **Verbatim questions** they asked (terms, controls, genotype/decoration labels, install steps).
- **Host & runtime record:** OS version, CPU, GPU (and Task Manager GPU engine on dual-GPU laptops), Windows power mode, free RAM before launch, installer commit SHA, `ANIMA_FOUNDING_POPULATION`, selected `GPU` preset, and `F3` `PerfReportJson` (median/`p5` FPS, peak draw calls) plus Task Manager memory (`anima-engine.exe` + `msedgewebview2.exe`).
- **Product questions:**
  - What felt most interesting? What was most confusing?
  - Would you want to configure world conditions (food scarcity, predator density, small islands) and watch what happens?
  - How did the map and creatures look: attractive, rough, or hard to read?
  - Did the app run smoothly on your machine?

## 8. After the Trial

- Confirm zero lingering `anima-engine.exe` processes remain in Task Manager.
- Notify the lead to resume any paused Windows build agent.
- Send the lead `trial-log.txt`, screenshots, `F3` JSON reports, and your friend's feedback. For formal `MP-5.1` / `MP-5.3` runs, commit anonymized session notes (zero user PII or secrets) under `docs/ai/deployment/`.
- Optionally remove the temporary trial worktree: `git worktree remove D:\teamwork_projects\anima-trial`.
