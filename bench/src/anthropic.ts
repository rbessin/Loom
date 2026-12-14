import Anthropic from "@anthropic-ai/sdk";
import type { AgentModel, AgentSession, AgentStart, ToolCall, Turn } from "./agent.ts";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface AnthropicModelOptions {
  effort?: Effort;
  maxTokens?: number;
}

/**
 * A Claude model behind the Messages API, with the Loom MCP tools as client tools.
 * A manual loop (not the SDK's tool runner) so the harness sees and times every call.
 * Credentials come from the environment (ANTHROPIC_API_KEY, or an `ant auth login` profile).
 * No server-side refusal fallback: a benchmark run must be one model, so a refusal ends the run and is reported.
 */
export class AnthropicModel implements AgentModel {
  private readonly client = new Anthropic({ maxRetries: 5 });

  readonly id: string;
  private readonly options: AnthropicModelOptions;

  constructor(id: string, options: AnthropicModelOptions = {}) {
    this.id = id;
    this.options = options;
  }

  start({ system, prompt, tools }: AgentStart): AgentSession {
    const apiTools: Anthropic.Tool[] = tools.map((t) => ({
      name: t.name,
      description: t.description,
      // MCP schemas carry a "$schema" draft marker the Messages API doesn't need.
      input_schema: Object.fromEntries(
        Object.entries(t.inputSchema).filter(([k]) => k !== "$schema"),
      ) as Anthropic.Tool.InputSchema,
    }));
    const messages: Anthropic.MessageParam[] = [{ role: "user", content: prompt }];
    return {
      next: async (results) => {
        if (results.length) {
          messages.push({
            role: "user",
            content: results.map((r): Anthropic.ToolResultBlockParam => ({
              type: "tool_result",
              tool_use_id: r.id,
              is_error: r.isError,
              content: r.image
                ? [
                    { type: "text", text: r.text },
                    { type: "image", source: { type: "base64", media_type: "image/png", data: r.image } },
                  ]
                : r.text || "(no output)",
            })),
          });
        }
        const stream = this.client.messages.stream({
          model: this.id,
          max_tokens: this.options.maxTokens ?? 32000,
          system,
          tools: apiTools,
          messages,
          // Caches the growing conversation prefix between turns.
          cache_control: { type: "ephemeral" },
          ...(this.options.effort ? { output_config: { effort: this.options.effort } } : {}),
        });
        const msg = await stream.finalMessage();
        // Append the whole content (thinking blocks included): later turns must replay it unchanged.
        messages.push({ role: "assistant", content: msg.content });
        const calls: ToolCall[] = [];
        let text = "";
        for (const b of msg.content) {
          if (b.type === "text") text += b.text;
          else if (b.type === "tool_use")
            calls.push({ id: b.id, name: b.name, input: (b.input ?? {}) as Record<string, unknown> });
        }
        const stop = msg.stop_reason ?? "unknown";
        // A refusal or a cut-off response can carry a half-written tool call: don't run it.
        const runnable = stop === "tool_use" ? calls : [];
        const u = msg.usage;
        return {
          text,
          calls: runnable,
          done: runnable.length === 0,
          stopReason: stop,
          usage: {
            inputTokens: u.input_tokens,
            outputTokens: u.output_tokens,
            cacheReadTokens: u.cache_read_input_tokens ?? 0,
            cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
          },
        } satisfies Turn;
      },
    };
  }
}

/** USD per million tokens [input, output, cache read, cache write] for cost estimates in the report. */
const PRICES: Record<string, [number, number, number, number]> = {
  "claude-opus-5-5": [4, 20, 0.2, 5],
  "claude-sonnet-5-5": [2, 10, 0.1, 2.5],
  "claude-haiku-5-5": [0.1, 0.5, 0.01, 0.125],
  "claude-fable-5-2": [8, 40, 0.2, 10],
};

export function estimateCost(
  model: string,
  u: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number },
): number | null {
  const p = PRICES[model];
  if (!p) return null;
  return (
    (u.inputTokens * p[0] + u.outputTokens * p[1] + u.cacheReadTokens * p[2] + u.cacheWriteTokens * p[3]) /
    1e6
  );
}
