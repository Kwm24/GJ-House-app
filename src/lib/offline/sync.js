/**
 * offline/sync.js
 * Offline mode for one device: online/offline detection, sending writes made
 * offline to Supabase, and keeping this device's copy of the database fresh.
 *
 * Offline mode is opt-in per device (Admin → Archive → Offline mode), turned
 * on by an admin. It then works for that admin and for Admin, CS and Production
 * staff who sign in on the device; for anyone else (customers, designers,
 * accounts) the app behaves exactly as before.
 */
import { realSupabase } from "../supabaseClient.js";
import { BACKUP_TABLES } from "../excelBackupCore.js";
import * as store from "./store.js";
import { registerWorker, unregisterWorker } from "./worker.js";

const FLAG_KEY = "pp-offline-owner";        // user id of the admin who enabled it
const PAGE = 1000;
const PROBE_MS = 20_000;                     // while offline: check for internet
const REFRESH_MS = 5 * 60_000;               // while online: refresh the copy
const PULL_TIMEOUT = 60_000;

const TABLES = BACKUP_TABLES.map((t) => t.name);

// ── State ────────────────────────────────────────────────────────────────────
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => {
  try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage full/blocked */ }
};

let ownerId = read(FLAG_KEY);
let currentUserId = null;
let online = typeof navigator === "undefined" ? true : navigator.onLine !== false;
let syncing = false;
let lastError = null;
let started = false;

const listeners = new Set();
export function onSyncChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = () => listeners.forEach((fn) => { try { fn(); } catch { /* listener error */ } });
store.onStoreChange((e) => { if (e.type === "outbox") emit(); });

export const isEnabled = () => !!ownerId;
export const isOnline = () => online;
/** Offline mode applies to this signed-in user on this device */
export const isActive = () => !!ownerId && !!currentUserId && (currentUserId === ownerId || canUseOffline(currentUserId));
// ── People who can sign in offline on this device ───────────────────────────
// Admin, CS and Production staff who have signed in here online since offline
// mode was turned on. Passwords are never stored: only a salted PBKDF2 hash,
// to check the password when there's no internet.
export const OFFLINE_ROLES = ["admin", "cs", "production"];
const USERS_KEY = "pp-offline-users";        // { [userId]: { user, profile, savedAt } }
const PASS_KEY = "pp-offline-passwords";     // { [email]: { userId, salt, rounds, hash } }
const LAST_KEY = "pp-offline-last";          // userId of the last person signed in here
const PBKDF2_ROUNDS = 210_000;
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
const readJson = (k) => { try { return JSON.parse(read(k) || "null") || {}; } catch { return {}; } };
const normEmail = (e) => String(e || "").trim().toLowerCase();

// Earlier format (one admin only): move it over
(() => {
  const oldId = read("pp-offline-identity"), oldPass = read("pp-offline-pass");
  try {
    if (oldId) {
      const o = JSON.parse(oldId);
      if (o?.user?.id) write(USERS_KEY, JSON.stringify({ ...readJson(USERS_KEY), [o.user.id]: o }));
      if (oldPass && o?.user?.id) {
        const p = JSON.parse(oldPass);
        write(PASS_KEY, JSON.stringify({ ...readJson(PASS_KEY), [p.email]: { userId: o.user.id, salt: p.salt, rounds: p.rounds, hash: p.hash } }));
      }
    }
  } catch { /* ignore a damaged old record */ }
  write("pp-offline-identity", null); write("pp-offline-pass", null);
})();

async function hashPassword(password, salt, rounds) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("Offline sign-in needs a secure address: open the app at http://localhost:5173 or over https.");
  const key = await subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return hex(await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, key, 256));
}

const roleOf = (userId) => readJson(USERS_KEY)[userId]?.profile?.role || null;
const canUseOffline = (userId) => !!userId && OFFLINE_ROLES.includes(roleOf(userId));

/** Saved identity of a person (default: the last one signed in here) */
export function getIdentity(userId = read(LAST_KEY)) {
  return userId ? readJson(USERS_KEY)[userId] || null : null;
}

