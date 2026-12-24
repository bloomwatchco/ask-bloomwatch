import { test } from "node:test";
import assert from "node:assert/strict";
import { apiClient } from "../src/api";
import { apiAccess, modelServer, SetupError } from "../src/config";
import { runTool } from "../src/tools";
import { fakeApi } from "./fakes";

async function withApi(body: (run: (name: string, input: unknown) => Promise<string>, seen: { url: string }[]) => Promise<void>) {
  const api = await fakeApi();
  const ctx = { get: apiClient({ baseUrl: api.url, apiKey: "test-key" }), siteUrl: "https://example.com" };
  try {
    await body((name, input) => runTool({ id: "t", name, input }, ctx), api.seen);
  } finally {
    api.close();
  }
}

test("search_companies maps inputs to the API and slims the rows", () =>
  withApi(async (run, seen) => {
    const got = JSON.parse(await run("search_companies", { place: "Denver", hasJobs: false, limit: 5 }));
    assert.equal(seen[0].url, "/api/v1/companies?hasJobs=false&location=Denver&limit=5&offset=0");
    assert.deepEqual(got.companies[0], { company: "[Example Co](https://example.com/companies/c1)", round: "Series A", raised: "$35M", date: "2026-12-01", place: "Denver, CO", openJobs: 0 });
    assert.equal(got.total, 1);
  }));

test("get_company reads the company and its jobs, and a bad ID is a plain error", () =>
  withApi(async (run, seen) => {
    assert.equal(JSON.parse(await run("get_company", { id: "c1" })).jobs.total, 0);
    assert.match(await run("get_company", { id: "nope" }), /no company with this ID/);
    const before = seen.length;
    assert.match(await run("get_company", { id: ".." }), /no company with this ID/);
    assert.equal(seen.length, before);
  }));

test("wrong inputs and unknown tools never reach the API", () =>
  withApi(async (run, seen) => {
    assert.match(await run("search_jobs", { limit: 500 }), /limit must be from 1 to 25/);
    assert.match(await run("search_jobs", { title: "x" }), /no input named title/);
    assert.match(await run("search_jobs", { seniority: "Boss" }), /must be one of/);
    assert.match(await run("get_company", {}), /id is required/);
    assert.match(await run("delete_everything", {}), /no tool named/);
    assert.equal(seen.length, 0);
  }));

test("settings: keys are required and never sent over plain http to another machine", () => {
  assert.throws(() => apiAccess({}), SetupError);
  assert.throws(() => apiAccess({ BLOOMWATCH_API_KEY: "k", BLOOMWATCH_BASE_URL: "http://example.com" }), /https/);
  assert.throws(() => modelServer({ MODEL: "m" }), SetupError);
  assert.throws(() => modelServer({ MODEL: "m", MODEL_BASE_URL: "http://example.com/v1" }), /https/);
  assert.equal(modelServer({ MODEL: "m", MODEL_BASE_URL: "http://localhost:1234/v1/" }).baseUrl, "http://localhost:1234/v1");
});
