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
}

/**
 * What a project has loaded: settings, node types (built-in and script classes), scene files for
 * instancing, and the log. The edited scene (EditorSession) and the running game (GameRunner) both
 * read from one of these; an exported game needs only this and a GameRunner.
 */
export class ScriptHost {
  readonly registry: NodeRegistry;
  readonly logger: Logger;
  project: ProjectConfig;
  /** Known scene files (for instancing), by res:// path. */
  readonly scenes = new Map<string, SceneFile>();
  /** Script load errors, by res:// path. */
  readonly scriptErrors = new Map<string, string>();
  /** Exports of loaded scripts by res:// path, so scripts can import each other. */
  private scriptModules: Record<string, unknown> = {};

  constructor(private readonly options: ScriptHostOptions) {
    this.registry = registerBuiltins(new NodeRegistry());
    this.logger = options.logger ?? new Logger();
    this.project = options.project ?? defaultProjectConfig();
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
      const { ctor, exports } = loadScriptModule(this.registry, path, compiledCjs, {
        ...this.scriptModules,
        ...this.options.modules,
      });
      this.scriptModules[path] = exports;
      this.scriptErrors.delete(path);
      return { ctor, oldCtor };
    } catch (e) {
      this.scriptErrors.set(path, (e as Error).message);
      throw e;
    }
  }

  /** Forgets a script (its file was deleted). */
  unloadScript(path: string): void {
    this.registry.unregisterScript(path);
    delete this.scriptModules[path];
    this.scriptErrors.delete(path);
  }

  setScriptError(path: string, message: string): void {
    this.scriptErrors.set(path, message);
  }
}
