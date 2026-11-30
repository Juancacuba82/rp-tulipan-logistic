-- Receipt visibility: show a single TOTAL DUE instead of itemized prices.
-- Does not affect billing, profit, or stored amounts.
ALTER TABLE trips ADD COLUMN IF NOT EXISTS receipt_total_only boolean DEFAULT false;
