import { useOfflineStatus } from "./useOfflineStatus.js";

// Header badge, shown only where offline mode is on for the signed-in admin.
export function OfflineStatus({ onSignInAgain }) {
  const s = useOfflineStatus();
  if (!s.active) return null;

  // Signed in with no internet, and the internet is back: a real sign-in is needed to sync
  if (s.online && s.offlineSession) {
    return (
      <button type="button" onClick={onSignInAgain}
        title="You signed in without internet. Sign in again so your offline changes can be sent."
        className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 whitespace-nowrap hover:bg-amber-100">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
        Sign in again to sync
      </button>
    );
  }

  let label, cls, title;
  if (!s.online) {
    label = s.pending ? `Offline · ${s.pending} to send` : "Offline";
    cls = "border-amber-300 bg-amber-50 text-amber-800";
    title = "No internet. Working from this device's copy; changes are sent when the connection is back.";
  } else if (s.failed) {
    label = `${s.failed} not sent`;
    cls = "border-red-300 bg-red-50 text-red-700";
    title = "Some offline changes were refused by the server. See Admin → Archive → Offline mode.";
  } else if (s.syncing || s.pending) {
    label = "Syncing…";
    cls = "border-sky-300 bg-sky-50 text-sky-800";
    title = "Sending changes and refreshing this device's copy.";
  } else {
    label = "Online";
    cls = "border-green-300 bg-green-50 text-green-800";
    title = s.lastSync ? `Offline copy up to date (${new Date(s.lastSync).toLocaleString()})` : "Offline mode is on";
  }

  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap ${cls}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${s.online ? (s.failed ? "bg-red-500" : "bg-green-500") : "bg-amber-500"}`} />
      {label}
    </span>
  );
}
