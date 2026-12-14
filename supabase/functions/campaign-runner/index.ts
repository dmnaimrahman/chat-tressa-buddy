// Cron-invoked or Admin-invoked: send next batch for each running campaign
// Meta Graph API v21.0 + FB & IG support + encrypted app_config token + strict policy guardrails
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { decryptSecret } from "../_shared/fb-crypto.ts";
import { EXCLUDED_FOLLOWUP_STATUSES } from "../_shared/opt-out.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const GRAPH_VERSION = "v21.0";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function jsonResp(b: unknown, status = 200) {
  return new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

async function getPageConfig(sb: ReturnType<typeof createClient>) {
  const { data } = await sb
    .from("app_config")
    .select("fb_page_id, fb_page_token_enc, sandbox_mode, system_shutdown")
    .limit(1)
    .maybeSingle();

  let pageToken = Deno.env.get("FB_PAGE_TOKEN") ?? "";
  if (data?.fb_page_token_enc) {
    try {
      pageToken = await decryptSecret(data.fb_page_token_enc);
    } catch { /* fallthrough to env */ }
  }
  const pageId = data?.fb_page_id || Deno.env.get("FB_PAGE_ID") || "me";
  return {
    pageToken,
    pageId,
    sandbox: data?.sandbox_mode ?? true,
    shutdown: data?.system_shutdown === true,
  };
}

