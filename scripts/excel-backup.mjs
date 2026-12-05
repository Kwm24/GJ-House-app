#!/usr/bin/env node
/**
 * excel-backup.mjs — save the whole PrintPress GH database to an Excel file.
 *
 *   npm run backup:excel
 *
 * Meant for an office computer, run by hand or on a schedule (see README →
 * "Excel backups"). It reads every table with the Supabase SECRET
 * (service-role) key, so it sees all rows, and writes a dated workbook such as
 * backups/printpress-backup-2026-12-05_0900.xlsx, keeping the newest 30.
 *
 * Settings come from .env.backup next to package.json (git-ignored), or from
 * environment variables of the same name:
 *   SUPABASE_URL=https://<project>.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY=<secret key: Supabase → Project Settings → API>
 *   BACKUP_DIR=backups        (optional: folder for the files)
 *   BACKUP_KEEP=30            (optional: how many backups to keep; 0 = all)
 *
 * The secret key bypasses all access rules. Keep .env.backup on this one
 * computer only; never put it in the app's .env.local or on Netlify.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { createClient } from "@supabase/supabase-js";
import { buildBackupWorkbook, backupFileName, PAGE_SIZE } from "../src/lib/excelBackupCore.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ── Settings ─────────────────────────────────────────────────────────────────
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  const out = {};
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trimStart().startsWith("#")) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}
const fileEnv = loadEnvFile(path.join(ROOT, ".env.backup"));
const env = (k, d = "") => process.env[k] || fileEnv[k] || d;

const url  = env("SUPABASE_URL");
const key  = env("SUPABASE_SERVICE_ROLE_KEY");
const dir  = path.resolve(ROOT, env("BACKUP_DIR", "backups"));
const keep = Number(env("BACKUP_KEEP", "30"));

if (!url || !key) {
  console.error(
    "Excel backup: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed.\n" +
    "Copy .env.backup.example to .env.backup and fill them in (see README → Excel backups)."
  );
  process.exit(1);
}

// ── Read every table ─────────────────────────────────────────────────────────
const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

async function fetchAll(table) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from(table)
      .select("*")
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1)
      .abortSignal(AbortSignal.timeout(30000));
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

// ── Write the workbook ───────────────────────────────────────────────────────
const started = Date.now();
const { workbook, summary } = await buildBackupWorkbook(ExcelJS, fetchAll, {
  onProgress: (label) => process.stdout.write(`  ${label}…\n`),
  source: `scripts/excel-backup.mjs on ${process.env.COMPUTERNAME || process.env.HOSTNAME || "this computer"}`,
});

const failed = summary.filter((s) => s.error);
if (failed.length === summary.length) {
  // Nothing could be read (offline, wrong key…): keep the previous backups as they are
  console.error(`Excel backup FAILED: could not read any table (${failed[0].error}). No file written.`);
  process.exit(1);
}

fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, backupFileName());
await workbook.xlsx.writeFile(file);

// Keep only the newest BACKUP_KEEP files
if (keep > 0) {
  const old = fs.readdirSync(dir)
    .filter((f) => /^printpress-backup-.*\.xlsx$/.test(f))
    .sort()
    .reverse()
    .slice(keep);
  for (const f of old) fs.unlinkSync(path.join(dir, f));
}

const total = summary.reduce((s, t) => s + t.rows, 0);
console.log(`Excel backup saved: ${file}`);
console.log(`  ${total.toLocaleString()} rows from ${summary.length - failed.length} tables in ${((Date.now() - started) / 1000).toFixed(1)}s`);
for (const f of failed) console.warn(`  WARNING: ${f.label} not backed up: ${f.error}`);
process.exit(failed.length ? 2 : 0);
