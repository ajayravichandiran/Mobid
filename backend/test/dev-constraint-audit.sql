-- REVIEW ONLY: connect to the development database only after separate approval.
-- Catalog metadata only; no application rows are selected or changed.
\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';
DO $$
BEGIN
  IF current_database() <> 'bidmob_db' THEN
    RAISE EXCEPTION 'Refusing audit: connected database is not bidmob_db';
  END IF;
END;
$$;

-- Primary, unique and foreign-key constraints, including deferral and validation.
SELECT n.nspname AS table_schema, c.relname AS table_name,
       con.conname AS constraint_name, con.contype AS constraint_type,
       con.condeferrable AS deferrable, con.condeferred AS initially_deferred,
       con.convalidated AS validated,
       pg_catalog.pg_get_constraintdef(con.oid, true) AS definition
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE c.relname IN ('bids','auctions','auction_results','orders',
  'payment_attempts','payment_webhook_events','order_shipments',
  'seller_reviews','notifications','auction_watchlist')
  AND n.nspname NOT IN ('pg_catalog','information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
  AND con.contype IN ('p','u','f')
ORDER BY n.nspname, c.relname, con.contype, con.conname;

-- Include unique indexes outside constraints, partial predicates and expressions.
SELECT n.nspname AS table_schema, t.relname AS table_name,
       i.relname AS index_name, x.indisprimary AS is_primary,
       x.indisunique AS is_unique, x.indisvalid AS is_valid,
       x.indisready AS is_ready,
       pg_catalog.pg_get_expr(x.indpred, x.indrelid) AS predicate,
       pg_catalog.pg_get_indexdef(x.indexrelid) AS definition
FROM pg_catalog.pg_index x
JOIN pg_catalog.pg_class t ON t.oid = x.indrelid
JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
JOIN pg_catalog.pg_class i ON i.oid = x.indexrelid
WHERE t.relname IN ('bids','auctions','auction_results','orders',
  'payment_attempts','payment_webhook_events','order_shipments',
  'seller_reviews','notifications','auction_watchlist')
  AND n.nspname NOT IN ('pg_catalog','information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
ORDER BY n.nspname, t.relname, i.relname;
COMMIT;
