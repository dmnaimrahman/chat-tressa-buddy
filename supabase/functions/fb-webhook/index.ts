// Facebook Messenger webhook: GET verify, POST events
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-hub-signature-256",
};

const VERIFY_TOKEN = Deno.env.get("WEBHOOK_VERIFY_TOKEN")!;
const APP_SECRET = Deno.env.get("FB_APP_SECRET")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

async function verifySig(secret: string, body: string, header: string | null) {
  if (!header) return false;
  const expected = header.replace("sha256=", "");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const hex = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return hex === expected;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const url = new URL(req.url);

  if (req.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    if (mode === "subscribe" && token === VERIFY_TOKEN) {
      return new Response(challenge ?? "", { status: 200 });
    }
    return new Response("forbidden", { status: 403 });
  }

  if (req.method === "POST") {
    const raw = await req.text();
    const sigOk = await verifySig(APP_SECRET, raw, req.headers.get("x-hub-signature-256"));
    if (!sigOk) {
      console.warn("Invalid FB signature");
      return new Response("ok", { status: 200, headers: corsHeaders });
    }

    const sb = createClient(SUPABASE_URL, SERVICE_KEY);
    // Check shutdown flag — if shutdown, ack 200 to FB but don't process
    const { data: shutdownCfg } = await sb.from("app_config").select("system_shutdown").limit(1).maybeSingle();
    const isShutdown = shutdownCfg?.system_shutdown === true;
    try {
      const body = JSON.parse(raw);
      for (const entry of body.entry ?? []) {
        // Instagram messages come via entry.messaging too, but the object is "instagram"
        const platform = body.object === "instagram" ? "instagram" : "facebook";
        for (const ev of entry.messaging ?? []) {
          const psid = ev.sender?.id;
          if (!psid) continue;

          if (ev.message) {
            const now = new Date();
            const expires = new Date(now.getTime() + 24 * 3600 * 1000);
            const { data: existing } = await sb.from("customers").select("id").eq("fb_psid", psid).maybeSingle();
            if (existing) {
              await sb.from("customers").update({
                last_interaction: now.toISOString(),
                window_expires_at: expires.toISOString(),
                platform,
              }).eq("id", existing.id);
            } else {
              await sb.from("customers").insert({
                fb_psid: psid,
                platform,
                first_interaction: now.toISOString(),
                last_interaction: now.toISOString(),
                window_expires_at: expires.toISOString(),
              });
            }
            const { data: cust } = await sb.from("customers").select("id").eq("fb_psid", psid).maybeSingle();
            await sb.from("message_logs").insert({
              customer_id: cust?.id,
              fb_psid: psid,
              direction: "inbound",
              message_text: ev.message.text ?? "",
              policy_used: "inbound",
              fb_message_id: ev.message.mid,
            });
            // Fire-and-forget AI reanalysis for this customer on new inbound message
            if (cust?.id && !isShutdown) {
              const cronSecret = Deno.env.get("CRON_SECRET");
              if (cronSecret) {
                fetch(`${SUPABASE_URL}/functions/v1/ai-classify-leads`, {
                  method: "POST",
                  headers: {
                    "Authorization": `Bearer ${cronSecret}`,
                    "Content-Type": "application/json",
                  },
                  body: JSON.stringify({ customer_ids: [cust.id] }),
                }).catch((e) => console.error("ai reanalysis trigger failed", e));
              }
            }
          } else if (ev.optin?.one_time_notif_token) {
            await sb.from("customers").update({
              opted_in_otn: true,
              otn_token: ev.optin.one_time_notif_token,
            }).eq("fb_psid", psid);
          }
        }
      }
    } catch (e) {
      console.error("webhook error", e);
    }
    return new Response("ok", { status: 200, headers: corsHeaders });
  }

  return new Response("method not allowed", { status: 405, headers: corsHeaders });
});
