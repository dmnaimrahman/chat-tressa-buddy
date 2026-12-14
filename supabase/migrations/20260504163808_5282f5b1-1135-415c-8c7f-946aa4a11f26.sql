
-- CUSTOMERS
CREATE TABLE public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fb_psid TEXT NOT NULL UNIQUE,
  name TEXT,
  lead_status TEXT NOT NULL DEFAULT 'intake' CHECK (lead_status IN ('ordered','potential','booked','not_potential','intake','qualified','converted','inactive')),
  first_interaction TIMESTAMPTZ DEFAULT now(),
  last_interaction TIMESTAMPTZ DEFAULT now(),
  window_expires_at TIMESTAMPTZ,
  opted_in_otn BOOLEAN NOT NULL DEFAULT false,
  otn_token TEXT,
  tags TEXT[] NOT NULL DEFAULT '{}',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_customers_lead_status ON public.customers(lead_status);
CREATE INDEX idx_customers_last_interaction ON public.customers(last_interaction DESC);
CREATE INDEX idx_customers_window ON public.customers(window_expires_at);

-- CAMPAIGNS
CREATE TABLE public.campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  message_text TEXT NOT NULL,
  msg_type TEXT NOT NULL CHECK (msg_type IN ('24h_window','otn','tag_post_purchase','tag_confirmed_event')),
  segment_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  batch_size INT NOT NULL DEFAULT 200,
  batch_interval_minutes INT NOT NULL DEFAULT 60,
  delay_ms INT NOT NULL DEFAULT 80,
  scheduled_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled','running','paused','completed','failed','cancelled')),
  total_recipients INT NOT NULL DEFAULT 0,
  sent_count INT NOT NULL DEFAULT 0,
  failed_count INT NOT NULL DEFAULT 0,
  skipped_count INT NOT NULL DEFAULT 0,
  last_batch_at TIMESTAMPTZ,
  dry_run BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX idx_campaigns_status ON public.campaigns(status);

-- CAMPAIGN RECIPIENTS
CREATE TABLE public.campaign_recipients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed','skipped')),
  skip_reason TEXT,
  sent_at TIMESTAMPTZ,
  error_code TEXT,
  error_msg TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(campaign_id, customer_id)
);
CREATE INDEX idx_cr_campaign_status ON public.campaign_recipients(campaign_id, status);
CREATE INDEX idx_cr_customer ON public.campaign_recipients(customer_id);

-- MESSAGE LOGS
CREATE TABLE public.message_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  campaign_id UUID REFERENCES public.campaigns(id) ON DELETE SET NULL,
  fb_psid TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  message_text TEXT,
  policy_used TEXT,
  fb_message_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_logs_customer ON public.message_logs(customer_id, created_at DESC);
CREATE INDEX idx_logs_campaign ON public.message_logs(campaign_id, created_at DESC);

-- APP CONFIG (non-secret only; tokens live in Supabase Edge Function secrets)
CREATE TABLE public.app_config (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fb_page_id TEXT,
  webhook_verify_token TEXT,
  sandbox_mode BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.app_config (sandbox_mode) VALUES (true);

-- RLS
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_config ENABLE ROW LEVEL SECURITY;

-- Authenticated-only policies (single-admin app)
CREATE POLICY "auth all" ON public.customers FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth all" ON public.campaigns FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth all" ON public.campaign_recipients FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth all" ON public.message_logs FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth all" ON public.app_config FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- Realtime
ALTER TABLE public.campaigns REPLICA IDENTITY FULL;
ALTER TABLE public.campaign_recipients REPLICA IDENTITY FULL;
ALTER PUBLICATION supabase_realtime ADD TABLE public.campaigns;
ALTER PUBLICATION supabase_realtime ADD TABLE public.campaign_recipients;

-- Seed ~50 demo customers across all lead statuses
INSERT INTO public.customers (fb_psid, name, lead_status, first_interaction, last_interaction, window_expires_at, opted_in_otn, tags)
SELECT
  'demo_' || lpad(g::text, 6, '0'),
  (ARRAY['Ayesha Rahman','Tanvir Hossain','Nadia Islam','Rakib Hasan','Sumi Akter','Imran Khan','Mim Chowdhury','Sabbir Ahmed','Lamia Begum','Faisal Karim','Rumi Akhter','Shakil Mia','Tasnim Ara','Jubair Hossain','Nusrat Jahan'])[1 + (g % 15)],
  (ARRAY['ordered','potential','booked','not_potential','intake','qualified','converted','inactive'])[1 + (g % 8)],
  now() - (random() * interval '120 days'),
  now() - (random() * interval '40 days'),
  CASE WHEN g % 3 = 0 THEN now() + interval '12 hours' ELSE now() - (random() * interval '30 days') END,
  (g % 4 = 0),
  CASE WHEN g % 5 = 0 THEN ARRAY['vip'] WHEN g % 7 = 0 THEN ARRAY['repeat','wholesale'] ELSE '{}'::text[] END
FROM generate_series(1, 50) g;
