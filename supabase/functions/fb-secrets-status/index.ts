// Admin-only: returns whether FB secrets are set + a masked preview (last 4 chars).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { decryptSecret } from "../_shared/fb-crypto.ts";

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

    const { data } = await sb
      .from("app_config")
      .select("fb_page_token_enc, fb_app_secret_enc, fb_secrets_updated_at")
      .limit(1)
      .maybeSingle();

    async function preview(enc: string | null | undefined) {
      if (!enc) return null;
      try {
        const pt = await decryptSecret(enc);
        return { last4: pt.slice(-4), length: pt.length };
      } catch {
        return { error: "decrypt_failed" };
      }
    }

    return json({
      page_token: await preview(data?.fb_page_token_enc),
      app_secret: await preview(data?.fb_app_secret_enc),
      updated_at: data?.fb_secrets_updated_at ?? null,
    });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});

function json(b: unknown, status = 200) {
  return new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
