/**
 * The Supabase client the app uses.
 *
 * Normally this is the real client. When offline mode is on for the signed-in
 * admin on this device (Admin → Settings → Offline mode), database queries go
 * to Supabase as usual but, if the internet is down, are answered from this
 * device's copy instead; writes are saved locally and sent when the
 * connection is back. See src/lib/offline/.
 */
import { realSupabase } from "./supabaseClient.js";
import { runQuery, newId, UUID_TABLES } from "./offline/engine.js";
import * as sync from "./offline/sync.js";
import * as store from "./offline/store.js";

const ONLINE_TIMEOUT = 20_000;
const MUTATIONS = new Set(["insert", "update", "upsert", "delete"]);

// RPCs with a non-RPC fallback in the app: report them as missing offline
// (PGRST202) so the app takes that path against the local copy.
const RPC_FALLBACK = new Set(["confirm_job_payment"]);

const offlineError = (message) => ({
  data: null, count: null, status: 503, statusText: "Offline",
  error: { message, code: "OFFLINE", details: "", hint: "" },
});

// ── Query recorder ───────────────────────────────────────────────────────────
// Collects the builder calls (select, eq, order, …) and runs them when awaited.
function recorder(run) {
  const calls = [];
  let promise = null;
  const exec = () => (promise ??= run(calls));
  const proxy = new Proxy({}, {
    get(_t, prop) {
      if (prop === "then") return (ok, ko) => exec().then(ok, ko);
      if (prop === "catch") return (ko) => exec().catch(ko);
      if (prop === "finally") return (fn) => exec().finally(fn);
      if (typeof prop === "symbol") return undefined;
      return (...args) => { calls.push([prop, ...args]); return proxy; };
    },
  });
  return proxy;
}

const finish = (res, calls) => {
  if (res.error && calls.some(([m]) => m === "throwOnError")) throw res.error;
  return res;
};

// Replay recorded calls on a real builder, with a time limit
function replay(builder, calls) {
  let b = builder;
  const hasSignal = calls.some(([m]) => m === "abortSignal");
  calls.forEach(([m, ...a], i) => {
    b = b[m](...a);
    // abortSignal lives on filter builders: add it right after the first call
    if (i === 0 && !hasSignal && typeof b.abortSignal === "function") b = b.abortSignal(AbortSignal.timeout(ONLINE_TIMEOUT));
  });
  return b;
}

// New rows get their id here, so a write that may or may not have reached
// Supabase can be sent again safely.
function withIds(table, calls) {
  if (calls[0]?.[0] !== "insert" || !UUID_TABLES.has(table)) return calls;
  const [, payload, ...rest] = calls[0];
  const add = (r) => (r && r.id == null ? { ...r, id: newId() } : r);
  const rows = Array.isArray(payload) ? payload.map(add) : add(payload);
  return [["insert", rows, ...rest], ...calls.slice(1)];
}

async function runLocal(table, calls) {
  await store.load();
  if (!store.hasCopy()) return offlineError("No internet connection, and this device has no offline copy yet.");
  const r = runQuery(table, calls, store.getTables());
  const { change, nextTables, ...res } = r;
  if (change && !res.error) await store.commitLocal(nextTables, { ...change, by: sync.getCurrentUser() });
  return { statusText: "", ...res };
}

async function runTable(table, calls) {
  calls = withIds(table, calls);
  if (sync.isOnline() && !sync.isOfflineSession()) {
    const res = await replay(realSupabase.from(table), calls);
    if (!sync.isNetworkError(res.error, res.status)) {
      if (!res.error && MUTATIONS.has(calls[0]?.[0])) sync.schedulePull(table);
      return finish(res, calls);
    }
    sync.markOffline();
  }
  return finish(await runLocal(table, calls), calls);
}

async function runRpc(fn, args, options, calls) {
  if (sync.isOnline() && !sync.isOfflineSession()) {
    const res = await replay(realSupabase.rpc(fn, args, options), calls);
    if (!sync.isNetworkError(res.error, res.status)) return finish(res, calls);
    sync.markOffline();
  }
  if (RPC_FALLBACK.has(fn)) {
    return finish({ data: null, count: null, status: 404, statusText: "Offline",
      error: { message: "Not available offline", code: "PGRST202", details: "", hint: "" } }, calls);
  }
  return finish(offlineError("This needs an internet connection."), calls);
}

