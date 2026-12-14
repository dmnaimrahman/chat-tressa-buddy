// Facebook Messenger & Instagram DM webhook: GET verify, POST events
// Supports: dynamic app_config secrets, echo filtering, 7-day Click-to-Messenger/IG Ad window tracking,
// and Marketing Messages / OTN opt-in capture.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { decryptSecret } from "../_shared/fb-crypto.ts";
import { detectDeterministicOptOut } from "../_shared/opt-out.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-hub-signature-256",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

async function verifySig(secret: string, body: string, header: string | null) {
  if (!header || !secret) return false;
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

async function getWebhookConfig(sb: ReturnType<typeof createClient>) {
  const { data } = await sb
    .from("app_config")
    .select("fb_page_id, webhook_verify_token, fb_app_secret_enc, system_shutdown")
    .limit(1)
    .maybeSingle();

  let appSecret = Deno.env.get("FB_APP_SECRET") ?? "";
  if (data?.fb_app_secret_enc) {
    try {
      appSecret = await decryptSecret(data.fb_app_secret_enc);
    } catch { /* fallback to env */ }
  }
  const verifyToken = data?.webhook_verify_token || Deno.env.get("WEBHOOK_VERIFY_TOKEN") || "";
  const pageId = data?.fb_page_id || Deno.env.get("FB_PAGE_ID") || "";
  return {
    appSecret,
    verifyToken,
    pageId,
    isShutdown: data?.system_shutdown === true,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const url = new URL(req.url);
  const sb = createClient(SUPABASE_URL, SERVICE_KEY);
  const cfg = await getWebhookConfig(sb);

  if (req.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    if (mode === "subscribe" && cfg.verifyToken && token === cfg.verifyToken) {
      return new Response(challenge ?? "", { status: 200 });
    }
    return new Response("forbidden", { status: 403 });
  }

  if (req.method === "POST") {
    const raw = await req.text();
    const sigOk = await verifySig(cfg.appSecret, raw, req.headers.get("x-hub-signature-256"));
    if (!sigOk) {
      console.warn("Invalid FB webhook signature");
      return new Response("ok", { status: 200, headers: corsHeaders });
    }

    try {
      const body = JSON.parse(raw);
      for (const entry of body.entry ?? []) {
        const platform = body.object === "instagram" ? "instagram" : "facebook";
        const entryOwnerId = String(entry.id ?? "");

        for (const ev of entry.messaging ?? []) {
          const psid = String(ev.sender?.id ?? "");
          if (!psid) continue;

          // Ignore echo messages sent by our own Facebook Page / Instagram account
          if (ev.message?.is_echo) continue;
          if (psid === cfg.pageId || (entryOwnerId && psid === entryOwnerId)) continue;

          const now = new Date();
          const expires24h = new Date(now.getTime() + 24 * 3600 * 1000);

          // Detect Click-to-Messenger / Click-to-IG Ad referral -> Meta grants a 7-day promotional window
          const referral = ev.referral || ev.postback?.referral || ev.message?.referral;
          const isAdReferral =
            referral?.source === "ADS" ||
            !!referral?.ad_id ||
            !!referral?.ads_context_data;
          const adWindowExpires = isAdReferral
            ? new Date(now.getTime() + 168 * 3600 * 1000).toISOString()
            : null;
          const adReferralId = referral?.ad_id ? String(referral.ad_id) : null;

          if (ev.message || ev.postback || isAdReferral) {
            const { data: existing } = await sb
              .from("customers")
              .select("id, ad_window_expires_at, lead_status, do_not_contact")
              .eq("fb_psid", psid)
              .maybeSingle();

            const messageText: string = ev.message?.text ?? "";
            const optOut = detectDeterministicOptOut(messageText);

            const customerPatch: Record<string, unknown> = {
              last_interaction: now.toISOString(),
              window_expires_at: expires24h.toISOString(),
              platform,
            };
            if (adWindowExpires) {
              customerPatch.ad_window_expires_at = adWindowExpires;
              if (adReferralId) {
                customerPatch.ad_referral_id = adReferralId;
                customerPatch.ad_referral_ad_id = adReferralId;
              }
            }
            if (optOut.matched) {
              customerPatch.do_not_contact = true;
              customerPatch.lead_status = "not_interested";
              customerPatch.opt_out_reason = "customer_declined";
              customerPatch.opt_out_at = now.toISOString();
              customerPatch.opt_out_trigger_text = messageText.slice(0, 500);
            }

            let customerId: string | null = existing?.id ?? null;
            if (existing) {
              await sb.from("customers").update(customerPatch).eq("id", existing.id);
            } else {
              const { data: inserted } = await sb.from("customers").insert({
                fb_psid: psid,
                first_interaction: now.toISOString(),
                ...customerPatch,
              }).select("id").single();
              customerId = inserted?.id ?? null;
            }

            if (optOut.matched && customerId) {
              // Cancel any pending follow-up campaign sends for this customer immediately
              await sb
                .from("campaign_recipients")
                .update({
                  status: "skipped",
                  skip_reason: "customer_opted_out",
                  error_msg: "Customer opted out",
                })
                .eq("customer_id", customerId)
                .eq("status", "pending");

              if (existing?.lead_status !== "not_interested") {
                await sb.from("lead_status_history").insert({
                  customer_id: customerId,
                  from_status: existing?.lead_status ?? null,
                  to_status: "not_interested",
                  source: "webhook_optout",
                  reason: `Customer declined (${optOut.layer}: "${optOut.trigger}")`,
                });
              }
            }

            if (ev.message) {
              await sb.from("message_logs").insert({
                customer_id: customerId,
                fb_psid: psid,
                direction: "inbound",
                message_text: ev.message.text ?? (ev.message.attachments?.length ? "[attachment]" : ""),
                policy_used: optOut.matched ? "inbound_opt_out" : (isAdReferral ? "inbound_ad_7d" : "inbound"),
                fb_message_id: ev.message.mid,
              });
            }

            // Fire-and-forget AI reanalysis on new inbound message (skip if already deterministically opted out)
            if (customerId && !cfg.isShutdown && ev.message?.text && !optOut.matched) {
              const cronSecret = Deno.env.get("CRON_SECRET");
              if (cronSecret) {
                fetch(`${SUPABASE_URL}/functions/v1/ai-classify-leads`, {
                  method: "POST",
                  headers: {
                    "Authorization": `Bearer ${cronSecret}`,
                    "Content-Type": "application/json",
                  },
                  body: JSON.stringify({ customer_ids: [customerId] }),
                }).catch((e) => console.error("ai reanalysis trigger failed", e));
              }
            }
          } else if (ev.optin) {
            // Handle both Meta Marketing Messages / Notification Messages token and legacy OTN token
            const marketingToken = ev.optin.notification_messages_token ?? null;
            const otnToken = ev.optin.one_time_notif_token ?? null;
            const update: Record<string, unknown> = {};
            if (marketingToken) {
              update.marketing_optin_token = marketingToken;
              update.opted_in_otn = true;
              if (ev.optin.token_expiry_timestamp) {
                update.marketing_optin_expires_at = new Date(Number(ev.optin.token_expiry_timestamp) * 1000).toISOString();
              }
            }
            if (otnToken) {
              update.opted_in_otn = true;
              update.otn_token = otnToken;
            }
            if (Object.keys(update).length > 0) {
              await sb.from("customers").update(update).eq("fb_psid", psid);
            }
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
