// Facebook Messenger & Instagram DM webhook: GET verify, POST events
// Supports: dynamic app_config secrets, Human Handover via message_echoes,
// Live AI Auto-Reply Sales Agent (3-Tier Failover: Groq -> OpenRouter -> Gemini),
// deterministic opt-out with polite closing ack, 7-day Click-to-Messenger/IG Ad window tracking,
// and Marketing Messages / OTN opt-in capture.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { decryptSecret } from "../_shared/fb-crypto.ts";
import { detectDeterministicOptOut } from "../_shared/opt-out.ts";
import {
  generateAICompletion,
  hasAnyAIProviderKey,
  type ConversationMessage,
} from "../_shared/ai-provider.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-hub-signature-256",
};

const GRAPH_VERSION = "v21.0";
const AI_BOT_METADATA = "TRESSA_AI_BOT";
const OPTOUT_ACK_TEXT =
  "ঠিক আছে আপু, আর কোনো মেসেজ পাঠানো হবে না। ভবিষ্যতে কিছু লাগলে যেকোনো সময় নক করবেন। ধন্যবাদ!";

const DEFAULT_TRESSA_SYSTEM_PROMPT = `You are TRESSA's official live AI Sales Assistant on Facebook Messenger and Instagram DM in Bangladesh.
- Website: https://tressa.com.bd/ (Store: https://tressa.com.bd/store | Track: https://tressa.com.bd/track)
- Pre-Order: 20–25 days delivery across Bangladesh, 30% advance payment required.
- Ready Stock: 72 hours delivery across Bangladesh, ৳130 delivery charge advance required.
- Custom Orders: 20–25 days after sourcing confirmation, 30% advance payment.
- To place an order, ask for: Name, Phone Number, Full Delivery Address, and Product Code/Photo & Size.
- Reply in warm, natural Dhaka Bangla/Banglish addressing the customer as "আপু" (or simple English if they write in English). Keep replies concise (3–4 short lines max).
- Never invent prices, sizes, or stock availability. If unsure, politely say our team will check and reply shortly.`;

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
    .select(
      "fb_page_id, fb_page_token_enc, webhook_verify_token, fb_app_secret_enc, system_shutdown, sandbox_mode, ai_auto_reply_enabled, ai_human_handover_minutes, ai_system_prompt",
    )
    .limit(1)
    .maybeSingle();

  let appSecret = Deno.env.get("FB_APP_SECRET") ?? "";
  if (data?.fb_app_secret_enc) {
    try {
      appSecret = await decryptSecret(data.fb_app_secret_enc);
    } catch { /* fallback to env */ }
  }

  let pageToken = Deno.env.get("FB_PAGE_TOKEN") ?? "";
  if (data?.fb_page_token_enc) {
    try {
      pageToken = await decryptSecret(data.fb_page_token_enc);
    } catch { /* fallback to env */ }
  }

  const verifyToken = data?.webhook_verify_token || Deno.env.get("WEBHOOK_VERIFY_TOKEN") || "";
  const pageId = data?.fb_page_id || Deno.env.get("FB_PAGE_ID") || "";
  const handoverMinutes = Number(data?.ai_human_handover_minutes);

  return {
    appSecret,
    pageToken,
    verifyToken,
    pageId,
    isShutdown: data?.system_shutdown === true,
    sandboxMode: data?.sandbox_mode ?? true,
    aiAutoReplyEnabled: data?.ai_auto_reply_enabled === true,
    aiHumanHandoverMinutes: Number.isFinite(handoverMinutes) && handoverMinutes > 0 ? handoverMinutes : 60,
    aiSystemPrompt: (data?.ai_system_prompt || "").trim() || DEFAULT_TRESSA_SYSTEM_PROMPT,
  };
}

