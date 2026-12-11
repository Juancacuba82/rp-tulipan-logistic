-- Review COMMISSION expenses: auto (from calendar order) vs manual.
-- READ ONLY — does not delete or update anything.
-- Run in Supabase SQL editor. Start with Query 2 (duplicates only), then Query 1 if you need the full list.

-- Auto note looks like:
--   Auto-generated from order ORD-XXXX (trip <uuid> / service:sales)


-- =============================================================================
-- QUERY 1 — Every live COMMISSION row, with a suggested action
-- =============================================================================
WITH classified AS (
  SELECT
    e.id,
    e.date,
    e.amount,
    e.payment_method,
    e.profit_line,
    e.description,
    e.note,
    CASE
      WHEN coalesce(e.note, '') ~* 'auto-generated from order' THEN 'AUTO'
      ELSE 'MANUAL'
    END AS origin,
    nullif(trim(substring(e.note from 'trip ([^ )/]+)')), '') AS trip_id,
    lower(nullif(trim(substring(e.note from 'service:([a-z]+)')), '')) AS service_key
  FROM public.expenses e
  WHERE lower(trim(coalesce(e.category, ''))) IN ('commission', 'commissions')
    AND (e.is_deleted IS NOT TRUE)
),
ranked AS (
  SELECT
    c.*,
    CASE WHEN c.origin = 'AUTO' AND c.trip_id IS NOT NULL THEN
      count(*) OVER (PARTITION BY c.trip_id, coalesce(c.service_key, 'sales'))
    ELSE 1 END AS auto_group_count,
    CASE WHEN c.origin = 'AUTO' AND c.trip_id IS NOT NULL THEN
      row_number() OVER (
        PARTITION BY c.trip_id, coalesce(c.service_key, 'sales')
        ORDER BY c.date ASC NULLS LAST, c.id ASC
      )
    ELSE 1 END AS auto_rn
  FROM classified c
)
SELECT
  origin,
  CASE
    WHEN origin = 'MANUAL' THEN 'KEEP — created by hand, do not treat as order dupe'
    WHEN trip_id IS NULL THEN 'REVIEW — looks AUTO but trip id missing'
    WHEN auto_group_count = 1 THEN 'KEEP — only auto for this order + service'
    WHEN auto_rn = 1 THEN 'KEEP — first auto in a duplicate group'
    ELSE 'CANDIDATE DELETE — extra auto for same order + service'
  END AS suggested_action,
  auto_group_count,
  auto_rn AS keep_rank_1_is_keep,
  trip_id,
  coalesce(service_key, 'sales') AS service_key,
  id,
  date,
  amount,
  payment_method,
  profit_line,
  description,
  note
FROM ranked
ORDER BY
  CASE WHEN origin = 'AUTO' AND auto_group_count > 1 THEN 0 ELSE 1 END,
  trip_id NULLS LAST,
  service_key,
  auto_rn,
  date DESC;


-- =============================================================================
-- QUERY 2 — Duplicate groups only (same trip + same service, 2+ AUTO rows)
-- Run this block alone (comment out Query 1) if you only want the problem list.
-- =============================================================================
/*
WITH auto_rows AS (
  SELECT
    e.id,
    e.date,
    e.amount,
    e.description,
    e.note,
    nullif(trim(substring(e.note from 'trip ([^ )/]+)')), '') AS trip_id,
    lower(coalesce(nullif(trim(substring(e.note from 'service:([a-z]+)')), ''), 'sales')) AS service_key
  FROM public.expenses e
  WHERE lower(trim(coalesce(e.category, ''))) IN ('commission', 'commissions')
    AND (e.is_deleted IS NOT TRUE)
    AND coalesce(e.note, '') ~* 'auto-generated from order'
),
dup_keys AS (
  SELECT trip_id, service_key
  FROM auto_rows
  WHERE trip_id IS NOT NULL
  GROUP BY trip_id, service_key
  HAVING count(*) > 1
)
SELECT
  a.trip_id,
  a.service_key,
  count(*) AS copies,
  string_agg(a.id::text, ', ' ORDER BY a.date, a.id) AS expense_ids_oldest_first,
  string_agg(a.amount::text, ', ' ORDER BY a.date, a.id) AS amounts_oldest_first,
  min(a.date) AS first_date,
  max(a.date) AS last_date
FROM auto_rows a
JOIN dup_keys d ON d.trip_id = a.trip_id AND d.service_key = a.service_key
GROUP BY a.trip_id, a.service_key
ORDER BY copies DESC, a.trip_id;
*/


-- =============================================================================
-- QUERY 3 — MANUAL commissions (always KEEP unless you know otherwise)
-- =============================================================================
/*
SELECT id, date, amount, payment_method, description, note
FROM public.expenses
WHERE lower(trim(coalesce(category, ''))) IN ('commission', 'commissions')
  AND (is_deleted IS NOT TRUE)
  AND coalesce(note, '') !~* 'auto-generated from order'
ORDER BY date DESC, id DESC;
*/
