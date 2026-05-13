UPDATE public.app_config SET system_shutdown = true;
INSERT INTO public.app_config (system_shutdown, sandbox_mode)
SELECT true, true WHERE NOT EXISTS (SELECT 1 FROM public.app_config);