import { readFileSync } from "node:fs";
import { SetupError } from "./config";
import { scoreAnswer, type EvalQuestion, type RanTool } from "./score";

// Runs a fixed list of questions and scores each answer by code. No model
// grades, so a score is repeatable.

/** A question as written in a JSON file. */
export interface FileQuestion {
  id: number;
  ask: string;
  /** Every one of these lookups must have run, with inputs containing these values. */
  tools?: { name: string; input?: Record<string, string | number | boolean> }[];
  noTools?: boolean;
  mention?: string[];
  avoid?: string[];
  text?: string[];
  avoidText?: string[];
}

function matches(want: Record<string, string | number | boolean>, got: Record<string, unknown>): boolean {
  return Object.entries(want).every(([k, v]) => (typeof v === "string" ? String(got[k] ?? "").toLowerCase().includes(v.toLowerCase()) : got[k] === v));
}

export function toEvalQuestion(q: FileQuestion): EvalQuestion {
  return {
    ...q,
    tools: q.tools?.map((t) => ({ name: t.name, where: t.input ? (got) => matches(t.input!, got) : undefined })),
    text: q.text?.map((r) => new RegExp(r, "i")),
    avoidText: q.avoidText?.map((r) => new RegExp(r, "i")),
  };
}

export function loadQuestions(file: string): EvalQuestion[] {
  try {
    const list = JSON.parse(readFileSync(file, "utf8")) as FileQuestion[];
    if (!Array.isArray(list) || list.some((q) => typeof q.id !== "number" || typeof q.ask !== "string")) throw new Error("each question needs a number id and a text ask");
    return list.map(toEvalQuestion);
  } catch (err) {
    throw new SetupError(`Cannot read questions from ${file}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export interface Asked {
  text: string;
  ran: RanTool[];
  costUsd: number;
}

export interface EvalOptions {
  questions: EvalQuestion[];
  ask: (question: string) => Promise<Asked>;
  maxCost: number;
  log: (line: string) => void;
}

export async function runEval(o: EvalOptions): Promise<{ passed: number; total: number; costUsd: number; capped: boolean }> {
  let passed = 0;
  let total = 0;
  let costUsd = 0;
  let capped = false;
  for (const q of o.questions) {
    if (costUsd >= o.maxCost) {
      capped = true;
      break;
    }
    let fails: string[];
    try {
      const got = await o.ask(q.ask);
      costUsd += got.costUsd;
      fails = scoreAnswer(q, got.text, got.ran);
    } catch (err) {
      fails = [`model error: ${err instanceof Error ? err.message : String(err)}`];
    }
    total++;
    if (fails.length === 0) passed++;
    o.log(`${String(q.id).padStart(2)} ${fails.length === 0 ? "PASS" : "FAIL"}  ${q.ask}${fails.length ? `\n     ${fails.join("; ")}` : ""}`);
  }
  o.log(`\nScore ${passed}/${total}, $${costUsd.toFixed(4)}${capped ? ` (stopped at the $${o.maxCost} cost cap)` : ""}`);
  return { passed, total, costUsd, capped };
}
