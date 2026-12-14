// Admin/Cron: classify customers' lead_status by reading their FB/IG conversations
// via Graph API v21.0 and evaluating chats with a 3-Tier Automatic Failover AI Chain:
// Tier 1: Groq -> Tier 2: OpenRouter Free -> Tier 3: Google Gemini (gemini-2.5-flash).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { decryptSecret } from "../_shared/fb-crypto.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const GRAPH_VERSION = "v21.0";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

function json(b: unknown, status = 200) {
  return new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

async function getPageToken(sb: ReturnType<typeof createClient>) {
  const { data } = await sb.from("app_config").select("fb_page_token_enc").limit(1).maybeSingle();
  if (data?.fb_page_token_enc) {
    try {
      return await decryptSecret(data.fb_page_token_enc);
    } catch { /* fallthrough */ }
  }
  return Deno.env.get("FB_PAGE_TOKEN") ?? null;
}

async function getPageId(sb: ReturnType<typeof createClient>) {
  const { data } = await sb.from("app_config").select("fb_page_id").limit(1).maybeSingle();
  return data?.fb_page_id || Deno.env.get("FB_PAGE_ID") || null;
}

async function resolveIgUserId(pageId: string, token: string): Promise<string | null> {
  try {
    const r = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/${pageId}?fields=instagram_business_account,connected_instagram_account&access_token=${encodeURIComponent(token)}`,
    );
    const j: any = await r.json();
    return j?.instagram_business_account?.id || j?.connected_instagram_account?.id || null;
  } catch {
    return null;
  }
}

async function fetchMessagesForPsid(
  pageId: string,
  igUserId: string | null,
  token: string,
  psid: string,
  platform: string,
) {
  const base = `https://graph.facebook.com/${GRAPH_VERSION}`;
  const isIg = platform === "instagram";
  const ownerId = isIg && igUserId ? igUserId : pageId;

  const convUrl = new URL(`${base}/${ownerId}/conversations`);
  convUrl.searchParams.set("user_id", psid);
  convUrl.searchParams.set("fields", "id");
  if (isIg) convUrl.searchParams.set("platform", "instagram");
  convUrl.searchParams.set("access_token", token);

  const cr = await fetch(convUrl.toString());
  const cj: any = await cr.json();
  if (!cr.ok) throw new Error(`conv lookup: ${JSON.stringify(cj)}`);
  const convId = cj.data?.[0]?.id;
  if (!convId) return [];

  const msgUrl = new URL(`${base}/${convId}`);
  msgUrl.searchParams.set("fields", "messages.limit(40){message,from,created_time}");
  msgUrl.searchParams.set("access_token", token);

  const mr = await fetch(msgUrl.toString());
  const mj: any = await mr.json();
  if (!mr.ok) throw new Error(`msg fetch: ${JSON.stringify(mj)}`);
  const msgs = (mj.messages?.data ?? []).reverse();
  return msgs.map((m: any) => ({
    from: m.from?.id === ownerId || m.from?.id === pageId ? "page" : "customer",
    text: m.message ?? "",
    at: m.created_time,
  }));
}

const CATEGORIES = ["ordered", "hot_lead", "potential", "info_seeker", "not_interested", "intake"] as const;

type ProviderName = "groq" | "openrouter" | "gemini";

interface ClassificationResult {
  status: string;
  reason: string;
  provider: ProviderName | null;
}

const GROQ_MODELS = ["qwen/qwen3.8-27b", "openai/gpt-oss-120b"] as const;
const OPENROUTER_MODELS = [
  "openrouter/free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
] as const;

const SYSTEM_PROMPT = `You analyse TRESSA (Bangladesh international fashion pre-order & ready-stock brand) Facebook/Instagram Page chats (Bangla, Banglish & English mixed) and classify the customer's lead status. Read the FULL conversation. Return ONLY a JSON object with "status" and "reason".

TRESSA ORDER RULES:
- Pre-order requires 30% advance payment (20-25 days delivery). Ready stock requires 130 BDT delivery charge advance (72 hours delivery).

STRICT CLASSIFICATION RULES:
- "ordered": Mark as ordered if ANY of these are true:
   (a) The PAGE explicitly confirms ("your order is confirmed", "অর্ডার কনফার্ম", "order placed", invoice/tracking id sent), OR
   (b) The customer shared a bKash / Nagad / Rocket payment trxID or last-4 digits of the sender number AS PROOF OF ADVANCE PAYMENT (e.g. "bkash last 4: 1234", "nagad theke 500 send korechi, last 4: 5678", "trxID 9A8B7C", "130 taka pathaisi"), OR
   (c) The customer confirms payment was completed.
- "hot_lead": Customer SHARED order details (name, address, phone, size, qty, product code like PT/MT/LT/MD/JT/SH) but NO payment proof and NO Page confirmation yet.
- "potential": Clear buying intent without full order details ("ami nibo", "I will order", "kivabe order korbo", "advance koto", asking to order later).
- "info_seeker": Only asking price/size/availability/delivery time without committing to buy.
- "not_interested": Customer explicitly or politely declined / opted out ("na", "nah", "lagbe na", "lagbena", "dorkar nai", "no", "nope", "not interested", "order korbo na", "kinbo na", "nibo na", "chai na", "bad den", "bondho koren", "too expensive", "delivery time onek beshi", "thanks not now", "না", "লাগবে না", "দরকার নাই", "অর্ডার করব না", "কিনব না", "বাদ দেন", or asked to stop messaging). Any clear refusal MUST be classified as "not_interested" so the customer is permanently excluded from future follow-ups.
- "intake": No real conversation — only greeting / sticker / single hi / auto-comment trigger with no reply.

When in doubt between "ordered" and "hot_lead", choose "hot_lead". A random 4-digit number without payment context is NOT proof — only count it as ordered if the message clearly mentions bkash/nagad/rocket/payment/advance/সেন্ড/পাঠাইছি.`;

function parseAIJson(rawText: string): { status: string; reason: string } {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  let jsonStr = cleaned;
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    jsonStr = cleaned.slice(firstBrace, lastBrace + 1);
  }
  const parsed = JSON.parse(jsonStr);
  return {
    status: typeof parsed?.status === "string" ? parsed.status : "intake",
    reason: typeof parsed?.reason === "string" ? parsed.reason : "AI classification completed",
  };
}

function isExhaustingStatus(status: number): boolean {
  return status === 429 || status === 402 || status === 401 || status === 403;
}

async function callGroq(
  apiKey: string,
  userPrompt: string,
  exhaustedProviders: Set<string>,
): Promise<{ status: string; reason: string }> {
  let lastErr = "no Groq models available";
  for (const model of GROQ_MODELS) {
    const modelKey = `groq:${model}`;
    if (exhaustedProviders.has(modelKey)) continue;

    const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userPrompt },
        ],
      }),
    });

    if (resp.status === 401 || resp.status === 402 || resp.status === 403) {
      exhaustedProviders.add("groq");
      throw new Error(`Groq auth/quota ${resp.status}`);
    }
    if (resp.status === 429 || resp.status === 404) {
      exhaustedProviders.add(modelKey);
      lastErr = `Groq ${model} HTTP ${resp.status}`;
      continue;
    }
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      lastErr = `Groq ${model} ${resp.status}: ${txt.slice(0, 160)}`;
      continue;
    }

    const j: any = await resp.json();
    const rawText: string | undefined = j?.choices?.[0]?.message?.content;
    if (!rawText) {
      lastErr = `empty Groq ${model} response`;
      continue;
    }
    return parseAIJson(rawText);
  }

  if (GROQ_MODELS.every((m) => exhaustedProviders.has(`groq:${m}`))) {
    exhaustedProviders.add("groq");
  }
  throw new Error(lastErr);
}

