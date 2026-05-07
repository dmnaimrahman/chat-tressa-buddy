DO $$
DECLARE v_secret text;
BEGIN
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name='CRON_SECRET' LIMIT 1;
  IF v_secret IS NULL OR v_secret = 'PLACEHOLDER_REPLACE_ME' THEN
    RAISE NOTICE 'CRON_SECRET not yet in vault; using anon key fallback would be insecure. Aborting.';
    RETURN;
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
    $job$, jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_secret)::text)
  );
END $$;