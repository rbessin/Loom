import type { McpToolDef } from "./workspace.ts";

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolOutcome {
  id: string;
  name: string;
  text: string;
  image?: string;
  isError: boolean;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export const ZERO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  };
}

/** One model response: text, the tool calls it wants, and whether it considers itself finished. */
export interface Turn {
  text: string;
  calls: ToolCall[];
  /** No tool calls and the model ended its turn. */
  done: boolean;
  /** end_turn, tool_use, max_tokens, refusal, script_error, ... */
  stopReason: string;
  usage: Usage;
}

/** A conversation with one agent. The first `next` call gets no results. */
export interface AgentSession {
  next(results: ToolOutcome[]): Promise<Turn>;
}

export interface AgentStart {
  system: string;
  prompt: string;
  tools: McpToolDef[];
}

/** Something that plays the agent: a Claude model, or a scripted stand-in for dry runs and tests. */
export interface AgentModel {
  readonly id: string;
  start(init: AgentStart): AgentSession;
}

/** The instructions every benchmark agent gets, before the MCP server's own instructions. */
export function systemPrompt(serverInstructions: string): string {
  return `You are building a game with Loom, a 2D game engine you control only through the Loom MCP tools listed. You have no shell, no file system access other than through these tools, and no browser. Nobody will answer questions: work autonomously until the game meets the request, testing it yourself with play/step/send_input and the game state tools.

When you're done, reply with a short summary, then a section that starts with the line "FRICTION:" listing, one per line starting with "- ", anything about Loom's tools, error messages, engine API or docs that slowed you down, confused you or needed a workaround (or "- none").

# Loom MCP server instructions

${serverInstructions}`;
}

/** Splits the agent's final text into its friction notes. */
export function parseFriction(text: string): string[] {
  const i = text.search(/^\s*\**FRICTION:?\**/im);
  if (i < 0) return [];
  return text
    .slice(i)
    .split("\n")
    .slice(1)
    .map((l) => l.trim())
    .filter((l) => /^[-*]\s+/.test(l))
    .map((l) => l.replace(/^[-*]\s+/, ""))
    .filter((l) => !/^none\.?$/i.test(l));
}
