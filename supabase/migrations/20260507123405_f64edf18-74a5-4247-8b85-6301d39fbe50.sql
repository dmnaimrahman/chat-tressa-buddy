-- Use Supabase's auto-managed service role key from vault
DO $$
DECLARE v_key text;
BEGIN
  -- Service role key is stored automatically by Supabase in vault under various names; try common ones
  SELECT decrypted_secret INTO v_key FROM vault.decrypted_secrets 
  WHERE name IN ('service_role_key','supabase_service_role_key','SUPABASE_SERVICE_ROLE_KEY')
  ORDER BY name LIMIT 1;
  
  IF v_key IS NULL THEN
    RAISE NOTICE 'No service key in vault; cron job will be created with placeholder. Update manually.';
    v_key := 'NEEDS_MANUAL_UPDATE';
  END IF;

  PERFORM cron.unschedule('auto-sync-fb-customers') FROM cron.job WHERE jobname='auto-sync-fb-customers';

  PERFORM cron.schedule(
    'auto-sync-fb-customers',
    '* * * * *',
    format($job$
      SELECT net.http_post(
        url:='https://oruagjdhyaudlzneyrac.supabase.co/functions/v1/import-fb-customers',
        headers:=%L::jsonb,
        body:='{}'::jsonb
      );
    $job$, jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_key)::text)
  );
END $$;

-- List vault secret names so we can confirm what's available
SELECT name FROM vault.secrets;