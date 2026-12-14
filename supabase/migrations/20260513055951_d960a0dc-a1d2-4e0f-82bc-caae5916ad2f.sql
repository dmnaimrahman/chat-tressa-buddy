-- Unschedule the auto-sync cron job if it exists
DO $$
BEGIN
  PERFORM cron.unschedule(jobname) FROM cron.job WHERE jobname = 'auto-sync-fb-customers';
END $$;

-- Add a system_shutdown flag to app_config
ALTER TABLE public.app_config ADD COLUMN IF NOT EXISTS system_shutdown boolean NOT NULL DEFAULT false;

-- Pause all currently running campaigns
UPDATE public.campaigns SET status = 'paused' WHERE status = 'running';

-- Create a function to check if system is shutdown
CREATE OR REPLACE FUNCTION public.is_system_shutdown()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT system_shutdown FROM public.app_config LIMIT 1), false);
$$;