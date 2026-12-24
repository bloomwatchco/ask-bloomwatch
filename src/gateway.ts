import type { ModelServer, ModelSpec } from "./config";
import type { LoopMessage, ModelTurn } from "./core/loop";
import type { ToolDef } from "./tools";

// The gateway: the one door to every model. It streams one call at a time,
// counts tokens and cost, and gives up on a slow call. It never runs a tool or
// loops by itself; src/core/loop.ts does.

export const MAX_OUTPUT_TOKENS = 2500;

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface CallOptions {
  server: Pick<ModelServer, "baseUrl" | "apiKey">;
  model: ModelSpec;
  system: string;
  messages: LoopMessage[];
  tools: ToolDef[];
  mayUseTools: boolean;
  onText: (text: string) => void;
  /** Called once per call, failed ones included. */
  onUsage: (usage: Usage) => void;
  signal: AbortSignal;
  timeoutMs: number;
  fetcher?: typeof fetch;
}

/** The loop's messages in the chat completions shape. */
export function toWire(system: string, messages: LoopMessage[]): object[] {
  const out: object[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (m.role === "tool_calls") {
      out.push({
        role: "assistant",
        content: m.text || null,
        tool_calls: m.calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.input) } })),
      });
    } else if (m.role === "tool_results") {
      for (const r of m.results) out.push({ role: "tool", tool_call_id: r.id, content: r.output });
    } else out.push(m);
  }
  return out;
}

interface Chunk {
  choices?: {
    delta?: { content?: string | null; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] };
    finish_reason?: string | null;
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
  error?: { message?: string } | string;
}

/** The "data:" lines of a server-sent events response, however the network splits them. */
async function* dataLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const bytes of body) {
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) if (line.startsWith("data:")) yield line.slice(5).trim();
  }
  if (buffer.startsWith("data:")) yield buffer.slice(5).trim();
}

function parseInput(raw: string): unknown {
  try {
    const v = JSON.parse(raw || "{}");
    // Broken inputs are sent back as {} so the next call stays valid.
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

export async function callModel(o: CallOptions): Promise<ModelTurn> {
  const timeout = AbortSignal.timeout(o.timeoutMs);
  const turn: ModelTurn = { text: "", calls: [] };
  const calls: { id: string; name: string; args: string }[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  try {
    const res = await (o.fetcher ?? fetch)(`${o.server.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(o.server.apiKey ? { authorization: `Bearer ${o.server.apiKey}` } : {}) },
      body: JSON.stringify({
        model: o.model.name,
        messages: toWire(o.system, o.messages),
        tools: o.tools.map((t) => ({ type: "function", function: t })),
        tool_choice: o.mayUseTools ? "auto" : "none",
        max_tokens: MAX_OUTPUT_TOKENS,
        stream: true,
        stream_options: { include_usage: true },
      }),
      signal: AbortSignal.any([o.signal, timeout]),
    });
    if (!res.ok || !res.body) {
      const detail = (await res.text().catch(() => "")).slice(0, 150);
      throw new Error(`model server answered HTTP ${res.status} ${detail}`.trim());
    }
    let finished = false;
    for await (const data of dataLines(res.body)) {
      if (data === "[DONE]") break;
      if (!data) continue;
      const chunk = JSON.parse(data) as Chunk;
      if (chunk.error) throw new Error(typeof chunk.error === "string" ? chunk.error : (chunk.error.message ?? "the model server sent an error"));
      if (chunk.usage) {
        inputTokens = chunk.usage.prompt_tokens ?? 0;
        outputTokens = chunk.usage.completion_tokens ?? 0;
      }
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      const content = choice.delta?.content;
      if (content) {
        turn.text += content;
        o.onText(content);
      }
      // A tool call arrives in pieces: the name first, then the inputs a few characters at a time.
      for (const [i, part] of (choice.delta?.tool_calls ?? []).entries()) {
        const call = (calls[part.index ?? i] ??= { id: "", name: "", args: "" });
        if (part.id) call.id = part.id;
        if (part.function?.name) call.name = part.function.name;
        call.args += part.function?.arguments ?? "";
      }
      if (choice.finish_reason === "error") throw new Error("the model ended with an error");
      if (choice.finish_reason) finished = true;
    }
    if (!finished) throw new Error("the answer stream ended early");
    turn.calls = calls.filter(Boolean).map((c, i) => ({ id: c.id || `call_${i}`, name: c.name, input: parseInput(c.args) }));
    return turn;
  } catch (err) {
    if (o.signal.aborted) return turn;
    if (timeout.aborted) throw new Error(`the model took longer than ${o.timeoutMs / 1000} s`);
    throw err;
  } finally {
    const costUsd = (inputTokens * (o.model.priceIn ?? 0) + outputTokens * (o.model.priceOut ?? 0)) / 1_000_000;
    o.onUsage({ inputTokens, outputTokens, costUsd });
  }
}
