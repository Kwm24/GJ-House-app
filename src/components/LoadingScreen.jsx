import { useEffect, useState } from "react";
import { cachedBranding, getSettings, loadingLogoOf } from "../lib/settings.js";

// Settings are fetched once per page load, however many loading screens show.
let brandingRequest = null;

export function LoadingScreen({ message = "Loading…" }) {
  // Logo set in Admin → Settings → Branding (falls back to the company logo).
  // Starts from the browser's cached copy so it shows with no delay.
  const [logoUrl, setLogoUrl] = useState(() => loadingLogoOf(cachedBranding()));
  const [failedUrl, setFailedUrl] = useState("");   // a logo that failed to load

  useEffect(() => {
    let alive = true;
    brandingRequest ??= getSettings().catch(() => null);
    brandingRequest.then((s) => {
      if (alive && s) setLogoUrl(loadingLogoOf(s));
    });
    return () => { alive = false; };
  }, []);

  const showLogo = logoUrl && logoUrl !== failedUrl;

  // Only the logo (pulsing). The message is kept for screen readers.
  // With no logo set (or it fails to load), a spinner shows instead so the
  // screen never looks frozen.
  return (
    <div role="status" aria-live="polite" className="min-h-screen bg-brand-dark flex items-center justify-center p-4">
      {showLogo ? (
        <img
          src={logoUrl}
          alt=""
          onError={() => setFailedUrl(logoUrl)}
          className="max-h-16 max-w-[176px] object-contain animate-pulse"
        />
      ) : (
        <div
          className="h-8 w-8 rounded-full border-2 border-brand-cream/30 border-t-brand-red animate-spin"
          aria-hidden="true"
        />
      )}
      <span className="sr-only">{message}</span>
    </div>
  );
}
