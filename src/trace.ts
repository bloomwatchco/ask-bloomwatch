import { appendFileSync, existsSync, readFileSync } from "node:fs";

// Every step of every answer. A step is one model call or one lookup. Each
// question is one line in a local file, so a wrong answer can be traced back.

export interface TraceStep {
  kind: "model" | "tool";
  name: string; // model name or tool name
  startedAt: Date;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  resultChars: number;
  ok: boolean;
  error?: string;
  fallback: boolean; // the backup model made this call
  detail?: string;
}

export interface TraceRun {
  askedAt: Date;
  question: string;
  steps: TraceStep[];
}

/** Never throws: a lost trace must not lose an answer. */
export function saveTrace(file: string, run: TraceRun): boolean {
  try {
    appendFileSync(file, JSON.stringify(run) + "\n", { mode: 0o600 });
    return true;
  } catch (err) {
    console.error(`Trace not saved: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

/** The last `take` questions, oldest first. A broken line is skipped. */
export function readTraces(file: string, take: number): TraceRun[] {
  if (!existsSync(file)) return [];
  const runs: TraceRun[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    try {
      const run = JSON.parse(line) as TraceRun;
      const askedAt = new Date(run.askedAt);
      runs.push({ ...run, askedAt, steps: run.steps.map((s) => ({ ...s, startedAt: new Date(s.startedAt) })) });
    } catch {
      continue;
    }
  }
  return runs.slice(-take);
}

export function formatRun(run: TraceRun): string {
  const cost = run.steps.reduce((a, s) => a + s.costUsd, 0);
  const start = Math.min(...run.steps.map((s) => s.startedAt.getTime()));
  const end = Math.max(...run.steps.map((s) => s.startedAt.getTime() + s.durationMs));
  const seconds = run.steps.length ? (end - start) / 1000 : 0;
  const lines = run.steps.map((s, i) => {
    const what = s.kind === "model" ? `model ${s.name}${s.fallback ? " (backup)" : ""}  ${s.inputTokens} in, ${s.outputTokens} out, $${s.costUsd.toFixed(4)}` : `tool  ${s.name} ${s.detail ?? ""}`;
    return `  ${i + 1}. ${what}  ${(s.durationMs / 1000).toFixed(1)} s, ${s.resultChars} chars${s.ok ? "" : `  FAILED: ${s.error}`}`;
  });
  return [`${run.askedAt.toISOString()}  ${JSON.stringify(run.question)}`, `  ${seconds.toFixed(1)} s, $${cost.toFixed(4)}, ${run.steps.length} steps`, ...lines].join("\n");
}
