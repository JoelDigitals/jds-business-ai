import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-api-key, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

// Open-source model running in the app's Render service.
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

// Fallback providers (OpenRouter -> Groq). Text only.
async function externalAI(msgs: Array<{ role: string; content: unknown }>): Promise<{ content: string; model: string } | null> {
  const textMsgs = msgs.map((m) => ({
    role: m.role,
    content: typeof m.content === "string"
      ? m.content
      : Array.isArray(m.content) ? (m.content as any[]).filter((p) => p?.type === "text").map((p) => p.text).join("\n") : String(m.content ?? ""),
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
      if (c) return { content: c, model: `${p.name}:${p.model}` };
    } catch (e) { console.error(p.name, e); }
  }
  return null;
}

type Tool = "business" | "imprint" | "privacy" | "legal" | "contract" | "general";

function buildSystem(lang: string, tool: Tool) {
  const langName = lang === "en" ? "English" : "German (Deutsch)";
  const base = `You are JDS Business AI, an expert business & legal assistant integrated into JDS Management. Always respond in ${langName}. Use rich markdown (## headings, **bold**, lists, tables, code blocks).`;
  switch (tool) {
    case "business":  return base + " You are a senior strategy consultant producing structured, actionable business plans.";
    case "imprint":   return base + " You generate German TMG/DDG-compliant Impressum text.";
    case "privacy":   return base + " You generate GDPR-compliant privacy policies.";
    case "legal":     return base + " You provide business legal guidance. Always include a disclaimer that it is not formal legal advice.";
    case "contract":  return base + " You draft professional contracts with all standard clauses.";
    default:          return base + " Help with strategy, marketing, finance, legal, operations and any business question.";
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  try {
    // --- Auth via API key ---
    const auth = req.headers.get("Authorization") ?? "";
    const headerKey = req.headers.get("x-api-key");
    const rawKey = headerKey ?? (auth.startsWith("Bearer ") ? auth.slice(7) : "");
    if (!rawKey || !rawKey.startsWith("jds_")) return json({ error: "missing_api_key" }, 401);

    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const hash = await sha256(rawKey);
    const { data: ownerId, error: vErr } = await supabaseAdmin.rpc("verify_api_key", { _hash: hash });
    if (vErr || !ownerId) return json({ error: "invalid_api_key" }, 401);

    await supabaseAdmin.rpc("touch_api_key", { _hash: hash });

    // --- Route ---
    const url = new URL(req.url);
    // Path looks like /public-api/chat or /public-api/document
    const parts = url.pathname.split("/").filter(Boolean);
    const action = parts[parts.length - 1];

    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const lang = (body.lang as string) || "de";
    let messages: Array<{ role: string; content: unknown }> = [];
    let tool: Tool = "general";

    if (action === "chat") {
      // { messages: [{role, content}], lang?, system? }
      const msgs = Array.isArray(body.messages) ? body.messages : null;
      if (!msgs || msgs.length === 0) return json({ error: "messages_required" }, 400);
      messages = [
        { role: "system", content: (body.system as string) || buildSystem(lang, "general") },
        ...msgs as any,
      ];
    } else if (action === "document") {
      // { tool: business|imprint|privacy|legal|contract, input: {...}, lang? }
      tool = (body.tool as Tool) || "business";
      const input = (body.input as Record<string, string>) || {};
      let userMsg = "";
      switch (tool) {
        case "business":
          userMsg = `Create a comprehensive business plan. Sections: Executive Summary, Business Idea, Market Analysis, Target Audience, Competitive Analysis, Marketing Strategy, Operations, Financial Plan, Risks, Roadmap.\n\nIdea: ${input.idea ?? ""}\nIndustry: ${input.industry ?? ""}\nTarget audience: ${input.target ?? ""}`;
          break;
        case "imprint":
          userMsg = `Generate a legally compliant Impressum (German law).\nCompany: ${input.company ?? ""}\nOwner/Director: ${input.owner ?? ""}\nAddress: ${input.address ?? ""}\nEmail: ${input.email ?? ""}\nPhone: ${input.phone ?? ""}`;
          break;
        case "privacy":
          userMsg = `Generate a complete GDPR-compliant privacy policy.\nWebsite: ${input.website ?? ""}\nController: ${input.company ?? ""}\nTools: ${input.tools ?? ""}`;
          break;
        case "legal":
          userMsg = `Answer this business legal question:\n\n${input.question ?? ""}\n\nStructure: Brief Answer, Detailed Explanation, Relevant Laws, Next Steps, Disclaimer.`;
          break;
        case "contract":
          userMsg = `Draft a professional contract.\nType: ${input.contractType ?? ""}\nParties: ${input.parties ?? ""}\nDetails: ${input.details ?? ""}\n\nInclude all standard clauses.`;
          break;
        default:
          return json({ error: "invalid_tool" }, 400);
      }
      messages = [
        { role: "system", content: buildSystem(lang, tool) },
        { role: "user", content: userMsg },
      ];
    } else {
      return json({ error: "unknown_action", hint: "Use /public-api/chat or /public-api/document" }, 404);
    }

    const local = await localAI(messages, action === "document" ? 1800 : 1024);
    let model = local ? `local:${local.model}` : ((body.model as string) || "google/gemini-2.5-flash");
    let content = local?.content ?? "";
    try {
      if (!content) {
        const aiKey = Deno.env.get("LOVABLE_API_KEY");
        if (!aiKey) throw new Error("LOVABLE_API_KEY missing");
        const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: `Bearer ${aiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model, messages }),
        });
        if (!resp.ok) {
          console.error("AI error", resp.status, await resp.text());
          throw new Error("AI gateway error " + resp.status);
        }
        const data = await resp.json();
        content = data.choices?.[0]?.message?.content ?? "";
        if (!content) throw new Error("empty");
      }
    } catch (e) {
      console.error("Local/Lovable AI failed, trying OpenRouter/Groq", e);
      const fb = await externalAI(messages);
      if (!fb) return json({ error: "ai_unavailable" }, 503);
      content = fb.content;
      model = fb.model;
    }

    // Persist document when action=document
    let documentId: string | null = null;
    if (action === "document") {
      const title = (body.title as string) || `${tool} (API)`;
      const { data: inserted } = await supabaseAdmin.from("documents").insert({
        user_id: ownerId,
        type: tool,
        title,
        content,
      }).select("id").single();
      documentId = inserted?.id ?? null;
    }

    return json({ content, documentId, model, action });
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : "unknown" }, 500);
  }
});
