import { ScriptTypeChecker } from "./typecheck";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { audioLength, didYouMean, isAudioPath, isSpriteFramesPath, listOrNone, parseSceneFile, parseSpriteFrames, PROJECT_FILE, stableStringify, type SceneFile } from "@loom/runtime";
import { methodEffect, type HostMethod, type RpcResult } from "@loom/commands";
import { WebSocketServer } from "ws";
import { BrowserHost, HeadlessHost, InProcessHost, type HeadlessEngine, type Host } from "./hosts";
import { exportWeb } from "./export";
import { AssetLibrary, packStrip, type AssetFetcher } from "./library";
import { peak, pixelSprite, renderSfx, SFX_DEFAULTS, SFX_PRESETS, sfxPreset, svgToPng, wavFile, type SfxParams, type SfxPreset } from "./procedural";
import { buildSpriteFrames, decodePng, encodePng, parseAtlas, pngSize, previewImage, previewSpriteFrames, type AnimationSpec } from "./assets";
import { compileScript, Project, ProjectError } from "./project";

export interface BridgeOptions {
  projectDir: string;
  port?: number;
  /** Folder with the built player (index.html). Defaults to ../../player/dist next to this file. */
  playerDir?: string;
  /** Folder with the built editor, served at / (the player moves to /play/). Defaults to ../../editor/dist. */
  editorDir?: string;
  /** Serve HTTP/WebSocket for browser players (off in some tests). */
  serve?: boolean;
  watch?: boolean;
  /** How long the headless engine may take for one call before it counts as hung and restarts (ms). Default 20000. */
  engineTimeoutMs?: number;
  /**
   * Where the headless engine runs. "worker" (default): a worker thread, restarted when a script
   * hangs. "inProcess": on this thread, so callers can reach `host.session` directly (the
   * benchmark grader); a script stuck in an endless loop then freezes the process.
   */
  engine?: "worker" | "inProcess";
  /** Downloads asset library files (tests pass a local one). */
  assetFetcher?: AssetFetcher;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".ts": "text/plain; charset=utf-8",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
};

/**
 * Connects agents (MCP tools) to the engine. Owns the project folder (files, script compilation,
 * scene saving) and forwards engine calls to the active host: the most recently connected browser
 * player, or the headless engine (a worker thread) when no browser is connected.
 */
export class Bridge {
  readonly project: Project;
  private readonly headless: HeadlessEngine;
  private browser: BrowserHost | null = null;
  private server: Server | null = null;
  private wss: WebSocketServer | null = null;
  port = 0;
  private hasEditor = false;
  /** Last known scene state, used to move the open scene between hosts. */
  private snapshot: { path: string | null; file: SceneFile | null; dirty: boolean } = { path: null, file: null, dirty: false };
  private compiled = new Map<string, string>();
  private ready: Promise<void>;
  private portWarnings: string[] = [];
  /** Host calls since the scene was opened, replayed when the active host changes (keeps undo + running game). */
  readonly library: AssetLibrary;
  private journal: { method: HostMethod; params: Record<string, unknown> }[] = [];
  private notices: string[] = [];
  /** The editor UI changed the scene itself, so replaying the journal wouldn't reproduce it. */
  private journalStale = false;
  /** A host handoff in progress. */
  private switching: Promise<unknown> | null = null;
  /** Reloading a restarted headless engine. */
  private restoring = false;
  private filesTimer: NodeJS.Timeout | null = null;
  private typeCheckTimer: NodeJS.Timeout | null = null;
  private typeChecker: ScriptTypeChecker | null = null;
  private readonly typeErrors = new Map<string, string[]>();
  private readonly startedAt = new Date().toISOString();
  private log = (msg: string) => process.stderr.write(`[loom] ${msg}\n`);

  constructor(private readonly options: BridgeOptions) {
    this.project = new Project(options.projectDir);
    this.headless =
      options.engine === "inProcess"
        ? new InProcessHost()
        : new HeadlessHost(options.engineTimeoutMs === undefined ? {} : { timeoutMs: options.engineTimeoutMs });
    this.headless.onRestart = (method) => this.onHeadlessRestart(method);
    // The headless engine's saves go straight to the project's .loom/user folder.
    this.headless.onUserFile = (p, t) => this.persistUserFile(p, t);
    this.library = new AssetLibrary(options.assetFetcher);
    this.project.onWrite = (p) => this.notifyFilesChanged(p);
    this.ready = this.init();
  }

  get host(): Host {
    return this.browser && !this.browser.closed ? this.browser : this.headless;
  }

  get url(): string | null {
    return this.port ? `http://localhost:${this.port}/` : null;
  }

  private async init(): Promise<void> {
    await this.syncHost(this.headless);
    if (this.project.config.mainScene && this.project.exists(this.project.config.mainScene)) {
      try {
        const path = this.project.config.mainScene;
        const params = { path, file: JSON.parse(this.project.read(path)) };
        await this.host.call("open_scene", params);
        this.record("open_scene", params);
        await this.refreshSnapshot();
      } catch (e) {
        this.log(`Couldn't open main scene: ${(e as Error).message}`);
      }
    }
    if (this.options.serve !== false) await this.listen(this.options.port ?? 7357);
    if (this.options.watch !== false) {
      this.project.watch((p, deleted) => {
        this.notifyFilesChanged(p);
        void (deleted ? this.onFileDeleted(p) : this.onFileChanged(p));
      });
    }
    // Type-check existing scripts in the background so get_status can list problems.
    this.typeCheckTimer = setTimeout(() => {
      for (const s of this.project.scripts()) {
        const r = this.typeCheckReport(s);
        if (this.typeErrors.has(s)) this.log(`${s}:${r}`);
      }
    }, 0).unref?.();
  }