export function hasOfflinePassword(userId = currentUserId) {
  return Object.values(readJson(PASS_KEY)).some((p) => p.userId === userId);
}

/** People who can sign in offline here: [{ id, email, name, role, savedAt, hasPassword }] */
export function listOfflineUsers() {
  const users = readJson(USERS_KEY);
  return Object.values(users)
    .filter((u) => OFFLINE_ROLES.includes(u.profile?.role))
    .map((u) => ({
      id: u.user.id, email: u.user.email, name: u.profile?.full_name || u.user.email,
      role: u.profile?.role, savedAt: u.savedAt, hasPassword: hasOfflinePassword(u.user.id),
    }));
}

export function removeOfflineUser(userId) {
  const users = readJson(USERS_KEY); delete users[userId];
  write(USERS_KEY, JSON.stringify(users));
  const pass = readJson(PASS_KEY);
  for (const [k, v] of Object.entries(pass)) if (v.userId === userId) delete pass[k];
  write(PASS_KEY, JSON.stringify(pass));
  if (read(LAST_KEY) === userId) write(LAST_KEY, null);
  emit();
}

export function rememberIdentity(user, profile) {
  if (!user || !isEnabled() || !OFFLINE_ROLES.includes(profile?.role)) return;
  const slim = { id: user.id, email: user.email, user_metadata: user.user_metadata || {}, app_metadata: user.app_metadata || {}, aud: user.aud, role: user.role };
  const users = readJson(USERS_KEY);
  users[user.id] = { user: slim, profile, savedAt: new Date().toISOString() };
  write(USERS_KEY, JSON.stringify(users));
  write(LAST_KEY, user.id);
  emit();
}

export async function saveOfflinePassword(email, password, userId = currentUserId) {
  if (!isEnabled() || !email || !password || !canUseOffline(userId)) return;
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const hash = await hashPassword(password, salt, PBKDF2_ROUNDS);
  const pass = readJson(PASS_KEY);
  for (const [k, v] of Object.entries(pass)) if (v.userId === userId) delete pass[k];   // email may have changed
  pass[normEmail(email)] = { userId, salt: hex(salt), rounds: PBKDF2_ROUNDS, hash };
  write(PASS_KEY, JSON.stringify(pass));
  emit();
}

// Signed in with no internet: there is no Supabase session, so the app keeps
// using this device's copy until the person signs in again online.
let offlineOnly = false;
export const isOfflineSession = () => offlineOnly;
const authListeners = new Set();
export function onOfflineSignIn(fn) { authListeners.add(fn); return () => authListeners.delete(fn); }

/** Sign in with a saved identity, checking the password on this device. */
export async function signInOffline(email, password) {
  if (!isEnabled()) throw new Error("No internet connection. Try again when you're back online.");
  const rec = readJson(PASS_KEY)[normEmail(email)];
  const identity = rec && getIdentity(rec.userId);
  if (!identity || !canUseOffline(rec.userId)) {
    throw new Error("No internet. This account can't sign in offline on this computer: sign in here once while online (Admin, CS and Production staff only).");
  }
  if ((await hashPassword(password, unhex(rec.salt), rec.rounds)) !== rec.hash) {
    throw new Error("No internet: that password doesn't match the one last used on this computer.");
  }
  offlineOnly = true;
  setSignedOut(false);
  write(LAST_KEY, rec.userId);
  setCurrentUser(rec.userId);
  await store.load();
  authListeners.forEach((fn) => { try { fn(identity); } catch { /* listener error */ } });
  emit();
  return identity;
}

export function endOfflineSession() { if (offlineOnly) { offlineOnly = false; emit(); } }

/** A real Supabase session exists again (signed in online). */
export function realSessionSeen() {
  if (!offlineOnly) return;
  offlineOnly = false;
  emit();
  if (online) sync().catch(() => {});
}

export const getCurrentUser = () => currentUserId;
const isAdminNow = () => currentUserId === ownerId || roleOf(currentUserId) === "admin";

