import {
  defaultProjectConfig,
  didYouMean,
  listOrNone,
  loadScriptModule,
  Logger,
  LoomError,
  NodeRegistry,
  normalizeProjectConfig,
  registerBuiltins,
  ResourceLibrary,
  UserStorage,
  type Node,
  type ProjectConfig,
  type SceneContext,
  type SceneFile,
} from "@loom/runtime";

type ScriptClass = ReturnType<typeof loadScriptModule>["ctor"];

export interface ScriptHostOptions {
  /** Modules scripts may import, e.g. { "@loom/runtime": await import("@loom/runtime") }. */
  modules: Record<string, unknown>;
  project?: ProjectConfig;
  logger?: Logger;
  /** user:// files the game saves (saveData). Kept across plays; hosts persist it. Default: in memory. */
  userStorage?: UserStorage;
}

/**
 * What a project has loaded: settings, node types (built-in and script classes), scene files for
 * instancing, resource files, the game's user:// saves, and the log. The edited scene (EditorSession) and the running game (GameRunner) both
 * read from one of these; an exported game needs only this and a GameRunner.
 */
export class ScriptHost {
  readonly registry: NodeRegistry;
  readonly logger: Logger;
  project: ProjectConfig;
  /** Known scene files (for instancing), by res:// path. */
  readonly scenes = new Map<string, SceneFile>();
  /** Loaded resource files (SpriteFrames) and sound lengths, shared by the edited scene and the game. */
  readonly resources = new ResourceLibrary();
  /** Script load errors, by res:// path. */
  readonly scriptErrors = new Map<string, string>();
  /** The game's user:// files (saves). Survives stop/play. */
  readonly userStorage: UserStorage;
  /** Exports of loaded scripts by res:// path, so scripts can import each other. */
  private scriptModules: Record<string, unknown> = {};
  /** Compiled code and the project scripts each loaded script imports, to reload importers after an edit. */
  private scriptSources = new Map<string, { code: string; deps: string[] }>();

  constructor(private readonly options: ScriptHostOptions) {
    this.registry = registerBuiltins(new NodeRegistry());
    this.logger = options.logger ?? new Logger();
    this.project = options.project ?? defaultProjectConfig();
    this.userStorage = options.userStorage ?? new UserStorage();
  }

  setProject(config: unknown): void {
    this.project = normalizeProjectConfig(config);
  }

  sceneContext(editMode: boolean): SceneContext {
    return {
      registry: this.registry,
      editMode,
      loadScene: (p) => {
        const s = this.scenes.get(p);
        if (!s) {
          throw new LoomError(
            `Scene "${p}" not found.${didYouMean(p, this.scenes.keys())} Known scenes: ${listOrNone([...this.scenes.keys()])}.`,
          );
        }
        return s;
      },
    };
  }

  /**
   * Registers compiled script code. Returns the new class and the one it replaces (null on first
   * load), so callers can update nodes that use it.
   */
  loadScript(path: string, compiledCjs: string): { ctor: ScriptClass; oldCtor: (new () => Node) | null } {
    try {
      let oldCtor: (new () => Node) | null = null;
      try {
        oldCtor = this.registry.getScript(path) as unknown as new () => Node;
      } catch {
        // First load of this script.
      }
      const { ctor, exports, deps } = loadScriptModule(this.registry, path, compiledCjs, {
        ...this.scriptModules,
        ...this.options.modules,
      });
      this.scriptModules[path] = exports;
      this.scriptSources.set(path, { code: compiledCjs, deps });
      this.scriptErrors.delete(path);
      return { ctor, oldCtor };
    } catch (e) {
      this.scriptErrors.set(path, (e as Error).message);
      throw e;
    }
  }

  /** Compiled code of a loaded script. */
  scriptCode(path: string): string | null {
    return this.scriptSources.get(path)?.code ?? null;
  }

  /** Loaded scripts that import `path`, directly or through other scripts, ordered so each loads after its imports. */
  importersOf(path: string): string[] {
    const affected = new Set<string>();
    let grew = true;
    while (grew) {
      grew = false;
      for (const [p, s] of this.scriptSources) {
        if (p === path || affected.has(p)) continue;
        if (s.deps.some((d) => d === path || affected.has(d))) {
          affected.add(p);
          grew = true;
        }
      }
    }
    // Depth-first over imports, so a script that imports two reloaded scripts (A -> B -> C and A -> C)
    // loads after both of them, whatever order the scripts were first loaded in.
    const out: string[] = [];
    const done = new Set<string>();
    const visit = (p: string): void => {
      if (done.has(p)) return;
      done.add(p);
      for (const d of this.scriptSources.get(p)!.deps) if (affected.has(d)) visit(d);
      out.push(p);
    };
    for (const p of affected) visit(p);
    return out;
  }

  /** Forgets a script (its file was deleted). */
  unloadScript(path: string): void {
    this.registry.unregisterScript(path);
    delete this.scriptModules[path];
    this.scriptSources.delete(path);
    this.scriptErrors.delete(path);
  }

  setScriptError(path: string, message: string): void {
    this.scriptErrors.set(path, message);
  }
}
