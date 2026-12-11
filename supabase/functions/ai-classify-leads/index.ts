// Admin/Cron: classify customers' lead_status by reading their FB/IG conversations
// via Graph API v21.0 and asking Gemini / OpenRouter / Lovable AI to evaluate the chat.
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
const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY") ?? "";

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

async function classifyWithAI(name: string | null, msgs: { from: string; text: string }[]) {
  if (!msgs.length) return { status: "intake", reason: "no messages" };
  const transcript = msgs.map((m) => `${m.from === "page" ? "Page" : "Customer"}: ${m.text}`).join("\n");
  const sys = `You analyse TRESSA (Bangladesh international fashion pre-order & ready-stock brand) Facebook/Instagram Page chats (Bangla, Banglish & English mixed) and classify the customer's lead status. Read the FULL conversation. Return ONLY via the tool call.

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
- "not_interested": Customer declined ("no", "lagbe na", "too expensive", "delivery time onek beshi", "thanks not now").
- "intake": No real conversation — only greeting / sticker / single hi / auto-comment trigger with no reply.

When in doubt between "ordered" and "hot_lead", choose "hot_lead". A random 4-digit number without payment context is NOT proof — only count it as ordered if the message clearly mentions bkash/nagad/rocket/payment/advance/সেন্ড/পাঠাইছি.`;

  const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");
  const OPENROUTER_API_KEY = Deno.env.get("OPENROUTER_API_KEY");
  const useGemini = !!GEMINI_API_KEY;
  const useOpenRouter = !useGemini && !!OPENROUTER_API_KEY;
  const geminiEndpoint = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
  const endpoint = useGemini
    ? geminiEndpoint
    : useOpenRouter
    ? "https://openrouter.ai/api/v1/chat/completions"
    : "https://ai.gateway.lovable.dev/v1/chat/completions";
  const apiKey = useGemini ? GEMINI_API_KEY : useOpenRouter ? OPENROUTER_API_KEY : LOVABLE_API_KEY;
  if (!apiKey) throw new Error("No AI API key configured (set GEMINI_API_KEY, OPENROUTER_API_KEY, or LOVABLE_API_KEY)");
  const model = useGemini ? "gemini-2.5-flash" : "google/gemini-2.5-flash";

  async function doCall(url: string, key: string, mdl: string) {
    return fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        ...(url.includes("openrouter.ai") ? { "HTTP-Referer": "https://chat-tressa-buddy.vercel.app", "X-Title": "TRESSA Lead Classifier" } : {}),
      },
      body: JSON.stringify({
        model: mdl,
        messages: [
          { role: "system", content: sys },
          { role: "user", content: `Customer: ${name ?? "Unknown"}\n\nFull chat (oldest first):\n${transcript}` },
        ],
        tools: [{
          type: "function",
          function: {
            name: "set_lead_status",
            description: "Classify the lead based on full conversation",
            parameters: {
              type: "object",
              properties: {
                status: { type: "string", enum: [...CATEGORIES] },
                reason: { type: "string", description: "Short justification (1 sentence)" },
              },
              required: ["status", "reason"],
              additionalProperties: false,
            },
          },
        }],
        tool_choice: { type: "function", function: { name: "set_lead_status" } },
      }),
    });
  }

  let resp = await doCall(endpoint, apiKey, model);
  if (useGemini && !resp.ok && OPENROUTER_API_KEY) {
    console.log(`Gemini failed (${resp.status}), falling back to OpenRouter`);
    resp = await doCall("https://openrouter.ai/api/v1/chat/completions", OPENROUTER_API_KEY, "google/gemini-2.5-flash");
  }
  if (!resp.ok && LOVABLE_API_KEY && (useGemini || useOpenRouter)) {
    console.log(`Provider failed (${resp.status}), falling back to Lovable AI`);
    resp = await doCall("https://ai.gateway.lovable.dev/v1/chat/completions", LOVABLE_API_KEY, "google/gemini-2.5-flash");
  }
  if (resp.status === 429) throw new Error("rate_limited");
  if (resp.status === 402) throw new Error("ai_credits_exhausted");
  if (!resp.ok) throw new Error(`AI ${resp.status}: ${await resp.text()}`);
  const j: any = await resp.json();
  const args = j.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
  if (!args) throw new Error("no tool call");
  return JSON.parse(args);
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
      .select("id, fb_psid, name, platform, lead_status, last_interaction, last_analyzed_at")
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

    const token = await getPageToken(sb);
    const pageId = await getPageId(sb);
    if (!token || !pageId) return json({ error: "FB Page not configured" }, 400);

    const hasIg = targets.some((c: any) => c.platform === "instagram");
    const igUserId = hasIg ? await resolveIgUserId(pageId, token) : null;

    const out: Record<string, number> & { processed: number; skipped: number; errors: string[] } = {
      processed: 0,
      skipped: (cust?.length ?? 0) - targets.length,
      ordered: 0,
      hot_lead: 0,
      potential: 0,
      info_seeker: 0,
      not_interested: 0,
      intake: 0,
      errors: [],
    };

    for (const c of targets) {
      try {
        const msgs = await fetchMessagesForPsid(pageId, igUserId, token, c.fb_psid, c.platform);
        const r = await classifyWithAI(c.name, msgs);
        const newStatus = CATEGORIES.includes(r.status) ? r.status : "intake";
        await sb.from("customers").update({
          lead_status: newStatus,
          ai_reason: r.reason,
          last_analyzed_at: new Date().toISOString(),
        }).eq("id", c.id);

        if (newStatus !== c.lead_status) {
          await sb.from("lead_status_history").insert({
            customer_id: c.id,
            from_status: c.lead_status,
            to_status: newStatus,
            source: "ai",
            reason: r.reason,
          });
        }
        out[newStatus] = (out[newStatus] ?? 0) + 1;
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
