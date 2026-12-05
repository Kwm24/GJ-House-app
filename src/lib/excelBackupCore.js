/**
 * excelBackupCore.js
 * Builds the Excel backup workbook: an "About" sheet, then one sheet per
 * database table. Shared by the in-app download (Admin → Archive) and the
 * scheduled office-computer script (scripts/excel-backup.mjs), so both make
 * the same file. No Supabase or browser code here: callers pass in ExcelJS
 * and a fetchAll(table) function.
 */

// Every table in the database (see supabase/*.sql), in a sensible reading order.
export const BACKUP_TABLES = [
  { name: "jobs",               label: "Jobs" },
  { name: "invoices",           label: "Invoices" },
  { name: "payments",           label: "Payments" },
  { name: "expenditures",       label: "Expenditures" },
  { name: "saved_quotes",       label: "Saved quotes" },
  { name: "items",              label: "Items" },
  { name: "job_files",          label: "Job files" },
  { name: "delivery_locations", label: "Delivery locations" },
  { name: "notifications",      label: "Notifications" },
  { name: "profiles",           label: "Profiles" },
  { name: "settings",           label: "Settings" },
];

// Excel refuses cells longer than this. Longer values (big quote snapshots)
// are written whole to the "Long values" sheet, in pieces, so nothing is lost.
const CELL_LIMIT = 32000;

// Rows per request when reading a table (Supabase returns at most 1000).
export const PAGE_SIZE = 1000;

function toCell(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return value;
}

export function backupFileName(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `printpress-backup-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}_${p(date.getHours())}${p(date.getMinutes())}.xlsx`;
}

/**
 * @param ExcelJS   the exceljs module
 * @param fetchAll  async (tableName) => rows[]   (throw to mark a table as failed)
 * @param onProgress optional (label) => void
 * @returns { workbook, summary: [{ table, label, rows, error }] }
 */
export async function buildBackupWorkbook(ExcelJS, fetchAll, { onProgress, source = "" } = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "PrintPress GH";
  wb.created = new Date();

  const about = wb.addWorksheet("About");
  const summary = [];
  const longValues = [];   // [table, id, column, part, text]

  for (const { name, label } of BACKUP_TABLES) {
    onProgress?.(label);
    let rows = [];
    let error = "";
    try {
      rows = await fetchAll(name);
    } catch (e) {
      error = e?.message || String(e);
    }
    summary.push({ table: name, label, rows: rows.length, error });

    const ws = wb.addWorksheet(label.slice(0, 31));
    const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    if (!columns.length) {
      ws.addRow([error ? `Could not read this table: ${error}` : "No rows"]);
      continue;
    }
    ws.columns = columns.map((c) => ({ header: c, key: c, width: Math.min(60, Math.max(12, c.length + 4)) }));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];

    for (const r of rows) {
      const out = {};
      for (const c of columns) {
        const v = toCell(r[c]);
        if (typeof v === "string" && v.length > CELL_LIMIT) {
          const parts = Math.ceil(v.length / CELL_LIMIT);
          for (let i = 0; i < parts; i++) {
            longValues.push([name, String(r.id ?? ""), c, i + 1, v.slice(i * CELL_LIMIT, (i + 1) * CELL_LIMIT)]);
          }
          out[c] = `[${v.length.toLocaleString()} characters: see the "Long values" sheet, ${parts} parts]`;
        } else {
          out[c] = v;
        }
      }
      ws.addRow(out);
    }
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  }

  if (longValues.length) {
    const ws = wb.addWorksheet("Long values");
    ws.columns = [
      { header: "table", width: 16 }, { header: "id", width: 38 }, { header: "column", width: 18 },
      { header: "part", width: 6 }, { header: "text (join the parts in order)", width: 100 },
    ];
    ws.getRow(1).font = { bold: true };
    longValues.forEach((r) => ws.addRow(r));
  }

  // About sheet: when, from where, and how many rows each table had
  about.columns = [{ width: 24 }, { width: 14 }, { width: 70 }];
  about.addRow(["PrintPress GH database backup"]).font = { bold: true, size: 14 };
  about.addRow(["Made", new Date().toLocaleString("en-GB")]);
  if (source) about.addRow(["Made by", source]);
  about.addRow([]);
  about.addRow(["Sheet", "Rows", "Note"]).font = { bold: true };
  for (const s of summary) about.addRow([s.label, s.rows, s.error ? `NOT BACKED UP: ${s.error}` : ""]);
  about.addRow([]);
  about.addRow(["Objects (quotes, line items…) are stored as JSON text. Files themselves (artwork, finals) are not in this backup."]);

  return { workbook: wb, summary };
}
