/**
 * offline/engine.js
 * Runs the app's Supabase queries against the local copy of the database
 * when offline. A query arrives as the list of builder calls the app made,
 * e.g. [["select","*, payments(amount)"], ["eq","status","approved"],
 * ["order","created_at",{ascending:false}]], and is answered the way
 * PostgREST would: { data, error, count, status }.
 *
 * Writes don't touch the data here: they return a normalised `change`
 * ({ op, table, rows | ids + patch }) that the store applies locally and
 * queues for Supabase. applyChange() is that shared, pure step.
 *
 * Only the query features this app uses are supported; anything else
 * returns an error rather than a wrong answer.
 */

// Tables whose rows get a client-made uuid id (all but settings, id = 1).
export const UUID_TABLES = new Set([
  "jobs", "invoices", "payments", "expenditures", "saved_quotes", "items",
  "job_files", "delivery_locations", "notifications", "profiles",
]);
const NO_CREATED_AT = new Set(["settings"]);
const HAS_UPDATED_AT = new Set(["settings", "saved_quotes", "delivery_locations"]);

// Column defaults from the migrations that the app's own filters depend on.
const today = () => new Date().toISOString().slice(0, 10);
const DEFAULTS = {
  jobs:          () => ({ status: "approved", deposit_amount: 0, needs_design: false, design_approved: false }),
  invoices:      () => ({ type: "quote", status: "draft", date: today(), line_items: [], subtotal: 0, discount_pct: 0, discount_amt: 0, vat_amt: 0, total: 0 }),
  payments:      () => ({ date: today() }),
  items:         () => ({ unit: "ea", unit_price: 0, item_type: "standard", is_public: false }),
  notifications: () => ({ read: false }),
  saved_quotes:  () => ({ snapshot: {} }),
  delivery_locations: () => ({ label: "Home", is_default: false }),
};

// Embedded resources used in selects: table → embed name → relation.
const RELATIONS = {
  payments:      { jobs: { table: "jobs", local: "job_id", one: true } },
  expenditures:  { jobs: { table: "jobs", local: "job_id", one: true } },
  job_files:     { jobs: { table: "jobs", local: "job_id", one: true } },
  notifications: { jobs: { table: "jobs", local: "job_id", one: true } },
  jobs:          { payments: { table: "payments", remote: "job_id", one: false } },
};

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const fail = (message, code = "OFFLINE", status = 400) => ({ data: null, error: { message, code, details: "", hint: "" }, count: null, status });

export function newId() {
  return globalThis.crypto?.randomUUID?.() ??
    "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
}

// ── Values ────────────────────────────────────────────────────────────────────
// Column value, including JSON paths: "quote->>ref", "quote->job->>size".
function valueOf(row, col) {
  if (!col.includes("->")) return row[col];
  const parts = col.split(/->>?/);
  let v = row[parts[0]];
  for (const p of parts.slice(1)) v = v == null ? undefined : v[p];
  return col.includes("->>") && v != null && typeof v === "object" ? JSON.stringify(v) : v;
}

function same(a, b) {
  if (a == null || b == null) return a == null && b == null;
  if (typeof a === "number" || typeof b === "number") {
    const x = Number(a), y = Number(b);
    if (Number.isFinite(x) && Number.isFinite(y)) return x === y;
  }
  if (typeof a === "boolean" || typeof b === "boolean") return String(a) === String(b);
  return String(a) === String(b);
}

function compare(a, b) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  const x = Number(a), y = Number(b);
  if (typeof a === "number" || typeof b === "number") {
    if (Number.isFinite(x) && Number.isFinite(y)) return x - y;
  }
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}

const likeToRegex = (pattern, flags) =>
  new RegExp("^" + String(pattern).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".") + "$", flags);

// "(a,b,"c d")" → ["a","b","c d"]
function parseList(v) {
  if (Array.isArray(v)) return v;
  return String(v).replace(/^\(|\)$/g, "").split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter((s) => s !== "");
}

