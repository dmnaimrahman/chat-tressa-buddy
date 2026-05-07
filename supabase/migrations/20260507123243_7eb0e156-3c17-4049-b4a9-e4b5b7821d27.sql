DO $$
DECLARE
  v_secret text;
BEGIN
  -- Insert placeholder; will be replaced via vault update below if needed
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name='CRON_SECRET') THEN
    PERFORM vault.create_secret('PLACEHOLDER_REPLACE_ME', 'CRON_SECRET');
  END IF;
END $$;