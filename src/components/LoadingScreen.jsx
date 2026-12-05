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

  return (
    <div className="min-h-screen bg-brand-dark flex items-center justify-center p-4">
      <div className="flex flex-col items-center gap-4">
        {logoUrl && logoUrl !== failedUrl && (
          <img
            src={logoUrl}
            alt=""
            onError={() => setFailedUrl(logoUrl)}
            className="max-h-20 max-w-[220px] object-contain animate-pulse"
          />
        )}
        <div
          className="h-8 w-8 rounded-full border-2 border-brand-cream/30 border-t-brand-red animate-spin"
          aria-hidden="true"
        />
        <p className="text-sm text-brand-cream/70">{message}</p>
      </div>
    </div>
  );
}
