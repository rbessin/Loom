import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { DOCS_DIR, generateReference } from "../reference";

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(DOCS_DIR, path.join(e.parentPath, e.name)).split(path.sep).join("/"));
}

// The reference is generated from the engine. If this fails, run `pnpm docs:gen` and commit the result.
test("docs/reference and docs/llms-full.txt match the engine (run `pnpm docs:gen` to update)", async () => {
  const files = await generateReference();
  for (const [rel, text] of files) {
    await expect(text, `docs/${rel} is stale: run \`pnpm docs:gen\``).toMatchFileSnapshot(path.join(DOCS_DIR, rel));
  }
  const extra = listFiles(path.join(DOCS_DIR, "reference")).filter((f) => !files.has(f));
  expect(extra, "These reference pages no longer match an engine type: delete them").toEqual([]);
}, 30_000);
