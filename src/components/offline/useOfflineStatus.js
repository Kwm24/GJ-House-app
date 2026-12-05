import { useEffect, useState } from "react";
import { onSyncChange, status } from "../../lib/offline/sync.js";

/** Live offline-mode status: { enabled, active, online, syncing, lastSync, pending, failed, error } */
export function useOfflineStatus() {
  const [s, setS] = useState(status);
  useEffect(() => onSyncChange(() => setS(status())), []);
  return s;
}
