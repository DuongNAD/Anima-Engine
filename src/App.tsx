import { useEffect, useState, useRef, lazy, memo, Suspense } from "react";
import { invoke } from "@tauri-apps/api/core";
import PixiViewport from "./PixiViewport";
import { EcosystemPanel } from "./components/EcosystemPanel";
import { ExperimentWorldControl } from "./components/ExperimentWorldControl";
import { LegacyImportPanel } from "./components/LegacyImportPanel";
import { loadOrGenerateWorld } from "./components/Landscape/utils/worldCache";
import { SHARED_WORLD_SEED, SHARED_WORLD_OPTS } from "./utils/sharedWorld";
import { useTauriEvent } from "./hooks/useTauriEvent";
import { buildAgentHierarchy, indexRootSegments } from "./utils/agentHierarchy";
import type { SegmentState, RenderSegment, AgentHierarchy } from "./utils/agentHierarchy";

// The view-model types are re-exported so existing importers keep working; the implementation and
// the types now live in one place instead of being copied per consumer.
//
// `buildAgentHierarchy` itself is NOT re-exported. It is a plain function, and a module that
// exports both a component and a function is one Fast Refresh cannot hot-swap — an edit anywhere in
// this file would full-reload the app. Nothing imported it from here in any case: the two consumers
// (`src/__tests__/agentHierarchy.test.ts` and `tests/mocks/mock_ipc_payloads.ts`) both already go to
// `src/utils/agentHierarchy` directly. Types are exempt, because they are erased before the bundle.
export type { SegmentState, RenderSegment, AgentHierarchy };

const RabbitVisualizer = lazy(() => import("../playground/RabbitVisualizer"));
// The 2048² shared world — the one `init_world` downsamples and the agents actually live in, and
// the one the eight canonical views are captured from. This button used to open
// `LandscapeShowcase`, a separate 160-cell scene with its own terrain generator and no relationship
// to the simulation's world: the app therefore showed two different worlds and called both "the
// map". `WorldShowcase` also carries `LiveAgents`, so the population is drawn where it lives.
//
// Both are wrapped in `memo` (FE-MEM-3). They take no props, but without `memo` every `App` render
// re-renders them, and `App` renders ~60-70 times a second while a simulation runs (`raycast-update`
// and `simulation-tick` at 30 Hz, `pheromone-update` at 10 Hz). For `WorldShowcase` that means
// re-reconciling the whole R3F scene JSX for state the 3D view never reads.
const LandscapeShowcase = memo(lazy(() => import("./components/Landscape/WorldShowcase")));
const Map2Showcase = memo(lazy(() => import("./components/Map2/Map2Showcase")));
const ResearchDashboard = lazy(() => import("./components/ResearchDashboard").then((m) => ({ default: m.ResearchDashboard })));

// Matches the "Bảng đo lường từ xa (5 Agents đầu tiên)" panel heading so 1,000+ simulated agents
// do not materialize ~67,500 landing-page DOM nodes before 3D mode even opens.
const MAX_TELEMETRY_AGENTS = 5;


// ---------------------------------------------------------------------------------------
// IPC payload types: imported from the generated bindings, not re-declared here.
//
// Nine of these were hand-written copies of Rust structs. They were *correct* copies, which is
// what made the arrangement dangerous: nothing compared them to their source, so the day a Rust
// field was renamed the frontend would keep compiling against a shape the backend had stopped
// sending, and the failure would arrive as an `undefined` at runtime instead of a type error at
// build time.
//
// `src/types/generated/` is written by ts-rs from the structs themselves, and CI runs
// `cargo test --lib export_bindings` followed by `git diff --exit-code` over that directory — so
// drift there fails the build. A hand-written mirror sits outside that gate by construction.
//
// Re-exported as well as imported because the rest of the app and the frontend suite import these
// names from `App`; the alternative is a rename sweep across call sites that buys nothing.
// ---------------------------------------------------------------------------------------

import type { RaycastTelemetry } from './types/generated/RaycastTelemetry';
import type { HitEntityType } from './types/generated/HitEntityType';
import type { PheromoneGridState } from './types/generated/PheromoneGridState';
import type { CombatEvent } from './types/generated/CombatEvent';
import type { SimulationStatus } from './types/generated/SimulationStatus';
import type { EvolutionSettings } from './types/generated/EvolutionSettings';
import type { EliteIndividualState } from './types/generated/EliteIndividualState';
import type { MapElitesGridState } from './types/generated/MapElitesGridState';
import type { ChronicleEvent } from './types/generated/ChronicleEvent';
import type { EcosystemState } from './types/generated/EcosystemState';
import type { EnvironmentalState } from './types/generated/EnvironmentalState';
import type { SimulationTickPayload } from './types/generated/SimulationTickPayload';
import type { EnvironmentalElement } from './types/generated/EnvironmentalElement';

export type {
  RaycastTelemetry,
  HitEntityType,
  PheromoneGridState,
  CombatEvent,
  SimulationStatus,
  EvolutionSettings,
  EliteIndividualState,
  MapElitesGridState,
  ChronicleEvent,
  EcosystemState,
  EnvironmentalState,
  EnvironmentalElement,
};

// The three below have no ts-rs source, so they stay hand-written — and that is a gap, not a
// decision. `get_lineage_graph` and the `migration-event` payload cross the same bridge as
// everything above with none of the same protection. Deriving `TS` on the Rust side is the fix;
// `tests/frontend/ipcBindingAuthority.test.ts` names them, so the gap is counted rather than
// forgotten, and shrinking that list is the only way to change the number it asserts.

// The last four hand-written mirrors, now generated.
//
// These were the ones F9 planned to leave alone because their Rust sources had no `ts_rs` derive —
// which is the defect, not a reason. They have derives now, including real enums for
// `MigrationPayload`'s `direction` and `status`: the Rust fields were `String` with the union written
// in a comment, while these copies declared the union for real. Two mirrors of one struct, each
// wrong in a different direction, neither compared to anything.
//
// Re-exported under the names the rest of the app already imports from `App`, so this is a change of
// source rather than a rename sweep. `ipcBindingAuthority.test.ts` allows an alias and rejects a
// re-declaration: an alias has no field list to drift.
import type { LineageNodePayload as LineageNode } from './types/generated/LineageNodePayload';
import type { LineageLinkPayload as LineageLink } from './types/generated/LineageLinkPayload';
import type { LineageGraphPayload as LineageGraphState } from './types/generated/LineageGraphPayload';
import type { MigrationPayload } from './types/generated/MigrationPayload';

export type { LineageNode, LineageLink, LineageGraphState, MigrationPayload };