function parseLiteral(v) {
  if (v === "null") return null;
  if (v === "true") return true;
  if (v === "false") return false;
  return v;
}

// ── Filters ───────────────────────────────────────────────────────────────────
function test(op, rowVal, arg) {
  switch (op) {
    case "eq":    return same(rowVal, arg);
    case "neq":   return !same(rowVal, arg);
    case "gt":    return rowVal != null && compare(rowVal, arg) > 0;
    case "gte":   return rowVal != null && compare(rowVal, arg) >= 0;
    case "lt":    return rowVal != null && compare(rowVal, arg) < 0;
    case "lte":   return rowVal != null && compare(rowVal, arg) <= 0;
    case "in":    return parseList(arg).some((x) => same(rowVal, x));
    case "is":    return arg === null || arg === "null" ? rowVal == null : same(rowVal, parseLiteral(String(arg)));
    case "like":  return rowVal != null && likeToRegex(arg, "").test(String(rowVal));
    case "ilike": return rowVal != null && likeToRegex(arg, "i").test(String(rowVal));
    default: throw new Error(`Offline: filter "${op}" is not supported`);
  }
}

// Split "a.eq.1,b.in.(x,y),and(c.eq.2,d.eq.3)" at top-level commas
function splitTop(s) {
  const out = []; let depth = 0, cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out.map((x) => x.trim());
}

// One PostgREST condition string → predicate
function condition(expr) {
  const group = expr.match(/^(and|or)\((.*)\)$/);
  if (group) {
    const preds = splitTop(group[2]).map(condition);
    return group[1] === "and" ? (r) => preds.every((p) => p(r)) : (r) => preds.some((p) => p(r));
  }
  const m = expr.match(/^([^.]+(?:->>?[^.]+)*)\.(not\.)?([a-z]+)\.(.*)$/);
  if (!m) throw new Error(`Offline: cannot read filter "${expr}"`);
  const [, col, neg, op, raw] = m;
  const arg = op === "in" ? raw : parseLiteral(raw);
  return (r) => (neg ? !test(op, valueOf(r, col), arg) : test(op, valueOf(r, col), arg));
}

// ── Select (columns + embeds) ─────────────────────────────────────────────────
function parseSelect(sel = "*") {
  const cols = [], embeds = [];
  for (const part of splitTop(String(sel).replace(/\s+/g, " "))) {
    const em = part.match(/^([a-z_]+)(?:![a-z_]+)?\((.*)\)$/);
    if (em) embeds.push({ name: em[1], select: em[2] });
    else if (part) cols.push(part);
  }
  return { cols: cols.length ? cols : ["*"], embeds };
}

function project(row, sel, table, tables) {
  const { cols, embeds } = parseSelect(sel);
  const out = {};
  if (cols.includes("*")) Object.assign(out, row);
  for (const c of cols) if (c !== "*") {
    const [alias, name] = c.includes(":") ? c.split(":").map((x) => x.trim()) : [c, c];
    out[alias] = valueOf(row, name);
  }
  for (const e of embeds) {
    const rel = RELATIONS[table]?.[e.name];
    if (!rel) throw new Error(`Offline: embedded "${e.name}" is not supported`);
    const rows = tables[rel.table] || [];
    const pick = (r) => project(r, e.select || "*", rel.table, tables);
    if (rel.one) {
      const hit = row[rel.local] == null ? null : rows.find((r) => same(r.id, row[rel.local]));
      out[e.name] = hit ? pick(hit) : null;
    } else {
      out[e.name] = rows.filter((r) => same(r[rel.remote], row.id)).map(pick);
    }
  }
  return out;
}

// ── Running a query ───────────────────────────────────────────────────────────
const MUTATIONS = new Set(["insert", "update", "upsert", "delete"]);

/**
 * @param table  table name
 * @param calls  [[method, ...args], …] as the app called them
 * @param tables { [table]: rows[] } local copy (read only here)
 * @returns { data, error, count, status, change? }
 */
