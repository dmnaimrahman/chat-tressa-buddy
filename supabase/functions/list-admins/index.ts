// Lists all admin users with email. Caller must be admin.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const userClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
    const { data: u } = await userClient.auth.getUser();
    if (!u?.user) return json({ error: "unauthorized" }, 401);
    const { data: isAdmin } = await userClient.rpc("is_current_user_admin");
    if (!isAdmin) return json({ error: "admin required" }, 403);

    const admin = createClient(SUPABASE_URL, SERVICE_KEY);
    const { data: roles } = await admin.from("user_roles").select("user_id, role, created_at").eq("role", "admin");
    const result: any[] = [];
    for (const r of roles ?? []) {
      const { data: usr } = await admin.auth.admin.getUserById(r.user_id);
      result.push({
        user_id: r.user_id,
        email: usr?.user?.email ?? null,
        created_at: r.created_at,
        last_sign_in_at: usr?.user?.last_sign_in_at ?? null,
        is_self: r.user_id === u.user.id,
      });
    }
    return json({ admins: result });
  } catch (e: any) {
    return json({ error: e?.message ?? "error" }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
