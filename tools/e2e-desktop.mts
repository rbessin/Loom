/**
 * Desktop app smoke test: launches Electron on a copy of the platformer example, checks the editor
 * loads through the in-process bridge, the game plays, and File > Export for Web writes export/web.
 * Run after pnpm build: pnpm test:desktop
 */
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron as electron } from "playwright-core";

const desktop = path.resolve("packages/desktop");
const electronPath = createRequire(path.join(desktop, "package.json"))("electron") as unknown as string;
const dir = mkdtempSync(path.join(tmpdir(), "loom-desktop-e2e-"));
cpSync(path.resolve("examples/platformer"), dir, { recursive: true, filter: (p) => !p.includes(`${path.sep}export`) });

let failures = 0;
let n = 0;
function check(ok: boolean, what: string, detail = ""): void {
  n++;
  console.log(`${ok ? "ok" : "not ok"} ${n} - ${what}${ok || !detail ? "" : `\n  ${detail}`}`);
  if (!ok) failures++;
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [...(process.platform === "linux" ? ["--no-sandbox"] : []), desktop, "--project", dir],
  env: { ...process.env, ELECTRON_ENABLE_LOGGING: "1" },
});
const page = await app.firstWindow();
const errors: string[] = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
await page.waitForFunction(() => (window as unknown as { loomEditor?: { session: { hasScene: boolean } } }).loomEditor?.session.hasScene, null, { timeout: 30000 });
check(true, "the editor opens the project through the in-process bridge");
check((await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getTitle())).includes("— Loom"), "window title names the project");
check(await page.evaluate(() => (window as unknown as { loomEditor: { project: { kind: string } | null } }).loomEditor.project?.kind === "bridge"), "editor is in bridge mode");

await page.getByTestId("play").click();
await page.waitForTimeout(800);
const playing = await page.evaluate(() => (window as unknown as { loomEditor: { session: { isPlaying: boolean } } }).loomEditor.session.isPlaying);
check(playing, "the game plays");
await page.getByTestId("stop").click();

// File > Export for Web, through the real menu item.
await app.evaluate(({ Menu }) => {
  const file = Menu.getApplicationMenu()!.items.find((i) => i.label === "File")!;
  file.submenu!.items.find((i) => i.label === "Export for Web")!.click();
});
const game = path.join(dir, "export", "web", "game.json");
for (let i = 0; i < 100 && !existsSync(game); i++) await new Promise((r) => setTimeout(r, 200));
check(existsSync(game) && existsSync(path.join(dir, "export", "web", "index.html")), "File > Export for Web writes export/web/");

await page.screenshot({ path: path.join(tmpdir(), "loom-desktop.png") });
check(errors.length === 0, "no console errors", errors.join("\n"));
await app.close();
rmSync(dir, { recursive: true, force: true });
if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("OK");
