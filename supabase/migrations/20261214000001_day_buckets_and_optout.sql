-- Day 2 / Day 4 / Day 5-6 Follow-Up Filters & Permanent Automatic Opt-Out ("declined once = permanently excluded")
-- Adds DNC / opt-out tracking, follow-up stage & cooldown tracking, and Click-to-Messenger/IG Ad referral ID.

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS do_not_contact BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS opt_out_reason TEXT,
  ADD COLUMN IF NOT EXISTS opt_out_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS opt_out_trigger_text TEXT,
  ADD COLUMN IF NOT EXISTS followup_stage INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_followup_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ad_referral_ad_id TEXT,
  ADD COLUMN IF NOT EXISTS ad_window_expires_at TIMESTAMPTZ;

-- Composite index for fast follow-up audience queries (DNC hard-exclude + status + idle day buckets)
CREATE INDEX IF NOT EXISTS idx_customers_dnc_status_interaction
  ON public.customers (do_not_contact, lead_status, last_interaction);

-- Index for 7-day Click-to-Messenger / Click-to-IG Ad window eligibility queries
CREATE INDEX IF NOT EXISTS idx_customers_ad_window_expires_at
  ON public.customers (ad_window_expires_at);
