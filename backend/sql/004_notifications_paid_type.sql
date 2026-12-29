BEGIN;

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check;

ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_type_check CHECK (
    (type)::text = ANY (ARRAY[
      'outbid',
      'won',
      'shipped',
      'delivered',
      'watch_ending',
      'watch_starting',
      'watch_live',
      'price_review',
      'paid'
    ]::text[])
  );

COMMIT;