export function runQuery(table, calls, tables) {
  try {
    return run(table, calls, tables);
  } catch (e) {
    return fail(e.message || String(e));
  }
}

function run(table, calls, tables) {
  if (!tables[table]) return fail(`Offline: no local copy of "${table}"`);
  const head = calls[0]?.[0];
  const kind = MUTATIONS.has(head) ? head : "select";

  const preds = [];
  const orders = [];
  let select = null, countMode = null, headOnly = false;
  let limit = null, range = null, single = null;
  let payload = null, options = {};

  for (const [name, ...args] of calls) {
    switch (name) {
      case "select":
        if (kind === "select" || args.length) select = args[0] ?? "*";
        else select = "*";
        if (args[1]?.count) countMode = args[1].count;
        if (args[1]?.head) headOnly = true;
        break;
      case "insert": case "upsert": case "update":
        payload = args[0]; options = args[1] || {};
        break;
      case "delete":
        options = args[0] || {};
        break;
      case "eq": case "neq": case "gt": case "gte": case "lt": case "lte":
      case "like": case "ilike": case "in": case "is": {
        const [col, val] = args;
        preds.push((r) => test(name, valueOf(r, col), name === "in" ? val : val));
        break;
      }
      case "not": {
        const [col, op, val] = args;
        preds.push((r) => !test(op, valueOf(r, col), op === "in" ? val : val === "null" ? null : val));
        break;
      }
      case "or":
        preds.push(condition(`or(${args[0]})`));
        break;
      case "match":
        for (const [k, v] of Object.entries(args[0] || {})) preds.push((r) => same(valueOf(r, k), v));
        break;
      case "filter": {
        const [col, op, val] = args;
        preds.push(condition(`${col}.${op}.${val}`));
        break;
      }
      case "order":
        orders.push({ col: args[0], asc: args[1]?.ascending !== false, nullsFirst: args[1]?.nullsFirst });
        break;
      case "limit": limit = args[0]; break;
      case "range": range = [args[0], args[1]]; break;
      case "single": single = "single"; break;
      case "maybeSingle": single = "maybe"; break;
      case "abortSignal": case "returns": case "throwOnError": break;
      default: throw new Error(`Offline: "${name}" is not supported`);
    }
  }

  const rows = tables[table];
  const matches = (r) => preds.every((p) => p(r));

  // ── Writes: work out the change; the store applies it
  if (kind !== "select") {
    let change;
    if (kind === "insert" || kind === "upsert") {
      const list = (Array.isArray(payload) ? payload : [payload]).map((r) => prepareRow(table, r));
      change = { op: kind, table, rows: list, onConflict: options.onConflict || null };
    } else if (kind === "update") {
      const ids = rows.filter(matches).map((r) => r.id);
      change = { op: "update", table, ids, patch: clone(payload) };
    } else {
      const ids = rows.filter(matches).map((r) => r.id);
      change = { op: "delete", table, ids };
    }
    const after = applyChange(tables, change);
    // Rows as they are after the write, for .select() after a write
    let out = kind === "delete"
      ? rows.filter((r) => change.ids.includes(r.id))
      : after.affected;
    const count = countMode ? out.length : null;
    if (select === null) return { data: null, error: null, count, status: kind === "insert" ? 201 : 204, change, nextTables: after.tables };
    out = out.map((r) => project(r, select, table, after.tables));
    return shape(out, single, count, kind === "insert" ? 201 : 200, change, after.tables);
  }

  // ── Reads
  let out = rows.filter(matches);
  if (orders.length) {
    out = out.slice().sort((a, b) => {
      for (const o of orders) {
        const va = valueOf(a, o.col), vb = valueOf(b, o.col);
        if (va == null || vb == null) {
          if (va == null && vb == null) continue;
          const nullFirst = o.nullsFirst ?? !o.asc;     // PostgREST: nulls last asc, first desc
          return (va == null) === nullFirst ? -1 : 1;
        }
        const c = compare(va, vb);
        if (c) return o.asc ? c : -c;
      }
      return 0;
    });
  }
  const count = countMode ? out.length : null;
  if (range) out = out.slice(range[0], range[1] + 1);
  if (limit != null) out = out.slice(0, limit);
  if (headOnly) return { data: null, error: null, count, status: 200 };
  out = out.map((r) => project(r, select ?? "*", table, tables));
  return shape(out, single, count, 200);
}

