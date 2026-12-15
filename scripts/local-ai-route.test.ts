import { afterEach, test } from "bun:test";
import assert from "node:assert/strict";
import { Route } from "../src/routes/api/public/local-ai";

const originalFetch = globalThis.fetch;
const originalKey = process.env["LOCAL_AI_API_KEY"];
afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) delete process.env["LOCAL_AI_API_KEY"];
  else process.env["LOCAL_AI_API_KEY"] = originalKey;
});

function handler() {
  const handlers = Route.options.server?.handlers;
  if (!handlers || typeof handlers === "function" || typeof handlers.POST !== "function") {
    throw new Error("Local model POST handler missing");
  }
  return handlers.POST;
}

test("public inference endpoint refuses a wrong key before forwarding", async () => {
  process.env["LOCAL_AI_API_KEY"] = "test-only-not-a-real-key";
  let forwarded = false;
  globalThis.fetch = (async () => { forwarded = true; return Response.json({}); }) as typeof fetch;
  const response = await handler()({ request: new Request("http://localhost/api/public/local-ai", {
    method: "POST", headers: { Authorization: "Bearer wrong-key" }, body: "{}",
  }) } as Parameters<ReturnType<typeof handler>>[0]);
  assert.ok(response instanceof Response);
  assert.equal(response.status, 401);
  assert.equal(forwarded, false);
});

test("authorized endpoint passes text to loopback and returns model output", async () => {
  process.env["LOCAL_AI_API_KEY"] = "test-only-not-a-real-key";
  let forwarded = false;
  globalThis.fetch = (async (url, options) => {
    assert.equal(url, `http://127.0.0.1:${process.env["LOCAL_AI_PORT"] || "3001"}/generate`);
    assert.equal(JSON.parse(String(options?.body)).messages[0].content, "Hallo JDS");
    forwarded = true;
    return Response.json({ content: "Lokale Antwort", model: "Qwen" });
  }) as typeof fetch;
  const response = await handler()({ request: new Request("http://localhost/api/public/local-ai", {
    method: "POST", headers: { Authorization: "Bearer test-only-not-a-real-key" },
    body: JSON.stringify({ messages: [{ role: "user", content: "Hallo JDS" }] }),
  }) } as Parameters<ReturnType<typeof handler>>[0]);
  assert.ok(response instanceof Response);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).content, "Lokale Antwort");
  assert.equal(forwarded, true);
});

test("authorized endpoint bounds total prompt length before forwarding", async () => {
  process.env["LOCAL_AI_API_KEY"] = "test-only-not-a-real-key";
  let forwarded = false;
  globalThis.fetch = (async () => { forwarded = true; return Response.json({}); }) as typeof fetch;
  const response = await handler()({ request: new Request("http://localhost/api/public/local-ai", {
    method: "POST", headers: { Authorization: "Bearer test-only-not-a-real-key" },
    body: JSON.stringify({ messages: [{ role: "user", content: "a".repeat(16001) }] }),
  }) } as Parameters<ReturnType<typeof handler>>[0]);
  assert.ok(response instanceof Response);
  assert.equal(response.status, 400);
  assert.equal(forwarded, false);
});