// The service worker (public/sw.js) stores the app itself so it opens with
// no internet. Only used on devices where offline mode is on, and only in
// the built app (the dev server changes files constantly).
export function registerWorker() {
  if (!import.meta.env.PROD || typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("Offline: service worker not registered", e));
}

export async function unregisterWorker() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const regs = await navigator.serviceWorker.getRegistrations();
  await Promise.all(regs.map((r) => r.unregister()));
  if (typeof caches !== "undefined") {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith("pp-")).map((k) => caches.delete(k)));
  }
}
