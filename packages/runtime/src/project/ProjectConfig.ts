import { DEFAULT_INPUT_MAP, type InputBinding } from "../input/InputMap";

/** loom.project.json */
export interface ProjectConfig {
  name: string;
  /** res:// path of the scene that runs first. */
  mainScene: string | null;
  display: { width: number; height: number; clearColor: string; pixelArt: boolean };
  physics: { gravity: [number, number]; ticksPerSecond: number };
  /** Action name -> bindings. Strings are KeyboardEvent.code values ("Space", "KeyA") or "Mouse0". */
  input: Record<string, (string | InputBinding)[]>;
  /** Seed for the scene tree RNG (deterministic runs). */
  seed: number;
}

export const PROJECT_FILE = "loom.project.json";

export function defaultProjectConfig(name = "Untitled"): ProjectConfig {
  return {
    name,
    mainScene: null,
    display: { width: 1152, height: 648, clearColor: "#1d1f27", pixelArt: false },
    physics: { gravity: [0, 980], ticksPerSecond: 60 },
    input: {
      ...DEFAULT_INPUT_MAP,
      move_left: ["ArrowLeft", "KeyA"],
      move_right: ["ArrowRight", "KeyD"],
      move_up: ["ArrowUp", "KeyW"],
      move_down: ["ArrowDown", "KeyS"],
      jump: ["Space", "ArrowUp", "KeyW"],
    },
    seed: 0x10c0,
  };
}

/** Fills missing fields with defaults so older/partial project files keep working. */
export function normalizeProjectConfig(raw: unknown): ProjectConfig {
  const d = defaultProjectConfig();
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<ProjectConfig>;
  return {
    name: r.name ?? d.name,
    mainScene: r.mainScene ?? null,
    display: { ...d.display, ...(r.display ?? {}) },
    physics: { ...d.physics, ...(r.physics ?? {}) },
    input: { ...DEFAULT_INPUT_MAP, ...(r.input ?? d.input) },
    seed: r.seed ?? d.seed,
  };
}
