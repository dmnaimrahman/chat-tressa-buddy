DO $$
BEGIN
  PERFORM cron.unschedule('auto-sync-fb-customers') FROM cron.job WHERE jobname='auto-sync-fb-customers';
END $$;

SELECT cron.schedule(
  'auto-sync-fb-customers',
  '* * * * *',
  $job$
  SELECT net.http_post(
    url:='https://oruagjdhyaudlzneyrac.supabase.co/functions/v1/import-fb-customers',
    headers:='{"Content-Type":"application/json","Authorization":"Bearer ea320386c855645a9f846b14138bb36f6d380334195a6ef053c855645a9f846b14138bb36f6d380334195a6ef053"}'::jsonb,
    body:='{}'::jsonb
  );
  $job$
);