/**
 * Calls one Loom MCP tool of a benchmark run being served by `pnpm bench serve` (see bench/RUNBOOK.md).
 *
 *   bench/bin/loom <port> tools                     list tools and their JSON argument schemas
 *   bench/bin/loom <port> <tool> ['<json args>']   call a tool (args may also come on stdin)
 *
 * Prints the tool's text. A failed call prints the error and exits with status 1.
 */
import { readFileSync } from "node:fs";

const [portArg, name, argText] = process.argv.slice(2);
const port = Number(portArg);
if (!port || !name) {
  process.stderr.write("Usage: bench/bin/loom <port> tools | <tool> ['<json args>'] (or JSON on stdin)\n");
  process.exit(2);
}
const base = `http://127.0.0.1:${port}`;

/**
 * JSON arguments from stdin (heredoc). A non-blocking stdin with nothing ready throws EAGAIN on a sync read
 * (agents chaining calls in one shell hit this), so fall back to an async read that gives up after a moment.
 */
async function readStdin(): Promise<string> {
  try {
    return readFileSync(0, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EAGAIN") throw e;
  }
  return new Promise((resolve) => {
    let data = "";
    const done = () => {
      process.stdin.pause();
      resolve(data);
    };
    const timer = setTimeout(done, 500);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c: string) => (data += c));
    process.stdin.on("end", () => {
      clearTimeout(timer);
      done();
    });
  });
}

async function main(): Promise<number> {
  if (name === "tools") {
    const r = (await (await fetch(`${base}/tools`)).json()) as {
      tools: { name: string; description: string; inputSchema: Record<string, unknown> }[];
    };
    for (const t of r.tools) {
      const schema = t.inputSchema as { properties?: Record<string, unknown>; required?: string[] };
      process.stdout.write(
        `## ${t.name}\n${t.description}\nArguments: ${JSON.stringify({ properties: schema.properties ?? {}, required: schema.required ?? [] })}\n\n`,
      );
    }
    return 0;
  }
  let raw = argText;
  if (raw === undefined && !process.stdin.isTTY) raw = await readStdin();
  let args: unknown = {};
  if (raw && raw.trim()) {
    try {
      args = JSON.parse(raw);
    } catch (e) {
      process.stderr.write(
        `The arguments aren't valid JSON (${(e as Error).message}). Pass one JSON object, e.g. '{"path": "Player"}', or send it on stdin.\n`,
      );
      return 1;
    }
  }
  let res: Response;
  try {
    res = await fetch(`${base}/call`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, args }),
    });
  } catch (e) {
    process.stderr.write(
      `Can't reach the Loom bench server on port ${port} (${(e as Error).message}). Is \`pnpm bench serve\` running?\n`,
    );
    return 1;
  }
  const r = (await res.json()) as { text: string; isError: boolean; imagePath?: string };
  const out = r.text + (r.imagePath ? `\nScreenshot saved to ${r.imagePath}` : "") + "\n";
  if (r.isError) {
    process.stderr.write(`ERROR: ${out}`);
    return 1;
  }
  process.stdout.write(out);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    process.stderr.write(`bench/bin/loom failed: ${(e as Error).message}\n`);
    process.exit(1);
  },
);
