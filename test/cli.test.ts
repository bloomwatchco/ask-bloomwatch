import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { calls, fakeApi, fakeServer, says, sse } from "./fakes";

const script = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const tsx = import.meta.resolve("tsx");
// An empty folder, so a local .env never leaks into a test.
const empty = mkdtempSync(join(tmpdir(), "ask-cwd-"));
after(() => rmSync(empty, { recursive: true, force: true }));

/** Runs the real command with only the given settings, so a local .env or shell key never leaks in. */
function cli(args: string[], env: Record<string, string>) {
  return new Promise<{ code: number; out: string; err: string }>((done) => {
    execFile(process.execPath, ["--import", tsx, script, ...args], { cwd: empty, env: { PATH: process.env.PATH!, ...env }, timeout: 30_000 }, (error, out, err) =>
      done({ code: error ? Number(error.code ?? 1) : 0, out, err })
    );
  });
}

async function withServers(body: (env: Record<string, string>, model: Awaited<ReturnType<typeof fakeServer>>) => Promise<void>) {
  const api = await fakeApi();
  const model = await fakeServer((req, res) => {
    const done = req.body.messages.some((m: { role: string }) => m.role === "tool");
    sse(res, done ? says("One match.\u001b[2J") : calls("search_companies", { round: "Series A" }));
  });
  const dir = mkdtempSync(join(tmpdir(), "ask-"));
  try {
    await body({ BLOOMWATCH_API_KEY: "test-key", BLOOMWATCH_BASE_URL: api.url, MODEL_BASE_URL: model.url, MODEL: "fake", ASK_TRACE_FILE: join(dir, "traces.jsonl") }, model);
  } finally {
    api.close();
    model.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("no key: one clean line and exit code 1", async () => {
  const got = await cli(["Any Seed rounds?"], {});
  assert.equal(got.code, 1);
  assert.match(got.err, /^No API key\. Set BLOOMWATCH_API_KEY/);
  assert.equal(got.err.trim().split("\n").length, 1);
  assert.equal(got.out, "");
});

test("a refused key stops before any model call", () =>
  withServers(async (env, model) => {
    const got = await cli(["Any Seed rounds?"], { ...env, BLOOMWATCH_API_KEY: "wrong" });
    assert.equal(got.code, 1);
    assert.equal(got.err.trim(), "BloomWatch refused the request: This key is not valid.");
    assert.equal(model.seen.length, 0);
  }));

test("asks a question, strips terminal codes, and keeps a trace without the key", () =>
  withServers(async (env) => {
    const got = await cli(["Any", "Series A?"], env);
    assert.equal(got.code, 0, got.err);
    assert.equal(got.out, "One match.[2J\n");
    assert.doesNotMatch(readFileSync(env.ASK_TRACE_FILE, "utf8"), /test-key/);
    const shown = await cli(["trace"], env);
    assert.match(shown.out, /"Any Series A\?"/);
    assert.match(shown.out, /search_companies \{"round":"Series A"\}/);
  }));

test("eval scores a run and sets the exit code", () =>
  withServers(async (env) => {
    const got = await cli(["eval", "--only", "1,4", "--max-cost", "0.05"], env);
    assert.equal(got.code, 1);
    assert.match(got.out, / 4 FAIL[\s\S]*needed no lookup/);
    assert.match(got.out, /Score 0\/2/);
  }));
