import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

let child;
const url = "http://127.0.0.1:3918";
before(async () => {
  child = spawn(process.execPath, ["scripts/local-ai-server.mjs"], {
    env: { ...process.env, LOCAL_AI_PORT: "3918" }, stdio: "ignore",
  });
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try { if ((await fetch(`${url}/health`)).ok) return; } catch { /* startup */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Model HTTP process did not start");
});
after(async () => {
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
  }
});

test("Render process reports the configured CPU model without loading it", async () => {
  const response = await fetch(`${url}/health`);
  const body = await response.json();
  assert.equal(body.model, "onnx-community/Qwen2.5-1.5B-Instruct");
  assert.equal(body.loaded, false);
});
test("local process rejects unknown message roles", async () => {
  const response = await fetch(`${url}/generate`, { method: "POST", body: JSON.stringify({ messages: [{ role: "admin", content: "test" }] }) });
  assert.equal(response.status, 400);
});
test("local process bounds input length before inference", async () => {
  const response = await fetch(`${url}/generate`, { method: "POST", body: JSON.stringify({ messages: [{ role: "user", content: "a".repeat(16001) }] }) });
  assert.equal(response.status, 400);
});
test("local process rejects malformed JSON", async () => {
  const response = await fetch(`${url}/generate`, { method: "POST", body: "{" });
  assert.equal(response.status, 400);
});

for (const name of ["chat", "generate", "public-api"]) {
  test(`${name}: local provider returns the server model and content`, async () => {
    const source = await readFile(`supabase/functions/${name}/index.ts`, "utf8");
    const match = source.match(/async function localAI[\s\S]*?\n}\n/);
    assert.ok(match);
    // Strip only the helper's TypeScript signature so tests exercise the actual deployed body.
    const helper = match[0].replace(/async function localAI\([^\n]+\)\: Promise<[^\n]+> \{/, "async function localAI(messages, maxTokens = 1024) {");
    let calls = 0;
    const context = vm.createContext({
      Deno: { env: { get: (key) => key === "LOCAL_AI_API_KEY" ? "test-only" : "https://test.invalid/local-ai" } },
      AbortSignal, console,
      fetch: async (_url, request) => {
        calls += 1;
        assert.equal(request.headers.Authorization, "Bearer test-only");
        return Response.json({ content: "Lokale Antwort", model: "Qwen" });
      },
    });
    vm.runInContext(`${helper}; globalThis.localAI = localAI;`, context);
    const result = await context.localAI([{ role: "user", content: "Hallo" }]);
    assert.equal(result.content, "Lokale Antwort");
    assert.equal(result.model, "Qwen");
    assert.equal(calls, 1);
    assert.equal(await context.localAI([{ role: "user", content: [{ type: "image_url" }] }]), null);
    assert.equal(calls, 1);
    context.fetch = async () => Response.json({ error: "unavailable" }, { status: 503 });
    assert.equal(await context.localAI([{ role: "user", content: "Hallo" }]), null);
  });
}