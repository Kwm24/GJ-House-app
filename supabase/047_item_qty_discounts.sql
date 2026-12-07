-- 047_item_qty_discounts.sql
--
-- Quantity discounts on catalogue items (CS → Items → "Quantity discounts").
-- A list of tiers, lowest quantity first, e.g.
--   [{"min_qty": 100, "pct": 10}, {"min_qty": 500, "pct": 15}]
-- = 100–499 copies 10% off, 500 or more 15% off. Applied automatically to the
-- unit price when the item is put on an invoice or quotation.

alter table public.items
  add column if not exists qty_discounts jsonb;