async function callOpenRouter(
  apiKey: string,
  userPrompt: string,
  exhaustedProviders: Set<string>,
): Promise<{ status: string; reason: string }> {
  let lastErr = "no OpenRouter models available";
  for (const model of OPENROUTER_MODELS) {
    const modelKey = `openrouter:${model}`;
    if (exhaustedProviders.has(modelKey)) continue;

    const resp = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "HTTP-Referer": "https://chat-tressa-buddy.vercel.app",
        "X-Title": "TRESSA MsgFlow",
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userPrompt },
        ],
      }),
    });

    if (resp.status === 401 || resp.status === 402 || resp.status === 403) {
      exhaustedProviders.add("openrouter");
      throw new Error(`OpenRouter auth/quota ${resp.status}`);
    }
    if (resp.status === 429 || resp.status === 404) {
      exhaustedProviders.add(modelKey);
      lastErr = `OpenRouter ${model} HTTP ${resp.status}`;
      continue;
    }
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      lastErr = `OpenRouter ${model} ${resp.status}: ${txt.slice(0, 160)}`;
      continue;
    }

    const j: any = await resp.json();
    const rawText: string | undefined = j?.choices?.[0]?.message?.content;
    if (!rawText) {
      lastErr = `empty OpenRouter ${model} response`;
      continue;
    }
    return parseAIJson(rawText);
  }

  if (OPENROUTER_MODELS.every((m) => exhaustedProviders.has(`openrouter:${m}`))) {
    exhaustedProviders.add("openrouter");
  }
  throw new Error(lastErr);
}

