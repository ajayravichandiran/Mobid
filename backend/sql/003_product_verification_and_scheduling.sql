BEGIN;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS expected_price numeric(12,2),
  ADD COLUMN IF NOT EXISTS fair_price numeric(12,2),
  ADD COLUMN IF NOT EXISTS duration_hours integer DEFAULT 24 NOT NULL,
  ADD COLUMN IF NOT EXISTS scheduled_start_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS admin_note text,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamp with time zone;

UPDATE public.products p
SET expected_price = a.starting_price
FROM public.auctions a
WHERE a.product_id = p.id
  AND p.expected_price IS NULL;

ALTER TABLE public.products ALTER COLUMN status TYPE character varying(32);
ALTER TABLE public.notifications ALTER COLUMN type TYPE character varying(32);

ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_status_check;
ALTER TABLE public.products
  ADD CONSTRAINT products_status_check CHECK (
    (status)::text = ANY (ARRAY['draft','pending_review','price_approval_pending','rejected','published','archived']::text[])
  );

ALTER TABLE public.notifications ALTER COLUMN auction_id DROP NOT NULL;
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS product_id uuid REFERENCES public.products(id) ON DELETE CASCADE;

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_type_check CHECK (
    (type)::text = ANY (ARRAY['outbid','won','shipped','delivered','watch_ending','watch_starting','watch_live','price_review']::text[])
  );

COMMIT;