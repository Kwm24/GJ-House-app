import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { App } from "./App.jsx";
import { applyFavicon, cachedBranding } from "./lib/settings.js";

// Show the saved favicon straight away (refreshed once settings load).
applyFavicon(cachedBranding().favicon_url);

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>
);
