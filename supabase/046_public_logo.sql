-- 046_public_logo.sql
--
-- Website logo: shown on the public landing page and in the Customer Portal,
-- separate from the company logo used inside the staff app and on documents.
-- Set in Admin → Settings → Branding. When empty, the company logo is used.

alter table public.settings
  add column if not exists public_logo_url text;
