import { copyFileSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type DefaultTheme } from "vitepress";

// The docs site is built from the Markdown in docs/, which stays the single source: the same files
// are read on GitHub, inlined into llms-full.txt for agents, and run by recipes.test.ts.

const DOCS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO = "https://github.com/rbessin/Loom";
// GitHub Pages serves the site at https://rbessin.github.io/Loom/.
const BASE = process.env.DOCS_BASE ?? "/Loom/";

/** The page's first "# " heading, for sidebar labels. */
function title(rel: string): string {
  const md = readFileSync(path.join(DOCS, rel), "utf8");
  return /^# (.+)$/m.exec(md)?.[1]?.replace(/`/g, "") ?? rel;
}

function item(rel: string, text = title(rel)): DefaultTheme.SidebarItem {
  return { text, link: "/" + rel.replace(/(^|\/)README\.md$/, "$1").replace(/\.md$/, "") };
}

function dir(sub: string, skip: string[] = []): DefaultTheme.SidebarItem[] {
  return readdirSync(path.join(DOCS, sub))
    .filter((f) => f.endsWith(".md") && !skip.includes(f))
    .sort()
    .map((f) => item(`${sub}/${f}`, f.replace(/\.md$/, "")));
}

const sidebar: DefaultTheme.SidebarItem[] = [
  { text: "Learn", items: [item("tutorial/first-game.md", "Your first game")] },
  {
    text: "Do",
    items: [
      item("guide/getting-started.md"),
      {
        ...item("recipes/README.md", "Recipes"),
        collapsed: true,
        items: readdirSync(path.join(DOCS, "recipes"))
          .filter((f) => f.endsWith(".md") && f !== "README.md")
          .sort()
          .map((f) => item(`recipes/${f}`)),
      },
      item("guide/agent-workflow.md"),
      item("guide/assets.md"),
    ],
  },
  {
    text: "Understand",
    items: [
      item("guide/concepts.md"),
      item("guide/godot-to-loom.md"),
      item("project/how-loom-works.md"),
      item("engine-model.md", "Engine model"),
    ],
  },
  {
    text: "Look up",
    items: [
      item("guide/glossary.md"),
      item("reference/README.md", "Reference"),
      item("reference/mcp-tools.md", "MCP tools"),
      { text: "Node types", collapsed: true, items: dir("reference/nodes") },
      { text: "Script API", collapsed: true, items: dir("reference/api") },
    ],
  },
  { text: "Contribute", items: [item("project/working-on-loom.md")] },
];

export default defineConfig({
  title: "Loom",
  description: "A browser-based 2D game engine built for AI agents and people.",
  base: BASE,
  cleanUrls: true,
  lastUpdated: true,
  // README.md is GitHub's folder index; on the site it's the folder's index page. The site's home
  // page is docs/index.md, so docs/README.md is left out.
  rewrites: { ":dir/README.md": ":dir/index.md" },
  srcExclude: ["**/node_modules/**", "README.md"],
  // The docs point at the local editor (http://localhost:7357), which only exists while Loom runs.
  ignoreDeadLinks: "localhostLinks",
  // Broken links fail the build (VitePress default); links out of docs/ are rewritten below.
  markdown: {
    // ```mcp blocks are tool calls, one per line (run by recipes.test.ts).
    languageAlias: { mcp: "sh" },
    config(md) {
      // Links to repo files outside docs/ (CLAUDE.md, the skill, source files) go to GitHub.
      md.core.ruler.push("loom-repo-links", (state) => {
        const rel = (state.env as { relativePath?: string }).relativePath;
        if (!rel) return;
        for (const block of state.tokens) {
          for (const t of block.children ?? []) {
            if (t.type !== "link_open") continue;
            const href = t.attrGet("href");
            if (!href || /^[a-z]+:|^#|^\//i.test(href)) continue;
            const [file, hash] = href.split("#") as [string, string | undefined];
            const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), file));
            const outside = target.startsWith("../");
            const text = /\.txt$/.test(target);
            if (outside) t.attrSet("href", `${REPO}/blob/main/${target.slice(3)}${hash ? "#" + hash : ""}`);
            // llms.txt and llms-full.txt are copied to the site root (buildEnd); link them as files.
            else if (text) {
              t.attrSet("href", `${BASE}${target}`);
              t.attrSet("target", "_blank");
            }
            // A folder's README.md is its index page on the site.
            else if (/(^|\/)README\.md$/.test(file))
              t.attrSet("href", (file.replace(/README\.md$/, "") || "./") + (hash ? "#" + hash : ""));
          }
        }
      });
    },
  },
  head: [["link", { rel: "icon", href: `${BASE}logo.svg` }]],
  themeConfig: {
    logo: "/logo.svg",
    nav: [
      { text: "Tutorial", link: "/tutorial/first-game" },
      { text: "Recipes", link: "/recipes/" },
      { text: "Reference", link: "/reference/" },
      { text: "How Loom works", link: "/project/how-loom-works" },
    ],
    sidebar,
    search: { provider: "local" },
    outline: [2, 3],
    socialLinks: [{ icon: "github", link: REPO }],
    editLink: { pattern: `${REPO}/edit/main/docs/:path`, text: "Edit this page on GitHub" },
    footer: {
      message: "Generated from the Markdown in docs/. Reference pages are generated from the engine.",
    },
  },
  buildEnd(site) {
    // The agent docs, served beside the site: https://rbessin.github.io/Loom/llms.txt
    for (const f of ["llms.txt", "llms-full.txt"])
      copyFileSync(path.join(DOCS, f), path.join(site.outDir, f));
  },
});
