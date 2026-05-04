
ALTER TABLE public.app_config DROP COLUMN IF EXISTS fb_page_token;
ALTER TABLE public.app_config DROP COLUMN IF EXISTS fb_app_secret;

ALTER TABLE public.app_config
  ADD COLUMN IF NOT EXISTS fb_page_token_enc text,
  ADD COLUMN IF NOT EXISTS fb_app_secret_enc text,
  ADD COLUMN IF NOT EXISTS fb_secrets_updated_at timestamptz;

-- Revoke client-side access to encrypted columns. Service role bypasses these grants.
REVOKE ALL (fb_page_token_enc, fb_app_secret_enc) ON public.app_config FROM authenticated, anon;