async function callGemini(
  apiKey: string,
  userPrompt: string,
  exhaustedProviders: Set<string>,
): Promise<{ status: string; reason: string }> {
  const endpoint = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent";
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: SYSTEM_PROMPT }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: userPrompt }],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            status: {
              type: "STRING",
              enum: [...CATEGORIES],
            },
            reason: {
              type: "STRING",
              description: "Short justification (1 sentence)",
            },
          },
          required: ["status", "reason"],
        },
      },
    }),
  });

  if (isExhaustingStatus(resp.status)) {
    exhaustedProviders.add("gemini");
    throw new Error(`Gemini auth/quota/rate_limit ${resp.status}`);
  }
  if (!resp.ok) {
    const txt = await resp.text().catch(() => "");
    throw new Error(`Gemini API ${resp.status}: ${txt.slice(0, 160)}`);
  }

  const j: any = await resp.json();
  const rawText: string | undefined = j?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) throw new Error("empty Gemini response");

  return parseAIJson(rawText);
}

async function classifyWithAI(
  name: string | null,
  msgs: { from: string; text: string }[],
  exhaustedProviders: Set<string>,
): Promise<ClassificationResult> {
  if (!msgs.length) return { status: "intake", reason: "no messages", provider: null };

  const transcript = msgs.map((m) => `${m.from === "page" ? "Page" : "Customer"}: ${m.text}`).join("\n");
  const userPrompt = `Customer: ${name ?? "Unknown"}\n\nFull chat (oldest first):\n${transcript}`;

  const providers: Array<{
    name: ProviderName;
    key: string | undefined;
    fn: (apiKey: string, prompt: string, exhausted: Set<string>) => Promise<{ status: string; reason: string }>;
  }> = [
    { name: "groq", key: Deno.env.get("GROQ_API_KEY"), fn: callGroq },
    { name: "openrouter", key: Deno.env.get("OPENROUTER_API_KEY"), fn: callOpenRouter },
    { name: "gemini", key: Deno.env.get("GEMINI_API_KEY"), fn: callGemini },
  ];

  const failures: string[] = [];

  for (const p of providers) {
    if (!p.key || exhaustedProviders.has(p.name)) continue;
    try {
      const res = await p.fn(p.key, userPrompt, exhaustedProviders);
      return { ...res, provider: p.name };
    } catch (e) {
      failures.push(`${p.name}: ${(e as Error).message}`);
    }
  }

  throw new Error(
    failures.length
      ? `All AI providers failed (${failures.join(" | ")})`
      : "No available AI providers (all configured providers exhausted or unconfigured)",
  );
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const sb = createClient(SUPABASE_URL, SERVICE);

    // Check system shutdown
    const { data: shutdownCfg } = await sb.from("app_config").select("system_shutdown").limit(1).maybeSingle();
    if (shutdownCfg?.system_shutdown) {
      return json({ ok: true, status: "shutdown", message: "System is shutdown. AI classification paused." });
    }

    const auth = req.headers.get("Authorization") ?? "";
    const bearer = auth.replace(/^Bearer\s+/i, "");
    const cronSecret = Deno.env.get("CRON_SECRET");
    const isServiceRole = bearer && (bearer === SERVICE || (cronSecret && bearer === cronSecret));
    if (!isServiceRole) {
      if (!auth) return json({ error: "unauthorized" }, 401);
      const userClient = createClient(SUPABASE_URL, ANON, { global: { headers: { Authorization: auth } } });
      const { data: u } = await userClient.auth.getUser();
      if (!u?.user) return json({ error: "unauthorized" }, 401);
      const { data: isAdmin } = await sb.rpc("has_role", { _user_id: u.user.id, _role: "admin" });
      if (!isAdmin) return json({ error: "forbidden" }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const customerIds: string[] | undefined = body.customer_ids;
    const limit: number = Math.min(body.limit ?? 25, 100);
    const onlyStale: boolean = body.only_stale ?? !customerIds;
    const onlyIntake: boolean = body.only_intake ?? false;

    let q = sb.from("customers")
      .select("id, fb_psid, name, platform, lead_status, last_interaction, last_analyzed_at, do_not_contact")
      .order("last_interaction", { ascending: false });
    if (customerIds?.length) q = q.in("id", customerIds);
    else {
      if (onlyIntake) q = q.eq("lead_status", "intake");
      q = q.limit(limit);
    }
    const { data: cust, error } = await q;
    if (error) return json({ error: error.message }, 500);

    const targets = (cust ?? []).filter((c: any) => {
      if (!onlyStale || customerIds?.length) return true;
      if (!c.last_analyzed_at) return true;
      if (!c.last_interaction) return false;
      return new Date(c.last_interaction) > new Date(c.last_analyzed_at);
    });

    if (!Deno.env.get("GROQ_API_KEY") && !Deno.env.get("OPENROUTER_API_KEY") && !Deno.env.get("GEMINI_API_KEY")) {
      return json(
        {
          error:
            "No AI provider keys configured. Set GROQ_API_KEY, OPENROUTER_API_KEY, and/or GEMINI_API_KEY via `supabase secrets set`.",
        },
        503,
      );
    }

    const token = await getPageToken(sb);
    const pageId = await getPageId(sb);
    if (!token || !pageId) return json({ error: "FB Page not configured" }, 400);

    const hasIg = targets.some((c: any) => c.platform === "instagram");
    const igUserId = hasIg ? await resolveIgUserId(pageId, token) : null;

    const exhaustedProviders = new Set<string>();
    const providersUsed: Record<string, number> = {};

    const out: Record<string, unknown> & {
      processed: number;
      skipped: number;
      ordered: number;
      hot_lead: number;
      potential: number;
      info_seeker: number;
      not_interested: number;
      intake: number;
      errors: string[];
      providers_used: Record<string, number>;
    } = {
      processed: 0,
      skipped: (cust?.length ?? 0) - targets.length,
      ordered: 0,
      hot_lead: 0,
      potential: 0,
      info_seeker: 0,
      not_interested: 0,
      intake: 0,
      errors: [],
      providers_used: providersUsed,
    };

    for (const c of targets) {
      try {
        const msgs = await fetchMessagesForPsid(pageId, igUserId, token, c.fb_psid, c.platform);
        const r = await classifyWithAI(c.name, msgs, exhaustedProviders);
        if (r.provider) {
          providersUsed[r.provider] = (providersUsed[r.provider] ?? 0) + 1;
        }
        const newStatus = (CATEGORIES as readonly string[]).includes(r.status) ? r.status : "intake";
        const nowIso = new Date().toISOString();
        const updatePayload: Record<string, unknown> = {
          lead_status: newStatus,
          ai_reason: r.reason,
          last_analyzed_at: nowIso,
        };
        if (newStatus === "not_interested") {
          updatePayload.do_not_contact = true;
          if (!c.do_not_contact) {
            updatePayload.opt_out_reason = "ai_detected_refusal";
            updatePayload.opt_out_at = nowIso;
          }
        }
        await sb.from("customers").update(updatePayload).eq("id", c.id);

        if (newStatus === "not_interested") {
          await sb
            .from("campaign_recipients")
            .update({
              status: "skipped",
              skip_reason: "ai_detected_refusal",
              error_msg: "Customer opted out",
            })
            .eq("customer_id", c.id)
            .eq("status", "pending");
        }

        if (newStatus !== c.lead_status) {
          await sb.from("lead_status_history").insert({
            customer_id: c.id,
            from_status: c.lead_status,
            to_status: newStatus,
            source: "ai",
            reason: r.reason,
          });
        }
        out[newStatus] = ((out[newStatus] as number) ?? 0) + 1;
        out.processed++;
      } catch (e) {
        out.errors.push(`${c.fb_psid}: ${(e as Error).message}`);
      }
    }
    return json({ ok: true, ...out });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
