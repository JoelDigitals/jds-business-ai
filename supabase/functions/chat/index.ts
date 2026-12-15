import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

// Open-source model running in the app's Render service. Text-only requests
// use it first; multimodal messages keep using the multimodal fallback.
async function localAI(messages: Array<{ role: string; content: unknown }>, maxTokens = 1024): Promise<{ content: string; model: string } | null> {
  if (messages.some((message) => typeof message.content !== "string")) return null;
  const apiKey = Deno.env.get("LOCAL_AI_API_KEY");
  if (!apiKey) return null;
  const endpoint = Deno.env.get("LOCAL_AI_PUBLIC_URL") || "https://jds-business-ai.de/api/public/local-ai";
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messages, maxTokens }),
      signal: AbortSignal.timeout(140_000),
    });
    if (!response.ok) { console.error("Local AI status", response.status); return null; }
    const data = await response.json();
    if (typeof data.content !== "string" || !data.content.trim()) return null;
    return { content: data.content, model: typeof data.model === "string" ? data.model : "local-open-source" };
  } catch (error) {
    console.error("Local AI unavailable", error instanceof Error ? error.message : "unknown");
    return null;
  }
}

// Fallback providers (OpenRouter -> Groq), OpenAI-compatible chat completions. Text only.
async function externalAI(msgs: any[]): Promise<string | null> {
  const textMsgs = msgs.map((m) => ({
    role: m.role,
    content: typeof m.content === "string"
      ? m.content
      : (m.content as any[]).filter((p) => p.type === "text").map((p) => p.text).join("\n") || "(Bild-Anhang wird von dieser KI nicht unterstützt)",
  }));
  const providers = [
    { name: "groq", key: Deno.env.get("GROQ_API_KEY"), url: "https://api.groq.com/openai/v1/chat/completions", model: Deno.env.get("GROQ_MODEL") || "openai/gpt-oss-120b" },
    { name: "openrouter", key: Deno.env.get("OPENROUTER_API_KEY"), url: "https://openrouter.ai/api/v1/chat/completions", model: Deno.env.get("OPENROUTER_MODEL") || "openrouter/free" },
  ];
  for (const p of providers) {
    if (!p.key) continue;
    try {
      const r = await fetch(p.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${p.key}`, "Content-Type": "application/json", "HTTP-Referer": "https://jds-business-ai.de", "X-Title": "JDS Business AI" },
        body: JSON.stringify({ model: p.model, messages: textMsgs }),
      });
      if (!r.ok) { console.error(p.name, r.status, await r.text()); continue; }
      const d = await r.json();
      const c = d.choices?.[0]?.message?.content;
      if (c) return c;
    } catch (e) { console.error(p.name, e); }
  }
  return null;
}

// Free fallback AI (Lovable AI Gateway Responses API, streamed)
async function freeAI(aiKey: string, instructions: string, input: any[]): Promise<string> {
  const resp = await fetch("https://ai.gateway.lovable.dev/v1/responses", {
    method: "POST",
    headers: { "Lovable-API-Key": aiKey, Authorization: `Bearer ${aiKey}`, "X-Lovable-AIG-SDK": "fetch", "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "openai/gpt-6-astra",
      instructions: instructions + " Keep the answer concise (max ~600 words).",
      input,
      stream: true,
      store: false,
      reasoning: { effort: "low" },
    }),
  });
  if (!resp.ok || !resp.body) {
    console.error("Free AI error", resp.status, await resp.text());
    const err: any = new Error("AI gateway error"); err.status = resp.status; throw err;
  }
  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = "", out = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const d = line.slice(5).trim();
      if (!d || d === "[DONE]") continue;
      try { const ev = JSON.parse(d); if (ev.type === "response.output_text.delta") out += ev.delta ?? ""; } catch { /* ignore */ }
    }
  }
  return out;
}

// Credit cost heuristics (JDS Business AI)
function computeCost(messages: Msg[]): number {
  const last = messages[messages.length - 1];
  if (!last) return 1;
  const attCount = last.attachments?.length ?? 0;
  const imageCount = last.attachments?.filter((a) => a.type.startsWith("image/")).length ?? 0;
  const textLen = (last.content ?? "").length +
    (last.attachments?.reduce((s, a) => s + (a.text?.length ?? 0), 0) ?? 0);
  let cost = 1;
  if (textLen > 2000) cost += 1;
  if (textLen > 8000) cost += 2;
  cost += imageCount * 2;
  cost += Math.max(0, attCount - imageCount); // +1 per non-image attachment
  return Math.min(cost, 10);
}

interface Attachment {
  name: string;
  type: string; // mime
  dataUrl?: string; // for images: data:image/...;base64,xxxx
  text?: string; // for text/pdf-extracted content
}
interface Msg { role: "user" | "assistant" | "system"; content: string; attachments?: Attachment[]; }

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...cors, "Content-Type": "application/json" } });

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );

    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...cors, "Content-Type": "application/json" } });

    const { conversationId, messages, lang } = await req.json() as { conversationId: string; messages: Msg[]; lang?: string };
    if (!conversationId || !Array.isArray(messages)) {
      return new Response(JSON.stringify({ error: "invalid_payload" }), { status: 400, headers: { ...cors, "Content-Type": "application/json" } });
    }

    const { data: conv, error: cvErr } = await supabase
      .from("chat_conversations").select("id, user_id").eq("id", conversationId).single();
    if (cvErr || !conv || conv.user_id !== userData.user.id) {
      return new Response(JSON.stringify({ error: "forbidden" }), { status: 403, headers: { ...cors, "Content-Type": "application/json" } });
    }

    let cost = computeCost(messages);
    const { data: ok, error: cErr } = await supabase.rpc("consume_credit", { _amount: cost });
    if (cErr) throw cErr;
    // No credits left -> free fallback AI (lighter model, shorter answers)
    const free = !ok;
    if (free) cost = 0;

    const langName = lang === "en" ? "English" : "German (Deutsch)";
    const sys = {
      role: "system" as const,
      content: `You are JDS Business AI, a friendly expert business assistant. Help with strategy, marketing, finance, legal, operations, and any business question. Always respond in ${langName}. Use rich markdown formatting: headings (##, ###), **bold**, *italic*, bullet/numbered lists, tables, and \`code\` blocks where helpful. Structure long answers with clear sections. When giving legal opinions, remind that it is not formal legal advice.`,
    };

    // Build messages with multimodal content for images, inline text for text/pdf
    const apiMessages = messages.map((m) => {
      const atts = m.attachments ?? [];
      if (atts.length === 0) return { role: m.role, content: m.content };

      const parts: any[] = [];
      const textParts: string[] = [];
      if (m.content) textParts.push(m.content);
      for (const a of atts) {
        if (a.type.startsWith("image/") && a.dataUrl) {
          parts.push({ type: "image_url", image_url: { url: a.dataUrl } });
        } else if (a.text) {
          textParts.push(`\n\n--- Anhang: ${a.name} (${a.type}) ---\n${a.text.slice(0, 20000)}\n--- Ende Anhang ---`);
        } else {
          textParts.push(`\n\n[Anhang ohne lesbaren Inhalt: ${a.name} (${a.type})]`);
        }
      }
      const textContent = textParts.join("\n");
      if (parts.length > 0) {
        return { role: m.role, content: [{ type: "text", text: textContent || "(siehe Anhang)" }, ...parts] };
      }
      return { role: m.role, content: textContent };
    });

    const local = await localAI([sys, ...apiMessages], free ? 768 : 1024);
    let content = local?.content ?? "";
    let provider = local ? `local:${local.model}` : "";
    const aiKey = Deno.env.get("LOVABLE_API_KEY");
    try {
      if (!content && !aiKey) throw new Error("LOVABLE_API_KEY missing");
      if (content) {
        // The local open-source model already answered.
      } else if (free) {
        const input = apiMessages.map((m: any) => ({
          role: m.role,
          content: typeof m.content === "string"
            ? m.content
            : m.content.map((p: any) => p.type === "image_url"
                ? { type: "input_image", image_url: p.image_url.url }
                : { type: "input_text", text: p.text }),
        }));
        content = await freeAI(aiKey ?? "", sys.content, input);
      } else {
        const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: `Bearer ${aiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model: "google/gemini-2.5-flash", messages: [sys, ...apiMessages] }),
        });
        if (!resp.ok) {
          console.error("AI error", resp.status, await resp.text());
          throw new Error("AI gateway error " + resp.status);
        }
        const data = await resp.json();
        content = data.choices?.[0]?.message?.content ?? "";
      }
      if (!content) throw new Error("empty");
    } catch (e) {
      console.error("Local/Lovable AI failed, trying OpenRouter/Groq", e);
      const fb = await externalAI([sys, ...apiMessages]);
      if (!fb) return new Response(JSON.stringify({ error: "ai_unavailable" }), { status: 503, headers: { ...cors, "Content-Type": "application/json" } });
      content = fb;
      provider = "external-fallback";
    }

    const last = messages[messages.length - 1];
    if (last?.role === "user") {
      // Persist user message text + small note about attachments (don't store full base64)
      const attNote = last.attachments?.length
        ? `\n\n_📎 ${last.attachments.length} Anhang/Anhänge: ${last.attachments.map(a => a.name).join(", ")}_`
        : "";
      await supabase.from("chat_messages").insert({
        conversation_id: conversationId,
        user_id: userData.user.id,
        role: "user",
        content: (last.content || "") + attNote,
      });
    }
    await supabase.from("chat_messages").insert({
      conversation_id: conversationId,
      user_id: userData.user.id,
      role: "assistant",
      content,
    });
    await supabase.from("chat_conversations").update({ updated_at: new Date().toISOString() }).eq("id", conversationId);

    return new Response(JSON.stringify({ content, cost, free, provider }), { headers: { ...cors, "Content-Type": "application/json" } });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "unknown" }), { status: 500, headers: { ...cors, "Content-Type": "application/json" } });
  }
});
