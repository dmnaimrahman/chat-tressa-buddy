// Cron-invoked: send next batch for each running campaign
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const FB_PAGE_TOKEN = Deno.env.get("FB_PAGE_TOKEN") ?? "";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function buildBody(msgType: string, psid: string, text: string, otnToken?: string | null) {
  switch (msgType) {
    case "24h_window":
      return { recipient: { id: psid }, messaging_type: "RESPONSE", message: { text } };
    case "otn":
      return { recipient: { one_time_notif_token: otnToken }, messaging_type: "NON_PROMOTIONAL_SUBSCRIPTION", message: { text } };
    case "otn_request":
      return {
        recipient: { id: psid },
        messaging_type: "RESPONSE",
        message: {
          attachment: {
            type: "template",
            payload: {
              template_type: "one_time_notif_req",
              title: (text || "Get notified about new offers & updates").slice(0, 65),
              payload: "OTN_OPTIN",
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

  const { data: cfg } = await sb.from("app_config").select("sandbox_mode, system_shutdown").limit(1).maybeSingle();
  if (cfg?.system_shutdown) {
    return new Response(JSON.stringify({ ok: true, status: "shutdown", message: "System is shutdown. Campaigns paused." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  const sandbox = cfg?.sandbox_mode ?? true;

  // Activate scheduled campaigns whose time has come
  await sb.from("campaigns")
    .update({ status: "running" })
    .eq("status", "scheduled")
    .lte("scheduled_at", new Date().toISOString());

  const { data: campaigns } = await sb
    .from("campaigns")
    .select("*")
    .eq("status", "running");

  const summary: any[] = [];

  for (const c of campaigns ?? []) {
    // Batch interval gating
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

    let sent = 0, failed = 0, skipped = 0;
    let pauseReason: string | null = null;

    for (const r of pending) {
      const { data: cust } = await sb.from("customers").select("*").eq("id", r.customer_id).single();
      if (!cust) {
        await sb.from("campaign_recipients").update({ status: "failed", error_msg: "customer missing" }).eq("id", r.id);
        failed++;
        continue;
      }

      // Compliance
      if (c.msg_type === "24h_window") {
        if (!cust.window_expires_at || new Date(cust.window_expires_at).getTime() < Date.now()) {
          await sb.from("campaign_recipients").update({ status: "skipped", skip_reason: "24h_expired" }).eq("id", r.id);
          skipped++;
          continue;
        }
      } else if (c.msg_type === "otn") {
        if (!cust.opted_in_otn || !cust.otn_token) {
          await sb.from("campaign_recipients").update({ status: "skipped", skip_reason: "no_otn" }).eq("id", r.id);
          skipped++;
          continue;
        }
      } else if (c.msg_type === "otn_request") {
        if (!cust.window_expires_at || new Date(cust.window_expires_at).getTime() < Date.now()) {
          await sb.from("campaign_recipients").update({ status: "skipped", skip_reason: "24h_expired" }).eq("id", r.id);
          skipped++;
          continue;
        }
        if (cust.opted_in_otn && cust.otn_token) {
          await sb.from("campaign_recipients").update({ status: "skipped", skip_reason: "already_opted_in" }).eq("id", r.id);
          skipped++;
          continue;
        }
      }

      if (sandbox || c.dry_run) {
        await sb.from("campaign_recipients").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", r.id);
        await sb.from("message_logs").insert({
          customer_id: cust.id, campaign_id: c.id, fb_psid: cust.fb_psid,
          direction: "outbound", message_text: c.message_text,
          policy_used: c.msg_type, fb_message_id: "sandbox",
        });
        // Clear OTN token after use
        if (c.msg_type === "otn") await sb.from("customers").update({ otn_token: null, opted_in_otn: false }).eq("id", cust.id);
        sent++;
        await sleep(c.delay_ms);
        continue;
      }

      try {
        const body = buildBody(c.msg_type, cust.fb_psid, c.message_text, cust.otn_token);
        const resp = await fetch(`https://graph.facebook.com/v19.0/me/messages?access_token=${encodeURIComponent(FB_PAGE_TOKEN)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const json: any = await resp.json().catch(() => ({}));
        if (resp.ok && json.message_id) {
          await sb.from("campaign_recipients").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", r.id);
          await sb.from("message_logs").insert({
            customer_id: cust.id, campaign_id: c.id, fb_psid: cust.fb_psid,
            direction: "outbound", message_text: c.message_text,
            policy_used: c.msg_type, fb_message_id: json.message_id,
          });
          if (c.msg_type === "otn") await sb.from("customers").update({ otn_token: null, opted_in_otn: false }).eq("id", cust.id);
          sent++;
        } else {
          const code = String(json?.error?.code ?? resp.status);
          const msg = json?.error?.message ?? "send failed";
          if (code === "613") { pauseReason = "rate_limit_613"; break; }
          if (code === "190") { pauseReason = "token_expired_190"; break; }
          await sb.from("campaign_recipients").update({ status: "failed", error_code: code, error_msg: msg }).eq("id", r.id);
          failed++;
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

    // Check if completed
    if (!pauseReason) {
      const { count } = await sb.from("campaign_recipients").select("*", { count: "exact", head: true }).eq("campaign_id", c.id).eq("status", "pending");
      if ((count ?? 0) === 0) {
        await sb.from("campaigns").update({ status: "completed", completed_at: new Date().toISOString() }).eq("id", c.id);
      }
    }

    summary.push({ campaign: c.id, sent, failed, skipped, pauseReason });
  }

  return new Response(JSON.stringify({ ok: true, summary }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