  /** The headless worker hung and was replaced: load the project and the scene into the new one. */
  private onHeadlessRestart(method: string): void {
    this.log(`The headless engine hung during "${method}" and was restarted.`);
    if (this.restoring) {
      // It hung again while reloading (e.g. a script loops at load time): leave it empty.
      this.notices.push("The headless engine hung again while reloading the project, so it was left empty. Fix the looping script, then open_scene.");
      return;
    }
    if (this.host !== this.headless) return;
    this.restoring = true;
    const run = (async () => {
      await this.syncHost(this.headless);
      const moved = await this.moveSessionTo(this.headless, false);
      this.notices.push(`The headless engine was restarted after "${method}" hung (${moved}).`);
    })()
      .catch((e: unknown) => this.log(`Reloading the restarted headless engine failed: ${(e as Error).message}`))
      .finally(() => {
        this.restoring = false;
      });
    this.switching = run;
    void run.finally(() => {
      if (this.switching === run) this.switching = null;
    });
  }

  whenReady(): Promise<void> {
    return this.ready;
  }

  // ------------------------------------------------------------------ host sync

  /** Loads project settings, all scenes and all scripts into a host. */
  private async syncHost(host: Host): Promise<string[]> {
    const problems: string[] = [];
    await host.call("set_project", { config: this.project.config });
    await host.call("set_user_files", { files: this.project.readUserFiles() });
    await host.call("set_audio_lengths", { lengths: this.project.audioLengths() });
    for (const r of this.project.resourceFiles()) {
      try {
        await host.call("set_resource_file", { path: r, file: JSON.parse(this.project.read(r)) });
      } catch (e) {
        problems.push(`${r}: ${(e as Error).message}`);
      }
    }
    for (const s of this.project.scenes()) {
      try {
        await host.call("set_scene_file", { path: s, file: JSON.parse(this.project.read(s)) });
      } catch (e) {
        problems.push(`${s}: ${(e as Error).message}`);
      }
    }
    problems.push(...(await this.loadAllScripts(host)));
    return problems;
  }

  /** Compiles and loads every script, retrying so scripts that import each other load in order. */
  private async loadAllScripts(host: Host): Promise<string[]> {
    let pending = this.project.scripts();
    const errors = new Map<string, string>();
    for (let pass = 0; pass < 5 && pending.length; pass++) {
      const next: string[] = [];
      for (const s of pending) {
        try {
          const code = this.compiled.get(s) ?? (await compileScript(s, this.project.read(s))).code;
          this.compiled.set(s, code);
          await host.call("load_script", { path: s, code });
          errors.delete(s);
        } catch (e) {
          errors.set(s, (e as Error).message);
          next.push(s);
        }
      }
      if (next.length === pending.length) break;
      pending = next;
    }
    for (const [s, msg] of errors) await host.call("script_error", { path: s, message: msg }).catch(() => {});
    return [...errors].map(([s, m]) => `${s}: ${m}`);
  }

  private async refreshSnapshot(): Promise<void> {
    try {
      const st = await this.host.call("status");
      const data = st.data as { scenePath: string | null; dirty: boolean };
      const ser = await this.host.call("serialize_scene");
      this.snapshot = { path: data.scenePath, file: ser.data as SceneFile, dirty: data.dirty };
    } catch {
      // No scene open.
    }
  }

  private async attachBrowser(host: BrowserHost): Promise<void> {
    const prev = this.browser;
    await this.refreshSnapshot();
    const problems = await this.syncHost(host);
    const moved = await this.moveSessionTo(host, true);
    this.browser = host;
    host.onEdited = (snap) => this.onTabEdited(snap);
    this.notices.push(`The ${host.label} connected and is now the active engine (${moved}).`);
    host.onClose = () => {
      if (this.browser !== host) return;
      this.browser = null;
      this.log(`The ${host.label} disconnected; using the headless engine.`);
      // Tool calls wait for the handoff so they don't see a half-moved scene.
      this.switching = this.moveSessionTo(this.headless, false).then(
        (m) => this.notices.push(`The ${host.label} disconnected; the headless engine took over (${m}). screenshot needs a browser tab.`),
        () => {},
      );
      void this.switching.finally(() => (this.switching = null));
    };
    if (prev && prev !== host) {
      prev.notify({ type: "superseded" });
      prev.onClose = null;
      prev.close();
    }
    this.log(`Connected: ${host.label}.${problems.length ? ` Problems: ${problems.join("; ")}` : ""}`);
  }

  // ------------------------------------------------------------------ HTTP + WebSocket

  private async listen(startPort: number): Promise<void> {
    const playerDir = this.options.playerDir ?? defaultAppDir("player");
    const editorDir = this.options.editorDir ?? defaultAppDir("editor");
    this.hasEditor = existsSync(path.join(editorDir, "index.html"));
    for (let port = startPort; port < startPort + 20; port++) {
      const server = createServer((req, res) => this.serveHttp(req, res, playerDir, editorDir));
      const ok = await new Promise<boolean>((resolve) => {
        server.once("error", () => resolve(false));
        server.listen(port, "127.0.0.1", () => resolve(true));
      });
      if (!ok) {
        this.portWarnings.push(await describeBusyPort(port));
        continue;
      }
      this.server = server;
      this.port = port;
      this.wss = new WebSocketServer({ server, path: "/ws" });
      this.wss.on("connection", (socket, req) => {
        const client = new URL(req.url ?? "/", "http://localhost").searchParams.get("client") === "editor" ? "editor" : "player";
        const host = new BrowserHost(socket, browserLabel(req.headers["user-agent"] ?? "", client));
        // Requests (file list, save) may come before the tab becomes the active engine.
        host.onRequest = (method, params) => this.handleTabRequest(method, params);
        this.attachBrowser(host).catch((e) => {
          this.log(`The ${host.label} failed to initialize: ${(e as Error).message}`);
          host.close();
        });
      });
      for (const w of this.portWarnings) this.log(w);
      if (this.portWarnings.length) this.log(`Your browser tab must use ${this.url} to see this bridge's changes (hot reload, edits).`);
      this.log(
        this.hasEditor
          ? `Editor: ${this.url}  Player: ${this.url}play/  (project ${this.project.root})`
          : `Player: ${this.url}  (project ${this.project.root}; build the editor with "pnpm build" to get it at /)`,
      );
      return;
    }
    this.log(`Couldn't find a free port in ${startPort}-${startPort + 19}; the browser editor and player are disabled.`);
  }

