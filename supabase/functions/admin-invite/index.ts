// Creates a new admin user. Caller must already be an admin.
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
    if (!authHeader.startsWith("Bearer ")) {
      return json({ error: "missing auth" }, 401);
    }
    const userClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
    const { data: u } = await userClient.auth.getUser();
    if (!u?.user) return json({ error: "unauthorized" }, 401);
    const { data: isAdmin } = await userClient.rpc("is_current_user_admin");
    if (!isAdmin) return json({ error: "admin required" }, 403);

    const { email, password } = await req.json().catch(() => ({}));
    if (!email || typeof email !== "string" || !password || typeof password !== "string" || password.length < 6) {
      return json({ error: "email and password (min 6 chars) required" }, 400);
    }

    const admin = createClient(SUPABASE_URL, SERVICE_KEY);
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email, password, email_confirm: true,
    });
    if (createErr || !created.user) return json({ error: createErr?.message ?? "create failed" }, 400);

    const { error: roleErr } = await admin.from("user_roles").insert({ user_id: created.user.id, role: "admin" });
    if (roleErr) {
      // Rollback user
      await admin.auth.admin.deleteUser(created.user.id);
      return json({ error: roleErr.message }, 400);
    }

    return json({ ok: true, user_id: created.user.id });
  } catch (e: any) {
    return json({ error: e?.message ?? "error" }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
