// Admin-only: encrypts FB page token / app secret and stores them in app_config.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { encryptSecret } from "../_shared/fb-crypto.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error: "unauthorized" }, 401);

    const userClient = createClient(SUPABASE_URL, ANON, { global: { headers: { Authorization: auth } } });
    const { data: u } = await userClient.auth.getUser();
    if (!u?.user) return json({ error: "unauthorized" }, 401);

    const sb = createClient(SUPABASE_URL, SERVICE);
    const { data: isAdmin } = await sb.rpc("has_role", { _user_id: u.user.id, _role: "admin" });
    if (!isAdmin) return json({ error: "forbidden" }, 403);

    const body = await req.json().catch(() => ({}));
    const fbPageToken: string | undefined = typeof body.fb_page_token === "string" ? body.fb_page_token : undefined;
    const fbAppSecret: string | undefined = typeof body.fb_app_secret === "string" ? body.fb_app_secret : undefined;

    if (fbPageToken === undefined && fbAppSecret === undefined) {
      return json({ error: "nothing to update" }, 400);
    }

    const update: Record<string, unknown> = { fb_secrets_updated_at: new Date().toISOString() };
    if (fbPageToken !== undefined) {
      update.fb_page_token_enc = fbPageToken === "" ? null : await encryptSecret(fbPageToken);
    }
    if (fbAppSecret !== undefined) {
      update.fb_app_secret_enc = fbAppSecret === "" ? null : await encryptSecret(fbAppSecret);
    }

    const { data: existing } = await sb.from("app_config").select("id").limit(1).maybeSingle();
    let error;
    if (existing?.id) ({ error } = await sb.from("app_config").update(update).eq("id", existing.id));
    else ({ error } = await sb.from("app_config").insert(update));
    if (error) return json({ error: error.message }, 500);

    return json({ ok: true });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});

function json(b: unknown, status = 200) {
  return new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
