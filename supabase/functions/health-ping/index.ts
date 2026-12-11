// Lightweight keep-alive & health check endpoint (invoked by GitHub Actions every 3 days)
// Prevents Supabase Free Tier from auto-pausing after 7 days of inactivity.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const sb = createClient(SUPABASE_URL, SERVICE_KEY);
    const { data, error } = await sb.from("app_config").select("sandbox_mode, system_shutdown").limit(1).maybeSingle();
    if (error) throw error;
    return new Response(
      JSON.stringify({
        ok: true,
        service: "chat-tressa-buddy",
        ts: new Date().toISOString(),
        sandbox_mode: data?.sandbox_mode ?? true,
        system_shutdown: data?.system_shutdown ?? false,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: (e as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
