-- Meta Graph API v21.0 + 7-Day Click-to-Messenger/IG Ad Window + Marketing Messages Opt-in + Safe Vault Cron Jobs
-- 1. Add policy-safe messaging window & marketing opt-in columns to customers
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS ad_window_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ad_referral_id TEXT,
  ADD COLUMN IF NOT EXISTS marketing_optin_token TEXT,
  ADD COLUMN IF NOT EXISTS marketing_optin_expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_customers_ad_window_expires_at
  ON public.customers (ad_window_expires_at)
  WHERE ad_window_expires_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_customers_marketing_optin_token
  ON public.customers (marketing_optin_token)
  WHERE marketing_optin_token IS NOT NULL;

-- 2. Helper function to invoke Edge Functions safely using SUPABASE_URL and CRON_SECRET from Supabase Vault (never hardcoded!)
CREATE OR REPLACE FUNCTION public.invoke_cron_edge_function(fn_name TEXT, payload JSONB DEFAULT '{}'::jsonb)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_project_url TEXT;
  v_secret TEXT;
  v_shutdown BOOLEAN;
BEGIN
  SELECT system_shutdown INTO v_shutdown FROM public.app_config LIMIT 1;
  IF COALESCE(v_shutdown, false) THEN
    RETURN;
  END IF;

  SELECT decrypted_secret INTO v_project_url
  FROM vault.decrypted_secrets
  WHERE name = 'SUPABASE_URL'
  LIMIT 1;

  IF v_project_url IS NULL OR v_project_url = '' OR v_project_url LIKE '%<NEW_PROJECT_REF>%' OR v_project_url = 'PLACEHOLDER_REPLACE_ME' THEN
    RAISE NOTICE 'SUPABASE_URL not configured in Vault; skipping % (run supabase/setup_cron.sql)', fn_name;
    RETURN;
  END IF;

  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets
  WHERE name = 'CRON_SECRET'
  LIMIT 1;

  IF v_secret IS NULL OR v_secret = '' OR v_secret = 'PLACEHOLDER_REPLACE_ME' OR v_secret LIKE '%<YOUR_CRON_SECRET>%' THEN
    RAISE NOTICE 'CRON_SECRET not configured in Vault; skipping % (run supabase/setup_cron.sql)', fn_name;
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := rtrim(v_project_url, '/') || '/functions/v1/' || fn_name,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_secret
    ),
    body := payload
  );
END;
$$;

-- 3. Unschedule any legacy/noisy cron jobs and register clean schedules
DO $$
BEGIN
  PERFORM cron.unschedule(jobname)
  FROM cron.job
  WHERE jobname IN ('auto-sync-fb-customers', 'campaign-runner-cron', 'ai-classify-leads-cron');
END $$;

-- Run campaign batches every 5 minutes
SELECT cron.schedule(
  'campaign-runner-cron',
  '*/5 * * * *',
  $job$SELECT public.invoke_cron_edge_function('campaign-runner', '{}'::jsonb);$job$
);

-- Sync FB & IG inbox conversations every 30 minutes (safe for Meta rate limits & Supabase Free Tier)
SELECT cron.schedule(
  'auto-sync-fb-customers',
  '*/30 * * * *',
  $job$SELECT public.invoke_cron_edge_function('import-fb-customers', '{}'::jsonb);$job$
);

-- Auto-classify stale/new leads with AI every 15 minutes (up to 25 per run)
SELECT cron.schedule(
  'ai-classify-leads-cron',
  '*/15 * * * *',
  $job$SELECT public.invoke_cron_edge_function('ai-classify-leads', '{"only_stale": true, "limit": 25}'::jsonb);$job$
);
