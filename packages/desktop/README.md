# @loom/desktop

Electron window around the Loom editor. `pnpm desktop` from the repo root (after `pnpm build`).

- Opens a project folder and runs the bridge in-process (port 7380+), so files, script
  compiling and export work natively. `--project <dir>` opens a folder directly.
- If an agent already started `loom-mcp` (ports 7357-7376), the app attaches to that session
  instead, so you and the agent share one editor. File > Attach to Agent Session picks one later.
- File > Export for Web writes `export/web/` in the project.

Installers (electron-builder) aren't set up yet; this runs from the repo.
