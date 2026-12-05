import { supabase } from "./supabase.js";
import { onStoreChange } from "./offline/store.js";
import { isActive, isOnline, isOfflineSession } from "./offline/sync.js";

// Subscribes to changes on `table` and calls `onChange` for each event.
// Returns an unsubscribe function. Realtime still enforces the table's RLS
// per subscriber, so this never delivers rows the caller couldn't already
// SELECT directly.
// In offline mode, changes made on this device's copy are reported too.
export function subscribeToTable(table, onChange, { event = "*", filter } = {}) {
  const config = { event, schema: "public", table };
  if (filter) config.filter = filter;

  const channel = supabase
    .channel(`${table}-${filter ?? "all"}-${Math.random().toString(36).slice(2)}`)
    .on("postgres_changes", config, onChange)
    .subscribe();

  // Local copy changed (offline write, or fresh download while offline mode is on).
  // Online, Supabase realtime already reports writes, so only offline ones are passed on.
  const offLocal = onStoreChange((e) => {
    if (e.type !== "change" || !isActive() || (isOnline() && !isOfflineSession())) return;
    if (e.table !== table && e.table !== null) return;
    onChange({ eventType: "*", schema: "public", table, new: {}, old: {}, offline: true });
  });

  return () => { offLocal(); supabase.removeChannel(channel); };
}
