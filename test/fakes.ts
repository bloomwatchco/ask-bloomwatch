import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

// Small stand-ins for a model server and the BloomWatch API, on this machine
// only, so the tests need no keys and cost nothing. Every name is made up.

export interface Seen {
  method: string;
  url: string;
  authorization?: string;
  body: any;
}

export async function fakeServer(handle: (req: Seen, res: ServerResponse) => void) {
  const seen: Seen[] = [];
  const server = createServer(async (req: IncomingMessage, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    const entry = { method: req.method!, url: req.url!, authorization: req.headers.authorization, body: raw ? JSON.parse(raw) : null };
    seen.push(entry);
    handle(entry, res);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    seen,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

export function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

const event = (chunk: unknown) => `data: ${JSON.stringify(chunk)}\n\n`;
const usage = { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100 } };

export function sse(res: ServerResponse, chunks: unknown[], end = true) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const c of chunks) res.write(event(c));
  if (end) res.end("data: [DONE]\n\n");
}

export const says = (text: string) => [{ choices: [{ delta: { content: text } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }, usage];

/** A tool call split the way real servers send it: the name first, then the inputs in pieces. */
export const calls = (name: string, input: object) => {
  const args = JSON.stringify(input);
  return [
    { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name, arguments: "" } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(0, 3) } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(3) } }] } }] },
    { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
    usage,
  ];
};

export const COMPANY = {
  id: "c1",
  name: "Example [Co]",
  website: null,
  fundingRound: "Series A",
  fundingRoundEstimate: null,
  roundAmount: 35_000_000,
  roundCurrency: "USD",
  roundCloseDate: "2026-12-01T00:00:00.000Z",
  locationHq: "Denver, CO",
  investorNames: [],
  industries: [],
  oneLineSummary: null,
  employeeCountEstimate: null,
  openJobCount: 0,
};

export function fakeApi(key = "test-key") {
  return fakeServer((req, res) => {
    if (req.authorization !== `Bearer ${key}`) return json(res, 401, { error: "This key is not valid.", code: "invalid_key" });
    const path = new URL(req.url, "http://x").pathname;
    if (path === "/api/v1/status") return json(res, 200, {});
    if (path === "/api/v1/companies") return json(res, 200, { data: [COMPANY], total: 1 });
    if (path === "/api/v1/companies/c1") return json(res, 200, { data: COMPANY });
    if (path === "/api/v1/jobs") return json(res, 200, { data: [], total: 0 });
    return json(res, 404, { error: "No company with this id.", code: "not_found" });
  });
}
