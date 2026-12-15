import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const requestSchema = z.object({
  messages: z.array(z.object({
    role: z.enum(["system", "user", "assistant"]),
    content: z.string().max(40_000),
  })).min(1).max(40),
  maxTokens: z.number().int().min(64).max(2048).optional(),
}).refine(
  (value) => value.messages.reduce((total, message) => total + message.content.length, 0) <= 16_000,
  { message: "Total message content is too large" },
);

const responseHeaders = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

async function sha256(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return new Uint8Array(bytes);
}

async function validApiKey(request: Request, expected: string) {
  const authorization = request.headers.get("Authorization") ?? "";
  const provided = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const [providedHash, expectedHash] = await Promise.all([sha256(provided), sha256(expected)]);
  let difference = 0;
  for (let index = 0; index < expectedHash.length; index += 1) {
    difference |= (providedHash[index] ?? 0) ^ (expectedHash[index] ?? 0);
  }
  return difference === 0;
}

export const Route = createFileRoute("/api/public/local-ai")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: { Allow: "POST, OPTIONS" } }),
      POST: async ({ request }) => {
        const expectedKey = process.env["LOCAL_AI_API_KEY"];
        if (!expectedKey) return json({ error: "local_ai_not_configured" }, 503);
        if (!(await validApiKey(request, expectedKey))) return json({ error: "unauthorized" }, 401);

        let input: z.infer<typeof requestSchema>;
        try {
          const length = Number(request.headers.get("Content-Length") ?? "0");
          if (length > 1_000_000) return json({ error: "payload_too_large" }, 413);
          const reader = request.body?.getReader();
          if (!reader) return json({ error: "invalid_payload" }, 400);
          const decoder = new TextDecoder();
          let text = "";
          let size = 0;
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              size += value.byteLength;
              if (size > 1_000_000) {
                await reader.cancel();
                return json({ error: "payload_too_large" }, 413);
              }
              text += decoder.decode(value, { stream: true });
            }
            text += decoder.decode();
          } finally { reader.releaseLock(); }
          input = requestSchema.parse(JSON.parse(text));
        } catch {
          return json({ error: "invalid_payload" }, 400);
        }

        const port = process.env["LOCAL_AI_PORT"] || "3001";
        try {
          const response = await fetch(`http://127.0.0.1:${port}/generate`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
            signal: AbortSignal.timeout(300_000),
          });
          if (!response.ok) {
            console.error("Local model process returned", response.status);
            return json({ error: "local_ai_unavailable" }, 503);
          }
          const result = await response.json() as { content?: string; model?: string; durationMs?: number };
          if (!result.content) return json({ error: "local_ai_empty_response" }, 502);
          return json(result);
        } catch (error) {
          console.error("Local model process unavailable:", error instanceof Error ? error.message : "unknown");
          return json({ error: "local_ai_unavailable" }, 503);
        }
      },
    },
  },
});
