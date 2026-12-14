# Exporting a game for the web
<!-- summary: `export_web`, testing locally, publishing to itch.io and static hosts. -->
<!-- order: 90 -->

An export is a static website: the standalone player, `game.json` (project settings, saved scenes and precompiled scripts) and your asset files. Upload the folder to any static host.

## Export

Any of these writes `export/web/` in the project folder (replacing it):

- **Agent:** the `export_web` tool. Pass `outDir` (an absolute path) to write elsewhere.
- **Editor:** the Export button in the toolbar, also in folder mode. The desktop app has File > Export for Web.
- **Command line:** `node packages/mcp/dist/cli.js export --project path/to/game [--out dir]` (run `pnpm build` first).

```text
save_scene {}
export_web {}       -> Exported to <project>/export/web (1 scenes, 4 scripts, 3 asset files, ...)
```

Export uses the **saved** files. Save the open scene first: unsaved edits aren't included. Export refuses when a script doesn't compile or the project has no main scene (`new_scene` with `"main": true`, or set `mainScene` in `loom.project.json`).

## Try it locally

Browsers won't run the export from `file://`. Serve the folder:

```text
npx serve export/web
```

## Publish

- **itch.io:** zip the *contents* of `export/web` (so `index.html` is at the top of the zip), create an HTML project, upload the zip and tick "This file will be played in the browser". Set the viewport to your display size (1152×648 by default).
- **GitHub Pages / Netlify / Cloudflare Pages:** publish the `export/web` folder as the site root.

## What's in it

| File | Contents |
| --- | --- |
| `index.html` and its chunks | The standalone player (runtime, Pixi renderer, Rapier physics). |
| `game.json` | `format: "loom.game"`: project settings, every scene file, every script compiled to JavaScript. |
| `res/...` | Every other project file (images, fonts, audio, data), at the same path as in the project. |

Scripts, scenes, `.md` files, `tsconfig.json` and `package.json` aren't copied under `res/`. The game scales to the window, in whole-pixel steps when `display.pixelArt` is true.
