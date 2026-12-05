/**
 * excelBackup.js
 * Admin → Archive → "Download Excel backup": every table the signed-in admin
 * can read, as one .xlsx workbook downloaded by the browser.
 * ExcelJS is loaded only when a backup is made, so it doesn't slow the app.
 */
import { supabase } from "./supabase.js";
import { buildBackupWorkbook, backupFileName, PAGE_SIZE } from "./excelBackupCore.js";

// All rows of a table, a page at a time (Supabase caps one request at 1000).
async function fetchAll(table) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from(table)
      .select("*")
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

export async function downloadExcelBackup({ onProgress } = {}) {
  const { default: ExcelJS } = await import("exceljs");
  const { data: { user } } = await supabase.auth.getUser();
  const { workbook, summary } = await buildBackupWorkbook(ExcelJS, fetchAll, {
    onProgress,
    source: `Admin → Archive (${user?.email || "admin"})`,
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = backupFileName();
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return summary;
}
