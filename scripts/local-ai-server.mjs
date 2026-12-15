import { createServer } from "node:http";
import { env, pipeline } from "@huggingface/transformers";

const DEFAULT_MODEL = "onnx-community/Qwen2.5-1.5B-Instruct";
const MAX_BODY_BYTES = 1_000_000;

const port = Number(process.env.LOCAL_AI_PORT || 3001);
const model = process.env.LOCAL_AI_MODEL || DEFAULT_MODEL;
env.cacheDir = process.env.LOCAL_AI_CACHE_DIR || "/tmp/jds-business-ai-models";

let generatorPromise;
let loaded = false;
let queue = Promise.resolve();
let pending = 0;

function getGenerator() {
  if (!generatorPromise) {
    console.log(`[local-ai] Loading ${model}; the first request can take several minutes.`);
    generatorPromise = pipeline("text-generation", model, {
      device: "cpu",
      dtype: "q4",
    }).then((generator) => {
      loaded = true;
      console.log(`[local-ai] ${model} is ready.`);
      return generator;
    }).catch((error) => {
      generatorPromise = undefined;
      throw error;
    });
  }
  return generatorPromise;
}

export function extractGeneratedContent(output) {
  const generated = output?.[0]?.generated_text;
  if (typeof generated === "string") return generated.trim();
  if (Array.isArray(generated)) {
    const assistantMessages = generated.filter((message) => message?.role === "assistant");
    const last = assistantMessages.at(-1) ?? generated.at(-1);
    if (typeof last?.content === "string") return last.content.trim();
  }
  return "";
}

async function runGeneration(messages, maxTokens) {
  const generator = await getGenerator();
  const output = await generator(messages, {
    max_new_tokens: maxTokens,
    do_sample: false,
    repetition_penalty: 1.08,
    return_full_text: false,
  });
  const content = extractGeneratedContent(output);
  if (!content) throw new Error("The local model returned an empty response");
  return content;
}

function generate(messages, maxTokens) {
  if (pending >= 2) throw new Error("local_ai_busy");
  pending += 1;
  const task = queue.then(() => runGeneration(messages, maxTokens));
  queue = task.catch(() => undefined);
  return task.finally(() => { pending -= 1; });
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error("payload_too_large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(body));
}

const server = createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/health") {
    return sendJson(response, 200, { status: "ok", model, loaded });
  }
  if (request.method !== "POST" || request.url !== "/generate") {
    return sendJson(response, 404, { error: "not_found" });
  }

  const startedAt = Date.now();
  try {
    const body = await readJsonBody(request);
    if (!Array.isArray(body?.messages) || body.messages.length === 0 || body.messages.length > 40 ||
        body.messages.some((message) => !message || !["system", "user", "assistant"].includes(message.role) || typeof message.content !== "string") ||
        body.messages.reduce((size, message) => size + message.content.length, 0) > 16_000 ||
        (body.maxTokens !== undefined && (!Number.isInteger(body.maxTokens) || body.maxTokens < 64 || body.maxTokens > 2048))) {
      return sendJson(response, 400, { error: "invalid_payload" });
    }
    const messages = body.messages.map((message) => ({
      role: message.role,
      content: String(message.content ?? ""),
    }));
    const maxTokens = Math.min(Math.max(Number(body.maxTokens) || 1024, 64), 2048);
    const content = await generate(messages, maxTokens);
    return sendJson(response, 200, {
      content,
      model,
      durationMs: Date.now() - startedAt,
    });
  } catch (error) {
    console.error("[local-ai] Generation failed:", error instanceof Error ? error.message : "unknown");
    const status = error instanceof SyntaxError ? 400 : error instanceof Error && error.message === "payload_too_large" ? 413 : error instanceof Error && error.message === "local_ai_busy" ? 429 : 500;
    return sendJson(response, status, { error: status === 400 ? "invalid_payload" : status === 413 ? "payload_too_large" : status === 429 ? "local_ai_busy" : "local_generation_failed" });
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`[local-ai] Listening on 127.0.0.1:${port}`);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