// ── Auth: keep staff signed in while offline ─────────────────────────────────
function offlineUser() {
  if (!sync.isEnabled() || sync.wasSignedOut()) return null;
  if (sync.isOnline() && !sync.isOfflineSession()) return null;
  return sync.getIdentity()?.user || null;
}

// Sign out on this device without contacting Supabase (supabase-js always
// calls the server, even with scope "local", so it can't sign out offline).
async function signOutHere() {
  const auth = realSupabase.auth;
  try {
    if (typeof auth._removeSession === "function") await auth._removeSession();
    else localStorage.removeItem(auth.storageKey);
  } catch {
    try { localStorage.removeItem(auth.storageKey); } catch { /* storage blocked */ }
  }
  return { error: null };
}

const authOverrides = {
  async signInWithPassword(credentials) {
    let res;
    try { res = await realSupabase.auth.signInWithPassword(credentials); }
    catch (e) { res = { data: { user: null, session: null }, error: e }; }
    if (!res.error) {
      // Admin, CS and Production staff: remember them for signing in offline here
      const user = res.data?.user;
      if (user) {
        sync.setCurrentUser(user.id);
        if (res.data?.session?.access_token) sync.realSessionSeen();
        try {
          const { data: profile } = await realSupabase.from("profiles")
            .select("id, user_id, role, full_name, phone, is_active").eq("user_id", user.id).maybeSingle();
          if (profile && profile.is_active !== false && sync.OFFLINE_ROLES.includes(profile.role)) {
            sync.rememberIdentity(user, profile);
            await sync.saveOfflinePassword(credentials.email, credentials.password, user.id);
          }
        } catch { /* offline sign-in just won't be available for them */ }
      }
      return res;
    }
    if (!sync.isNetworkError(res.error, res.error.status)) return res;
    sync.markOffline();
    try {
      const { user } = await sync.signInOffline(credentials.email, credentials.password);
      return { data: { user, session: { user, access_token: "", offline: true } }, error: null };
    } catch (e) {
      return { data: { user: null, session: null }, error: { message: e.message, name: "OfflineSignInError", status: 0 } };
    }
  },
  async getUser(...a) {
    const res = await realSupabase.auth.getUser(...a);
    if (res.error && sync.isNetworkError(res.error, res.error.status)) sync.markOffline();
    const fallback = !res.data?.user ? offlineUser() : null;
    const user = res.data?.user || fallback;
    sync.setCurrentUser(user?.id || null);
    return fallback ? { data: { user: fallback }, error: null } : res;
  },
  async getSession(...a) {
    const res = await realSupabase.auth.getSession(...a);
    if (res.error && sync.isNetworkError(res.error, res.error.status)) sync.markOffline();
    const fallback = !res.data?.session ? offlineUser() : null;
    if (res.data?.session?.access_token) sync.realSessionSeen();
    const session = res.data?.session || (fallback && { user: fallback, access_token: "", offline: true });
    sync.setCurrentUser(session?.user?.id || null);
    return fallback ? { data: { session }, error: null } : res;
  },
  async signOut(options) {
    sync.setCurrentUser(null);
    sync.setSignedOut(true);
    sync.endOfflineSession();
    // With no internet, sign out on this device only (no server call)
    if (!sync.isOnline()) return signOutHere();
    let res;
    try { res = await realSupabase.auth.signOut(options); }
    catch (e) { res = { error: e }; }
    if (res?.error && sync.isNetworkError(res.error, res.error.status)) {
      sync.markOffline();
      return signOutHere();
    }
    return res;
  },
};

const auth = new Proxy(realSupabase.auth, {
  get(target, prop) {
    if (sync.isEnabled() && prop in authOverrides) return authOverrides[prop];
    const v = Reflect.get(target, prop, target);
    return typeof v === "function" ? v.bind(target) : v;
  },
});

// ── The client ───────────────────────────────────────────────────────────────
export const supabase = new Proxy(realSupabase, {
  get(target, prop) {
    if (prop === "from") {
      return (table) => (sync.isActive() ? recorder((calls) => runTable(table, calls)) : target.from(table));
    }
    if (prop === "rpc") {
      return (fn, args, options) => (sync.isActive()
        ? recorder((calls) => runRpc(fn, args, options, calls))
        : target.rpc(fn, args, options));
    }
    if (prop === "auth") return auth;
    const v = Reflect.get(target, prop, target);
    return typeof v === "function" ? v.bind(target) : v;
  },
});

sync.start();
