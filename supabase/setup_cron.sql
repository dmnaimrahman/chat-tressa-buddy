-- =============================================================================
-- TRESSA Chat Buddy — Idempotent pg_cron + Vault Setup for Standalone Supabase
-- =============================================================================
-- Run this script once in the Supabase SQL Editor on your new standalone project
-- AFTER running `supabase db push` and deploying your Edge Functions.
--
-- Before running:
-- 1. Replace `<NEW_PROJECT_REF>` with your new Supabase project reference ID.
-- 2. Replace `<YOUR_CRON_SECRET>` with a strong random secret (e.g. `openssl rand -hex 32`).
-- 3. Set the same CRON_SECRET in Edge Function secrets:
--      supabase secrets set CRON_SECRET=<YOUR_CRON_SECRET>
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- 1. Upsert SUPABASE_URL and CRON_SECRET in Supabase Vault
DO $$
DECLARE
  v_project_url TEXT := 'https://<NEW_PROJECT_REF>.supabase.co';
  v_cron_secret TEXT := '<YOUR_CRON_SECRET>';
  v_existing_id UUID;
BEGIN
  IF v_project_url LIKE '%<NEW_PROJECT_REF>%' OR v_cron_secret LIKE '%<YOUR_CRON_SECRET>%' THEN
    RAISE EXCEPTION 'Please replace <NEW_PROJECT_REF> and <YOUR_CRON_SECRET> placeholders before running setup_cron.sql.';
  END IF;

  -- Upsert SUPABASE_URL
  SELECT id INTO v_existing_id FROM vault.secrets WHERE name = 'SUPABASE_URL' LIMIT 1;
  IF v_existing_id IS NOT NULL THEN
    PERFORM vault.update_secret(v_existing_id, v_project_url, 'SUPABASE_URL', 'Standalone Supabase project URL for pg_cron Edge Function calls');
  ELSE
    PERFORM vault.create_secret(v_project_url, 'SUPABASE_URL', 'Standalone Supabase project URL for pg_cron Edge Function calls');
  END IF;

  -- Upsert CRON_SECRET
  SELECT id INTO v_existing_id FROM vault.secrets WHERE name = 'CRON_SECRET' LIMIT 1;
  IF v_existing_id IS NOT NULL THEN
    PERFORM vault.update_secret(v_existing_id, v_cron_secret, 'CRON_SECRET', 'Shared bearer secret for pg_cron -> Edge Function calls');
  ELSE
    PERFORM vault.create_secret(v_cron_secret, 'CRON_SECRET', 'Shared bearer secret for pg_cron -> Edge Function calls');
  END IF;
END $$;

-- 2. Idempotently re-register all scheduled cron jobs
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

-- Sync FB & IG inbox conversations every 30 minutes
SELECT cron.schedule(
  'auto-sync-fb-customers',
  '*/30 * * * *',
  $job$SELECT public.invoke_cron_edge_function('import-fb-customers', '{}'::jsonb);$job$
);

-- Auto-classify stale/new leads with Gemini AI every 15 minutes (up to 25 per run)
SELECT cron.schedule(
  'ai-classify-leads-cron',
  '*/15 * * * *',
  $job$SELECT public.invoke_cron_edge_function('ai-classify-leads', '{"only_stale": true, "limit": 25}'::jsonb);$job$
);

-- Verify scheduled jobs
SELECT jobid, jobname, schedule, command FROM cron.job ORDER BY jobname;