  private serveHttp(req: IncomingMessage, res: ServerResponse, playerDir: string, editorDir: string): void {
    const url = new URL(req.url ?? "/", "http://localhost");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "no-store");
    if (url.pathname === "/__loom") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ loom: true, pid: process.pid, project: this.project.root, startedAt: this.startedAt }));
      return;
    }
    if (url.pathname === "/favicon.ico") {
      res.writeHead(204);
      res.end();
      return;
    }
    let file: string | null = null;
    if (url.pathname.startsWith("/res/")) {
      try {
        file = this.project.toFs(`res://${decodeURIComponent(url.pathname.slice(5))}`);
      } catch {
        file = null;
      }
    } else {
      // The editor lives at / and the bare player at /play/ (the player is at / if the editor isn't built).
      const toPlayer = url.pathname === "/play" || url.pathname.startsWith("/play/") || !this.hasEditor;
      if (url.pathname === "/play") {
        res.writeHead(302, { Location: "/play/" + url.search });
        res.end();
        return;
      }
      const dir = toPlayer ? playerDir : editorDir;
      const sub = toPlayer && url.pathname.startsWith("/play/") ? url.pathname.slice("/play".length) : url.pathname;
      const rel = sub === "/" ? "index.html" : decodeURIComponent(sub.slice(1));
      const candidate = path.join(dir, rel);
      if (candidate.startsWith(dir)) file = candidate;
    }
    if (!file || !existsSync(file) || statSync(file).isDirectory()) {
      if ((url.pathname === "/" || url.pathname === "/play/") && !existsSync(path.join(playerDir, "index.html"))) {
        res.writeHead(500, { "Content-Type": "text/plain" });
        res.end(`Loom isn't built. Run "pnpm build" in the Loom repo (looked in ${playerDir}).`);
        return;
      }
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
      return;
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream" });
    if (this.hasEditor && file === path.join(editorDir, "index.html")) {
      // Tells the editor it's served by a bridge (without it, the editor opens local folders).
      res.end(readFileSync(file, "utf8").replace("</head>", "<script>window.__LOOM_BRIDGE__ = true;</script></head>"));
      return;
    }
    res.end(readFileSync(file));
  }

  // ------------------------------------------------------------------ file changes

  private async onFileDeleted(resPath: string): Promise<void> {
    try {
      const r = await this.forgetFile(resPath);
      if (r.notice) this.notices.push(resPath.endsWith(".ts") ? `${resPath} was deleted on disk. ${r.text}` : r.text);
      if (r.text) this.log(r.text);
    } catch (e) {
      this.log(`${resPath}: ${(e as Error).message}`);
    }
  }

  /** Drops a deleted file from the engine: unloads a script, forgets a scene. */
  private async forgetFile(resPath: string): Promise<{ text: string; notice: boolean }> {
    if (resPath.endsWith(".ts") && !resPath.endsWith(".d.ts")) {
      this.compiled.delete(resPath);
      this.typeErrors.delete(resPath);
      this.typeChecker?.touch(resPath);
      const r = await this.host.call("unload_script", { path: resPath });
      return { text: r.text, notice: true };
    }
    if (isSpriteFramesPath(resPath) || isAudioPath(resPath)) {
      return { text: (await this.host.call("remove_resource_file", { path: resPath })).text, notice: false };
    }
    if (resPath.endsWith(".scene.json")) {
      const r = await this.host.call("remove_scene_file", { path: resPath });
      const wasOpen = (r.data as { wasOpen?: boolean }).wasOpen === true;
      if (wasOpen) await this.refreshSnapshot();
      return { text: r.text, notice: wasOpen };
    }
    return { text: "", notice: false };
  }

  /** Deletes a project file and drops it from the engine (delete_file). */
  async deleteFile(resPathIn: string): Promise<string> {
    const resPath = this.project.toRes(resPathIn);
    if (resPath === `res://${PROJECT_FILE}`) {
      throw new ProjectError(`${PROJECT_FILE} defines the project and can't be deleted. Change settings with write_file or edit_file.`);
    }
    if (resPath === this.project.config.mainScene) {
      throw new ProjectError(
        `${resPath} is the project's main scene (what runs first). Make another scene main first (new_scene with main: true, or set mainScene in ${PROJECT_FILE}), then delete it.`,
      );
    }
    this.project.remove(resPath);
    const r = await this.forgetFile(resPath);
    return `Deleted ${resPath}.${r.text && !r.text.startsWith("Forgot") ? ` ${r.text}` : ""}`;
  }

  private async onFileChanged(resPath: string): Promise<void> {
    try {
      if (resPath === `res://${PROJECT_FILE}`) {
        this.project.config = this.project.readConfig();
        await this.host.call("set_project", { config: this.project.config });
        this.log(`Reloaded ${PROJECT_FILE}.`);
      } else if (resPath.endsWith(".ts") && !resPath.endsWith(".d.ts")) {
        await this.reloadScript(resPath, this.project.read(resPath));
        this.log(`Reloaded ${resPath}.${this.typeCheckReport(resPath)}`);
      } else if (isAudioPath(resPath)) {
        await this.registerSound(resPath);
      } else if (isSpriteFramesPath(resPath)) {
        const file = parseSpriteFrames(this.project.read(resPath), resPath).file;
        this.log((await this.host.call("set_resource_file", { path: resPath, file })).text);
      } else if (resPath.endsWith(".scene.json")) {
        const file = parseSceneFile(this.project.read(resPath), resPath);
        await this.host.call("set_scene_file", { path: resPath, file });
        const st = (await this.host.call("status")).data as { scenePath: string | null; dirty: boolean };
        if (st.scenePath === resPath && !st.dirty) {
          await this.host.call("open_scene", { path: resPath, file });
          this.record("open_scene", { path: resPath, file });
          await this.refreshSnapshot();
          this.log(`Reopened ${resPath} after it changed on disk.`);
        }
      }
    } catch (e) {
      this.log(`${resPath}: ${(e as Error).message}`);
    }
  }

  private async reloadScript(resPath: string, source: string): Promise<RpcResult> {
    let code: string;
    try {
      code = (await compileScript(resPath, source)).code;
    } catch (e) {
      await this.host.call("script_error", { path: resPath, message: (e as Error).message }).catch(() => {});
      throw e;
    }
    this.compiled.set(resPath, code);
    return this.host.call("load_script", { path: resPath, code });
  }

  // ------------------------------------------------------------------ operations used by tools

  /**
   * Forwards an engine call to the active host. What the call does (HOST_METHODS) decides whether
   * it is journaled for handoffs and whether the scene snapshot is refreshed afterwards.
   */
  async call(method: HostMethod, params: Record<string, unknown> = {}): Promise<RpcResult> {
    await this.ready;
    if (this.switching) await this.switching;
    const r = await this.callActive(method, params);
    this.record(method, params);
    const effect = methodEffect(method, params);
    if (effect === "edit" || effect === "open") await this.refreshSnapshot();
    return r;
  }

  /** Calls the active host; if a browser tab closes mid-call, retries once on the engine that takes over. */
  private async callActive(method: HostMethod, params: Record<string, unknown> = {}): Promise<RpcResult> {
    const host = this.host;
    try {
      return await host.call(method, params);
    } catch (e) {
      if (host.kind !== "browser" || !(host as BrowserHost).closed) throw e;
      await new Promise((r) => setTimeout(r, 0));
      if (this.switching) await this.switching;
      return this.host.call(method, params);
    }
  }

  private record(method: HostMethod, params: Record<string, unknown>): void {
    const effect = methodEffect(method, params);
    if (effect === "open") {
      this.journal = [{ method, params }];
      this.journalStale = false;
    } else if ((effect === "edit" || effect === "game") && this.journal.length) this.journal.push({ method, params });
  }

  /** Messages for the agent about things that happened between tool calls (host switches). */
  takeNotices(): string[] {
    const n = this.notices;
    this.notices = [];
    return n;
  }

  /**
   * Rebuilds the session on another host by replaying everything since the scene was opened, so
   * undo history and a stepped game carry over. Falls back to the scene snapshot if replay fails.
   */
  private async moveSessionTo(host: Host, toBrowser: boolean): Promise<string> {
    await host.call("stop").catch(() => {});
    const realtime = this.journal.some((j) => j.method === "play" && j.params.manual === false);
    if (this.journal.length && !this.journalStale) {
      try {
        for (const j of this.journal) {
          const params = !toBrowser && j.method === "play" ? { ...j.params, manual: true } : j.params;
          await host.call(j.method, params);
        }
        const playing = this.journal.some((j) => j.method === "play") && this.journal.findLast((j) => j.method === "play" || j.method === "stop")?.method === "play";
        return `scene, undo history${playing ? (realtime && !toBrowser ? " and the game (restarted: a real-time run can't be replayed)" : " and the running game") : ""} carried over`;
      } catch (e) {
        this.log(`Replay on the new host failed (${(e as Error).message}); falling back to the saved snapshot.`);
      }
    }
    if (this.snapshot.file) {
      await host.call("open_scene", { path: this.snapshot.path ?? "res://(unsaved).scene.json", file: this.snapshot.file, dirty: this.snapshot.dirty });
      if (!this.snapshot.dirty && this.snapshot.path) await host.call("mark_saved", { path: this.snapshot.path, file: this.snapshot.file });
      this.journal = [];
      this.journalStale = false;
      return "scene carried over, but undo history and any running game were reset";
    }
    return "no scene was open";
  }

  async status(): Promise<string> {
    await this.ready;
    if (this.switching) await this.switching;
    const st = await this.callActive("status");
    const connected = this.browser && !this.browser.closed;
    const lines = [
      `Loom MCP bridge. Project folder: ${this.project.root}`,
      !this.url
        ? "Browser: disabled"
        : `Browser: ${this.hasEditor ? `editor at ${this.url} (game-only view at ${this.url}play/)` : `player at ${this.url}`}. ${
            connected
              ? `Connected (${this.browser!.label}): tools run in the browser${this.browser!.label.includes("editor") ? " and the human sees your edits live" : ""}.`
              : "Not connected: open it in Chrome/Edge to see the game and enable screenshots."
          }`,
      `Active engine: ${this.host.label}`,
      st.text,
    ];
    if (this.typeErrors.size) {
      const all = [...this.typeErrors.values()].flat();
      lines.push(`Type errors (${all.length}):`, ...all.slice(0, 5).map((e) => e.split("\n")[0]!));
      if (all.length > 5) lines.push(`…and ${all.length - 5} more.`);
    }
    return lines.join("\n");
  }

  async writeScript(resPathIn: string, source: string): Promise<string> {
    const resPath = this.project.toRes(resPathIn);
    if (!resPath.endsWith(".ts")) throw new ProjectError(`Scripts must be .ts files (got ${resPath}).`);
    let compileError: string | null = null;
    let code = "";
    try {
      code = (await compileScript(resPath, source)).code;
    } catch (e) {
      compileError = (e as Error).message;
    }
    this.project.write(resPath, source);
    if (compileError) {
      await this.host.call("script_error", { path: resPath, message: compileError }).catch(() => {});
      throw new ProjectError(`Saved ${resPath}, but it doesn't compile:\n${compileError}`);
    }
    this.compiled.set(resPath, code);
    const r = await this.call("load_script", { path: resPath, code });
    // Rebuilt nodes can serialize differently (e.g. a prop whose default changed).
    await this.refreshSnapshot();
    return `Saved ${resPath}. ${r.text}${this.typeCheckReport(resPath)}`;
  }

  /** Methods of a built-in node type, from the engine's type declarations ("" if unavailable). */
  describeApi(typeName: string): string {
    this.typeChecker ??= new ScriptTypeChecker(this.project);
    try {
      return this.typeChecker.describeApi(typeName) ?? "";
    } catch {
      return "";
    }
  }

  /** Type-checks a script and returns text to append to a tool result ("" when clean). */
  private typeCheckReport(resPath: string): string {
    this.typeChecker ??= new ScriptTypeChecker(this.project);
    this.typeChecker.touch(resPath);
    let errors: string[];
    try {
      errors = this.typeChecker.check(resPath);
    } catch (e) {
      return `\n(Type check failed to run: ${(e as Error).message})`;
    }
    if (!errors.length) {
      this.typeErrors.delete(resPath);
      return this.typeChecker.available ? " Type check: OK." : "";
    }
    this.typeErrors.set(resPath, errors);
    const shown = errors.slice(0, 10).join("\n");
    const more = errors.length > 10 ? `\n…and ${errors.length - 10} more.` : "";
    return `\nBut it has ${errors.length} type error(s). It loaded, but this code will likely fail or misbehave when it runs. Fix with write_script:\n${shown}${more}`;
  }

  /** Applies exact find/replace edits to a project file, then saves it like write_file (scripts compile and reload). */
  async editFile(resPathIn: string, edits: { find: string; replace: string }[]): Promise<string> {
    const resPath = this.project.toRes(resPathIn);
    let text = this.project.read(resPath);
    edits.forEach((e, i) => {
      if (!e.find) throw new ProjectError(`Edit ${i + 1}: "find" is empty.`);
      const count = text.split(e.find).length - 1;
      if (count === 0) {
        const first = e.find.split("\n")[0]!.trim();
        const line = first ? text.split("\n").findIndex((l) => l.includes(first)) : -1;
        const hint = line >= 0 ? ` Its first line appears at line ${line + 1}: "${text.split("\n")[line]!.trim()}"; check whitespace and the following lines.` : " Use read_file to see the current text.";
        throw new ProjectError(`Edit ${i + 1}: the find text isn't in ${resPath} (nothing was changed).${hint}`);
      }
      if (count > 1) throw new ProjectError(`Edit ${i + 1}: the find text appears ${count} times in ${resPath}; include more surrounding text so it matches once (nothing was changed).`);
      text = text.replace(e.find, () => e.replace);
    });
    const r = await this.writeFile(resPath, text);
    return `Applied ${edits.length} edit(s). ${r}`;
  }

  async writeFile(resPathIn: string, content: string): Promise<string> {
    const resPath = this.project.toRes(resPathIn);
    if (resPath.endsWith(".ts")) return this.writeScript(resPath, content);
    if (resPath.endsWith(".scene.json")) {
      const file = parseSceneFile(content, resPath);
      this.project.write(resPath, stableStringify(file));
      await this.call("set_scene_file", { path: resPath, file });
      return `Saved ${resPath} (${file.nodes.length} node entries; an instance counts as one). It's available for instance_scene and open_scene.`;
    }
    if (isSpriteFramesPath(resPath)) {
      const sf = parseSpriteFrames(content, resPath);
      this.project.write(resPath, stableStringify(sf.file));
      const r = await this.call("set_resource_file", { path: resPath, file: sf.file });
      return `Saved ${resPath}. ${r.text}`;
    }
    if (resPath === `res://${PROJECT_FILE}`) {
      JSON.parse(content);
      this.project.write(resPath, content);
      this.project.config = this.project.readConfig();
      await this.call("set_project", { config: this.project.config });
      return `Saved ${resPath} and applied the new project settings.`;
    }
    this.project.write(resPath, content);
    return `Saved ${resPath}.`;
  }

  async openScene(resPathIn: string, discardChanges = false): Promise<string> {
    const resPath = this.project.toRes(resPathIn);
    if (!discardChanges) {
      const st = (await this.call("status")).data as { scenePath: string | null; dirty: boolean };
      if (st.dirty && st.scenePath !== resPath) {
        throw new ProjectError(
          `The open scene ${st.scenePath ?? "(unsaved)"} has unsaved changes. Call save_scene first, or pass discardChanges: true.`,
        );
      }
    }
    const file = parseSceneFile(this.project.read(resPath), resPath);
    const r = await this.call("open_scene", { path: resPath, file });
    return r.text;
  }

  async newScene(resPathIn: string, rootType: string, rootName: string, discardChanges = false, main?: boolean): Promise<string> {
    const resPath = this.project.toRes(resPathIn);
    if (!resPath.endsWith(".scene.json")) throw new ProjectError(`Scene files must end in .scene.json (got ${resPath}).`);
    if (this.project.exists(resPath)) throw new ProjectError(`${resPath} already exists. Use open_scene to edit it, or pick another path.`);
    if (!discardChanges) {
      const st = (await this.call("status")).data as { scenePath: string | null; dirty: boolean };
      if (st.dirty) throw new ProjectError(`The open scene ${st.scenePath ?? "(unsaved)"} has unsaved changes. Call save_scene first, or pass discardChanges: true.`);
    }
    await this.call("new_scene", { rootType, name: rootName, path: resPath });
    await this.saveScene(resPath);
    if (main ?? !this.project.config.mainScene) {
      this.project.config.mainScene = resPath;
      const raw = JSON.parse(this.project.read(`res://${PROJECT_FILE}`));
      raw.mainScene = resPath;
      this.project.write(`res://${PROJECT_FILE}`, stableStringify(raw));
      await this.call("set_project", { config: this.project.config });
      return `Created ${resPath} with root /${rootName} (${rootType}) and made it the project's main scene.`;
    }
    return `Created ${resPath} with root /${rootName} (${rootType}).`;
  }

  async saveScene(resPathIn?: string): Promise<string> {
    const st = (await this.call("status")).data as { scenePath: string | null };
    const target = resPathIn ? this.project.toRes(resPathIn) : st.scenePath;
    if (!target) throw new ProjectError("This scene has never been saved; pass a path like res://scenes/Main.scene.json.");
    if (!target.endsWith(".scene.json")) throw new ProjectError(`Scene files must end in .scene.json (got ${target}).`);
    const file = (await this.call("serialize_scene")).data as SceneFile;
    this.project.write(target, stableStringify(file));
    await this.call("mark_saved", { path: target, file });
    await this.call("set_scene_file", { path: target, file });
    return `Saved ${target} (${file.nodes.length} node entries, where an instance counts as one; ${file.connections.length} connections).`;
  }

  /** Tells the host a sound file's length (AudioStreamPlayer uses it for `finished`). */
  async registerSound(resPath: string): Promise<void> {
    await this.host.call("set_audio_lengths", { lengths: { [resPath]: audioLength(this.project.readBytes(resPath)) } });
  }

  /** Writes a SpriteFrames file for an image (grid, atlas file or named frames, plus animations). */
  async createSpriteFrames(args: {
    path: string;
    image: string;
    grid?: { frameSize: [number, number]; margin?: [number, number]; spacing?: [number, number] };
    atlas?: string;
    frames?: Record<string, [number, number, number, number]>;
    animations?: Record<string, AnimationSpec>;
  }): Promise<string> {
    const resPath = this.project.toRes(args.path);
    if (!isSpriteFramesPath(resPath)) throw new ProjectError(`SpriteFrames files end in .frames.json (got ${resPath}). Try ${resPath.replace(/(\.[a-z]+)?$/i, ".frames.json")}.`);
    const image = this.project.toRes(args.image);
    const size = pngSize(this.project.readBytes(image));
    if (!size) throw new ProjectError(`${image} isn't a PNG. Sprite sheets must be PNG images.`);
    const atlasFrames = args.atlas ? parseAtlas(this.project.read(args.atlas), this.project.toRes(args.atlas)) : undefined;
    const sf = buildSpriteFrames(
      {
        image,
        ...(args.grid ? { grid: args.grid } : {}),
        ...(atlasFrames ? { atlasFrames } : {}),
        ...(args.frames ? { frames: args.frames } : {}),
        ...(args.animations ? { animations: args.animations } : {}),
      },
      size,
      resPath,
    );
    const r = await this.writeFile(resPath, stableStringify(sf.file));
    const grid = sf.file.grid;
    const anims = sf.getAnimationNames();
    return [
      r,
      grid ? `Grid: ${grid.columns}x${grid.rows} cells of ${grid.frameSize[0]}x${grid.frameSize[1]} px, named "0".."${grid.columns * grid.rows - 1}" row by row.` : "",
      sf.file.frames ? `Named frames: ${listOrNone(Object.keys(sf.file.frames), 40)}.` : "",
      anims.length ? `Animations: ${anims.map((a) => `${a} [${sf.getAnimation(a).frames.join(", ")}]`).join("; ")}.` : "",
      `Use it: add_node AnimatedSprite2D with props {"spriteFrames": "${resPath}"${anims.length ? `, "animation": "${anims[0]}", "autoplay": "${anims[0]}"` : ""}}, or a Sprite2D with texture "${resPath}#${sf.frameNames[0]}". Check it with preview_asset.`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  /** Image preview of a PNG or SpriteFrames file (sheet with frames outlined, one frame, or an animation strip). */
  previewAsset(args: { path: string; frame?: string; animation?: string; maxSize?: number }): { text: string; image: string } {
    const resPath = this.project.toRes(args.path);
    const maxSize = Math.min(1024, Math.max(64, args.maxSize ?? 256));
    if (isSpriteFramesPath(resPath)) {
      const sf = parseSpriteFrames(this.project.read(resPath), resPath);
      const bmp = decodePng(this.project.readBytes(sf.image), sf.image);
      const p = previewSpriteFrames(sf, bmp, { maxSize, ...(args.frame !== undefined ? { frame: args.frame } : {}), ...(args.animation !== undefined ? { animation: args.animation } : {}) });
      return { text: p.text, image: p.png.toString("base64") };
    }
    if (args.frame !== undefined || args.animation !== undefined) throw new ProjectError(`frame and animation only apply to SpriteFrames files (.frames.json); ${resPath} is a plain file.`);
    if (!/\.png$/i.test(resPath)) throw new ProjectError(`preview_asset shows PNG images and .frames.json files (got ${resPath}).`);
    const p = previewImage(decodePng(this.project.readBytes(resPath), resPath), resPath, maxSize);
    return { text: p.text, image: p.png.toString("base64") };
  }

  /** search_assets: packs (no query), or ranked matches with an optional numbered contact sheet. */
  async searchAssets(args: { query?: string; pack?: string; style?: string; limit?: number; preview?: boolean }): Promise<{ text: string; image?: string }> {
    const src = this.library.index.source;
    if (!args.query && !args.pack) {
      const packs = this.library.packs.filter((p) => !args.style || p.style === args.style);
      return {
        text: [
          `${packs.length} asset packs from ${src.name}, ${src.license}: free to use in any game, no credit required. search_assets with query and/or pack finds files; import_asset copies them into the project.`,
          ...packs.map((p) => `- ${p.id} (${p.style}, ${p.files.length} files): ${p.description} Tags: ${p.tags}.`),
        ].join("\n"),
      };
    }
    const hits = this.library.search({ ...args, limit: args.limit ?? 24 });
    if (!hits.length) {
      return { text: `Nothing matches "${args.query ?? ""}"${args.pack ? ` in ${args.pack}` : ""}. Try fewer or more general words, another style, or search_assets with no query to see the packs.` };
    }
    const lines = hits.map((h, i) => {
      const anim = h.frames.length > 1 ? ` + ${h.frames.length - 1} more in its series (animation frames or variants): ${h.frames.map((f) => f.split("/").pop()!.replace(/\.png$/, "")).join(", ")}` : "";
      return `${i + 1}. ${h.id} (${h.width}x${h.height}, ${h.pack.style})${anim}`;
    });
    const text = [
      `${hits.length} result(s)${args.preview !== false ? ", numbered in the image" : ""}:`,
      ...lines,
      `Import with import_asset {"ids": [...]}; animation frames with import_asset {"name": "...", "animations": {"walk": [frame ids]}}.`,
    ].join("\n");
    if (args.preview === false) return { text };
    const image = await this.library.contactSheet(hits.map((h) => h.id));
    return { text, image: image.toString("base64") };
  }

  /**
   * import_asset: copies library files into the project, or packs animation frames into one sheet
   * with a SpriteFrames file. Records the pack in res://CREDITS.md.
   */
  async importAsset(args: { ids?: string[]; name?: string; animations?: Record<string, { frames: string[]; fps?: number; loop?: boolean } | string[]>; dir?: string }): Promise<string> {
    const ids = args.ids ?? [];
    const anims = Object.entries(args.animations ?? {}).map(([n, a]) => [n, Array.isArray(a) ? { frames: a } : a] as const);
    if (!ids.length && !anims.length) throw new ProjectError(`Give ids (files to copy) and/or name + animations (frames to pack into a sheet). Find ids with search_assets.`);
    const lines: string[] = [];
    const packs = new Set<string>();
    const dirFor = (packId: string) => this.project.toRes(args.dir ?? `res://assets/${packId}`).replace(/\/$/, "");
    for (const id of ids) {
      const { pack, rel, width, height } = this.library.resolve(id);
      const target = `${dirFor(pack.id)}/${rel.split("/").pop()!.replace(/ /g, "_")}`;
      this.project.write(target, await this.library.fetch(id));
      packs.add(pack.id);
      lines.push(`${target} (${width}x${height}): Sprite2D texture "${target}"`);
    }
    if (anims.length) {
      if (!args.name || !/^[A-Za-z0-9_-]+$/.test(args.name)) throw new ProjectError(`Animations are packed into one sheet: give name (letters, digits, _ or -), e.g. "player".`);
      const frameIds: string[] = [];
      for (const [, a] of anims) for (const f of a.frames) if (!frameIds.includes(f)) frameIds.push(f);
      const resolved = frameIds.map((f) => this.library.resolve(f));
      const images = await Promise.all(frameIds.map(async (f) => decodePng(await this.library.fetch(f), f)));
      const { sheet, cell } = packStrip(images);
      const dir = dirFor(resolved[0]!.pack.id);
      const image = `${dir}/${args.name}.png`;
      this.project.write(image, encodePng(sheet));
      const frameName = (id: string) => id.split("/").pop()!.replace(/\.png$/i, "").replace(/ /g, "_");
      const frames: Record<string, [number, number, number, number]> = {};
      frameIds.forEach((f, i) => (frames[frameName(f)] = [i * cell[0], 0, cell[0], cell[1]]));
      const animations: Record<string, AnimationSpec> = {};
      for (const [n, a] of anims) animations[n] = { frames: a.frames.map(frameName), ...(a.fps ? { fps: a.fps } : {}), ...(a.loop !== undefined ? { loop: a.loop } : {}) };
      for (const r of resolved) packs.add(r.pack.id);
      lines.push(await this.createSpriteFrames({ path: `${dir}/${args.name}.frames.json`, image, frames, animations }));
    }
    this.addCredits([...packs]);
    return [`Imported from ${this.library.index.source.name} (${this.library.index.source.license}):`, ...lines].join("\n");
  }

  private addCredits(packIds: string[]): void {
    const file = "res://CREDITS.md";
    let text = this.project.exists(file) ? this.project.read(file) : "# Credits\n\n";
    let changed = false;
    for (const id of packIds) {
      const p = this.library.getPack(id);
      const line = `- ${p.name} by Kenney (www.kenney.nl), CC0 1.0`;
      if (!text.includes(line)) {
        text += `${line}\n`;
        changed = true;
      }
    }
    if (changed) this.project.write(file, text);
  }

  /** create_image_from_svg: rasterizes SVG markup to a PNG in the project. */
  async createImageFromSvg(args: { path: string; svg: string; width?: number }): Promise<{ text: string; image: string }> {
    const resPath = this.project.toRes(args.path);
    if (!/\.png$/i.test(resPath)) throw new ProjectError(`The image is written as PNG: use a path ending in .png (got ${resPath}).`);
    const r = await svgToPng(args.svg, args.width);
    this.project.write(resPath, r.png);
    const p = previewImage(decodePng(r.png, resPath), resPath, 256);
    return { text: `Saved ${resPath} (${r.width}x${r.height} px). Use it as a Sprite2D texture. The image shows it.`, image: p.png.toString("base64") };
  }

  /** create_pixel_sprite: palette-constrained pixel art from character grids, optionally animated. */
  async createPixelSprite(args: { path: string; frames: string[][]; palette: string | Record<string, string>; scale?: number; animations?: Record<string, AnimationSpec> }): Promise<{ text: string; image: string }> {
    const resPath = this.project.toRes(args.path);
    if (!/\.png$/i.test(resPath)) throw new ProjectError(`Pixel sprites are written as PNG: use a path ending in .png (got ${resPath}).`);
    const r = pixelSprite({ frames: args.frames, palette: args.palette, ...(args.scale ? { scale: args.scale } : {}) });
    this.project.write(resPath, r.png);
    const lines = [`Saved ${resPath}: ${args.frames.length} frame(s) of ${r.frameSize[0]}x${r.frameSize[1]} px, ${r.colors} color(s).`];
    if (args.frames.length > 1 || args.animations) {
      const framesPath = resPath.replace(/\.png$/i, ".frames.json");
      lines.push(await this.createSpriteFrames({ path: framesPath, image: resPath, grid: { frameSize: r.frameSize }, ...(args.animations ? { animations: args.animations } : {}) }));
    } else lines.push(`Use it as a Sprite2D texture. Set "pixelArt": true under display in loom.project.json so it scales without blurring.`);
    const p = previewImage(decodePng(r.png, resPath), resPath, 256);
    return { text: lines.join("\n"), image: p.png.toString("base64") };
  }

  /** create_sound: an sfxr-style sound effect as a WAV file. */
  async createSound(args: { path: string; preset?: SfxPreset; seed?: number; params?: Partial<SfxParams> }): Promise<string> {
    const resPath = this.project.toRes(args.path);
    if (!/\.wav$/i.test(resPath)) throw new ProjectError(`Sounds are written as WAV: use a path ending in .wav (got ${resPath}).`);
    if (!args.preset && !args.params) throw new ProjectError(`Give a preset (${SFX_PRESETS.join(", ")}) and/or params.`);
    const seed = args.seed ?? 1;
    const base = args.preset ? sfxPreset(args.preset, seed) : { ...SFX_DEFAULTS };
    for (const k of Object.keys(args.params ?? {})) {
      if (!(k in SFX_DEFAULTS)) throw new ProjectError(`Unknown sound param "${k}".${didYouMean(k, Object.keys(SFX_DEFAULTS))} Params: ${Object.keys(SFX_DEFAULTS).join(", ")}.`);
    }
    const params = { ...base, ...args.params } as SfxParams;
    const samples = renderSfx(params, seed);
    const level = peak(samples);
    this.project.write(resPath, wavFile(samples));
    await this.registerSound(resPath);
    return [
      `Saved ${resPath}: ${(samples.length / 44100).toFixed(2)} s, peak ${(level * 100).toFixed(0)}%${level < 0.05 ? " (nearly silent: raise volume or sustain)" : ""}.`,
      `Play it with an AudioStreamPlayer (stream "${resPath}"). Other seeds give variations of the same preset; params used: ${JSON.stringify(params)}`,
    ].join("\n");
  }

  /** Exports the saved project as a static web game (see exportWeb). */
  async exportWeb(outDir?: string): Promise<string> {
    await this.ready;
    const st = (await this.call("status")).data as { scenePath: string | null; dirty: boolean };
    const r = await exportWeb(this.project, path.join(this.options.playerDir ?? defaultAppDir("player"), "game"), outDir);
    const lines = [
      `Exported to ${r.outDir} (${r.scenes} scenes, ${r.scripts} scripts, ${r.assets} asset files, ${(r.bytes / 1024).toFixed(0)} KB plus the player).`,
      "It's a static site: upload the folder to any static host (itch.io, GitHub Pages, Netlify), or run `npx serve` in it to try it locally. Opening index.html straight from disk won't work.",
    ];
    if (st.dirty) lines.push(`Note: the open scene ${st.scenePath ?? "(unsaved)"} has unsaved changes, which aren't in the export. Save and export again to include them.`);
    return lines.join("\n");
  }

  // ------------------------------------------------------------------ editor tab requests

  /** Requests from the editor UI: file access and saving go through the bridge, which owns the folder. */
  private async handleTabRequest(method: string, params: Record<string, unknown>): Promise<unknown> {
    await this.ready;
    const str = (k: string): string => {
      const v = params[k];
      if (typeof v !== "string") throw new ProjectError(`Missing "${k}".`);
      return v;
    };
    switch (method) {
      case "info":
        return { project: this.project.root, name: this.project.config.name, port: this.port };
      case "list_files":
        return this.project.list(typeof params.dir === "string" ? params.dir : "res://");
      case "read_file":
        return this.project.read(str("path"));
      case "write_file":
        return this.writeFile(str("path"), str("content"));
      case "write_binary": {
        const resPath = this.project.toRes(str("path"));
        const bytes = Buffer.from(str("base64"), "base64");
        if (bytes.length > 50 * 1024 * 1024) throw new ProjectError("Files over 50 MB can't be imported through the editor.");
        this.project.write(resPath, bytes);
        if (isAudioPath(resPath)) await this.registerSound(resPath);
        return `Imported ${resPath} (${Math.ceil(bytes.length / 1024)} KB).`;
      }
      case "save_scene":
        return this.saveScene(typeof params.path === "string" ? params.path : undefined);
      case "open_scene":
        return this.openScene(str("path"), params.discardChanges === true);
      case "new_scene":
        return this.newScene(str("path"), str("rootType"), str("rootName"), params.discardChanges === true, false);
      case "write_user_file":
        this.project.writeUserFile(str("path"), typeof params.text === "string" ? params.text : null);
        return "ok";
      case "export_web":
        return this.exportWeb(typeof params.outDir === "string" ? params.outDir : undefined);
      default:
        throw new ProjectError(`Unknown editor request "${method}".`);
    }
  }

  private persistUserFile(userPath: string, text: string | null): void {
    try {
      this.project.writeUserFile(userPath, text);
    } catch (e) {
      this.log(`Couldn't save ${userPath}: ${(e as Error).message}`);
    }
  }

  private onTabEdited(snapshot: unknown): void {
    this.journalStale = true;
    const snap = snapshot as { path?: unknown; file?: unknown; dirty?: unknown } | null;
    if (snap && typeof snap === "object" && snap.file && typeof snap.file === "object") {
      this.snapshot = { path: typeof snap.path === "string" ? snap.path : null, file: snap.file as SceneFile, dirty: snap.dirty === true };
    }
  }

  private changedPaths = new Set<string>();
  private notifyFilesChanged(resPath: string): void {
    this.changedPaths.add(resPath);
    if (this.filesTimer) return;
    this.filesTimer = setTimeout(() => {
      this.filesTimer = null;
      const paths = [...this.changedPaths];
      this.changedPaths.clear();
      this.browser?.notify({ type: "files_changed", paths });
    }, 150);
  }

  async close(): Promise<void> {
    if (this.filesTimer) clearTimeout(this.filesTimer);
    if (this.typeCheckTimer) clearTimeout(this.typeCheckTimer);
    this.project.close();
    // Closing: no handoff to the headless engine, which is shutting down too.
    if (this.browser) this.browser.onClose = null;
    this.browser?.close();
    this.headless.close();
    this.wss?.close();
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
  }
}

function defaultAppDir(app: "player" | "editor"): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const c of [path.resolve(here, `../../${app}/dist`), path.resolve(here, `../${app}`), path.resolve(here, app)]) {
    if (existsSync(path.join(c, "index.html"))) return c;
  }
  return path.resolve(here, `../../${app}/dist`);
}

