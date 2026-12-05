import { useState, useCallback } from "react";
import { supabase } from "../../lib/supabase.js";
import { realSupabase } from "../../lib/supabaseClient.js";
import { useAuth } from "../AuthProvider.jsx";
import { exportToCsv } from "../../lib/csvExport.js";
import { downloadExcelBackup } from "../../lib/excelBackup.js";
import { BACKUP_TABLES } from "../../lib/excelBackupCore.js";
import { OfflinePanel } from "../offline/OfflinePanel.jsx";
import { sync as syncOffline } from "../../lib/offline/sync.js";

const CONFIRM_PHRASE = "DELETE ALL DATA";

async function fetchTable(name, select = "*") {
  const { data, error } = await supabase
    .from(name)
    .select(select)
    .order("id", { ascending: true });
  if (error) throw new Error(`Could not fetch ${name}: ${error.message}`);
  return data ?? [];
}

// Downloads a separate .csv file for each table that has data.
async function exportAllTables() {
  const date = new Date().toISOString().slice(0, 10);
  // Every table (invoices and saved quotes included: Clear database deletes them)
  const tables = BACKUP_TABLES.map((t) => ({ name: t.name, label: t.name.replaceAll("_", "-") }));

  let downloaded = 0;
  for (const { name, label } of tables) {
    const rows = await fetchTable(name);
    if (rows.length > 0) {
      const flat = rows.map((row) => {
        const out = {};
        for (const [k, v] of Object.entries(row)) {
          out[k] = typeof v === "object" && v !== null ? JSON.stringify(v) : v;
        }
        return out;
      });
      exportToCsv(`printpress-${label}-${date}.csv`, flat);
      downloaded++;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  if (downloaded === 0) throw new Error("No data found to export.");
  return downloaded;
}

export function ArchiveTab() {
  const [backingUp, setBackingUp] = useState(false);
  const [backupStep, setBackupStep] = useState("");
  const [backupResult, setBackupResult] = useState(null);   // summary rows
  const [backupError, setBackupError] = useState("");

  const handleExcelBackup = useCallback(async () => {
    setBackingUp(true);
    setBackupError("");
    setBackupResult(null);
    try {
      setBackupResult(await downloadExcelBackup({ onProgress: (label) => setBackupStep(label) }));
    } catch (err) {
      setBackupError(err.message ?? "Backup failed.");
    } finally {
      setBackingUp(false);
      setBackupStep("");
    }
  }, []);
  const [exporting, setExporting] = useState(false);
  const [exportDone, setExportDone] = useState(false);
  const [exportError, setExportError] = useState("");
  const [exportedCount, setExportedCount] = useState(0);

  const { user } = useAuth();
  const [confirmText, setConfirmText] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState("");
  const [clearDone, setClearDone] = useState(false);

  const handleExport = useCallback(async () => {
    setExporting(true);
    setExportError("");
    setExportDone(false);
    try {
      const count = await exportAllTables();
      setExportedCount(count);
      setExportDone(true);
    } catch (err) {
      setExportError(err.message ?? "Export failed.");
    } finally {
      setExporting(false);
    }
  }, []);

  const handleClear = useCallback(async () => {
    if (confirmText !== CONFIRM_PHRASE || !adminPassword) return;
    setClearing(true);
    setClearError("");
    setClearDone(false);
    try {
      // Check the signed-in admin's password with Supabase first (never against
      // the offline copy: clearing always needs internet)
      if (!user?.email) throw new Error("Sign in again before clearing the database.");
      const { error: pwErr } = await realSupabase.auth.signInWithPassword({ email: user.email, password: adminPassword });
      if (pwErr) {
        throw new Error(/invalid login|credentials/i.test(pwErr.message || "")
          ? "Incorrect password. Nothing was deleted."
          : `Could not check your password (${pwErr.message}). Nothing was deleted.`);
      }

      const { data, error } = await supabase.functions.invoke("clear-database", {
        body: { confirm: CONFIRM_PHRASE, password: adminPassword },
      });
      if (error) {
        // A non-2xx reply hides the function's message: read it from the response
        let detail = "";
        try {
          const body = await error.context?.json?.();
          detail = [body?.error, ...(body?.details ?? [])].filter(Boolean).join(" · ");
        } catch { /* not JSON */ }
        if (!detail && /Failed to send|not found|404/i.test(error.message || "")) {
          detail = "The clear-database function is not deployed. Run: npx supabase functions deploy clear-database";
        }
        throw new Error(detail || error.message);
      }
      if (data?.error) throw new Error([data.error, ...(data.details ?? [])].join(" · "));
      setClearDone(data?.deleted || true);
      syncOffline();   // the offline copy on this device must lose the cleared rows too
      setConfirmText("");
    } catch (err) {
      setClearError(err.message ?? "Clear failed.");
    } finally {
      setAdminPassword("");
      setClearing(false);
    }
  }, [confirmText, adminPassword, user]);

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-8 space-y-6">
      <OfflinePanel />

      <div className="rounded-xl bg-brand-cream p-5 sm:p-8">
        <h2 className="text-lg sm:text-xl font-semibold text-brand-dark">Excel backup</h2>
        <p className="mt-1 text-sm text-gray-600">
          Downloads the whole database as one Excel workbook: a sheet for every table
          ({BACKUP_TABLES.map((t) => t.label).join(", ")}), plus an About sheet with the date and row counts.
        </p>
        <p className="mt-2 text-xs text-gray-500">
          For automatic daily backups on an office computer, see "Excel backups" in the README
          (npm run backup:excel). Uploaded files (artwork, finals) are not included.
        </p>

        {backupError && (
          <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {backupError}
          </div>
        )}
        {backupResult && (
          <div role="status" className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
            <p className="font-semibold">Backup downloaded.</p>
            <ul className="mt-1 grid grid-cols-2 sm:grid-cols-3 gap-x-4 text-xs">
              {backupResult.map((t) => (
                <li key={t.table} className={t.error ? "text-red-700" : ""}>
                  {t.label}: {t.error ? "not backed up" : `${t.rows.toLocaleString()} rows`}
                </li>
              ))}
            </ul>
            {backupResult.some((t) => t.error) && (
              <p className="mt-2 text-xs text-red-700">Some tables could not be read with your account. The About sheet in the file lists why.</p>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={handleExcelBackup}
          disabled={backingUp}
          className="mt-5 rounded-lg bg-brand-dark text-brand-cream text-sm font-semibold px-5 py-2.5 hover:bg-brand-dark/90 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
        >
          {backingUp ? `Backing up${backupStep ? `: ${backupStep}` : ""}…` : "⬇ Download Excel backup (.xlsx)"}
        </button>
      </div>

      <div className="rounded-xl bg-brand-cream p-5 sm:p-8">
        <h2 className="text-lg sm:text-xl font-semibold text-brand-dark">Export database</h2>
        <p className="mt-1 text-sm text-gray-600">
          Downloads each table as a separate CSV file — ready to open in Excel or Google Sheets.
        </p>
        <p className="mt-2 text-xs text-gray-500">
          Exports: {BACKUP_TABLES.map((t) => t.label).join(", ")}.
          JSON columns (quote data, line items) are stringified inline.
        </p>

        {exportError && (
          <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {exportError}
          </div>
        )}
        {exportDone && (
          <div role="status" className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
            {exportedCount} CSV file{exportedCount !== 1 ? "s" : ""} downloaded. Keep them somewhere safe before clearing.
          </div>
        )}

        <button
          type="button"
          onClick={handleExport}
          disabled={exporting}
          className="mt-5 rounded-lg bg-brand-dark text-brand-cream text-sm font-semibold px-5 py-2.5 hover:bg-brand-dark/90 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
        >
          {exporting ? "Exporting…" : "⬇ Export as CSV files"}
        </button>
      </div>

      <div className="rounded-xl border-2 border-red-200 bg-red-50 p-5 sm:p-8">
        <h2 className="text-lg sm:text-xl font-semibold text-red-900">Clear database</h2>
        <p className="mt-1 text-sm text-red-700">
          Permanently deletes all jobs, invoices, expenditures, payments, notifications,
          job file records, and saved quotes — for a clean start to a new financial year.
          Staff accounts and app settings are <strong>not</strong> deleted.
        </p>
        <p className="mt-2 text-sm font-semibold text-red-800">
          This cannot be undone. Download an Excel backup first.
        </p>

        {clearError && (
          <div role="alert" className="mt-4 rounded-lg border border-red-300 bg-red-100 px-4 py-3 text-sm text-red-900">
            {clearError}
          </div>
        )}
        {clearDone && (
          <div role="status" className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
            Database cleared. Ready for the new year.
            {typeof clearDone === "object" && (
              <span className="block mt-1 text-xs">
                Deleted: {Object.entries(clearDone).map(([t, n]) => `${t.replaceAll("_", " ")} ${n}`).join(" · ")}
              </span>
            )}
          </div>
        )}

        <div className="mt-5">
          <label className="block text-sm font-medium text-red-800 mb-2">
            Type <strong>{CONFIRM_PHRASE}</strong> to unlock the clear button
          </label>
          <input
            type="text"
            value={confirmText}
            onChange={(e) => { setConfirmText(e.target.value); setClearError(""); setClearDone(false); }}
            placeholder={CONFIRM_PHRASE}
            className="w-full rounded-lg border border-red-300 bg-white px-3 py-2.5 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-400 focus:border-red-500 font-mono"
          />
        </div>

        <div className="mt-4">
          <label htmlFor="clear-db-password" className="block text-sm font-medium text-red-800 mb-2">
            Your admin password
          </label>
          <input
            id="clear-db-password"
            type="password"
            autoComplete="current-password"
            value={adminPassword}
            onChange={(e) => { setAdminPassword(e.target.value); setClearError(""); }}
            className="w-full rounded-lg border border-red-300 bg-white px-3 py-2.5 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-400 focus:border-red-500"
          />
        </div>

        <button
          type="button"
          onClick={handleClear}
          disabled={confirmText !== CONFIRM_PHRASE || !adminPassword || clearing}
          className="mt-4 rounded-lg bg-red-600 text-white text-sm font-semibold px-5 py-2.5 hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          {clearing ? "Checking password and clearing…" : "Clear all business data"}
        </button>
      </div>
    </div>
  );
}