async function sendMetaReply(
  platform: "facebook" | "instagram",
  entryOwnerId: string,
  pageToken: string,
  recipientPsid: string,
  text: string,
): Promise<{ ok: boolean; messageId: string | null; error?: string }> {
  if (!pageToken) return { ok: false, messageId: null, error: "missing_page_token" };

  const targetNode = platform === "instagram" && entryOwnerId ? entryOwnerId : "me";
  const url = `https://graph.facebook.com/${GRAPH_VERSION}/${targetNode}/messages?access_token=${encodeURIComponent(pageToken)}`;

  const postMessage = async (includeMetadata: boolean) => {
    const messagePayload: Record<string, unknown> = { text };
    if (includeMetadata) {
      messagePayload.metadata = AI_BOT_METADATA;
    }
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient: { id: recipientPsid },
        messaging_type: "RESPONSE",
        message: messagePayload,
      }),
    });
    const j: any = await resp.json().catch(() => ({}));
    return { resp, j };
  };

  try {
    let { resp, j } = await postMessage(true);
    // Fallback if Instagram rejects metadata field on /messages
    if (!resp.ok && platform === "instagram") {
      const errMsg = String(j?.error?.message ?? "").toLowerCase();
      if (errMsg.includes("metadata") || j?.error?.code === 100) {
        ({ resp, j } = await postMessage(false));
      }
    }
    if (resp.ok && j?.message_id) {
      return { ok: true, messageId: String(j.message_id) };
    }
    return {
      ok: false,
      messageId: null,
      error: j?.error?.message ?? `HTTP ${resp.status}`,
    };
  } catch (e) {
    return { ok: false, messageId: null, error: (e as Error).message };
  }
}

