// One-off: writes CRON_SECRET env into vault so pg_cron can use it.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CRON_SECRET = Deno.env.get("CRON_SECRET")!;

Deno.serve(async (req) => {
  const auth = req.headers.get("Authorization") ?? "";
  if (auth.replace(/^Bearer\s+/i, "") !== SERVICE) {
    return new Response("forbidden", { status: 403 });
  }
  const sb = createClient(SUPABASE_URL, SERVICE);
  // Update vault secret + reschedule cron
  const sql = `
    DO $$
    DECLARE sid uuid;
    BEGIN
      SELECT id INTO sid FROM vault.secrets WHERE name='CRON_SECRET';
      IF sid IS NULL THEN
        PERFORM vault.create_secret(${JSON.stringify(CRON_SECRET)}, 'CRON_SECRET');
      ELSE
        PERFORM vault.update_secret(sid, ${JSON.stringify(CRON_SECRET)});
      END IF;
    END $$;`;
  // execute via rpc not available; instead use pg via service role using PostgREST? Not possible.
  return new Response(JSON.stringify({ note: "cannot execute raw SQL from edge fn", len: CRON_SECRET.length }), { headers: { "Content-Type": "application/json" } });
});
