import { LoomError, didYouMean, missingUserFile, parseSceneFile, walk, type LogLevel, type ProjectConfig } from "@loom/runtime";
import type { EditOp } from "./Command";
import type { EditorSession, NodeSpec, PointerButton, PointerKind, PointerTarget, Source } from "./EditorSession";
import { formatTree } from "./format";

export interface RpcRequest {
  id: number;
  method: string;
  params?: Record<string, unknown>;
}

export interface RpcResult {
  /** Agent-readable text. */
  text: string;
  /** Structured data for programmatic callers (the bridge uses this for save/serialize). */
  data?: unknown;
  /** PNG as base64 (no data: prefix). */
  image?: string;
}

/** `ops`: changes the call made to the undo history (even if it then failed), for mirrors of this session. */
export type RpcResponse = { id: number; ok: true; result: RpcResult; ops?: EditOp[] } | { id: number; ok: false; error: string; ops?: EditOp[] };

export interface HostExtras {
  /** Host kind shown in status ("browser" or "headless"). */
  kind: string;
  screenshot?: () => Promise<string>;
  /** Extra status lines from the host UI (the editor reports its selection). */
  describeHost?: () => string[];
}

type Params = Record<string, unknown>;

function str(p: Params, key: string, required = true): string {
  const v = p[key];
  if (v === undefined || v === null) {
    if (required) throw new LoomError(`Missing required parameter "${key}".`);
    return "";
  }
  if (typeof v !== "string") throw new LoomError(`Parameter "${key}" must be a string, got ${JSON.stringify(v)}.`);
  return v;
}
function warningsText(warnings: string[]): string {
  return warnings.length ? `\nWarning: ${warnings.join("\nWarning: ")}` : "";
}