export function setCurrentUser(id) {
  if (id === currentUserId) return;
  currentUserId = id || null;
  emit();
}

// Signed out on purpose: don't fall back to the saved identity
const SIGNED_OUT_KEY = "pp-offline-signed-out";
export const wasSignedOut = () => read(SIGNED_OUT_KEY) === "1";
export const setSignedOut = (v) => write(SIGNED_OUT_KEY, v ? "1" : null);

export function status() {
  const outbox = store.getOutbox();
  return {
    enabled: isEnabled(),
    active: isActive(),
    online,
    syncing,
    lastSync: store.getMeta("lastSync") || null,
    pending: outbox.filter((o) => !o.error).length,
    failed: outbox.filter((o) => o.error).length,
    error: lastError,
    offlineSession: offlineOnly,
    offlinePassword: hasOfflinePassword(),
    isAdmin: isAdminNow(),
  };
}

// ── Network errors ───────────────────────────────────────────────────────────
// postgrest-js reports a failed fetch as status 0; auth uses AuthRetryableFetchError.
export function isNetworkError(error, status) {
  if (!error) return false;
  if (status === 0) return true;
  if (error.name === "AuthRetryableFetchError" || error.name === "AbortError" || error.name === "TimeoutError") return true;
  return /failed to fetch|networkerror|load failed|network request failed|fetch failed|aborted|timed? ?out/i.test(
    `${error.message || ""} ${error.details || ""}`
  );
}

export function markOffline() {
  if (!online) return;
  online = false;
  emit();
}

function markOnline() {
  if (online) return;
  online = true;
  emit();
  sync().catch(() => {});
}

// Can Supabase be reached? (cheap query; any non-network answer means yes)
async function probe() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  const { error, status: st } = await realSupabase
    .from("settings").select("id").limit(1)
    .abortSignal(AbortSignal.timeout(6000));
  return !isNetworkError(error, st);
}

// ── Sending offline writes ───────────────────────────────────────────────────
function pushQuery(change) {
  const q = realSupabase.from(change.table);
  switch (change.op) {
    case "insert":
      // Rows carry the id given on this device, so sending twice is harmless
      return q.upsert(change.rows, { onConflict: "id" });
    case "upsert": {
      const key = change.onConflict || "id";
      // Matched on another column: let the server keep its own id
      const rows = key === "id" ? change.rows : change.rows.map(({ id: _id, ...r }) => r);
      return q.upsert(rows, { onConflict: key });
    }
    case "update":
      return change.ids.length ? q.update(change.patch).in("id", change.ids) : null;
    case "delete":
      return change.ids.length ? q.delete().in("id", change.ids) : null;
    default:
      return null;
  }
}

async function pushOutbox() {
  for (const item of store.getOutbox()) {
    if (item.error) continue;              // failed earlier: waits for Retry or Discard
    // Sent with the signed-in person's own access: staff send their own changes,
    // an admin sends everyone's
    if (item.change.by && item.change.by !== currentUserId && !isAdminNow()) continue;
    const query = pushQuery(item.change);
    if (query) {
      const { error, status: st } = await query.abortSignal(AbortSignal.timeout(30_000));
      if (isNetworkError(error, st)) { markOffline(); throw new Error("Lost the connection while sending changes"); }
      if (error) { await store.markOutboxError(item.seq, error.message || String(error)); continue; }
    }
    await store.removeFromOutbox(item.seq);
  }
}

// ── Downloading the database ─────────────────────────────────────────────────
async function pullTable(table) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error, status: st } = await realSupabase
      .from(table).select("*")
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1)
      .abortSignal(AbortSignal.timeout(PULL_TIMEOUT));
    if (error) {
      if (isNetworkError(error, st)) markOffline();
      throw new Error(`${table}: ${error.message}`);
    }
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  // An admin sees every row, so the copy is replaced (rows deleted elsewhere go).
  // Staff see only what their access allows, so their download only updates.
  if (isAdminNow()) await store.replaceTable(table, rows);
  else await store.mergeTable(table, rows);
}