function shape(out, single, count, status, change, nextTables) {
  const extra = change ? { change, nextTables } : {};
  if (single === "single") {
    if (out.length !== 1) {
      return { ...fail(`JSON object requested, multiple (or no) rows returned`, "PGRST116", 406), ...extra };
    }
    return { data: out[0], error: null, count, status, ...extra };
  }
  if (single === "maybe") {
    if (out.length > 1) return { ...fail("Multiple rows returned", "PGRST116", 406), ...extra };
    return { data: out[0] ?? null, error: null, count, status, ...extra };
  }
  return { data: out, error: null, count, status, ...extra };
}

// A new row as the database would store it: id, timestamps, defaults.
export function prepareRow(table, row) {
  const r = { ...(DEFAULTS[table]?.() || {}), ...clone(row) };
  if (UUID_TABLES.has(table) && r.id == null) r.id = newId();
  const now = new Date().toISOString();
  if (!NO_CREATED_AT.has(table) && r.created_at == null) r.created_at = now;
  if (HAS_UPDATED_AT.has(table) && r.updated_at == null) r.updated_at = now;
  return r;
}

/**
 * Apply a change to the local tables (returns new arrays; inputs untouched).
 * Used for offline writes and to re-apply queued writes over fresh data.
 * @returns { tables, affected }  affected = the written rows, as stored
 */
export function applyChange(tables, change) {
  const { op, table } = change;
  let rows = (tables[table] || []).slice();
  let affected = [];
  const now = new Date().toISOString();

  if (op === "insert" || op === "upsert") {
    const keys = op === "upsert" ? String(change.onConflict || "id").split(",").map((s) => s.trim()) : ["id"];
    for (const incoming of change.rows) {
      const i = rows.findIndex((r) => keys.every((k) => same(r[k], incoming[k])));
      if (i >= 0 && op === "upsert") {
        // Existing row keeps its id; the rest is overwritten like ON CONFLICT DO UPDATE
        const merged = { ...rows[i], ...incoming, id: rows[i].id, created_at: rows[i].created_at ?? incoming.created_at };
        rows[i] = merged; affected.push(merged);
      } else if (i >= 0) {
        rows[i] = { ...rows[i], ...incoming }; affected.push(rows[i]);
      } else {
        rows.push(incoming); affected.push(incoming);
      }
    }
  } else if (op === "update") {
    const ids = new Set(change.ids.map(String));
    rows = rows.map((r) => {
      if (!ids.has(String(r.id))) return r;
      const u = { ...r, ...clone(change.patch) };
      if (HAS_UPDATED_AT.has(table) && !("updated_at" in (change.patch || {}))) u.updated_at = now;
      affected.push(u);
      return u;
    });
  } else if (op === "delete") {
    const ids = new Set(change.ids.map(String));
    rows = rows.filter((r) => !ids.has(String(r.id)));
    // What the database's foreign keys do when a job is deleted
    if (table === "jobs") {
      const next = { ...tables, jobs: rows };
      next.job_files = (tables.job_files || []).filter((r) => !ids.has(String(r.job_id)));
      for (const t of ["payments", "expenditures", "notifications"]) {
        next[t] = (tables[t] || []).map((r) => (ids.has(String(r.job_id)) ? { ...r, job_id: null } : r));
      }
      return { tables: next, affected };
    }
  }
  return { tables: { ...tables, [table]: rows }, affected: clone(affected) };
}
