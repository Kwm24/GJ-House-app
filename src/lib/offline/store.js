/**
 * offline/store.js
 * This device's copy of the database, kept in IndexedDB:
 *   tables  – one record per table: { rows, pulledAt }
 *   outbox  – writes made offline, waiting to be sent to Supabase, in order
 *   meta    – owner (whose copy this is), last full download, …
 * Held in memory while the app runs (the data is small) and saved back to
 * IndexedDB after every change.
 */
import { applyChange } from "./engine.js";

const DB_NAME = "printpress-offline";
const DB_VERSION = 1;

let dbPromise = null;
function db() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains("tables")) d.createObjectStore("tables");
      if (!d.objectStoreNames.contains("outbox")) d.createObjectStore("outbox", { keyPath: "seq", autoIncrement: true });
      if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => resolve(out?.result ?? out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}
const getAll = (store) => tx(store, "readonly", (s) => s.getAll());
const getAllKeys = (store) => tx(store, "readonly", (s) => s.getAllKeys());

// ── In-memory state ──────────────────────────────────────────────────────────
let tables = {};          // { table: rows[] }
let pulledAt = {};        // { table: ISO time of last download }
let outbox = [];          // [{ seq, change, at, error? }]
let meta = {};
let loaded = null;

const listeners = new Set();   // (event) => void   event: { type, table? }
export function onStoreChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = (e) => listeners.forEach((fn) => { try { fn(e); } catch { /* listener error */ } });

export function load() {
  if (loaded) return loaded;
  loaded = (async () => {
    try {
      const names = await getAllKeys("tables");
      const recs  = await getAll("tables");
      names.forEach((n, i) => { tables[n] = recs[i]?.rows || []; pulledAt[n] = recs[i]?.pulledAt || null; });
      outbox = await getAll("outbox");
      const metaKeys = await getAllKeys("meta");
      const metaVals = await getAll("meta");
      metaKeys.forEach((k, i) => { meta[k] = metaVals[i]; });
    } catch { /* IndexedDB unavailable (private mode): stays empty */ }
  })();
  return loaded;
}

export const getTables  = () => tables;
export const getPulledAt = () => ({ ...pulledAt });
export const getOutbox  = () => outbox.slice();
export const getMeta    = (k) => meta[k];
export const hasCopy    = () => Object.keys(tables).length > 0;

export async function setMeta(k, v) {
  meta[k] = v;
  await tx("meta", "readwrite", (s) => s.put(v, k));
}

// Save the given tables (whole arrays) to IndexedDB
async function persist(names) {
  await tx("tables", "readwrite", (s) => {
    for (const n of names) s.put({ rows: tables[n], pulledAt: pulledAt[n] || null }, n);
  });
}

// ── Offline writes ───────────────────────────────────────────────────────────
// Apply a write locally and queue it for Supabase.
export async function commitLocal(nextTables, change) {
  const touched = Object.keys(nextTables).filter((n) => nextTables[n] !== tables[n]);
  tables = nextTables;
  const entry = { change, at: new Date().toISOString() };
  const seq = await tx("outbox", "readwrite", (s) => s.add(entry));
  outbox.push({ ...entry, seq });
  await persist(touched);
  touched.forEach((table) => emit({ type: "change", table }));
  emit({ type: "outbox" });
}

export async function removeFromOutbox(seq) {
  outbox = outbox.filter((o) => o.seq !== seq);
  await tx("outbox", "readwrite", (s) => s.delete(seq));
  emit({ type: "outbox" });
}

export async function markOutboxError(seq, error) {
  const o = outbox.find((x) => x.seq === seq);
  if (!o) return;
  o.error = error;
  o.failedAt = new Date().toISOString();
  await tx("outbox", "readwrite", (s) => s.put(o));
  emit({ type: "outbox" });
}

export async function clearOutboxErrors() {
  for (const o of outbox) if (o.error) { delete o.error; delete o.failedAt; }
  await tx("outbox", "readwrite", (s) => outbox.forEach((o) => s.put(o)));
  emit({ type: "outbox" });
}

// ── Fresh data from Supabase ─────────────────────────────────────────────────
// Replace a table with what Supabase has, then re-apply any writes still
// waiting in the outbox so they don't disappear from the screen.
export async function replaceTable(name, rows) {
  let next = { ...tables, [name]: rows };
  for (const o of outbox) {
    if (o.change.table === name || (o.change.table === "jobs" && o.change.op === "delete")) {
      next = applyChange(next, o.change).tables;
    }
  }
  const touched = Object.keys(next).filter((n) => next[n] !== tables[n]);
  tables = next;
  pulledAt[name] = new Date().toISOString();
  await persist([...new Set([name, ...touched])]);
  emit({ type: "change", table: name });
}

// Update/add rows from a partial download (staff can't see every row):
// nothing is removed, and queued writes are re-applied on top.
export async function mergeTable(name, rows) {
  const byId = new Map((tables[name] || []).map((r) => [String(r.id), r]));
  for (const r of rows) byId.set(String(r.id), r);
  let next = { ...tables, [name]: [...byId.values()] };
  for (const o of outbox) {
    if (o.change.table === name) next = applyChange(next, o.change).tables;
  }
  const touched = Object.keys(next).filter((n) => next[n] !== tables[n]);
  tables = next;
  await persist([...new Set([name, ...touched])]);
  emit({ type: "change", table: name });
}

// Remove this device's copy completely (turning offline mode off)
export async function wipe() {
  tables = {}; pulledAt = {}; outbox = []; meta = {};
  await Promise.all(["tables", "outbox", "meta"].map((n) => tx(n, "readwrite", (s) => s.clear())));
  emit({ type: "outbox" });
  emit({ type: "change", table: null });
}