let running = null;
/** Send waiting changes, then download fresh copies of the given tables (default: all). */
export function sync(tables = TABLES) {
  if (!isActive()) return Promise.resolve();
  if (offlineOnly) {
    // No Supabase session: the server would refuse everything
    lastError = "Signed in offline: sign out and sign in again online to send your changes."; emit();
    return Promise.resolve();
  }
  if (running) return running.then(() => sync(tables));
  running = (async () => {
    syncing = true; lastError = null; emit();
    try {
      await store.load();
      await pushOutbox();
      for (const t of tables) await pullTable(t);
      if (tables === TABLES && isAdminNow()) await store.setMeta("lastSync", new Date().toISOString());
    } catch (e) {
      lastError = e.message || String(e);
    } finally {
      syncing = false; running = null; emit();
    }
  })();
  return running;
}

// After the app writes online, refresh that table's copy (batched)
let pullTimer = null;
const queued = new Set();
export function schedulePull(table) {
  if (!isActive() || !TABLES.includes(table)) return;
  queued.add(table);
  clearTimeout(pullTimer);
  pullTimer = setTimeout(() => {
    const list = [...queued]; queued.clear();
    if (online) sync(list);
  }, 3000);
}

export async function retryFailed() {
  await store.clearOutboxErrors();
  return sync();
}

export async function discardChange(seq) {
  await store.removeFromOutbox(seq);
  return sync();                         // fresh data replaces what the change did locally
}

// ── Turning it on and off ────────────────────────────────────────────────────
export async function enable(user, profile, password) {
  if (!user) throw new Error("Sign in first");
  if (profile?.role !== "admin") throw new Error("Only an admin can turn on offline mode");
  if (password) await confirmPassword(user.email, password);
  ownerId = user.id;
  currentUserId = user.id;
  write(FLAG_KEY, user.id);
  rememberIdentity(user, profile);
  await store.load();
  if (store.getMeta("owner") && store.getMeta("owner") !== user.id) await store.wipe();
  await store.setMeta("owner", user.id);
  start();
  registerWorker();
  emit();
  if (password) await saveOfflinePassword(user.email, password, user.id);
  await sync();
  if (lastError) throw new Error(lastError);
}

// Check the admin's password with Supabase (online) before saving it for offline sign-in
async function confirmPassword(email, password) {
  const { error } = await realSupabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error(isNetworkError(error, error.status) ? "No internet: connect to set up offline sign-in." : "That password is not correct.");
}

export async function setUpOfflineSignIn(email, password) {
  await confirmPassword(email, password);
  await saveOfflinePassword(email, password, currentUserId);
}

export async function disable() {
  await store.load();
  if (store.getOutbox().length && online) await sync();
  ownerId = null;
  write(FLAG_KEY, null);
  write(USERS_KEY, null);
  write(PASS_KEY, null);
  write(LAST_KEY, null);
  offlineOnly = false;
  await store.wipe();
  await unregisterWorker().catch(() => {});
  emit();
}

/** Called once at app start: background checks and refreshes. */
export function start() {
  if (started || !isEnabled() || typeof window === "undefined") return;
  started = true;
  registerWorker();
  store.load().then(emit);
  realSupabase.auth.onAuthStateChange((event, session) => {
    if (session?.user) {
      setCurrentUser(session.user.id);
      if (event === "SIGNED_IN") setSignedOut(false);
      if (session.access_token) realSessionSeen();
    }
    else if (event === "SIGNED_OUT" && online) setCurrentUser(null);
  });
  window.addEventListener("offline", () => markOffline());
  window.addEventListener("online", () => { probe().then((ok) => ok && markOnline()); });
  setInterval(async () => {
    if (!isActive()) return;
    if (!online) { if (await probe()) markOnline(); }
  }, PROBE_MS);
  setInterval(() => { if (isActive() && online) sync(); }, REFRESH_MS);
  // First refresh shortly after start, once the user is known
  setTimeout(() => { if (isActive() && online) sync(); }, 4000);
}

export { store };