/** "browser editor (Chrome 131)" from a user-agent string. */
function browserLabel(ua: string, client: "editor" | "player"): string {
  const m = /(Edg|OPR|Firefox|Chrome|Version)\/(\d+)/.exec(ua.replace(/Chrome\/[\d.]+ (Safari\/[\d.]+ )?(Edg|OPR)/, "$2"));
  const names: Record<string, string> = { Edg: "Edge", OPR: "Opera", Firefox: "Firefox", Chrome: "Chrome", Version: "Safari" };
  return m ? `browser ${client} (${names[m[1]!]} ${m[2]})` : `browser ${client}`;
}


/** Explains who holds a busy port, so a stale bridge isn't mistaken for this one. */
async function describeBusyPort(port: number): Promise<string> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 700);
    const r = await fetch(`http://127.0.0.1:${port}/__loom`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (r.ok) {
      const info = (await r.json()) as { pid?: number; project?: string; startedAt?: string };
      return `Port ${port} is used by another Loom bridge (pid ${info.pid}, project ${info.project}, started ${info.startedAt}). Stop it if it's left over; browser tabs on port ${port} talk to it, not to this bridge.`;
    }
  } catch {
    // Not reachable or not ours.
  }
  return `Port ${port} is busy (another program, or a Loom bridge from before this check existed). Browser tabs on port ${port} don't talk to this bridge.`;
}
