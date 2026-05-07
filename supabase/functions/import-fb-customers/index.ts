// Admin-only: imports real customers from Meta Business Suite (FB Page conversations).
// Uses Graph API: GET /{page-id}/conversations?fields=participants,updated_time
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { decryptSecret } from "../_shared/fb-crypto.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

function json(b: unknown, status = 200) {
  return new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

async function getPageToken(sb: ReturnType<typeof createClient>): Promise<string | null> {
  const { data } = await sb.from("app_config").select("fb_page_token_enc").limit(1).maybeSingle();
  if (data?.fb_page_token_enc) {
    try { return await decryptSecret(data.fb_page_token_enc); } catch { /* fallthrough */ }
  }
  return Deno.env.get("FB_PAGE_TOKEN") ?? null;
}

async function getPageId(sb: ReturnType<typeof createClient>): Promise<string | null> {
  const { data } = await sb.from("app_config").select("fb_page_id").limit(1).maybeSingle();
  return data?.fb_page_id || Deno.env.get("FB_PAGE_ID") || null;
}

async function fetchAllConversations(pageId: string, token: string, platform: "facebook" | "instagram") {
  const out: any[] = [];
  const base = "https://graph.facebook.com/v19.0";
  // For instagram, conversations endpoint accepts ?platform=instagram on the same page
  const url = new URL(`${base}/${pageId}/conversations`);
  url.searchParams.set("fields", "participants,updated_time,message_count");
  url.searchParams.set("limit", "100");
  if (platform === "instagram") url.searchParams.set("platform", "instagram");
  url.searchParams.set("access_token", token);

  let next: string | null = url.toString();
  let safety = 0;
  while (next && safety < 50) {
    const resp = await fetch(next);
    const j: any = await resp.json();
    if (!resp.ok) throw new Error(`Graph error (${platform}) [${resp.status}]: ${JSON.stringify(j)}`);
    for (const conv of j.data ?? []) {
      const parts = conv.participants?.data ?? [];
      // The page itself is a participant; pick the other party
      const customer = parts.find((p: any) => p.id !== pageId) ?? parts[0];
      if (!customer?.id) continue;
      out.push({
        psid: customer.id,
        name: customer.name ?? null,
        updated_time: conv.updated_time,
        platform,
      });
    }
    next = j.paging?.next ?? null;
    safety++;
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const auth = req.headers.get("Authorization") ?? "";
    const bearer = auth.replace(/^Bearer\s+/i, "");

    // Allow either: (a) service-role key OR matching CRON_SECRET (cron) OR (b) authenticated admin user
    const cronSecret = Deno.env.get("CRON_SECRET");
    const isServiceRole = bearer && (bearer === SERVICE || (cronSecret && bearer === cronSecret));
    if (!isServiceRole) {
      if (!auth) return json({ error: "unauthorized" }, 401);
      const userClient = createClient(SUPABASE_URL, ANON, { global: { headers: { Authorization: auth } } });
      const { data: u } = await userClient.auth.getUser();
      if (!u?.user) return json({ error: "unauthorized" }, 401);
      const sbCheck = createClient(SUPABASE_URL, SERVICE);
      const { data: isAdmin } = await sbCheck.rpc("has_role", { _user_id: u.user.id, _role: "admin" });
      if (!isAdmin) return json({ error: "forbidden" }, 403);
    }

    const sb = createClient(SUPABASE_URL, SERVICE);

    const token = await getPageToken(sb);
    const pageId = await getPageId(sb);
    if (!token) return json({ error: "Facebook Page Access Token not configured. Set it in Settings." }, 400);
    if (!pageId) return json({ error: "Facebook Page ID not configured. Set it in Settings." }, 400);

    const results = { facebook: 0, instagram: 0, inserted: 0, updated: 0, errors: [] as string[] };

    let convos: any[] = [];
    try {
      const fb = await fetchAllConversations(pageId, token, "facebook");
      results.facebook = fb.length;
      convos.push(...fb);
    } catch (e) { results.errors.push(`facebook: ${(e as Error).message}`); }

    // Try IG via the connected IG Business account on the Page
    let igUserId: string | null = null;
    try {
      const r = await fetch(`https://graph.facebook.com/v19.0/${pageId}?fields=instagram_business_account,connected_instagram_account&access_token=${encodeURIComponent(token)}`);
      const j: any = await r.json();
      igUserId = j?.instagram_business_account?.id || j?.connected_instagram_account?.id || null;
      if (!igUserId) results.errors.push("instagram: no IG Business account linked to this Page");
    } catch (e) { results.errors.push(`instagram link: ${(e as Error).message}`); }

    if (igUserId) {
      try {
        const ig = await fetchAllConversations(igUserId, token, "instagram");
        results.instagram = ig.length;
        convos.push(...ig);
      } catch (e) {
        results.errors.push(`instagram: ${(e as Error).message}`);
      }
    }

    // Dedupe by psid (keep latest updated_time)
    const byPsid = new Map<string, typeof convos[number]>();
    for (const c of convos) {
      const prev = byPsid.get(c.psid);
      if (!prev || new Date(c.updated_time) > new Date(prev.updated_time)) byPsid.set(c.psid, c);
    }
    const unique = [...byPsid.values()];

    // Find which already exist (one query) so we can report inserted vs updated
    const psids = unique.map((c) => c.psid);
    const existingSet = new Set<string>();
    if (psids.length) {
      const { data: existingRows } = await sb.from("customers").select("fb_psid").in("fb_psid", psids);
      for (const r of existingRows ?? []) existingSet.add(r.fb_psid);
    }

    const newOnes = unique.filter((c) => !existingSet.has(c.psid));
    const existingOnes = unique.filter((c) => existingSet.has(c.psid));

    // FB Messenger 24h policy: window expires 24h after last interaction
    const win = (iso: string) => new Date(new Date(iso).getTime() + 24 * 3600 * 1000).toISOString();

    // Insert new in chunks
    const CHUNK = 500;
    for (let i = 0; i < newOnes.length; i += CHUNK) {
      const chunk = newOnes.slice(i, i + CHUNK).map((c) => ({
        fb_psid: c.psid,
        name: c.name,
        platform: c.platform,
        first_interaction: c.updated_time,
        last_interaction: c.updated_time,
        window_expires_at: win(c.updated_time),
      }));
      const { error } = await sb.from("customers").insert(chunk);
      if (error) results.errors.push(`insert: ${error.message}`);
    }
    // Update existing in small concurrent batches to avoid 150s timeout / connection storm
    const UPDATE_CONCURRENCY = 20;
    for (let i = 0; i < existingOnes.length; i += UPDATE_CONCURRENCY) {
      const slice = existingOnes.slice(i, i + UPDATE_CONCURRENCY);
      await Promise.all(
        slice.map((c) =>
          sb.from("customers").update({
            name: c.name,
            platform: c.platform,
            last_interaction: c.updated_time,
            window_expires_at: win(c.updated_time),
          }).eq("fb_psid", c.psid),
        ),
      );
    }
    results.inserted = newOnes.length;
    results.updated = existingOnes.length;

    return json({ ok: true, ...results });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
