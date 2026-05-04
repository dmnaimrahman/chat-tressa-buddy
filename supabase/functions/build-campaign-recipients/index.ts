// Build recipient list for a campaign and mark it ready to run.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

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

  // Auth check
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
  const { data: claims, error: claimsErr } = await userClient.auth.getClaims(authHeader.replace("Bearer ", ""));
  if (claimsErr || !claims?.claims) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  const sb = createClient(SUPABASE_URL, SERVICE_KEY);
  const { campaign_id } = await req.json();
  if (!campaign_id) {
    return new Response(JSON.stringify({ error: "campaign_id required" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  const { data: campaign, error: cErr } = await sb.from("campaigns").select("*").eq("id", campaign_id).single();
  if (cErr || !campaign) {
    return new Response(JSON.stringify({ error: "campaign not found" }), { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  const cfg = campaign.segment_config ?? {};
  let q = sb.from("customers").select("id");
  if (Array.isArray(cfg.lead_statuses) && cfg.lead_statuses.length) {
    q = q.in("lead_status", cfg.lead_statuses);
  }
  const since = timeRangeStart(cfg.time_range ?? "all", cfg.date_from);
  if (since) q = q.gte("last_interaction", since);
  if (cfg.time_range === "custom" && cfg.date_to) q = q.lte("last_interaction", cfg.date_to);

  const { data: matched, error: mErr } = await q.limit(50000);
  if (mErr) {
    return new Response(JSON.stringify({ error: mErr.message }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  let candidateIds = (matched ?? []).map((c) => c.id);

  // Exclude recently messaged
  const excludeDays = Number(cfg.exclude_received_days ?? 0);
  if (excludeDays > 0 && candidateIds.length) {
    const since2 = new Date(Date.now() - excludeDays * 86400000).toISOString();
    const { data: recent } = await sb
      .from("campaign_recipients")
      .select("customer_id, sent_at")
      .eq("status", "sent")
      .gte("sent_at", since2)
      .in("customer_id", candidateIds);
    const exclude = new Set((recent ?? []).map((r) => r.customer_id));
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
    const { error: insErr, count } = await sb.from("campaign_recipients").upsert(rows, { onConflict: "campaign_id,customer_id", ignoreDuplicates: true, count: "exact" });
    if (insErr) console.error("insert err", insErr);
    inserted += count ?? rows.length;
  }

  const scheduled = campaign.scheduled_at ? new Date(campaign.scheduled_at).getTime() > Date.now() : false;
  await sb.from("campaigns").update({
    total_recipients: candidateIds.length,
    status: scheduled ? "scheduled" : "running",
  }).eq("id", campaign_id);

  return new Response(JSON.stringify({ ok: true, total: candidateIds.length, inserted }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
