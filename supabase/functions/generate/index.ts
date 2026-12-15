import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

// Open-source model running in the app's Render service.
async function localAI(messages: Array<{ role: string; content: unknown }>, maxTokens = 2048): Promise<{ content: string; model: string } | null> {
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

// Fallback providers (OpenRouter -> Groq), OpenAI-compatible chat completions.
async function externalAI(msgs: any[]): Promise<string | null> {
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
        body: JSON.stringify({ model: p.model, messages: msgs }),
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
      instructions: instructions + " Keep the answer concise (max ~800 words).",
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

const TOOL_COST: Record<string, number> = {
  business: 5,
  contract: 4,
  privacy: 3,
  imprint: 2,
  legal: 2,
};

type Tool = "business" | "imprint" | "privacy" | "legal" | "contract";

function buildPrompt(tool: Tool, lang: string, input: Record<string, string>) {
  const langName = lang === "en" ? "English" : "German (Deutsch)";
  const sys = `You are JDS Business AI, an expert business and legal AI assistant. Always respond in ${langName}. Format your output with markdown headings (## for sections, ### for sub) and clear paragraphs. Be thorough but precise.`;

  switch (tool) {
    case "business":
      return {
        sys: sys + " You are a senior strategy consultant. Produce structured, actionable business plans.",
        user: `Create a comprehensive business plan with sections: Executive Summary, Business Idea, Market Analysis, Target Audience, Competitive Analysis, Marketing Strategy, Operations, Financial Plan (rough estimates), Risks, Roadmap.\n\nIdea: ${input.idea}\nIndustry: ${input.industry}\nTarget audience: ${input.target}`,
      };
    case "imprint":
      return {
        sys: sys + " You generate German TMG/DDG-compliant Impressum text.",
        user: `Generate a legally compliant Impressum (German law).\nCompany: ${input.company}\nOwner/Director: ${input.owner}\nAddress: ${input.address}\nEmail: ${input.email}\nPhone: ${input.phone}\n\nInclude all required fields. Add EU-Streitschlichtung reference and OS platform link.`,
      };
    case "privacy":
      return {
        sys: sys + " You generate GDPR-compliant privacy policies.",
        user: `Generate a complete GDPR-compliant privacy policy.\nWebsite: ${input.website}\nController: ${input.company}\nTools used: ${input.tools}\n\nCover: data controller, data collection, cookies, third-party services, user rights (Art. 15-22 GDPR), contact, complaint right.`,
      };
    case "legal":
      return {
        sys: sys + " You provide general legal guidance for business questions. Always include a disclaimer that this is not formal legal advice.",
        user: `Provide a thorough answer to this business legal question:\n\n${input.question}\n\nStructure: Brief Answer, Detailed Explanation, Relevant Laws/Articles, Recommended Next Steps, Disclaimer.`,
      };
    case "contract":
      return {
        sys: sys + " You draft professional contracts.",
        user: `Draft a professional contract.\nType: ${input.contractType}\nParties: ${input.parties}\nKey details: ${input.details}\n\nInclude all standard clauses (parties, subject matter, obligations, term, termination, confidentiality, governing law, signatures).`,
      };
  }
}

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

    const { tool, lang, input, title } = await req.json() as { tool: Tool; lang: string; input: Record<string, string>; title: string };

    const cost = TOOL_COST[tool] ?? 2;
    const { data: ok, error: cErr } = await supabase.rpc("consume_credit", { _amount: cost });
    if (cErr) throw cErr;
    const free = !ok; // fallback to free AI when credits are empty

    const { sys, user } = buildPrompt(tool, lang, input);

    const messages = [{ role: "system", content: sys }, { role: "user", content: user }];
    const local = await localAI(messages, free ? 1000 : 1800);
    let content = local?.content ?? "";
    const provider = local ? `local:${local.model}` : "external-fallback";
    const aiKey = Deno.env.get("LOVABLE_API_KEY");

    try {
    if (!content && !aiKey) throw new Error("LOVABLE_API_KEY missing");
    if (content) {
      // The local open-source model already answered.
    } else if (free) {
      content = await freeAI(aiKey ?? "", sys, [{ role: "user", content: user }]);
    } else {
      const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${aiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "google/gemini-2.5-flash",
          messages,
        }),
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
      const fb = await externalAI(messages);
      if (!fb) return new Response(JSON.stringify({ error: "ai_unavailable" }), { status: 503, headers: { ...cors, "Content-Type": "application/json" } });
      content = fb;
    }

    const { data: inserted } = await supabase.from("documents").insert({
      user_id: userData.user.id,
      type: tool,
      title,
      content,
    }).select("id").single();

    return new Response(
      JSON.stringify({ content, documentId: inserted?.id ?? null, free, provider }),
      { headers: { ...cors, "Content-Type": "application/json" } }
    );
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "unknown" }), { status: 500, headers: { ...cors, "Content-Type": "application/json" } });
  }
});
