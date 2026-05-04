ALTER TABLE public.app_config 
  ADD COLUMN IF NOT EXISTS fb_page_token text,
  ADD COLUMN IF NOT EXISTS fb_app_secret text;