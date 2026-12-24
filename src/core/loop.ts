import type { ChatMessage } from "./history";

// v11.02: the agent loop. A model only writes text, so it cannot look anything
// up. It can write "run this tool with these inputs" instead of an answer. The
// loop runs the tool, adds the result to the conversation, and calls the model
// again, until it answers. No BloomWatch or SDK imports here (mirrored to the
// public repo, v11.07).

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

export interface ToolResult {
  id: string;
  name: string;
  output: string;
}

export type LoopMessage = ChatMessage | { role: "tool_calls"; text: string; calls: ToolCall[] } | { role: "tool_results"; results: ToolResult[] };

export interface ModelTurn {
  text: string;
  calls: ToolCall[];
}

export interface LoopOptions {
  messages: ChatMessage[];
  /** One model call. With `mayUseTools` false the model has to answer with what it has. */
  callModel: (messages: LoopMessage[], mayUseTools: boolean) => Promise<ModelTurn>;
  runTool: (call: ToolCall) => Promise<string>;
  /** Most tool runs per question. */
  maxToolRuns: number;
  signal: AbortSignal;
  onToolError?: (call: ToolCall, err: unknown) => void;
}

export const TOOL_FAILED = "Error: this lookup failed. Try once more or answer without it, and say the lookup failed.";
export const TOOL_LIMIT = "Error: not run, the lookup limit for this question is reached.";

export interface LoopResult {
  toolRuns: number;
  modelCalls: number;
  hitLimit: boolean;
}

export async function runLoop(o: LoopOptions): Promise<LoopResult> {
  const messages: LoopMessage[] = [...o.messages];
  let toolRuns = 0;
  let modelCalls = 0;
  while (!o.signal.aborted) {
    // Every pass with tools runs at least one, so the count always reaches the limit and the loop ends.
    const mayUseTools = toolRuns < o.maxToolRuns;
    const turn = await o.callModel(messages, mayUseTools);
    modelCalls++;
    if (turn.calls.length === 0 || !mayUseTools) break;

    const results: ToolResult[] = [];
    for (const call of turn.calls) {
      if (o.signal.aborted) break;
      let output = TOOL_LIMIT;
      if (toolRuns < o.maxToolRuns) {
        toolRuns++;
        try {
          output = await o.runTool(call);
        } catch (err) {
          // A failed tool does not end the answer: the model reads the error and decides what to do.
          o.onToolError?.(call, err);
          output = TOOL_FAILED;
        }
      }
      results.push({ id: call.id, name: call.name, output });
    }
    messages.push({ role: "tool_calls", text: turn.text, calls: turn.calls }, { role: "tool_results", results });
  }
  return { toolRuns, modelCalls, hitLimit: toolRuns >= o.maxToolRuns };
}
