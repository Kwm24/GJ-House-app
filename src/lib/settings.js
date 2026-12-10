import { supabase } from "./supabase.js";

// Uploads the company logo to the public company-assets bucket, stores the
// public URL in settings, and returns the URL.
export async function uploadServiceImage(index, file) {
  const ext = file.name.split(".").pop() || "jpg";
  const path = `landing/service-${index}-img.${ext}`;
  const { error } = await supabase.storage
    .from("company-assets")
    .upload(path, file, { upsert: true, cacheControl: "3600" });
  if (error) throw error;
  const { data: { publicUrl } } = supabase.storage
    .from("company-assets")
    .getPublicUrl(path);
  return publicUrl;
}

// Image for a "How it works" process step card on the landing page.
export async function uploadStepImage(index, file) {
  const ext = file.name.split(".").pop() || "jpg";
  // Timestamp in the name so a replaced image isn't served stale from cache
  const path = `landing/step-${index}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage
    .from("company-assets")
    .upload(path, file, { upsert: true, cacheControl: "3600" });
  if (error) throw error;
  const { data: { publicUrl } } = supabase.storage
    .from("company-assets")
    .getPublicUrl(path);
  return publicUrl;
}

// Image for a "Why Choose Us" point on the landing page.
export async function uploadFeatureImage(index, file) {
  const ext = file.name.split(".").pop() || "jpg";
  const path = `landing/feature-${index}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage
    .from("company-assets")
    .upload(path, file, { upsert: true, cacheControl: "3600" });
  if (error) throw error;
  const { data: { publicUrl } } = supabase.storage
    .from("company-assets")
    .getPublicUrl(path);
  return publicUrl;
}

// Background image for every sign-in / sign-up screen.
export async function uploadLoginBackground(file) {
  const ext = file.name.split(".").pop() || "jpg";
  // Timestamp in the name so a replaced image isn't served stale from cache
  const path = `login/background-${Date.now()}.${ext}`;
  const { error } = await supabase.storage
    .from("company-assets")
    .upload(path, file, { upsert: true, cacheControl: "3600" });
  if (error) throw error;
  const { data: { publicUrl } } = supabase.storage
    .from("company-assets")
    .getPublicUrl(path);
  return publicUrl;
}

export async function uploadLandingImage(section, file) {
  const ext = file.name.split(".").pop() || "jpg";
  const path = `landing/${section}-bg.${ext}`;
  const { error } = await supabase.storage
    .from("company-assets")
    .upload(path, file, { upsert: true, cacheControl: "3600" });
  if (error) throw error;
  const { data: { publicUrl } } = supabase.storage
    .from("company-assets")
    .getPublicUrl(path);
  return publicUrl;
}

export async function uploadCompanyLogo(file) {
  const ext = file.name.split(".").pop() || "png";
  const path = `logo.${ext}`;
  const { error: uploadError } = await supabase.storage
    .from("company-assets")
    .upload(path, file, { upsert: true, cacheControl: "3600" });
  if (uploadError) throw uploadError;

  const { data: { publicUrl } } = supabase.storage
    .from("company-assets")
    .getPublicUrl(path);

  await updateSettings({ company_logo_url: publicUrl });
  return publicUrl;
}

// Browser-tab icon. Timestamped name so a replaced icon isn't served stale.
export async function uploadFavicon(file) {
  const url = await uploadBrandingImage("favicon", file);
  await updateSettings({ favicon_url: url });
  applyFavicon(url);
  cacheBranding({ favicon_url: url });
  return url;
}

// Logo on the app's loading screen (migration 045).
export async function uploadLoadingLogo(file) {
  const url = await uploadBrandingImage("loading-logo", file);
  await updateSettings({ loading_logo_url: url });
  cacheBranding({ loading_logo_url: url });
  return url;
}

// Website logo: landing page and Customer Portal (migration 046).
export async function uploadPublicLogo(file) {
  const url = await uploadBrandingImage("website-logo", file);
  await updateSettings({ public_logo_url: url });
  return url;
}

