// Build recipient list for a campaign and mark it ready to run.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { computeIdleWindowBounds, EXCLUDED_FOLLOWUP_STATUSES } from "../_shared/opt-out.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

function json(b: unknown, status = 200) {
  return new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

function timeRangeStart(range: string, customFrom?: string): string | null {
  const now = Date.now();
  switch (range) {
    case "today": return new Date(now - 24 * 3600 * 1000).toISOString();
    case "7d": return new Date(now - 7 * 86400000).toISOString();
    case "15d": return new Date(now - 15 * 86400000).toISOString();
    case "1m": return new Date(now - 30 * 86400000).toISOString();
    case "2m": return new Date(now - 60 * 86400000).toISOString();
    case "3m": return new Date(now - 90 * 86400000).toISOString();
    case "custom": return customFrom ?? null;
    default: return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  // Fixed auth check (auth.getUser + admin role check)
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);

  const userClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
  const { data: u, error: uErr } = await userClient.auth.getUser();
  if (uErr || !u?.user) return json({ error: "Unauthorized" }, 401);

  const sb = createClient(SUPABASE_URL, SERVICE_KEY);
  const { data: isAdmin } = await sb.rpc("has_role", { _user_id: u.user.id, _role: "admin" });
  if (!isAdmin) return json({ error: "Forbidden" }, 403);

  const { campaign_id } = await req.json().catch(() => ({}));
  if (!campaign_id) return json({ error: "campaign_id required" }, 400);

  const { data: campaign, error: cErr } = await sb.from("campaigns").select("*").eq("id", campaign_id).single();
  if (cErr || !campaign) return json({ error: "campaign not found" }, 404);

  const cfg = campaign.segment_config ?? {};
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const cooldownCutoffIso = new Date(nowMs - 24 * 3600 * 1000).toISOString();

  let q = sb.from("customers").select("id");

  // HARD EXCLUDE: never include Do-Not-Contact / opted-out customers in any campaign
  q = q.eq("do_not_contact", false);

  // Policy guardrail: POST_PURCHASE_UPDATE strictly scoped to ordered customers;
  // all follow-up campaigns HARD EXCLUDE ordered, converted, not_interested, not_potential
  if (campaign.msg_type === "tag_post_purchase") {
    q = q.eq("lead_status", "ordered");
  } else {
    const excludedSet = new Set<string>(EXCLUDED_FOLLOWUP_STATUSES);
    if (Array.isArray(cfg.lead_statuses) && cfg.lead_statuses.length) {
      const allowedStatuses = cfg.lead_statuses.filter((s: string) => !excludedSet.has(s));
      if (allowedStatuses.length === 0) {
        await sb.from("campaigns").update({
          total_recipients: 0,
          status: "completed",
          completed_at: nowIso,
        }).eq("id", campaign_id);
        return json({ ok: true, total: 0, inserted: 0 });
      }
      q = q.in("lead_status", allowedStatuses);
    } else {
      q = q.not("lead_status", "in", `(${EXCLUDED_FOLLOWUP_STATUSES.join(",")})`);
    }

    // Enforce >=24h cooldown between follow-ups
    q = q.or(`last_followup_at.is.null,last_followup_at.lte.${cooldownCutoffIso}`);
  }

  if (cfg.platform && cfg.platform !== "all") {
    q = q.eq("platform", cfg.platform);
  }

  // Day-range idle filter (days_ago_bucket: '24h' | 'day_2' | 'day_4' | 'day_5_6' | 'all_7d', or custom min/max hours idle)
  const hasIdleFilter =
    (cfg.days_ago_bucket && cfg.days_ago_bucket !== "all") ||
    typeof cfg.min_hours_idle === "number" ||
    typeof cfg.max_hours_idle === "number";

  if (hasIdleFilter) {
    const bounds = computeIdleWindowBounds(
      cfg.days_ago_bucket,
      cfg.min_hours_idle,
      cfg.max_hours_idle,
      nowMs,
    );
    if (bounds.gte) q = q.gte("last_interaction", bounds.gte);
    if (bounds.lte) q = q.lte("last_interaction", bounds.lte);
  } else {
    const since = timeRangeStart(cfg.time_range ?? "all", cfg.date_from);
    if (since) q = q.gte("last_interaction", since);
    if (cfg.time_range === "custom" && cfg.date_to) q = q.lte("last_interaction", cfg.date_to);
  }

  // Window eligibility filter
  if (cfg.window_eligibility === "24h_active") {
    q = q.gt("window_expires_at", nowIso);
  } else if (cfg.window_eligibility === "ad_7d_safe") {
    q = q.gt("ad_window_expires_at", nowIso);
  }

  const { data: matched, error: mErr } = await q.limit(50000);
  if (mErr) return json({ error: mErr.message }, 500);

  let candidateIds = (matched ?? []).map((c) => c.id);

  // Exclude recently messaged
  const excludeDays = Number(cfg.exclude_received_days ?? 0);
  if (excludeDays > 0 && candidateIds.length) {
    const since2 = new Date(Date.now() - excludeDays * 86400000).toISOString();
    const exclude = new Set<string>();
    for (let i = 0; i < candidateIds.length; i += 500) {
      const { data: recent } = await sb
        .from("campaign_recipients")
        .select("customer_id")
        .eq("status", "sent")
        .gte("sent_at", since2)
        .in("customer_id", candidateIds.slice(i, i + 500));
      for (const r of recent ?? []) exclude.add(r.customer_id);
    }
    candidateIds = candidateIds.filter((id) => !exclude.has(id));
  }

  // Bulk insert in chunks
  let inserted = 0;
  const chunkSize = 500;
  for (let i = 0; i < candidateIds.length; i += chunkSize) {
    const rows = candidateIds.slice(i, i + chunkSize).map((customer_id) => ({
      campaign_id,
      customer_id,
      status: "pending",
    }));
    const { error: insErr, count } = await sb.from("campaign_recipients").upsert(rows, {
      onConflict: "campaign_id,customer_id",
      ignoreDuplicates: true,
      count: "exact",
    });
    if (insErr) console.error("insert err", insErr);
    inserted += count ?? rows.length;
  }

  const scheduled = campaign.scheduled_at ? new Date(campaign.scheduled_at).getTime() > Date.now() : false;
  await sb.from("campaigns").update({
    total_recipients: candidateIds.length,
    status: scheduled ? "scheduled" : "running",
  }).eq("id", campaign_id);

  return json({ ok: true, total: candidateIds.length, inserted });
});
