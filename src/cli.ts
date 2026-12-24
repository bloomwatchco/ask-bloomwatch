import { fileURLToPath } from "node:url";
import { answer } from "./answer";
import { apiClient, checkKey } from "./api";
import { apiAccess, modelServer, SetupError } from "./config";
import { loadQuestions, runEval } from "./eval";
import type { RanTool } from "./score";
import { formatRun, readTraces, saveTrace, type TraceStep } from "./trace";
import { runTool } from "./tools";

const HELP = `Ask questions about funded startups and their open jobs.

  npm run ask -- "Which Series A companies raised in the last 30 days?"
  npm run ask -- trace [count]                    show the steps of recent answers
  npm run eval -- [file] [--only 1,2] [--max-cost 0.10]

Needs BLOOMWATCH_API_KEY, MODEL_BASE_URL, and MODEL. See README.md.`;

/** Model and data text must not move the cursor or recolor the terminal. */
export const printable = (text: string) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");

const DEFAULT_QUESTIONS = fileURLToPath(new URL("../evals/questions.json", import.meta.url));

/** Settings from a .env file in the current folder, if any. Ones already set win. */
function loadEnv() {
  try {
    process.loadEnvFile(".env");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

const traceFile = () => process.env.ASK_TRACE_FILE?.trim() || "ask-traces.jsonl";

async function setup() {
  const access = apiAccess(process.env);
  const server = modelServer(process.env);
  const get = apiClient(access);
  await checkKey(get);
  const ctx = { get, siteUrl: access.baseUrl };

  return async (question: string, onText: (text: string) => void) => {
    const steps: TraceStep[] = [];
    const ran: RanTool[] = [];
    let text = "";
    const askedAt = new Date();
    try {
      const result = await answer({
        question,
        server,
        onText: (t) => {
          text += t;
          onText(t);
        },
        onStep: (s) => steps.push(s),
        onBackup: () => console.error("(the main model failed, the backup is answering)"),
        runTool: (call) => {
          ran.push({ name: call.name, input: (call.input ?? {}) as Record<string, unknown> });
          return runTool(call, ctx);
        },
      });
      return { text, ran, costUsd: result.costUsd };
    } finally {
      saveTrace(traceFile(), { askedAt, question, steps });
    }
  };
}

export async function main(args: string[]): Promise<number> {
  loadEnv();
  if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
    console.log(HELP);
    return args.length === 0 ? 1 : 0;
  }
  if (args[0] === "trace") {
    const runs = readTraces(traceFile(), Number(args[1]) || 5);
    console.log(runs.length ? printable(runs.map(formatRun).join("\n\n")) : "No traces yet.");
    return 0;
  }
  if (args[0] === "eval") {
    const rest = args.slice(1);
    const flag = (name: string) => {
      const i = rest.indexOf(`--${name}`);
      return i >= 0 ? rest.splice(i, 2)[1] : undefined;
    };
    const only = flag("only")?.split(",").map(Number);
    const maxCost = Number(flag("max-cost") ?? "0.10");
    if (!(maxCost > 0)) throw new SetupError("--max-cost must be a number above 0.");
    const questions = loadQuestions(rest[0] ?? DEFAULT_QUESTIONS).filter((q) => !only || only.includes(q.id));
    const ask = await setup();
    if (!process.env.MODEL_PRICE_IN) console.log("No model prices set, so the cost cap cannot stop the run.\n");
    const result = await runEval({ questions, maxCost, log: (l) => console.log(printable(l)), ask: (q) => ask(q, () => {}) });
    return result.passed === result.total && !result.capped ? 0 : 1;
  }
  const ask = await setup();
  await ask(args.join(" "), (t) => process.stdout.write(printable(t)));
  process.stdout.write("\n");
  return 0;
}

// Piping into a command like head closes the output early. Not an error.
process.stdout.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code !== "EPIPE") throw err;
  process.exit(0);
});

main(process.argv.slice(2)).then(
  (code) => (process.exitCode = code),
  (err) => {
    console.error(err instanceof SetupError ? err.message : `Error: ${printable(err instanceof Error ? err.message : String(err))}`);
    process.exitCode = 1;
  }
);