export function App() {
  const [status, setStatus] = useState<SimulationStatus>({
    running: false,
    tick_count: 0,
    avg_tick_time_ms: 0,
    fps: 0,
  });
  const [hierarchies, setHierarchies] = useState<AgentHierarchy[]>([]);
  /** Root segment per agent, from the same tick as `hierarchies`. Carries the panel's telemetry. */
  const [rootSegments, setRootSegments] = useState<Record<number, SegmentState>>({});
  const [headDirections, setHeadDirections] = useState<Record<number, [number, number, number] | undefined>>({});
  const [error, setError] = useState<string | null>(null);
  const [projection, setProjection] = useState<"xy" | "xz">("xy");
  const [zoom, setZoom] = useState<number>(1.0);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [filePath, setFilePath] = useState<string>("");
  const [environmentalState, setEnvironmentalState] = useState<EnvironmentalState>({ elements: [] });


  const lastHierarchiesUpdateRef = useRef<number>(0);
  /**
   * The newest `simulation-tick` fields that only the 2D view reads (`environmentalState`,
   * `headDirections`, `hierarchies`, `rootSegments`). While a full-screen view replaces the 2D view
   * they are kept here instead of being set as state, and copied into state when the 2D view returns,
   * so a paused simulation still shows its last tick (FE-MEM-3).
   */
  const latestTickRef = useRef<{
    segments: SegmentState[];
    environmentalState?: EnvironmentalState;
    headDirections?: Record<number, [number, number, number] | undefined>;
  } | null>(null);
  const twoDViewVisibleRef = useRef<boolean>(true);
  const projectionRef = useRef<"xy" | "xz">("xy");

  const [mapElitesGrid, setMapElitesGrid] = useState<MapElitesGridState>({
    grid: {},
    grid_resolution: 50,
  });
  const [mutationRate, setMutationRate] = useState<number>(0.15);
  const [selectionBias, setSelectionBias] = useState<number>(1.5);
  const [gridResolution, setGridResolution] = useState<number>(50);
  const [evolutionRunning, setEvolutionRunning] = useState<boolean>(false);
  const [showRabbitTest, setShowRabbitTest] = useState<boolean>(false);
  const [showLandscape, setShowLandscape] = useState<boolean>(false);
  const [showMap2, setShowMap2] = useState<boolean>(false);
  const [showDashboard, setShowDashboard] = useState<boolean>(false);
  /** False until the shared world has been generated and handed to the backend. Starting the
   * simulation before then boots it on the fallback terrain, silently. */
  const [worldReady, setWorldReady] = useState<boolean>(false);


  // Phase 3 states and refs
  const [pheromoneGrid, setPheromoneGrid] = useState<PheromoneGridState | null>(null);
  const [activeRaycasts, rawSetActiveRaycasts] = useState<RaycastTelemetry[]>([]);
  const setActiveRaycasts = (val: RaycastTelemetry[] | ((prev: RaycastTelemetry[]) => RaycastTelemetry[])) => {
    if (typeof val === 'function') {
      rawSetActiveRaycasts((prev) => {
        const res = val(prev);
        return (Array.isArray(res) ? res : []).filter((item): item is RaycastTelemetry => item !== null && item !== undefined && typeof item === 'object');
      });
    } else {
      rawSetActiveRaycasts((Array.isArray(val) ? val : []).filter((item): item is RaycastTelemetry => item !== null && item !== undefined && typeof item === 'object'));
    }
  };

  const [combatEvents, rawSetCombatEvents] = useState<CombatEvent[]>([]);
  const setCombatEvents = (val: CombatEvent[] | ((prev: CombatEvent[]) => CombatEvent[])) => {
    if (typeof val === 'function') {
      rawSetCombatEvents((prev) => {
        const res = val(prev);
        return (Array.isArray(res) ? res : []).filter((item): item is CombatEvent => item !== null && item !== undefined && typeof item === 'object');
      });
    } else {
      rawSetCombatEvents((Array.isArray(val) ? val : []).filter((item): item is CombatEvent => item !== null && item !== undefined && typeof item === 'object'));
    }
  };

  const latestPheromoneGridRef = useRef<PheromoneGridState | null>(null);

  // Phase 4 states
  const [lineageGraph, rawSetLineageGraph] = useState<LineageGraphState>({ nodes: [], links: [], db_connected: false });
  const setLineageGraph = (val: LineageGraphState | ((prev: LineageGraphState) => LineageGraphState)) => {
    if (typeof val === 'function') {
      rawSetLineageGraph((prev) => {
        const res = val(prev);
        return res ? {
          nodes: (Array.isArray(res.nodes) ? res.nodes : []).filter((n): n is LineageNode => n !== null && n !== undefined && typeof n === 'object'),
          links: (Array.isArray(res.links) ? res.links : []).filter((l): l is LineageLink => l !== null && l !== undefined && typeof l === 'object'),
          db_connected: !!res.db_connected
        } : { nodes: [], links: [], db_connected: false };
      });
    } else {
      rawSetLineageGraph(val ? {
        nodes: (Array.isArray(val.nodes) ? val.nodes : []).filter((n): n is LineageNode => n !== null && n !== undefined && typeof n === 'object'),
        links: (Array.isArray(val.links) ? val.links : []).filter((l): l is LineageLink => l !== null && l !== undefined && typeof l === 'object'),
        db_connected: !!val.db_connected
      } : { nodes: [], links: [], db_connected: false });
    }
  };

  const [chronicleHistory, rawSetChronicleHistory] = useState<ChronicleEvent[]>([]);
  const setChronicleHistory = (val: ChronicleEvent[] | ((prev: ChronicleEvent[]) => ChronicleEvent[])) => {
    if (typeof val === 'function') {
      rawSetChronicleHistory((prev) => {
        const res = val(prev);
        return (Array.isArray(res) ? res : []).filter((item): item is ChronicleEvent => item !== null && item !== undefined && typeof item === 'object');
      });
    } else {
      rawSetChronicleHistory((Array.isArray(val) ? val : []).filter((item): item is ChronicleEvent => item !== null && item !== undefined && typeof item === 'object'));
    }
  };

  const [migrationEvents, rawSetMigrationEvents] = useState<MigrationPayload[]>([]);
  const setMigrationEvents = (val: MigrationPayload[] | ((prev: MigrationPayload[]) => MigrationPayload[])) => {
    if (typeof val === 'function') {
      rawSetMigrationEvents((prev) => {
        const res = val(prev);
        return (Array.isArray(res) ? res : []).filter((item): item is MigrationPayload => item !== null && item !== undefined && typeof item === 'object');
      });
    } else {
      rawSetMigrationEvents((Array.isArray(val) ? val : []).filter((item): item is MigrationPayload => item !== null && item !== undefined && typeof item === 'object'));
    }
  };

  const [targetPort, setTargetPort] = useState<number>(8081);
  const latestRaycastsRef = useRef<RaycastTelemetry[]>([]);

  useEffect(() => {
    latestPheromoneGridRef.current = pheromoneGrid;
  }, [pheromoneGrid]);

  useEffect(() => {
    latestRaycastsRef.current = activeRaycasts;
  }, [activeRaycasts]);

  // Keep projectionRef in sync with projection state
  useEffect(() => {
    projectionRef.current = projection;
  }, [projection]);

  // Put the agents on the same world the showcase renders.
  //
  // The pipeline for this already existed and was proven end-to-end, but only `landscape.html`
  // ever triggered it: `loadOrGenerateWorld` is what hands the generated world to the backend as
  // the shared World Artifact, and `init_world` boots on that artifact when it is there. So until
  // now the simulation ran on the detailed world only if the user happened to open the showcase
  // page first, and on the backend's own small terrain otherwise — the same app, two different
  // worlds, decided by navigation.
  //
  // Cheap to repeat: `worldCache` memoises in process and caches in IndexedDB, and a cache hit
  // still re-pushes the artifact. The first run on a fresh profile generates 2048² off-thread,
  // which is why the state below exists rather than firing and forgetting.
  useEffect(() => {
    let alive = true;
    loadOrGenerateWorld(SHARED_WORLD_SEED, SHARED_WORLD_OPTS)
      .then(() => {
        if (alive) setWorldReady(true);
      })
      .catch((err: unknown) => {
        // Generation failed. The backend falls back to its own terrain, so the app still works —
        // it is simply not the shared world any more. Unblocking is right, and surfacing a visible
        // error banner warns the user that the showcase and simulation worlds diverged.
        console.error('[App] Failed to load shared world; falling back to backend terrain:', err);
        if (alive) {
          const detail = err instanceof Error ? err.message : String(err);
          setError(
            `Shared world failed to load (${detail}); simulation is using backend fallback terrain.`,
          );
          setWorldReady(true);
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  // Fetch initial MAP-Elites grid and evolution settings
  useEffect(() => {
    const fetchGrid = async () => {
      try {
        const grid = await invoke<MapElitesGridState>("get_map_elites_grid");
        setMapElitesGrid(grid);
        if (grid.grid_resolution) {
          setGridResolution(grid.grid_resolution);
        }
      } catch (err) {
        setError(String(err));
      }
    };
    fetchGrid();
  }, []);

  // Listen to the map-elites-update event stream
  useTauriEvent<MapElitesGridState>(
    "map-elites-update",
    (event) => setMapElitesGrid(event.payload),
    (err) => setError(String(err))
  );

  // Fetch initial Phase 3 states
  useEffect(() => {
    const fetchPhase3Initial = async () => {
      try {
        const grid = await invoke<PheromoneGridState>("get_pheromone_grid");
        setPheromoneGrid(grid);
      } catch {
        // Ignore
      }
      try {
        const raycasts = await invoke<RaycastTelemetry[]>("get_active_raycasts");
        setActiveRaycasts(raycasts);
      } catch {
        // Ignore
      }
      try {
        const env = await invoke<EnvironmentalState>("get_environmental_elements");
        if (env) setEnvironmentalState(env);
      } catch {
        // Ignore
      }
    };
    fetchPhase3Initial();
  }, []);

  // Listen to Phase 3 events
  useTauriEvent<PheromoneGridState>(
    "pheromone-update",
    (event) => setPheromoneGrid(event.payload),
    (err) => setError(String(err))
  );
  useTauriEvent<RaycastTelemetry[]>(
    "raycast-update",
    (event) => setActiveRaycasts(event.payload),
    (err) => setError(String(err))
  );
  useTauriEvent<CombatEvent>(
    "combat-event",
    (event) => setCombatEvents((prev) => [event.payload, ...prev].slice(0, 50)),
    (err) => setError(String(err))
  );

  // Fetch initial Phase 4 states
  useEffect(() => {
    const fetchPhase4Initial = async () => {
      try {
        const lineage = await invoke<LineageGraphState>("get_lineage_graph");
        setLineageGraph(lineage ? {
          nodes: Array.isArray(lineage.nodes) ? lineage.nodes : [],
          links: Array.isArray(lineage.links) ? lineage.links : [],
          db_connected: !!lineage.db_connected
        } : { nodes: [], links: [], db_connected: false });
      } catch (err) {
        console.error("Failed to load lineage graph:", err);
      }
      try {
        const history = await invoke<ChronicleEvent[]>("get_chronicle_history");
        setChronicleHistory(Array.isArray(history) ? history : []);
      } catch (err) {
        console.error("Failed to load chronicle history:", err);
      }
    };
    fetchPhase4Initial();
  }, []);

  // Listen to Phase 4 events. These log rather than surfacing in the UI, which is what the previous
  // hand-rolled effect did — the hook's default error path is the same `console.error`.
  useTauriEvent<ChronicleEvent>("chronicle-event", (event) => {
    setChronicleHistory((prev) => {
      const safePrev = Array.isArray(prev) ? prev : [];
      return event?.payload ? [event.payload, ...safePrev] : safePrev;
    });
  });
  useTauriEvent<MigrationPayload>("migration-event", (event) => {
    setMigrationEvents((prev) => [event.payload, ...prev]);
  });

  const handleMutationRateChange = async (newRate: number) => {
    setMutationRate(newRate);
    try {
      await invoke("update_evolution_settings", {
        settings: {
          mutation_rate: newRate,
          selection_bias: selectionBias,
          grid_resolution: gridResolution,
        },
      });
    } catch (err) {
      setError(String(err));
    }
  };

  const handleSelectionBiasChange = async (newBias: number) => {
    setSelectionBias(newBias);
    try {
      await invoke("update_evolution_settings", {
        settings: {
          mutation_rate: mutationRate,
          selection_bias: newBias,
          grid_resolution: gridResolution,
        },
      });
    } catch (err) {
      setError(String(err));
    }
  };

  const handleToggleEvolution = async () => {
    try {
      const running = await invoke<boolean>("toggle_evolution");
      setEvolutionRunning(running);
    } catch (err) {
      setError(String(err));
    }
  };

  const renderGrid = () => {
    const size = 10;
    const cells = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const key = `${x * 5},${y * 5}`;
        const elite = mapElitesGrid.grid[key];
        const color = elite ? `rgba(255, 255, 255, ${0.1 + elite.fitness * 0.5})` : "rgba(255, 255, 255, 0.03)";
        cells.push(
          <div
            key={key}
            data-testid={`grid-cell-${key}`}
            style={{
              width: "20px",
              height: "20px",
              backgroundColor: color,
              border: "1px solid #cbd5e0",
              display: "inline-block",
            }}
            title={elite ? `Fitness: ${elite.fitness.toFixed(2)}` : "Empty"}
          />
        );
      }
    }
    return (
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${size}, 22px)`, gap: "2px" }} data-testid="map-elites-grid">
        {cells}
      </div>
    );
  };

  // Thường xuyên thăm dò trạng thái hệ thống
  useEffect(() => {
    const fetchStatus = async () => {
      try {
        const currentStatus = await invoke<SimulationStatus>("get_simulation_status");
        setStatus(currentStatus);
      } catch (err) {
        setError(String(err));
      }
    };

    fetchStatus();
    const interval = setInterval(fetchStatus, 1000);
    return () => clearInterval(interval);
  }, []);

  // Lắng nghe luồng dữ liệu tick phát từ luồng chạy ngầm của Rust (Tauri IPC Event)
  // Either the bare segment array or the whole tick payload, depending on the emitter — which is
  // why the handler narrows rather than trusting one shape.
  useTauriEvent<SegmentState[] | SimulationTickPayload>(
    "simulation-tick",
    (event) => {
      let newSegments: SegmentState[] = [];
      let environmental: EnvironmentalState | undefined;
      let dirs: Record<number, [number, number, number] | undefined> | undefined;
      if (Array.isArray(event.payload)) {
        newSegments = event.payload;
      } else if (event.payload && typeof event.payload === 'object') {
        if (Array.isArray(event.payload.segments)) {
          newSegments = event.payload.segments;
        }
        if (event.payload.environmental_state) {
          environmental = event.payload.environmental_state;
        }
        // `head_directions` is a Rust `HashMap<u32, [f32; 3]>`, which serde encodes as a JSON
        // OBJECT keyed by agent id — never an array. The old guard here was
        // `Array.isArray(...)`, which is false for an object, so this branch never ran and head
        // directions were silently never updated. The TypeScript type was right the whole time;
        // only the consumer disagreed with it, which is exactly the class of drift a generated
        // contract removes (G1.4).
        const heads = event.payload.head_directions;
        if (heads && typeof heads === 'object' && !Array.isArray(heads)) {
          dirs = {};
          for (const [agentId, direction] of Object.entries(heads)) {
            // Object keys arrive as strings even though the map is keyed by number.
            if (Array.isArray(direction) && direction.length === 3) {
              dirs[Number(agentId)] = direction as [number, number, number];
            }
          }
        }
      }

      const safeSegments = newSegments.filter(
        (seg): seg is SegmentState => seg !== null && seg !== undefined && typeof seg === 'object'
      );
      latestTickRef.current = {
        segments: safeSegments,
        environmentalState: environmental ?? latestTickRef.current?.environmentalState,
        headDirections: dirs ?? latestTickRef.current?.headDirections,
      };
      // Nothing below is drawn while a full-screen view replaces the 2D view; the tick waits in
      // `latestTickRef` and is applied when the 2D view returns.
      if (!twoDViewVisibleRef.current) return;

      if (environmental) setEnvironmentalState(environmental);
      if (dirs) setHeadDirections(dirs);
      const now = Date.now();
      if (now - lastHierarchiesUpdateRef.current >= 200) {
        const newHierarchies = buildAgentHierarchy(safeSegments);
        setHierarchies(newHierarchies);
        // Indexed from the same array, in the same batch: the panel's rows and the telemetry
        // printed inside them are then always one tick, never two.
        setRootSegments(indexRootSegments(safeSegments));
        lastHierarchiesUpdateRef.current = now;
      }
    },
    (err) => setError(String(err))
  );

  // The 2D view (Pixi viewport, environment list, agent telemetry) is the ternary's last branch.
  const twoDViewVisible = !(showRabbitTest || showLandscape || showMap2 || showDashboard);
  useEffect(() => {
    twoDViewVisibleRef.current = twoDViewVisible;
    if (!twoDViewVisible) return;
    // Back on the 2D view: apply the newest tick that arrived while it was hidden.
    const latest = latestTickRef.current;
    if (!latest) return;
    if (latest.environmentalState) setEnvironmentalState(latest.environmentalState);
    if (latest.headDirections) setHeadDirections(latest.headDirections);
    setHierarchies(buildAgentHierarchy(latest.segments));
    setRootSegments(indexRootSegments(latest.segments));
    lastHierarchiesUpdateRef.current = Date.now();
  }, [twoDViewVisible]);

  const handleToggle = async () => {
    try {
      const isRunning = await invoke<boolean>("toggle_simulation");
      setStatus((prev) => ({ ...prev, running: isRunning }));
    } catch (err) {
      setError(String(err));
    }
  };

  // PixiViewport handles the rendering loop directly. Old Canvas 2D render loop removed.

  const svgHeight = Math.max(180, (Array.isArray(lineageGraph?.nodes) ? lineageGraph.nodes : []).length * 30 + 30);

  return (
    <div style={{ padding: "20px", fontFamily: "sans-serif", color: "#333", backgroundColor: "#f7fafc", minHeight: "100vh" }}>
      <header style={{ marginBottom: "20px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <h1 style={{ margin: 0, color: "#2b6cb0" }}>Anima-Engine Control Center</h1>
          <p style={{ margin: "5px 0 0 0", color: "#4a5568" }}>Hệ thống giám sát thực thể đa liên kết (Multi-segment Agents)</p>
        </div>
        <div style={{ display: "flex", gap: "10px" }}>
          <button
            onClick={() => {
              setShowRabbitTest(!showRabbitTest);
              if (showLandscape) setShowLandscape(false);
              if (showMap2) setShowMap2(false);
            }}
            style={{
              padding: "10px 20px",
              fontSize: "14px",
              fontWeight: "bold",
              backgroundColor: showRabbitTest ? "#3182ce" : "#805ad5",
              color: "white",
              border: "none",
              borderRadius: "4px",
              cursor: "pointer",
              transition: "background-color 0.2s",
            }}
          >
            {showRabbitTest ? "⬅️ Trở về Simulation" : "🐰 Thử nghiệm Thỏ (Three.js)"}
          </button>
          <button
            onClick={() => {
              setShowLandscape(!showLandscape);
              if (showRabbitTest) setShowRabbitTest(false);
              if (showMap2) setShowMap2(false);
            }}
            style={{
              padding: "10px 20px",
              fontSize: "14px",
              fontWeight: "bold",
              backgroundColor: showLandscape ? "#3182ce" : "#38a169",
              color: "white",
              border: "none",
              borderRadius: "4px",
              cursor: "pointer",
              transition: "background-color 0.2s",
              marginLeft: "10px"
            }}
          >
            {showLandscape ? "⬅️ Trở về Simulation" : "🏞️ Landscape Showcase"}
          </button>
          <button
            onClick={() => {
              setShowMap2(!showMap2);
              if (showRabbitTest) setShowRabbitTest(false);
              if (showLandscape) setShowLandscape(false);
              if (showDashboard) setShowDashboard(false);
            }}
            style={{
              padding: "10px 20px",
              fontSize: "14px",
              fontWeight: "bold",
              backgroundColor: showMap2 ? "#3182ce" : "#0284c7",
              color: "white",
              border: "none",
              borderRadius: "4px",
              cursor: "pointer",
              transition: "background-color 0.2s",
              marginLeft: "10px"
            }}
          >
            {showMap2 ? "⬅️ Trở về Simulation" : "🌍 Bản đồ thế giới 2 (Map 2)"}
          </button>
          <button
            onClick={() => {
              setShowDashboard(!showDashboard);
              if (showRabbitTest) setShowRabbitTest(false);
              if (showLandscape) setShowLandscape(false);
              if (showMap2) setShowMap2(false);
            }}
            data-testid="toggle-research-dashboard-btn"
            style={{
              padding: "10px 20px",
              fontSize: "14px",
              fontWeight: "bold",
              backgroundColor: showDashboard ? "#3182ce" : "#0d9488",
              color: "white",
              border: "none",
              borderRadius: "4px",
              cursor: "pointer",
              transition: "background-color 0.2s",
              marginLeft: "10px"
            }}
          >
            {showDashboard ? "⬅️ Trở về Simulation" : "🔬 Research Dashboard"}
          </button>
        </div>
      </header>

      {error && <div style={{ color: "white", backgroundColor: "#e53e3e", padding: "10px", borderRadius: "4px", marginBottom: "15px" }}>Lỗi: {error}</div>}

      <div style={{ display: "flex", gap: "15px", marginBottom: "20px" }}>
        {/* Disabled until the shared world reaches the backend. `init_world` reads the artifact at
            engine start, so a click that lands first boots the agents on the fallback terrain and
            nothing says so — the disconnect this wiring exists to remove, reappearing as a race.
            Stopping is never blocked; the simulation cannot already be running. */}
        <button
          onClick={handleToggle}
          disabled={!worldReady && !status.running}
          data-testid="toggle-simulation-button"
          style={{
            padding: "10px 20px",
            fontSize: "16px",
            fontWeight: "bold",
            backgroundColor: status.running ? "#e53e3e" : !worldReady ? "#a0aec0" : "#38a169",
            color: "white",
            border: "none",
            borderRadius: "4px",
            cursor: !worldReady && !status.running ? "wait" : "pointer",
            transition: "background-color 0.2s",
          }}
        >
          {status.running
            ? "Dừng mô phỏng"
            : worldReady
              ? "Bắt đầu mô phỏng"
              : "Đang dựng thế giới chung…"}
        </button>

        <div style={{ display: "flex", alignItems: "center", gap: "8px", border: "1px solid #cbd5e0", borderRadius: "4px", padding: "0 10px", backgroundColor: "white" }}>
          <span style={{ fontSize: "14px", fontWeight: "bold" }}>Mặt phẳng chiếu:</span>
          <button 
            onClick={() => setProjection("xy")} 
            style={{
              padding: "4px 8px",
              backgroundColor: projection === "xy" ? "#4299e1" : "#edf2f7",
              color: projection === "xy" ? "white" : "#4a5568",
              border: "1px solid #cbd5e0",
              borderRadius: "4px",
              cursor: "pointer",
            }}
          >
            X-Y (Mặt trước/bên)
          </button>
          <button 
            onClick={() => setProjection("xz")} 
            style={{
              padding: "4px 8px",
              backgroundColor: projection === "xz" ? "#4299e1" : "#edf2f7",
              color: projection === "xz" ? "white" : "#4a5568",
              border: "1px solid #cbd5e0",
              borderRadius: "4px",
              cursor: "pointer",
            }}
          >
            X-Z (Mặt trên)
          </button>
        </div>

        <ExperimentWorldControl
          running={status.running}
          disabled={!worldReady && !status.running}
          onStarted={() => setStatus((prev) => ({ ...prev, running: true }))}
        />
      </div>

      {showRabbitTest ? (
        <div style={{ marginBottom: "20px" }}>
          <Suspense fallback={<div style={{ color: "white", padding: "20px" }}>Đang tải Rabbit Visualizer...</div>}>
            <RabbitVisualizer />
          </Suspense>
        </div>
      ) : showLandscape ? (
        // An explicit height, because the scene's root is `height: 100%` and a percentage against a
        // parent of `height: auto` resolves to auto — the container collapses and the map renders
        // into nothing. The previous scene had the same root style and the same container, so this
        // button has been opening a zero-height canvas rather than a world.
        <div style={{ marginBottom: "20px", height: "78vh", minHeight: "480px" }}>
          <Suspense fallback={<div style={{ color: "white", padding: "20px" }}>Đang tải bản đồ thế giới...</div>}>
            <LandscapeShowcase />
          </Suspense>
        </div>
      ) : showMap2 ? (
        <div style={{ marginBottom: "20px", height: "78vh", minHeight: "480px" }}>
          <Suspense fallback={<div style={{ color: "white", padding: "20px" }}>Đang tải Bản đồ thế giới 2 (Map 2)...</div>}>
            <Map2Showcase />
          </Suspense>
        </div>
      ) : showDashboard ? (
        <div style={{ marginBottom: "20px" }}>
          <Suspense fallback={<div style={{ color: "white", padding: "20px" }}>Đang tải Research Dashboard...</div>}>
            <ResearchDashboard onClose={() => setShowDashboard(false)} />
          </Suspense>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "20px", marginBottom: "20px" }}>
          {/* Cột 1: Thông tin và Bảng Canvas */}
          <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
            <div style={{ border: "1px solid #e2e8f0", padding: "15px", borderRadius: "6px", backgroundColor: "white", boxShadow: "0 1px 3px rgba(0,0,0,0.1)" }}>
              <h2 style={{ margin: "0 0 10px 0", fontSize: "18px", borderBottom: "2px solid #edf2f7", paddingBottom: "5px" }}>Trạng thái Mô phỏng (Simulation Status)</h2>
              <p style={{ margin: "6px 0" }}><strong>Đang chạy:</strong> {status.running ? "Có" : "Không"}</p>
              <p style={{ margin: "6px 0" }}><strong>Số Ticks:</strong> {status.tick_count}</p>
              <p style={{ margin: "6px 0" }}><strong>Độ trễ TB của Tick:</strong> {status.avg_tick_time_ms.toFixed(2)} ms</p>
              <p style={{ margin: "6px 0" }}><strong>Backend FPS:</strong> {status.fps.toFixed(1)}</p>

              <div data-testid="environmental-elements-container" style={{ marginTop: "15px", fontSize: "13px" }}>
                <h3>Môi trường (Environmental Elements)</h3>
                {(environmentalState?.elements || []).length === 0 ? (
                  <p>No environmental elements loaded</p>
                ) : (
                  <ul style={{ paddingLeft: "20px" }}>
                    {environmentalState.elements.map((elem: EnvironmentalElement, idx: number) => (
                      <li key={idx}>
                        • {elem.type} at ({elem.x}, {elem.y}), radius {elem.radius}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div style={{ border: "1px solid #e2e8f0", padding: "15px", borderRadius: "6px", backgroundColor: "white", boxShadow: "0 1px 3px rgba(0,0,0,0.1)" }}>
              <h2 style={{ margin: "0 0 10px 0", fontSize: "18px", borderBottom: "2px solid #edf2f7", paddingBottom: "5px" }}>Trực quan hóa Canvas (2D Projection)</h2>
              <PixiViewport projection={projection} zoom={zoom} pan={pan} environmentalState={environmentalState} />
              
              <div style={{ marginTop: "10px", display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button data-testid="zoom-in-button" onClick={() => setZoom(z => Math.min(10.0, z + 0.1))}>Zoom In</button>
                <button data-testid="zoom-out-button" onClick={() => setZoom(z => Math.max(0.1, z - 0.1))}>Zoom Out</button>
                <button data-testid="pan-left-button" onClick={() => setPan(p => ({ ...p, x: p.x - 10 }))}>Pan Left</button>
                <button data-testid="pan-right-button" onClick={() => setPan(p => ({ ...p, x: p.x + 10 }))}>Pan Right</button>
                <button data-testid="pan-up-button" onClick={() => setPan(p => ({ ...p, y: p.y - 10 }))}>Pan Up</button>
                <button data-testid="pan-down-button" onClick={() => setPan(p => ({ ...p, y: p.y + 10 }))}>Pan Down</button>
                <button data-testid="pan-button" onClick={() => setPan({ x: 0, y: 0 })}>Reset Pan</button>
              </div>
            </div>

            <EcosystemPanel />

          </div>

          {/* Cột 2: Cấu trúc phân cấp các Agent */}
          <div style={{ border: "1px solid #e2e8f0", padding: "15px", borderRadius: "6px", backgroundColor: "white", boxShadow: "0 1px 3px rgba(0,0,0,0.1)", display: "flex", flexDirection: "column" }}>
            <h2 style={{ margin: "0 0 10px 0", fontSize: "18px", borderBottom: "2px solid #edf2f7", paddingBottom: "5px" }}>Bảng đo lường từ xa (5 Agents đầu tiên)</h2>
            <p style={{ margin: "0 0 15px 0" }}>Số Agents hoạt động: {hierarchies.length}</p>
            
            <div style={{ flex: 1, overflowY: "auto", maxHeight: "500px" }}>
              {hierarchies.length === 0 ? (
                <p style={{ color: "#718096", fontStyle: "italic" }}>Chưa có cấu trúc agent để hiển thị.</p>
              ) : (
                hierarchies.slice(0, MAX_TELEMETRY_AGENTS).map((hierarchy) => (
                  <div key={hierarchy.agent_id} style={{ border: "1px solid #e2e8f0", padding: "12px", borderRadius: "6px", marginBottom: "12px", backgroundColor: "#fcfdfd" }}>
                    <h3 style={{ margin: "0 0 8px 0", fontSize: "15px", color: "#2d3748" }}>
                      Agent #{hierarchy.agent_id} (Năng lượng: {safeToFixed(hierarchy.energy, 1)})
                    </h3>
                    <div style={{ fontSize: "12px", marginBottom: "8px", color: "#4a5568" }}>
                      <div data-testid="hydration-telemetry">
                        Hydration: {(() => {
                          const seg = rootSegments[hierarchy.agent_id];
                          return seg && seg.hydration !== undefined ? `${safeToFixed(seg.hydration, 1)}%` : "75.0%";
                        })()}
                      </div>
                      <div data-testid="head-direction-telemetry">
                        Head Direction: {(() => {
                          const dir = headDirections[hierarchy.agent_id];
                          if (dir === undefined) {
                            const seg = rootSegments[hierarchy.agent_id];
                            if (seg && seg.head_direction) {
                              return `[${seg.head_direction.map((v: number) => safeToFixed(v, 1)).join(", ")}]`;
                            }
                            return "N/A";
                          }
                          if (Array.isArray(dir)) {
                            return `[${dir.map((v: number) => safeToFixed(v, 1)).join(", ")}]`;
                          }
                          return "N/A";
                        })()}
                      </div>
                    </div>
                    <div style={{ paddingLeft: "5px" }}>
                      <SegmentNodeViewer segment={hierarchy.root} level={0} />
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* MAP-Elites Archive Section */}
      <div style={{ border: "1px solid #e2e8f0", padding: "15px", borderRadius: "6px", backgroundColor: "white", boxShadow: "0 1px 3px rgba(0,0,0,0.1)", marginTop: "20px" }}>
        <h2 style={{ margin: "0 0 10px 0", fontSize: "18px", borderBottom: "2px solid #edf2f7", paddingBottom: "5px" }}>MAP-Elites Evolutionary Archive</h2>
        <div style={{ display: "flex", gap: "20px", flexWrap: "wrap" }}>
          <div>
            <h3>Evolution Controls</h3>
            <div style={{ marginBottom: "10px" }}>
              <label>Mutation Rate: {mutationRate.toFixed(2)}</label><br />
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={mutationRate}
                onChange={(e) => handleMutationRateChange(parseFloat(e.target.value))}
                data-testid="mutation-rate-slider"
              />
            </div>
            <div style={{ marginBottom: "15px" }}>
              <label>Selection Bias: {selectionBias.toFixed(1)}</label><br />
              <input
                type="range"
                min="0.1"
                max="5"
                step="0.1"
                value={selectionBias}
                onChange={(e) => handleSelectionBiasChange(parseFloat(e.target.value))}
                data-testid="selection-bias-slider"
              />
            </div>
            <button
              onClick={handleToggleEvolution}
              data-testid="toggle-evolution-button"
              style={{
                padding: "8px 16px",
                backgroundColor: evolutionRunning ? "#e53e3e" : "#3182ce",
                color: "white",
                border: "none",
                borderRadius: "4px",
                cursor: "pointer",
                fontWeight: "bold",
              }}
            >
              {evolutionRunning ? "Stop Evolution" : "Start Evolution"}
            </button>
          </div>
          <div>
            <h3>Archive Grid (10x10 representation)</h3>
            {renderGrid()}
          </div>
        </div>
      </div>

      {/* Phase 3 Panel */}
      <div style={{ border: "1px solid #e2e8f0", padding: "15px", borderRadius: "6px", backgroundColor: "white", boxShadow: "0 1px 3px rgba(0,0,0,0.1)", marginTop: "20px" }} data-testid="phase3-panel">
        <h2 style={{ margin: "0 0 10px 0", fontSize: "18px", borderBottom: "2px solid #edf2f7", paddingBottom: "5px" }}>Phase 3: Socialization & Emergent Behaviors</h2>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "20px" }}>
          <div>
            <h3>Pheromone Heatmap</h3>
            <p>Grid Size: {pheromoneGrid ? `${pheromoneGrid.width || 0}x${pheromoneGrid.height || 0}` : "No Grid"}</p>
            <p>Active Pheromone Sites: {pheromoneGrid?.grid ? pheromoneGrid.grid.filter(v => v > 0).length : 0}</p>
          </div>
          <div>
            <h3>Sensor Beams (Raycasts)</h3>
            <p>Active Raycasts: {activeRaycasts.length}</p>
            <ul style={{ fontSize: "12px", paddingLeft: "20px" }}>
              {activeRaycasts.slice(0, 3).map((r, idx) => (
                <li key={idx}>Agent #{r?.agent_id} detected {r?.hit_entity_type} at {safeToFixed(r?.hit_distance, 1)}m</li>
              ))}
            </ul>
          </div>
          <div>
            <h3>Combat Event Log</h3>
            <p>Total Events: {combatEvents.length}</p>
            <div style={{ maxHeight: "100px", overflowY: "auto", fontSize: "12px", border: "1px solid #edf2f7", padding: "5px", borderRadius: "4px" }} data-testid="combat-log">
              {combatEvents.length === 0 ? (
                <p style={{ color: "#718096", fontStyle: "italic", margin: 0 }}>No combat events recorded.</p>
              ) : (
                combatEvents.map((e, idx) => {
                  const damageVal = e.damage !== undefined && e.damage !== null ? safeToFixed(e.damage, 1) : "-";
                  return (
                    <div key={idx} style={{ marginBottom: "4px", borderBottom: "1px solid #f7fafc" }}>
                      Predator #{e.predator_id} damaged Prey #{e.prey_id} (-{damageVal} energy)
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Phase 4 Panel */}
      <div style={{ border: "1px solid #e2e8f0", padding: "15px", borderRadius: "6px", backgroundColor: "white", boxShadow: "0 1px 3px rgba(0,0,0,0.1)", marginTop: "20px" }} data-testid="phase4-panel">
        <h2 style={{ margin: "0 0 15px 0", fontSize: "18px", borderBottom: "2px solid #edf2f7", paddingBottom: "5px" }}>Phase 4: Distributed & Intelligent Simulation</h2>
        
        {/* Neo4j Offline Warning / Fallback Indicator Banner */}
        {!lineageGraph?.db_connected && (
          <div data-testid="neo4j-offline-banner" style={{ backgroundColor: "#feebc8", color: "#c05621", padding: "10px", borderRadius: "4px", marginBottom: "15px", fontWeight: "bold" }}>
            ⚠️ Neo4j Offline - Fallback In-Memory Tracker Active
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "20px" }}>
          
          {/* Lineage Graph SVG container/nodes */}
          <div style={{ border: "1px solid #edf2f7", padding: "10px", borderRadius: "4px" }}>
            <h3>Genotype Lineage Graph</h3>
            <div data-testid="lineage-svg-container" style={{ width: "100%", height: "200px", border: "1px dashed #cbd5e0", backgroundColor: "#f7fafc", display: "block", overflow: "auto" }}>
              {(Array.isArray(lineageGraph?.nodes) ? lineageGraph.nodes : []).length === 0 ? (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", color: "#a0aec0" }}>No lineage data available</div>
              ) : (
                <svg width="100%" height={svgHeight} style={{ minWidth: "180px" }}>
                  {(() => {
                    const nodes = (Array.isArray(lineageGraph?.nodes) ? lineageGraph.nodes : []).filter(Boolean);
                    const nodesMap = new Map(nodes.map(n => [n?.id, n]));
                    const nodeIndexMap = new Map(nodes.map((n, i) => [n?.id, i]));
                    return (Array.isArray(lineageGraph?.links) ? lineageGraph.links : []).filter(Boolean).map((link, idx) => {
                      const sourceNode = nodesMap.get(link?.source);
                      const targetNode = nodesMap.get(link?.target);
                      if (!sourceNode || !targetNode) return null;
                      const sourceIdx = nodeIndexMap.get(link?.source);
                      const targetIdx = nodeIndexMap.get(link?.target);
                      if (sourceIdx === undefined || targetIdx === undefined) return null;
                      const x1 = 30 + (sourceNode.generation || 0) * 40;
                      const y1 = 30 + sourceIdx * 30;
                      const x2 = 30 + (targetNode.generation || 0) * 40;
                      const y2 = 30 + targetIdx * 30;
                      return (
                        <line key={idx} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#a0aec0" strokeWidth="2" />
                      );
                    });
                  })()}
                  {(Array.isArray(lineageGraph?.nodes) ? lineageGraph.nodes : []).filter(Boolean).map((node, idx) => {
                    if (!node) return null;
                    const cx = 30 + (node.generation || 0) * 40;
                    const cy = 30 + idx * 30;
                    return (
                      <g key={node.id} data-testid={`lineage-node-${node.id}`}>
                        <circle cx={cx} cy={cy} r="10" fill="#3182ce" />
                        <text x={cx} y={cy - 12} fontSize="9" textAnchor="middle" fill="#2d3748">{node.id}</text>
                      </g>
                    );
                  })}
                </svg>
              )}
            </div>
          </div>

          {/* Chronicle Timeline Panel */}
          <div data-testid="chronicle-timeline-panel" style={{ border: "1px solid #edf2f7", padding: "10px", borderRadius: "4px" }}>
            <h2>Mother Nature Chronicle</h2>
            <div style={{ maxHeight: "200px", overflowY: "auto" }}>
              {(Array.isArray(chronicleHistory) ? chronicleHistory : []).length === 0 ? (
                <p style={{ color: "#a0aec0", fontStyle: "italic" }}>No chronicle events recorded</p>
              ) : (
                (Array.isArray(chronicleHistory) ? chronicleHistory : []).map((evt, idx) => {
                  const isAlert = ['Drought', 'TemperatureSpike', 'PredatorWave'].includes(evt.event_type);
                  return (
                    <div 
                      key={evt.id || idx} 
                      style={{ 
                        padding: "8px", 
                        borderBottom: "1px solid #edf2f7", 
                        marginBottom: "5px",
                        backgroundColor: "rgba(255, 255, 255, 0.02)",
                        borderLeft: "3px solid " + (isAlert ? "#ffffff" : "rgba(255, 255, 255, 0.3)"),
                        borderRadius: "4px"
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "10px", color: "#718096", marginBottom: "2px" }}>
                        <span style={{ fontWeight: "bold" }}>{evt.event_type}</span>
                        <span>{new Date(evt.timestamp).toLocaleTimeString()}</span>
                      </div>
                      <strong>{evt.title}</strong>
                      <p style={{ margin: "2px 0 0 0", fontSize: "12px", color: "#4a5568" }}>{evt.description}</p>
                      {evt.parameter_delta && Object.keys(evt.parameter_delta).length > 0 && (
                        <div style={{ marginTop: "4px", fontSize: "11px", color: "#c53030", fontWeight: "bold" }} data-testid="parameter-delta-warning">
                          {/* `v` is `number | undefined` under the generated type and was `number`
                              under the hand-written mirror — the first real drift the switch
                              exposed. The Rust side is a `HashMap<String, f64>`, so a lookup can
                              miss, and `undefined >= 0` is false: a missing delta rendered as
                              "rate: undefined" with no plus sign, silently. */}
                          ⚠️ Parameter Deltas: {Object.entries(evt.parameter_delta)
                            .filter((entry): entry is [string, number] => typeof entry[1] === 'number')
                            .map(([k, v]) => `${k}: ${v >= 0 ? '+' : ''}${v}`)
                            .join(', ')}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Migration Panel */}
          <div data-testid="migration-panel" style={{ border: "1px solid #edf2f7", padding: "10px", borderRadius: "4px" }}>
            <h3>Distributed Socket Migration</h3>
            <div style={{ marginBottom: "10px" }}>
              <div style={{ display: "flex", gap: "8px", marginBottom: "8px", alignItems: "center" }}>
                <label htmlFor="target-port-input" style={{ fontSize: "12px", fontWeight: "bold" }}>Port:</label>
                <input
                  id="target-port-input"
                  type="number"
                  value={targetPort}
                  onChange={(e) => setTargetPort(parseInt(e.target.value) || 8081)}
                  style={{ width: "80px", padding: "4px", border: "1px solid #cbd5e0", borderRadius: "4px" }}
                />
              </div>
              <button
                data-testid="migration-trigger-button"
                disabled={!status.running}
                style={{
                  padding: "8px 16px",
                  backgroundColor: status.running ? "#3182ce" : "#cbd5e0",
                  color: "white",
                  border: "none",
                  borderRadius: "4px",
                  cursor: status.running ? "pointer" : "not-allowed",
                  fontWeight: "bold",
                  width: "100%"
                }}
                onClick={async () => {
                  try {
                    await invoke("trigger_migration", { targetPort });
                  } catch (e) {
                    setError(String(e));
                  }
                }}
              >
                Trigger Migration
              </button>
            </div>
            <div style={{ maxHeight: "150px", overflowY: "auto", fontSize: "12px" }}>
              {migrationEvents.length === 0 ? (
                <p style={{ color: "#a0aec0", fontStyle: "italic" }}>No migration events</p>
              ) : (
                migrationEvents.map((mig, idx) => (
                  <div key={idx} style={{ padding: "4px", borderBottom: "1px solid #edf2f7" }}>
                    Agent #{mig.agent_id} {mig.direction} ({mig.source_port} ➔ {mig.target_port}) - {mig.status}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Persistence Panel */}
          <div style={{ border: "1px solid #edf2f7", padding: "10px", borderRadius: "4px" }}>
            <h3>Lưu &amp; Tải Trạng thái (Save/Load State)</h3>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {/* A save NAME, not a path.
                  The backend resolves it inside this app's own data directory and refuses anything
                  path-shaped (`commands/save_paths.rs`). The label and placeholder used to imply a
                  filesystem path, which is what the old backend accepted — so a user who typed one
                  now gets a refusal they have no way to interpret. Say what the field is. */}
              <label htmlFor="save-name-input" style={{ fontSize: 12, color: "#4a5568" }}>
                Tên bản lưu (save name) — chữ, số, <code>. _ -</code>. Không phải đường dẫn; tệp
                luôn nằm trong thư mục dữ liệu của ứng dụng.
              </label>
              <input
                id="save-name-input"
                type="text"
                data-testid="filepath-input"
                value={filePath}
                onChange={(e) => setFilePath(e.target.value)}
                placeholder="the_ol_world"
                style={{ padding: "4px", border: "1px solid #cbd5e0", borderRadius: "4px" }}
              />
              <div style={{ display: "flex", gap: "8px" }}>
                <button
                  data-testid="save-state-button"
                  onClick={async () => {
                    try {
                      await invoke("save_simulation_state", { filePath });
                    } catch (e) {
                      setError(String(e));
                    }
                  }}
                  style={{ flex: 1, padding: "6px", backgroundColor: "#3182ce", color: "white", border: "none", borderRadius: "4px", cursor: "pointer" }}
                >
                  Save State
                </button>
                <button
                  data-testid="load-state-button"
                  onClick={async () => {
                    try {
                      await invoke("load_simulation_state", { filePath });
                    } catch (e) {
                      setError(String(e));
                    }
                  }}
                  style={{ flex: 1, padding: "6px", backgroundColor: "#38a169", color: "white", border: "none", borderRadius: "4px", cursor: "pointer" }}
                >
                  Load State
                </button>
              </div>
              {/* Saves written before path confinement used absolute paths and are no longer
                  addressable by name. The backend can migrate one, read-only, from a directory the
                  user copies it into; without this panel there was no way to reach that. Filling the
                  save-name field on success is the difference between "the import ran" and "the old
                  world is open" — the next step is Load State with exactly that name. */}
              <LegacyImportPanel onImported={(savedAs) => setFilePath(savedAs)} />
            </div>
          </div>


        </div>
      </div>
    </div>
  );
}

interface SegmentNodeViewerProps {
  segment: RenderSegment;
  level: number;
  visited?: Set<number>;
}

/** Format a telemetry number, or `N/A` for anything that is not one. */
const safeToFixed = (val: unknown, fractionDigits = 2) => {
  const num = typeof val === 'number' ? val : parseFloat(String(val));
  return isNaN(num) ? 'N/A' : num.toFixed(fractionDigits);
};

function SegmentNodeViewer({ segment, level, visited = new Set() }: SegmentNodeViewerProps) {
  if (visited.has(segment.segment_id)) {
    return null;
  }
  const nextVisited = new Set(visited);
  nextVisited.add(segment.segment_id);

  const anchorStr = Array.isArray(segment.joint_anchor)
    ? segment.joint_anchor.map(v => safeToFixed(v, 1)).join(", ")
    : "N/A";

  return (
    <div style={{ marginLeft: `${level * 16}px`, borderLeft: "2px dashed #e2e8f0", paddingLeft: "12px", margin: "6px 0" }}>
      <div style={{ padding: "4px 8px", backgroundColor: "#f7fafc", borderRadius: "4px", display: "inline-block", fontSize: "13px", border: "1px solid #edf2f7" }}>
        <strong>Segment #{segment.segment_id}</strong>
        <span style={{ fontSize: "11px", color: "#718096", marginLeft: "10px" }}>
          Tọa độ: ({safeToFixed(segment.x, 2)}, {safeToFixed(segment.y, 2)}, {safeToFixed(segment.z, 2)}) | 
          Yaw: {safeToFixed(segment.yaw, 2)} rad |
          Anchor: [{anchorStr}]
        </span>
      </div>
      {segment.children.map((child) => (
        <SegmentNodeViewer key={child.segment_id} segment={child} level={level + 1} visited={nextVisited} />
      ))}
    </div>
  );
}
