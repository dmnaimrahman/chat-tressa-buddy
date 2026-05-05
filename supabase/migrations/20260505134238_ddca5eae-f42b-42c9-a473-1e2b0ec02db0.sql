
-- Extend customers
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS last_analyzed_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_message_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_campaign_id uuid,
  ADD COLUMN IF NOT EXISTS ai_reason text;

CREATE INDEX IF NOT EXISTS idx_customers_lead_status ON public.customers(lead_status);
CREATE INDEX IF NOT EXISTS idx_customers_platform ON public.customers(platform);
CREATE INDEX IF NOT EXISTS idx_customers_last_interaction ON public.customers(last_interaction DESC);
CREATE INDEX IF NOT EXISTS idx_customers_last_analyzed_at ON public.customers(last_analyzed_at);

-- History of lead status changes
CREATE TABLE IF NOT EXISTS public.lead_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL,
  from_status text,
  to_status text NOT NULL,
  source text NOT NULL DEFAULT 'manual', -- 'ai' | 'manual' | 'webhook' | 'import'
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lead_status_history_customer ON public.lead_status_history(customer_id, created_at DESC);

ALTER TABLE public.lead_status_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admins all" ON public.lead_status_history;
CREATE POLICY "admins all" ON public.lead_status_history
  FOR ALL TO authenticated
  USING (has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (has_role(auth.uid(), 'admin'::app_role));

-- Trigger to auto-log lead_status changes on customers
CREATE OR REPLACE FUNCTION public.log_lead_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.lead_status IS DISTINCT FROM OLD.lead_status THEN
    INSERT INTO public.lead_status_history (customer_id, from_status, to_status, source, reason)
    VALUES (NEW.id, OLD.lead_status, NEW.lead_status, COALESCE(NEW.ai_reason IS NOT NULL AND NEW.last_analyzed_at IS NOT NULL AND NEW.last_analyzed_at > COALESCE(OLD.last_analyzed_at, 'epoch'::timestamptz) , false)::text, NEW.ai_reason);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_lead_status_change ON public.customers;
CREATE TRIGGER trg_log_lead_status_change
AFTER UPDATE OF lead_status ON public.customers
FOR EACH ROW EXECUTE FUNCTION public.log_lead_status_change();
