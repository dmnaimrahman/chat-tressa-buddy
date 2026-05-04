ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'facebook';
CREATE INDEX IF NOT EXISTS idx_customers_platform ON public.customers(platform);