function optStr(p: Params, key: string): string | undefined {
  return p[key] === undefined || p[key] === null ? undefined : str(p, key);
}
function optNum(p: Params, key: string): number | undefined {
  const v = p[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number") throw new LoomError(`Parameter "${key}" must be a number, got ${JSON.stringify(v)}.`);
  return v;
}
function source(p: Params): Source {
  const s = p.source ?? "scene";
  if (s !== "scene" && s !== "game") throw new LoomError(`"source" must be "scene" or "game", got ${JSON.stringify(s)}.`);
  return s;
}

/**
 * What a host method does to the session. The bridge derives everything else from this: which
 * calls go into the replay journal used when the active engine changes ("edit", "game"), which
 * start a new journal ("open"), and after which it refreshes its copy of the scene ("edit", "open").
 *
 * - read: answers questions, changes nothing.
 * - setup: loads project data (settings, scene files, scripts) that the bridge resends itself.
 * - open: replaces the edited scene.
 * - edit: changes the edited scene through a command (undoable).
 * - game: changes the running game or play state.
 */
export type MethodEffect = "read" | "setup" | "open" | "edit" | "game";

/** Every host method and its effect. Adding a method here is what makes it callable. */
export const HOST_METHODS = {
  status: "read",
  set_project: "setup",
  set_scene_file: "setup",
  remove_scene_file: "setup",
  set_resource_file: "setup",
  remove_resource_file: "setup",
  set_audio_lengths: "setup",
  set_user_files: "setup",
  // Writes go to the user:// store, which the bridge persists to disk and resends on every handoff.
  user_data: (p) => (p.action === undefined || p.action === "list" || p.action === "read" ? "read" : "setup"),
  unload_script: "setup",
  load_script: "setup",
  script_error: "setup",
  open_scene: "open",
  new_scene: "open",
  serialize_scene: "read",
  mark_saved: "setup",
  apply_ops: "edit",
  get_tree: "read",
  get_node: "read",
  list_node_types: "read",
  add_node: "edit",
  set_prop: (p) => (p.source === "game" ? "game" : "edit"),
  delete_node: "edit",
  rename_node: "edit",
  reparent_node: "edit",
  instance_scene: "edit",
  attach_script: "edit",
  connect_signal: "edit",
  disconnect_signal: "edit",
  add_to_group: "edit",
  remove_from_group: "edit",
  undo: "edit",
  redo: "edit",
  play: "game",
  stop: "game",
  step: "game",
  send_input: "game",
  get_logs: "read",
  set_debug: "game",
  screenshot: "read",
} satisfies Record<string, MethodEffect | ((params: Params) => MethodEffect)>;

export type HostMethod = keyof typeof HOST_METHODS;

export function isHostMethod(method: string): method is HostMethod {
  return Object.hasOwn(HOST_METHODS, method);
}

/** The effect of one call (set_prop depends on its source). */
export function methodEffect(method: HostMethod, params: Params = {}): MethodEffect {
  const e: MethodEffect | ((params: Params) => MethodEffect) = HOST_METHODS[method];
  return typeof e === "function" ? e(params) : e;
}

/**
 * Dispatches host RPC calls onto an EditorSession. Both the browser player and the headless
 * host use this, so agents see identical behavior either way.
 */
export function createRpcHandler(session: EditorSession, extras: HostExtras) {
  const handlers: Record<HostMethod, (p: Params) => Promise<RpcResult> | RpcResult> = {
    status: () => {
      const lines = [
        `host: ${extras.kind}`,
        `project: ${session.project.name}`,
        `scene: ${session.hasScene ? `${session.scenePath ?? "(unsaved)"} root=${session.sceneRoot.getPath()} nodes=${session.editTree.getNodeCount()}${session.isDirty ? " (unsaved changes)" : ""}` : "(none open)"}`,
        `game: ${session.isPlaying ? `running${session.isManual ? " (manual stepping)" : " (real time)"} frame=${session.gameTree!.physicsFrames}` : "stopped"}`,
        `scripts loaded: ${session.registry.scriptPaths().join(", ") || "(none)"}`,
      ];
      if (session.scriptErrors.size) {
        lines.push("script errors:");
        for (const [p, e] of session.scriptErrors) lines.push(`  ${p}: ${e}`);
      }
      lines.push(`undo: ${session.stack.undoLabel() ?? "(nothing)"}; redo: ${session.stack.redoLabel() ?? "(nothing)"}`);
      lines.push(...(extras.describeHost?.() ?? []));
      return { text: lines.join("\n"), data: { playing: session.isPlaying, scenePath: session.scenePath, dirty: session.hasScene && session.isDirty } };
    },

    set_project: (p) => {
      session.setProject(p.config as ProjectConfig);
      return { text: "Project settings updated." };
    },
    set_resource_file: (p) => {
      const path = str(p, "path");
      const sf = session.resources.setSpriteFrames(path, p.file);
      return { text: `Registered ${path} (${sf.frameNames.length} frames, animations: ${sf.getAnimationNames().join(", ") || "(none)"}).` };
    },
    set_audio_lengths: (p) => {
      const lengths = (p.lengths ?? {}) as Record<string, number | null>;
      for (const [path, len] of Object.entries(lengths)) session.resources.setAudioLength(path, typeof len === "number" ? len : null);
      return { text: `Registered ${Object.keys(lengths).length} sound(s).` };
    },
    remove_resource_file: (p) => {
      const path = str(p, "path");
      return { text: session.resources.delete(path) ? `Forgot ${path}.` : `${path} wasn't loaded.` };
    },
    set_scene_file: (p) => {
      const path = str(p, "path");
      session.scenes.set(path, parseSceneFile(p.file, path));
      return { text: `Registered ${path}.` };
    },
    remove_scene_file: (p) => {
      const path = str(p, "path");
      const wasOpen = session.markSceneFileDeleted(path);
      return { text: wasOpen ? `${path} was deleted on disk. It's still open with unsaved changes: save_scene recreates it, or open another scene.` : `Forgot ${path}.`, data: { wasOpen } };
    },
    user_data: (p) => {
      const action = optStr(p, "action") ?? "list";
      const store = session.userStorage;
      const path = () => str(p, "path");
      switch (action) {
        case "list": {
          const all = store.list();
          return { text: all.length ? all.map((f) => `${f}  (${store.read(f)!.length} B)`).join("\n") : "No user data saved yet (scripts save with saveData).", data: all };
        }
        case "read": {
          const t = store.read(path());
          if (t === null) throw new LoomError(missingUserFile(path(), store));
          return { text: t };
        }
        case "write":
          store.write(path(), str(p, "content"));
          return { text: `Wrote ${path()}. The game reads it with loadData("${path()}").` };
        case "delete":
          if (!store.remove(path())) throw new LoomError(missingUserFile(path(), store));
          return { text: `Deleted ${path()}.` };
        case "clear": {
          const all = store.list();
          for (const f of all) store.remove(f);
          return { text: all.length ? `Deleted ${all.length} user file(s): ${all.join(", ")}.` : "There was no user data." };
        }
        default:
          throw new LoomError(`Unknown user_data action "${action}".${didYouMean(action, ["list", "read", "write", "delete", "clear"])} Actions: list, read, write, delete, clear.`);
      }
    },
    set_user_files: (p) => {
      session.userStorage.replaceAll((p.files as Record<string, string>) ?? {});
      return { text: `Loaded ${session.userStorage.list().length} user file(s).` };
    },
    unload_script: (p) => {
      const path = str(p, "path");
      const users = session.unloadScript(path);
      return {
        text: `Unloaded ${path}.${users.length ? ` Nodes still using it (they keep their current code until the scene reloads; attach another script or delete them): ${users.join(", ")}.` : ""}`,
        data: { users },
      };
    },
    open_scene: (p) => {
      const path = str(p, "path");
      const warnings = session.openScene(path, parseSceneFile(p.file, path));
      // Used when moving an unsaved scene between engines.
      if (p.dirty === true) session.markDirty();
      const tree = session.getTreeText();
      return { text: `Opened ${path}.${warnings.length ? `\nWarnings:\n- ${warnings.join("\n- ")}` : ""}\n${tree}` };
    },
    new_scene: (p) => {
      session.newScene(str(p, "rootType"), str(p, "name"), optStr(p, "path") ?? null);
      return { text: `New scene${session.scenePath ? ` ${session.scenePath}` : ""} with root ${session.sceneRoot.getPath()} (${str(p, "rootType")}). Save it with save_scene.` };
    },
    serialize_scene: () => ({ text: "ok", data: session.serialize() }),
    apply_ops: (p) => {
      if (!Array.isArray(p.ops)) throw new LoomError(`"ops" must be an array of edit ops, got ${JSON.stringify(p.ops)}.`);
      for (const op of p.ops as EditOp[]) session.applyEditOp(op);
      return { text: `Applied ${p.ops.length} edit(s).` };
    },
    mark_saved: (p) => {
      const path = str(p, "path");
      session.markSaved(path, parseSceneFile(p.file, path));
      return { text: `Saved ${path}.` };
    },
    load_script: (p) => {
      const path = str(p, "path");
      const r = session.loadScript(path, str(p, "code"));
      return {
        text: `Loaded ${path}: class ${r.className} extends ${r.base}.${r.replaced ? ` Hot-reloaded ${r.replaced} node(s) in the scene.` : ""}${r.live ? ` Updated ${r.live} node(s) in the running game (state kept; arrow-function handlers update on the next play).` : ""}` +
          (r.reloaded.length ? ` Also reloaded the scripts that import it: ${r.reloaded.join(", ")}.` : "") +
          (r.failed.length ? `\nScripts that import it failed to reload (they keep the old version until fixed):\n- ${r.failed.join("\n- ")}` : ""),
        data: r,
      };
    },
    script_error: (p) => {
      session.setScriptError(str(p, "path"), str(p, "message"));
      return { text: "ok" };
    },

    get_tree: (p) => ({ text: session.getTreeText(optStr(p, "path") ?? ".", optNum(p, "depth"), source(p)) }),
    get_node: (p) => {
      const info = session.getNodeInfo(str(p, "path"), source(p));
      return { text: JSON.stringify(info, null, 2), data: info };
    },
    list_node_types: (p) => ({ text: session.listNodeTypes(optStr(p, "type")) }),

    add_node: (p) => {
      const n = session.addNode(str(p, "parent"), str(p, "type"), optStr(p, "name"), (p.props as Params) ?? {}, {
        ...(optNum(p, "index") === undefined ? {} : { index: optNum(p, "index")! }),
        ...(optStr(p, "script") ? { script: optStr(p, "script")! } : {}),
        ...(p.groups !== undefined ? { groups: p.groups as string[] } : {}),
        ...(p.children !== undefined ? { children: p.children as NodeSpec[] } : {}),
      });
      const warnings: string[] = [];
      walk(n, (d) => void warnings.push(...session.resourceWarnings(d.getPath())));
      if (p.children !== undefined) return { text: `Added:\n${formatTree(n, session.registry, { connections: [] })}${warningsText(warnings)}` };
      const groups = n.getGroups().length ? `, groups ${n.getGroups().join(", ")}` : "";
      return { text: `Added ${n.getPath()} (${n.nativeTypeName}${n.scriptPath ? `, script ${n.scriptPath}` : ""}${groups}).${warningsText(warnings)}` };
    },
    set_prop: (p) => {
      const path = str(p, "path");
      if (p.source === "game") {
        const values = p.props !== undefined ? (p.props as Params) : { [str(p, "prop")]: p.value };
        const set = session.setGameValues(path, values);
        return { text: `Set in the running game only (no undo, not saved, gone on stop): ${session.resolve(path, "game").getPath()} ${set.join(" ")}` };
      }
      const playingNote = session.isPlaying ? ` (Edited the scene; the running game isn't affected. Use source "game" to change it live.)` : "";
      if (p.props !== undefined) {
        session.setProps(path, p.props as Params);
        return { text: `Set ${Object.keys(p.props as Params).join(", ")} on ${session.resolve(path).getPath()}.${playingNote}${warningsText(session.resourceWarnings(path))}` };
      }
      session.setProp(path, str(p, "prop"), p.value);
      const node = session.resolve(path);
      const def = session.registry.getPropDef(node, str(p, "prop"));
      return {
        text: `${node.getPath()}.${def.name} = ${JSON.stringify(session.getNodeInfo(path).props && (session.getNodeInfo(path).props as Params)[def.name])}${playingNote}${warningsText(session.resourceWarnings(path))}`,
      };
    },
    delete_node: (p) => {
      const path = session.resolve(str(p, "path")).getPath();
      session.deleteNode(str(p, "path"));
      return { text: `Deleted ${path}.` };
    },
    rename_node: (p) => {
      const node = session.resolve(str(p, "path"));
      const old = node.getPath();
      session.renameNode(str(p, "path"), str(p, "name"));
      return { text: `Renamed ${old} to ${session.editTree.getNodeById(node.id)!.getPath()}.` };
    },
    reparent_node: (p) => {
      const node = session.resolve(str(p, "path"));
      session.reparentNode(str(p, "path"), str(p, "newParent"), optNum(p, "index"), p.keepGlobalTransform !== false);
      return { text: `Moved to ${session.editTree.getNodeById(node.id)!.getPath()}.` };
    },
    instance_scene: (p) => {
      const n = session.instanceScene(str(p, "parent"), str(p, "scene"), optStr(p, "name"), (p.props as Params) ?? {}, optNum(p, "index"), p.groups as string[] | undefined);
      return { text: `Instanced ${str(p, "scene")} at ${n.getPath()}.` };
    },
    attach_script: (p) => {
      const script = p.script === null ? null : str(p, "script");
      session.attachScript(str(p, "path"), script);
      const n = session.resolve(str(p, "path"));
      return { text: script ? `${n.getPath()} now runs ${script} (class ${session.registry.infoForNode(n).name}).` : `Detached the script from ${n.getPath()}.` };
    },
    connect_signal: (p) => {
      session.connectSignal(str(p, "from"), str(p, "signal"), str(p, "to"), str(p, "method"), p.flags as never);
      return { text: `Connected ${session.resolve(str(p, "from")).getPath()}.${str(p, "signal")} -> ${session.resolve(str(p, "to")).getPath()}.${str(p, "method")}.` };
    },
    disconnect_signal: (p) => {
      session.disconnectSignal(str(p, "from"), str(p, "signal"), str(p, "to"), str(p, "method"));
      return { text: "Disconnected." };
    },
    add_to_group: (p) => {
      session.addToGroup(str(p, "path"), str(p, "group"));
      return { text: `${session.resolve(str(p, "path")).getPath()} is in groups: ${session.resolve(str(p, "path")).getGroups().join(", ")}.` };
    },
    remove_from_group: (p) => {
      session.removeFromGroup(str(p, "path"), str(p, "group"));
      return { text: "Removed." };
    },
    undo: () => ({ text: `Undid: ${session.undo()}.` }),
    redo: () => ({ text: `Redid: ${session.redo()}.` }),

    play: async (p) => {
      const seq = session.logger.lastSeq;
      const manual = p.manual !== false && p.realtime !== true;
      const tree = await session.play({ manual, ...(optStr(p, "scene") ? { scene: optStr(p, "scene")! } : {}) });
      const logs = session.logger.getEntries(seq).filter((e) => e.source !== "play");
      return {
        text:
          `Game running from ${optStr(p, "scene") ?? session.scenePath ?? "the edited scene"} (${manual ? "manual: advance with step" : "real time"}). ` +
          `ready() has run for ${tree.getNodeCount()} nodes (instance contents included).` +
          (logs.length ? `\nLogs:\n${logs.map((e) => `[${e.level}]${e.source ? ` ${e.source}` : ""}: ${e.message}`).join("\n")}` : ""),
      };
    },
    stop: () => ({ text: session.stopGame() ? "Game stopped. The edited scene is unchanged." : "The game wasn't running." }),
    step: (p) => {
      const frames = optNum(p, "frames") ?? 1;
      if (!Number.isInteger(frames) || frames < 0 || frames > 36000) {
        throw new LoomError(`"frames" must be an integer between 0 and 36000 (10 minutes at 60 fps), got ${frames}.`);
      }
      const seq = session.logger.lastSeq;
      const soundSeq = session.gameTree?.soundsPlayed.at(-1)?.seq ?? 0;
      const tree = session.step(frames);
      const lines = [`Advanced ${frames} frame(s): now frame ${tree.physicsFrames}, t=${tree.time.toFixed(2)}s.`];
      const watch = (p.watch as string[] | undefined) ?? [];
      const r = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "number" ? Math.round(x * 100) / 100 : x));
      for (const w of watch) {
        try {
          // "Hud/Score.text": one value. A node path: a summary of its state.
          const last = w.split("/").pop() ?? "";
          if (last.includes(".") && last !== "." && last !== "..") {
            lines.push(`${w} = ${r(session.readGameValue(w))}`);
            continue;
          }
          const info = session.getNodeInfo(w, "game");
          const props = info.props as Params;
          const bits: string[] = [];
          if (props.position !== undefined) bits.push(`pos=${r(props.position)}`);
          if (props.velocity) bits.push(`velocity=${r(props.velocity)}`);
          if (props.text !== undefined) bits.push(`text=${r(props.text)}`);
          if (props.visible === false) bits.push("visible=false");
          if (info.live) bits.push(Object.entries(info.live as Params).map(([k, v]) => `${k}=${r(v)}`).join(" "));
          lines.push(`${info.path}: ${bits.join(" ")}`);
        } catch (e) {
          lines.push(`${w}: ${(e as Error).message}`);
        }
      }
      const sounds = tree.soundsPlayed.filter((s) => s.seq > soundSeq);
      if (sounds.length) lines.push(`Sounds played: ${sounds.slice(-20).map((s) => `f${s.frame} ${s.node} ${s.stream}`).join(", ")}${sounds.length > 20 ? ` (${sounds.length} in all)` : ""}`);
      const logs = session.logger.getEntries(seq);
      if (logs.length) {
        lines.push(`New logs (${logs.length}):`);
        for (const e of logs.slice(-30)) lines.push(`#${e.seq} [${e.level}] f${e.frame}${e.source ? ` ${e.source}` : ""}: ${e.message}${e.count > 1 ? ` (x${e.count})` : ""}`);
      }
      return { text: lines.join("\n") };
    },
    send_input: (p) => {
      if (p.pointer !== undefined) {
        if (p.action !== undefined) throw new LoomError(`Pass either action (a key/button action) or pointer (mouse input), not both. Send them as two calls.`);
        const opts = {
          ...(p.to !== undefined ? { to: p.to as PointerTarget } : {}),
          ...(p.space !== undefined ? { space: p.space as "world" | "screen" } : {}),
          ...(p.button !== undefined ? { button: p.button as PointerButton } : {}),
          ...(p.frames !== undefined ? { frames: p.frames as number } : {}),
        };
        if (p.at === undefined) throw new LoomError(`pointer input needs "at": a node path (e.g. "Hud/Start") or a position [x, y].`);
        return { text: session.sendPointer(p.pointer as PointerKind, p.at as PointerTarget, opts) };
      }
      if (p.action === undefined) {
        throw new LoomError(`send_input needs either action (e.g. {"action": "jump"}) or pointer (e.g. {"pointer": "click", "at": "Hud/Start"}).`);
      }
      const action = str(p, "action");
      const pressed = p.pressed !== false;
      session.sendInput(action, pressed);
      return { text: `${pressed ? "Pressed" : "Released"} "${action}" (applies on the next frame).` };
    },
    get_logs: (p) => ({ text: session.getLogs(optNum(p, "since") ?? 0, optStr(p, "level") as LogLevel | undefined) }),
    set_debug: (p) => {
      const on = p.collisions !== false;
      session.editTree.debugCollisions = on;
      if (session.gameTree) session.gameTree.debugCollisions = on;
      return { text: `Collision shapes ${on ? "shown" : "hidden"}.` };
    },
    screenshot: async () => {
      if (!extras.screenshot) {
        throw new LoomError(
          "Screenshots need a browser tab. Open the editor URL from get_status in Chrome or Edge; the bridge will route calls to it.",
        );
      }
      const image = await extras.screenshot();
      return { text: `Screenshot of ${session.isPlaying ? "the running game" : "the edited scene"} (${session.cameraInfo()}).`, image };
    },
  };

  return async (req: RpcRequest): Promise<RpcResponse> => {
    if (!isHostMethod(req.method)) {
      return { id: req.id, ok: false, error: `Unknown host method "${req.method}".${didYouMean(req.method, Object.keys(HOST_METHODS))}` };
    }
    const h = handlers[req.method];
    // Collect the ops this call makes (handlers that edit do so before their first await).
    const ops: EditOp[] = [];
    const off = session.onEditOp((op) => ops.push(op));
    let pending: Promise<RpcResult> | RpcResult;
    try {
      pending = h(req.params ?? {});
    } catch (e) {
      pending = Promise.reject(e);
    } finally {
      off();
    }
    try {
      const result = await pending;
      return { id: req.id, ok: true, result, ...(ops.length ? { ops } : {}) };
    } catch (e) {
      return { id: req.id, ok: false, error: e instanceof Error ? e.message : String(e), ...(ops.length ? { ops } : {}) };
    }
  };
}