/** Logo for the public side (landing page, Customer Portal): falls back to the company logo */
export const publicLogoOf = (s) => s?.public_logo_url || s?.company_logo_url || "";

async function uploadBrandingImage(name, file) {
  const ext = (file.name.split(".").pop() || "png").toLowerCase().replace(/[^a-z0-9]/g, "") || "png";
  const path = `branding/${name}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage
    .from("company-assets")
    .upload(path, file, { upsert: true, cacheControl: "3600" });
  if (error) throw error;
  const { data: { publicUrl } } = supabase.storage
    .from("company-assets")
    .getPublicUrl(path);
  return publicUrl;
}

const DEFAULT_FAVICON = "/favicon.svg";

// Pass null/"" to go back to the app's built-in icon.
export function applyFavicon(url) {
  const href = url || DEFAULT_FAVICON;
  let link = document.querySelector("link[rel='icon']");
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  if (link.getAttribute("href") === href) return;
  link.removeAttribute("type");   // the uploaded icon may be PNG/ICO, not SVG
  link.href = href;
}

// ── Branding cache ───────────────────────────────────────────────────────────
// Favicon and loading-screen logo, remembered in the browser so they show
// immediately on the next visit, before settings have loaded.
const BRANDING_KEY = "pp-branding";
const BRANDING_FIELDS = ["favicon_url", "loading_logo_url", "company_logo_url"];

export function cachedBranding() {
  try { return JSON.parse(localStorage.getItem(BRANDING_KEY)) || {}; }
  catch { return {}; }
}

// Merge the branding fields of a settings row (or patch) into the cache.
export function cacheBranding(settings) {
  if (!settings) return;
  const next = { ...cachedBranding() };
  for (const f of BRANDING_FIELDS) if (f in settings) next[f] = settings[f] || "";
  try { localStorage.setItem(BRANDING_KEY, JSON.stringify(next)); } catch { /* private mode */ }
}

// Logo for the loading screen: its own setting, else the company logo.
export const loadingLogoOf = (b) => b?.loading_logo_url || b?.company_logo_url || "";

export async function getSettings() {
  const { data, error } = await supabase
    .from("settings")
    .select("*")
    .eq("id", 1)
    .maybeSingle();

  if (error) throw error;
  cacheBranding(data);
  return data;
}

// `jobType` is a job type ("flyer") or an item key ("souvenir:Ceramic mug").
export async function uploadQuoterThumbnail(jobType, file) {
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  // Storage paths: letters, digits and dashes only ("souvenir:Ceramic mug" → souvenir/ceramic-mug)
  const slug = String(jobType).split(":").map((part) =>
    part.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "item").join("/");
  const path = `quoter/${slug}.${ext}`;
  const { error } = await supabase.storage
    .from("company-assets")
    .upload(path, file, { upsert: true, cacheControl: "3600" });
  if (error) throw error;
  const { data: { publicUrl } } = supabase.storage
    .from("company-assets")
    .getPublicUrl(path);
  // Version the URL so a replaced image shows straight away (not the cached one)
  const url = `${publicUrl}?v=${Date.now()}`;
  const existing = (await getSettings())?.instant_quoter_thumbnails || {};
  await updateSettings({ instant_quoter_thumbnails: { ...existing, [jobType]: url } });
  return url;
}

export async function updateSettings(patch) {
  const { data, error } = await supabase
    .from("settings")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", 1)
    .select()
    .single();

  if (error) throw error;
  cacheBranding(data);
  return data;
}

// Save the Digital Print Quoter rates. Admins update settings directly;
// production rate-editors go through update_digital_rates(), a database
// function that checks their permission and touches only digital_quote_rates.
export async function saveDigitalRates(rates, { asProduction = false } = {}) {
  if (!asProduction) return updateSettings({ digital_quote_rates: rates });
  const { error } = await supabase.rpc("update_digital_rates", { rates });
  if (error) throw error;
}