async function resolveIgUserId(pageId: string, token: string): Promise<string | null> {
  if (!pageId || pageId === "me" || !token) return null;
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

function buildBody(
  msgType: string,
  psid: string,
  text: string,
  otnToken?: string | null,
  marketingToken?: string | null,
) {
  switch (msgType) {
    case "24h_window":
    case "ad_7d_window":
      return { recipient: { id: psid }, messaging_type: "RESPONSE", message: { text } };
    case "marketing_optin":
    case "otn":
      if (marketingToken) {
        return { recipient: { notification_messages_token: marketingToken }, message: { text } };
      }
      return { recipient: { one_time_notif_token: otnToken }, messaging_type: "NON_PROMOTIONAL_SUBSCRIPTION", message: { text } };
    case "marketing_optin_request":
    case "otn_request":
      return {
        recipient: { id: psid },
        messaging_type: "RESPONSE",
        message: {
          attachment: {
            type: "template",
            payload: {
              template_type: "notification_messages",
              title: (text || "Get TRESSA new arrivals & pre-order updates").slice(0, 65),
              notification_messages_cta_text: "ALLOW",
              notification_messages_timezone: "Asia/Dhaka",
              payload: "MARKETING_OPTIN",
            },
          },
        },
      };
    case "tag_post_purchase":
      return { recipient: { id: psid }, messaging_type: "MESSAGE_TAG", tag: "POST_PURCHASE_UPDATE", message: { text } };
    case "tag_confirmed_event":
      return { recipient: { id: psid }, messaging_type: "MESSAGE_TAG", tag: "CONFIRMED_EVENT_UPDATE", message: { text } };
    default:
      return { recipient: { id: psid }, messaging_type: "RESPONSE", message: { text } };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const sb = createClient(SUPABASE_URL, SERVICE_KEY);

  // Verify caller: allow CRON_SECRET, SERVICE_KEY, or authenticated admin user
  const auth = req.headers.get("Authorization") ?? "";
  const bearer = auth.replace(/^Bearer\s+/i, "");
  const cronSecret = Deno.env.get("CRON_SECRET");
  const isInternal = bearer && (bearer === SERVICE_KEY || (cronSecret && bearer === cronSecret));
  if (!isInternal) {
    if (!auth) return jsonResp({ error: "unauthorized" }, 401);
    const userClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } } });
    const { data: u } = await userClient.auth.getUser();
    if (!u?.user) return jsonResp({ error: "unauthorized" }, 401);
    const { data: isAdmin } = await sb.rpc("has_role", { _user_id: u.user.id, _role: "admin" });
    if (!isAdmin) return jsonResp({ error: "forbidden" }, 403);
  }

  const cfg = await getPageConfig(sb);
  if (cfg.shutdown) {
    return jsonResp({ ok: true, status: "shutdown", message: "System is shutdown. Campaigns paused." });
  }
  const sandbox = cfg.sandbox;

  // Activate scheduled campaigns whose time has come
  await sb.from("campaigns")
    .update({ status: "running" })
    .eq("status", "scheduled")
    .lte("scheduled_at", new Date().toISOString());

  const { data: campaigns } = await sb
    .from("campaigns")
    .select("*")
    .eq("status", "running");

  if (!campaigns?.length) {
    return jsonResp({ ok: true, summary: [] });
  }

  let igUserId: string | null = null;
  let igResolved = false;
  const summary: any[] = [];

  for (const c of campaigns) {
    if (c.last_batch_at) {
      const elapsedMin = (Date.now() - new Date(c.last_batch_at).getTime()) / 60000;
      if (elapsedMin < c.batch_interval_minutes) continue;
    }

    const { data: pending } = await sb
      .from("campaign_recipients")
      .select("id, customer_id")
      .eq("campaign_id", c.id)
      .eq("status", "pending")
      .limit(c.batch_size);

    if (!pending || pending.length === 0) {
      await sb.from("campaigns").update({ status: "completed", completed_at: new Date().toISOString() }).eq("id", c.id);
      continue;
    }

    if (!sandbox && !c.dry_run && !cfg.pageToken) {
      await sb.from("campaigns").update({ status: "paused" }).eq("id", c.id);
      summary.push({ campaign: c.id, sent: 0, failed: 0, skipped: 0, pauseReason: "missing_page_token" });
      continue;
    }

    let sent = 0, failed = 0, skipped = 0;
    let pauseReason: string | null = null;

    for (const r of pending) {
      const { data: cust } = await sb.from("customers").select("*").eq("id", r.customer_id).single();
      if (!cust) {
        await sb.from("campaign_recipients").update({ status: "failed", error_msg: "customer missing" }).eq("id", r.id);
        failed++;
        continue;
      }

      const nowMs = Date.now();
      const has24h = !!cust.window_expires_at && new Date(cust.window_expires_at).getTime() > nowMs;
      const hasAd7d = !!cust.ad_window_expires_at && new Date(cust.ad_window_expires_at).getTime() > nowMs;
      const hasMarketingToken = !!cust.marketing_optin_token &&
        (!cust.marketing_optin_expires_at || new Date(cust.marketing_optin_expires_at).getTime() > nowMs);
      const hasOtnToken = !!cust.opted_in_otn && !!cust.otn_token;

      // HARD GUARDRAIL 1: Permanent Do-Not-Contact / Opt-Out exclusion
      if (cust.do_not_contact === true) {
        await sb.from("campaign_recipients").update({
          status: "skipped",
          skip_reason: "customer_opted_out",
          error_msg: "Customer opted out",
        }).eq("id", r.id);
        skipped++;
        continue;
      }

      // HARD GUARDRAIL 2: Never send follow-ups to ordered / converted / not_interested / not_potential
      if (
        c.msg_type !== "tag_post_purchase" &&
        (EXCLUDED_FOLLOWUP_STATUSES as readonly string[]).includes(cust.lead_status)
      ) {
        await sb.from("campaign_recipients").update({
          status: "skipped",
          skip_reason: "excluded_lead_status",
          error_msg: `Excluded lead status: ${cust.lead_status}`,
        }).eq("id", r.id);
        skipped++;
        continue;
      }

      // HARD GUARDRAIL 3: Enforce >=24h cooldown between follow-ups
      if (c.msg_type !== "tag_post_purchase" && cust.last_followup_at) {
        const sinceLastFollowupMs = nowMs - new Date(cust.last_followup_at).getTime();
        if (sinceLastFollowupMs < 24 * 3600 * 1000) {
          await sb.from("campaign_recipients").update({
            status: "skipped",
            skip_reason: "followup_cooldown_24h",
            error_msg: "Cooldown active (<24h since last follow-up)",
          }).eq("id", r.id);
          skipped++;
          continue;
        }
      }

      // Strict Meta 2026 Policy Compliance Checks
      if (c.msg_type === "24h_window") {
        if (!has24h) {
          const isOrganicGt24h = !hasAd7d;
          await sb.from("campaign_recipients").update({
            status: "skipped",
            skip_reason: isOrganicGt24h ? "organic_gt_24h_manual_only" : "24h_expired",
            error_msg: isOrganicGt24h
              ? "Organic >24h: manual follow-up only"
              : "24h window expired",
          }).eq("id", r.id);
          skipped++;
          continue;
        }
      } else if (c.msg_type === "ad_7d_window") {
        // Meta 2026 compliance: >24h auto-send via RESPONSE is ONLY allowed when ad_window_expires_at > now()
        if (!has24h && !hasAd7d) {
          await sb.from("campaign_recipients").update({
            status: "skipped",
            skip_reason: "organic_gt_24h_manual_only",
            error_msg: "Organic >24h: manual follow-up only",
          }).eq("id", r.id);
          skipped++;
          continue;
        }
      } else if (c.msg_type === "otn" || c.msg_type === "marketing_optin") {
        if (!hasMarketingToken && !hasOtnToken) {
          await sb.from("campaign_recipients").update({ status: "skipped", skip_reason: "no_optin_token" }).eq("id", r.id);
          skipped++;
          continue;
        }
      } else if (c.msg_type === "otn_request" || c.msg_type === "marketing_optin_request") {
        if (!has24h) {
          await sb.from("campaign_recipients").update({ status: "skipped", skip_reason: "24h_expired" }).eq("id", r.id);
          skipped++;
          continue;
        }
        if (hasMarketingToken || hasOtnToken) {
          await sb.from("campaign_recipients").update({ status: "skipped", skip_reason: "already_opted_in" }).eq("id", r.id);
          skipped++;
          continue;
        }
        if (cust.platform === "instagram") {
          await sb.from("campaign_recipients").update({ status: "skipped", skip_reason: "ig_optin_unsupported" }).eq("id", r.id);
          skipped++;
          continue;
        }
      } else if (c.msg_type === "tag_post_purchase") {
        // Policy Guardrail: ONLY ordered customers can receive POST_PURCHASE_UPDATE
        if (cust.lead_status !== "ordered") {
          await sb.from("campaign_recipients").update({ status: "skipped", skip_reason: "policy_not_ordered" }).eq("id", r.id);
          skipped++;
          continue;
        }
      }

      if (sandbox || c.dry_run) {
        const sentIso = new Date().toISOString();
        await sb.from("campaign_recipients").update({ status: "sent", sent_at: sentIso }).eq("id", r.id);
        await sb.from("message_logs").insert({
          customer_id: cust.id,
          campaign_id: c.id,
          fb_psid: cust.fb_psid,
          direction: "outbound",
          message_text: c.message_text,
          policy_used: c.msg_type,
          fb_message_id: "sandbox",
        });
        await sb.from("customers").update({
          last_message_sent_at: sentIso,
          last_followup_at: sentIso,
          followup_stage: Number(cust.followup_stage ?? 0) + 1,
        }).eq("id", cust.id);
        if (c.msg_type === "otn" && !hasMarketingToken) {
          await sb.from("customers").update({ otn_token: null, opted_in_otn: false }).eq("id", cust.id);
        }
        sent++;
        await sleep(c.delay_ms);
        continue;
      }

      try {
        const isIg = cust.platform === "instagram";
        if (isIg && !igResolved) {
          igUserId = await resolveIgUserId(cfg.pageId, cfg.pageToken);
          igResolved = true;
        }
        if (isIg && !igUserId) {
          await sb.from("campaign_recipients").update({ status: "failed", error_code: "no_ig_id", error_msg: "No Instagram Business account linked to Page" }).eq("id", r.id);
          failed++;
          continue;
        }

        const targetNode = isIg ? igUserId! : cfg.pageId;
        const body = buildBody(c.msg_type, cust.fb_psid, c.message_text, cust.otn_token, cust.marketing_optin_token);
        const resp = await fetch(
          `https://graph.facebook.com/${GRAPH_VERSION}/${targetNode}/messages?access_token=${encodeURIComponent(cfg.pageToken)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
        );
        const json: any = await resp.json().catch(() => ({}));
        if (resp.ok && json.message_id) {
          const sentIso = new Date().toISOString();
          await sb.from("campaign_recipients").update({ status: "sent", sent_at: sentIso }).eq("id", r.id);
          await sb.from("message_logs").insert({
            customer_id: cust.id,
            campaign_id: c.id,
            fb_psid: cust.fb_psid,
            direction: "outbound",
            message_text: c.message_text,
            policy_used: c.msg_type,
            fb_message_id: json.message_id,
          });
          await sb.from("customers").update({
            last_message_sent_at: sentIso,
            last_followup_at: sentIso,
            followup_stage: Number(cust.followup_stage ?? 0) + 1,
          }).eq("id", cust.id);
          if (c.msg_type === "otn" && !hasMarketingToken) {
            await sb.from("customers").update({ otn_token: null, opted_in_otn: false }).eq("id", cust.id);
          }
          sent++;
        } else {
          const code = String(json?.error?.code ?? resp.status);
          const subcode = json?.error?.error_subcode != null ? String(json.error.error_subcode) : "";
          const msg = json?.error?.message ?? "send failed";
          if (code === "613") { pauseReason = "rate_limit_613"; break; }
          if (code === "190") { pauseReason = "token_expired_190"; break; }
          if (code === "10" || subcode === "2018278") {
            // Outside allowed messaging window — mark failed cleanly without retry
            await sb.from("campaign_recipients").update({
              status: "failed",
              error_code: subcode ? `${code}/${subcode}` : code,
              error_msg: `Window expired (Meta ${code}${subcode ? `/${subcode}` : ""}): ${msg}`,
            }).eq("id", r.id);
            failed++;
          } else {
            await sb.from("campaign_recipients").update({
              status: "failed",
              error_code: subcode ? `${code}/${subcode}` : code,
              error_msg: msg,
            }).eq("id", r.id);
            failed++;
          }
        }
      } catch (e: any) {
        await sb.from("campaign_recipients").update({ status: "failed", error_msg: e.message ?? String(e) }).eq("id", r.id);
        failed++;
      }

      await sleep(c.delay_ms);
    }

    const update: any = {
      last_batch_at: new Date().toISOString(),
      sent_count: c.sent_count + sent,
      failed_count: c.failed_count + failed,
      skipped_count: c.skipped_count + skipped,
    };
    if (pauseReason) update.status = "paused";
    await sb.from("campaigns").update(update).eq("id", c.id);

    if (!pauseReason) {
      const { count } = await sb.from("campaign_recipients")
        .select("*", { count: "exact", head: true })
        .eq("campaign_id", c.id)
        .eq("status", "pending");
      if ((count ?? 0) === 0) {
        await sb.from("campaigns").update({ status: "completed", completed_at: new Date().toISOString() }).eq("id", c.id);
      }
    }

    summary.push({ campaign: c.id, sent, failed, skipped, pauseReason });
  }

  return jsonResp({ ok: true, summary });
});
