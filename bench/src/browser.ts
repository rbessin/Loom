import { existsSync } from "node:fs";
import { Workspace } from "./workspace.ts";

const CANDIDATES = [
  process.env.CHROME_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/opt/pw-browsers/chromium",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

export function findChrome(): string | null {
  for (const c of CANDIDATES) {
    if (!c || !existsSync(c)) continue;
    // Playwright's folder holds the binary one level down.
    if (c === "/opt/pw-browsers/chromium") {
      const bin = "/opt/pw-browsers/chromium/chrome-linux/chrome";
      if (existsSync(bin)) return bin;
      continue;
    }
    return c;
  }
  return null;
}

// Bridge HTTP ports for player tabs; kept clear of the bench serve ports (7700+) and the e2e ports (7400-7450).
let nextPort = 7500 + Math.floor(Math.random() * 80);

/**
 * A workspace whose bridge serves the bare player to a headless Chrome tab, so the agent's screenshot tool works
 * (the tab becomes the active engine, as when a human has the player open). Needs `pnpm build` (player dist).
 */
export async function openWorkspaceWithBrowser(chromePath: string, dir?: string): Promise<Workspace> {
  const { chromium } = await import("playwright-core");
  const port = nextPort++;
  const ws = await Workspace.open({ port, ...(dir ? { dir } : {}) });
  const browser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
    args: ["--no-sandbox"],
  });
  ws.onClose(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1152, height: 648 } });
  await page.goto(`http://localhost:${port}/play/`);
  const until = Date.now() + 20_000;
  while (ws.bridge.host.kind !== "browser") {
    if (Date.now() > until) {
      await ws.close();
      throw new Error(
        `The player tab at http://localhost:${port}/play/ didn't connect to the bridge within 20 s. Run pnpm build first.`,
      );
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return ws;
}
