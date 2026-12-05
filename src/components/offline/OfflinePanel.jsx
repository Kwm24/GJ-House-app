import { useState } from "react";
import { useAuth } from "../AuthProvider.jsx";
import { useOfflineStatus } from "./useOfflineStatus.js";
import { enable, disable, sync, retryFailed, discardChange, setUpOfflineSignIn, listOfflineUsers, removeOfflineUser, store } from "../../lib/offline/sync.js";
import { BACKUP_TABLES } from "../../lib/excelBackupCore.js";

const TABLE_LABEL = Object.fromEntries(BACKUP_TABLES.map((t) => [t.name, t.label]));
const OP_LABEL = { insert: "New", upsert: "Saved", update: "Changed", delete: "Deleted" };

function describe(change) {
  const n = change.rows?.length ?? change.ids?.length ?? 0;
  const first = change.rows?.[0];
  const name = first?.ref || first?.quote_ref || first?.job_title || first?.client_name || first?.description || "";
  return `${OP_LABEL[change.op] || change.op} · ${TABLE_LABEL[change.table] || change.table}` +
    (name ? ` · ${name}` : n > 1 ? ` · ${n} rows` : "");
}

const when = (iso) => (iso ? new Date(iso).toLocaleString() : "never");

// Admin → Archive → Offline mode
export function OfflinePanel() {
  const { user, profile } = useAuth();
  const s = useOfflineStatus();
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState(null);   // { ok, text }
  const [password, setPassword] = useState("");

  const outbox = store.getOutbox();
  const isOwner = s.active;
  const otherOwner = s.enabled && !s.active;

  async function run(label, fn, okText) {
    setBusy(label); setMsg(null);
    try {
      await fn();
      setMsg(okText ? { ok: true, text: okText } : null);
    } catch (e) {
      setMsg({ ok: false, text: e.message || String(e) });
    } finally {
      setBusy("");
    }
  }

  const btn = "rounded-lg text-sm font-semibold px-4 py-2 disabled:opacity-60 disabled:cursor-not-allowed transition-colors";

  return (
    <div className="rounded-xl bg-brand-cream p-5 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg sm:text-xl font-semibold text-brand-dark">Offline mode (this device)</h2>
        {isOwner && (
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${s.online ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"}`}>
            {s.online ? "Online" : "Offline"}
          </span>
        )}
      </div>
      <p className="mt-1 text-sm text-gray-600">
        Keeps a copy of the database in this browser so you can keep working when the internet is down:
        quoting, invoices and quotations, recording payments, jobs and expenditures. Changes made offline
        are saved here and sent to the server automatically when the connection is back.
      </p>
      <p className="mt-2 text-xs text-gray-500">
        Turn it on only on a computer you trust (it stores all business data in this browser), and open the app
        here while online at least once a day so the copy stays fresh. Uploading files, emails, Google Drive and
        creating users still need internet. With no internet, Admin, CS and Production staff who have signed in
        on this computer while online can sign in here with their usual email and password.
      </p>

      {msg && (
        <div role={msg.ok ? "status" : "alert"}
          className={`mt-4 rounded-lg border px-4 py-3 text-sm ${msg.ok ? "border-green-200 bg-green-50 text-green-800" : "border-red-200 bg-red-50 text-red-800"}`}>
          {msg.text}
        </div>
      )}

      {otherOwner && (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Offline mode on this device belongs to another admin account. Sign in as that admin to use or turn it off.
        </p>
      )}

      {!s.enabled && (
        <form className="mt-5 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run("enable", async () => { await enable(user, profile, password); setPassword(""); },
              "Offline mode is on. This computer has a copy of the database, and you can sign in here with no internet.");
          }}>
          <label className="text-sm">
            <span className="block text-xs text-gray-500 mb-1">Your password (for signing in with no internet)</span>
            <input type="password" required autoComplete="current-password" value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-64 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-brand-dark" />
          </label>
          <button type="submit" disabled={!!busy || profile?.role !== "admin" || !password}
            className={`bg-brand-dark text-brand-cream hover:bg-brand-dark/90 ${btn}`}>
            {busy === "enable" ? "Downloading the database…" : "Turn on offline mode on this device"}
          </button>
        </form>
      )}

      {isOwner && !s.offlinePassword && (
        <form className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run("pass", async () => { await setUpOfflineSignIn(user.email, password); setPassword(""); },
              "Offline sign-in is set up: you can sign in on this computer with no internet.");
          }}>
          <label className="text-sm">
            <span className="block text-xs text-amber-800 mb-1">Offline sign-in isn't set up. Enter your password to allow it:</span>
            <input type="password" required autoComplete="current-password" value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-64 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-brand-dark" />
          </label>
          <button type="submit" disabled={!!busy || !password || !s.online}
            className={`bg-brand-dark text-brand-cream hover:bg-brand-dark/90 ${btn}`}>
            {busy === "pass" ? "Checking…" : "Set up offline sign-in"}
          </button>
        </form>
      )}

      {isOwner && s.offlineSession && (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          You signed in without internet. {s.online
            ? "The internet is back: sign out and sign in again so your changes can be sent."
            : "Your changes are saved on this computer and will be sent after you sign in again online."}
        </p>
      )}

      {isOwner && (
        <>
          <dl className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
            <div><dt className="text-xs text-gray-500">Last full sync</dt><dd className="font-medium">{when(s.lastSync)}</dd></div>
            <div><dt className="text-xs text-gray-500">Waiting to send</dt><dd className="font-medium">{s.pending}</dd></div>
            <div><dt className="text-xs text-gray-500">Refused by server</dt><dd className={`font-medium ${s.failed ? "text-red-700" : ""}`}>{s.failed}</dd></div>
            <div><dt className="text-xs text-gray-500">Status</dt><dd className="font-medium">{s.syncing ? "Syncing…" : s.error ? "Last sync failed" : "Ready"}</dd></div>
          </dl>
          {s.error && <p className="mt-2 text-xs text-red-700">Last sync: {s.error}</p>}

          <div className="mt-5">
            <h3 className="text-sm font-semibold text-brand-dark">Who can sign in here with no internet</h3>
            <p className="text-xs text-gray-500">
              Admin, CS and Production staff are added when they sign in on this computer while online.
              Their password is checked here when offline (only a scrambled copy is kept, never the password).
            </p>
            {listOfflineUsers().length === 0 ? (
              <p className="mt-2 text-sm text-gray-500">Nobody yet.</p>
            ) : (
              <ul className="mt-2 divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white text-sm">
                {listOfflineUsers().map((u) => (
                  <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-brand-dark">{u.name} <span className="text-xs font-normal uppercase text-gray-500">· {u.role}</span></p>
                      <p className="text-xs text-gray-500">
                        {u.email} · {u.hasPassword ? `last signed in online ${when(u.savedAt)}` : "signs in online once more to enable"}
                      </p>
                    </div>
                    {u.id !== user?.id && (
                      <button type="button" disabled={!!busy}
                        onClick={() => {
                          if (window.confirm(`Stop ${u.name} signing in offline on this computer?`)) {
                            run("remove", async () => removeOfflineUser(u.id), `${u.name} removed.`);
                          }
                        }}
                        className="text-xs font-semibold text-red-700 hover:underline disabled:opacity-60">
                        Remove
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {outbox.length > 0 && (
            <ul className="mt-4 divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white text-sm">
              {outbox.map((o) => (
                <li key={o.seq} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-brand-dark">{describe(o.change)}</p>
                    <p className="text-xs text-gray-500">
                      {new Date(o.at).toLocaleString()}
                      {o.error && <span className="text-red-700"> · Refused: {o.error}</span>}
                    </p>
                  </div>
                  {o.error && (
                    <button type="button" disabled={!!busy}
                      onClick={() => {
                        if (window.confirm("Discard this change? It will be removed from this device and never sent.")) {
                          run("discard", () => discardChange(o.seq), "Change discarded.");
                        }
                      }}
                      className="text-xs font-semibold text-red-700 hover:underline disabled:opacity-60">
                      Discard
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" disabled={!!busy || !s.online || s.offlineSession}
              onClick={() => run("sync", async () => { await sync(); }, "Synced.")}
              className={`bg-brand-dark text-brand-cream hover:bg-brand-dark/90 ${btn}`}>
              {busy === "sync" || s.syncing ? "Syncing…" : "Sync now"}
            </button>
            {s.failed > 0 && (
              <button type="button" disabled={!!busy || !s.online}
                onClick={() => run("retry", retryFailed, "Tried sending again.")}
                className={`border border-brand-dark text-brand-dark hover:bg-brand-dark/5 ${btn}`}>
                Retry refused changes
              </button>
            )}
            <button type="button" disabled={!!busy}
              onClick={() => {
                const waiting = store.getOutbox().length;
                const warn = waiting
                  ? `${waiting} change(s) have not reached the server yet${s.online ? " (they will be sent first)" : " and will be LOST"}. `
                  : "";
                if (window.confirm(`${warn}Turn off offline mode and delete this device's copy of the database?`)) {
                  run("disable", disable, "Offline mode is off. The copy on this device was deleted.");
                }
              }}
              className={`border border-red-300 text-red-700 hover:bg-red-50 ${btn}`}>
              Turn off
            </button>
          </div>
        </>
      )}
    </div>
  );
}
