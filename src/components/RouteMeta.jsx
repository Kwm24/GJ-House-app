import { useEffect } from "react";
import { useLocation } from "react-router-dom";

// Browser-tab title and search-engine rules for each page.
// The home page keeps the title and description written in index.html.
const SITE = "Jage Press";
const HOME_TITLE = "Jage Press — Digital & Offset Printing in Accra | Instant Print Quote";

const PAGES = [
  // [path prefix, title, index?]
  ["/signup",            "Create a customer account",  true],
  ["/login",             "Sign in",                    false],
  ["/cs/login",          "Customer Service sign-in",   false],
  ["/cs/signup",         "Customer Service sign-up",   false],
  ["/cs",                "Customer Service",           false],
  ["/production/login",  "Production sign-in",         false],
  ["/production/signup", "Production sign-up",         false],
  ["/production",        "Production",                 false],
  ["/designer/login",    "Designer sign-in",           false],
  ["/designer/signup",   "Designer sign-up",           false],
  ["/designer",          "Design",                     false],
  ["/accounts/login",    "Accounts sign-in",           false],
  ["/accounts",          "Accounts",                   false],
  ["/admin/login",       "Admin sign-in",              false],
  ["/admin",             "Admin",                      false],
  ["/customer",          "My orders",                  false],
  ["/app",               "",                           false],
];

function setMeta(name, content) {
  let el = document.head.querySelector(`meta[name="${name}"]`);
  if (!el) { el = document.createElement("meta"); el.setAttribute("name", name); document.head.appendChild(el); }
  el.setAttribute("content", content);
}

function setCanonical(href) {
  const el = document.head.querySelector('link[rel="canonical"]');
  if (el) el.setAttribute("href", href);
}

export function RouteMeta() {
  const { pathname } = useLocation();

  useEffect(() => {
    if (pathname === "/") {
      document.title = HOME_TITLE;
      setMeta("robots", "index, follow");
      setCanonical("https://jagepress.com/");
      return;
    }
    const page = PAGES.find(([prefix]) => pathname === prefix || pathname.startsWith(prefix + "/"));
    const [, title = "", index = false] = page || [];
    document.title = title ? `${title} · ${SITE}` : SITE;
    setMeta("robots", index ? "index, follow" : "noindex, nofollow");
    setCanonical(`https://jagepress.com${pathname}`);
  }, [pathname]);

  return null;
}