async function buildRecentConversation(
  sb: ReturnType<typeof createClient>,
  customerId: string | null,
  currentUserText: string,
): Promise<ConversationMessage[]> {
  const history: ConversationMessage[] = [];
  if (customerId) {
    const { data: logs } = await sb
      .from("message_logs")
      .select("direction, message_text")
      .eq("customer_id", customerId)
      .order("created_at", { ascending: false })
      .limit(6);

    const chronological = (logs ?? []).reverse();
    for (const row of chronological) {
      const txt = (row.message_text ?? "").trim();
      if (!txt) continue;
      const role: "user" | "assistant" = row.direction === "outbound" ? "assistant" : "user";
      if (history.length > 0 && history[history.length - 1].role === role) {
        history[history.length - 1].content += `\n${txt}`;
      } else {
        history.push({ role, content: txt });
      }
    }
  }

  const trimmedCurrent = currentUserText.trim();
  if (trimmedCurrent) {
    if (history.length > 0 && history[history.length - 1].role === "user") {
      history[history.length - 1].content += `\n${trimmedCurrent}`;
    } else {
      history.push({ role: "user", content: trimmedCurrent });
    }
  }

  return history;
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
        const platform: "facebook" | "instagram" = body.object === "instagram" ? "instagram" : "facebook";
        const entryOwnerId = String(entry.id ?? "");

        for (const ev of entry.messaging ?? []) {
          // 1. Handle Human Handover on message_echoes (outbound messages from Meta Business Suite / Page)
          if (ev.message?.is_echo) {
            try {
              const recipientPsid = String(ev.recipient?.id ?? "");
              const echoMetadata = String(ev.message?.metadata ?? "");
              const echoMid: string | null = ev.message?.mid ? String(ev.message.mid) : null;
              const echoText: string =
                ev.message?.text ?? (ev.message?.attachments?.length ? "[attachment]" : "");

              if (recipientPsid && echoMetadata !== AI_BOT_METADATA) {
                // Double-check against message_logs in case Instagram stripped metadata on echo
                let isBotMessage = false;
                if (echoMid) {
                  const { data: botLog } = await sb
                    .from("message_logs")
                    .select("id")
                    .eq("fb_message_id", echoMid)
                    .in("policy_used", ["AI_AUTO_REPLY", "AI_OPTOUT_ACK"])
                    .maybeSingle();
                  if (botLog) isBotMessage = true;
                }

                if (!isBotMessage) {
                  const pausedUntil = new Date(
                    Date.now() + cfg.aiHumanHandoverMinutes * 60 * 1000,
                  ).toISOString();

                  const { data: cust } = await sb
                    .from("customers")
                    .select("id")
                    .eq("fb_psid", recipientPsid)
                    .maybeSingle();

                  if (cust) {
                    await sb
                      .from("customers")
                      .update({ ai_paused_until: pausedUntil })
                      .eq("id", cust.id);
                  }

                  await sb.from("message_logs").insert({
                    customer_id: cust?.id ?? null,
                    fb_psid: recipientPsid,
                    direction: "outbound",
                    message_text: echoText,
                    policy_used: "human_handover_echo",
                    fb_message_id: echoMid,
                  });
                }
              }
            } catch (echoErr) {
              console.error("message_echoes handling error", echoErr);
            }
            continue;
          }

          const psid = String(ev.sender?.id ?? "");
          if (!psid) continue;

          // Ignore non-echo events originating from our own Facebook Page / Instagram account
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
              .select("id, name, ad_window_expires_at, lead_status, do_not_contact, ai_paused_until")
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

            // Build recent context BEFORE logging the current inbound message so it isn't duplicated
            const shouldConsiderAiReply =
              Boolean(ev.message?.text?.trim()) &&
              !optOut.matched &&
              cfg.aiAutoReplyEnabled &&
              !cfg.isShutdown &&
              existing?.do_not_contact !== true &&
              (!existing?.ai_paused_until || new Date(existing.ai_paused_until).getTime() <= now.getTime());

            const recentConversation = shouldConsiderAiReply
              ? await buildRecentConversation(sb, customerId, messageText)
              : [];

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

            // 2. Polite Bangla closing acknowledgment on deterministic opt-out
            if (optOut.matched && cfg.aiAutoReplyEnabled && !cfg.isShutdown && !cfg.sandboxMode) {
              try {
                const sentAck = await sendMetaReply(
                  platform,
                  entryOwnerId,
                  cfg.pageToken,
                  psid,
                  OPTOUT_ACK_TEXT,
                );
                if (sentAck.ok) {
                  await sb.from("message_logs").insert({
                    customer_id: customerId,
                    fb_psid: psid,
                    direction: "outbound",
                    message_text: OPTOUT_ACK_TEXT,
                    policy_used: "AI_OPTOUT_ACK",
                    fb_message_id: sentAck.messageId,
                  });
                } else {
                  console.error("Opt-out ack send failed:", sentAck.error);
                }
              } catch (ackErr) {
                console.error("Opt-out ack error:", ackErr);
              }
            }

            // 3. Live AI Auto-Reply Sales Agent (3-Tier Failover: Groq -> OpenRouter -> Gemini)
            if (shouldConsiderAiReply && hasAnyAIProviderKey()) {
              try {
                const aiResult = await generateAICompletion({
                  systemPrompt: cfg.aiSystemPrompt,
                  messages: recentConversation,
                  mode: "text",
                  temperature: 0.4,
                  maxTokens: 350,
                  timeoutMs: 10000,
                });

                const replyText = aiResult.text.trim();
                if (replyText) {
                  if (!cfg.sandboxMode) {
                    const sent = await sendMetaReply(
                      platform,
                      entryOwnerId,
                      cfg.pageToken,
                      psid,
                      replyText,
                    );
                    if (sent.ok) {
                      await sb.from("message_logs").insert({
                        customer_id: customerId,
                        fb_psid: psid,
                        direction: "outbound",
                        message_text: replyText,
                        policy_used: "AI_AUTO_REPLY",
                        fb_message_id: sent.messageId,
                      });
                    } else {
                      console.error("AI auto-reply send failed:", sent.error);
                    }
                  } else {
                    // Sandbox mode: log simulated reply without calling Meta Graph API
                    await sb.from("message_logs").insert({
                      customer_id: customerId,
                      fb_psid: psid,
                      direction: "outbound",
                      message_text: replyText,
                      policy_used: "AI_AUTO_REPLY_SIMULATED",
                      fb_message_id: "sandbox",
                    });
                  }
                }
              } catch (aiErr) {
                console.error("AI auto-reply generation failed:", aiErr);
              }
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
