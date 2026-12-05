-- 045_loading_logo.sql
--
-- Logo shown on the app's loading screen ("Checking your session…" etc.).
-- Set in Admin → Settings → Branding. When empty, the loading screen falls
-- back to the company logo, then to a plain spinner.
-- (favicon_url, the browser-tab icon, already exists from migration 034.)

alter table public.settings
  add column if not exists loading_logo_url text;
