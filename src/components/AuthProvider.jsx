import { createContext, useContext, useEffect, useState, useCallback } from "react";
import { supabase } from "../lib/supabase.js";
import { getProfile, signOut as authSignOut } from "../lib/auth.js";
import { getIdentity, isEnabled as offlineEnabled, isOnline, isOfflineSession, onOfflineSignIn, rememberIdentity, wasSignedOut } from "../lib/offline/sync.js";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadProfile = useCallback(async (userId, sessionUser) => {
    try {
      const data = await getProfile(userId);
      // Offline mode: keep who this is, for signing in with no internet
      if (data && sessionUser) rememberIdentity(sessionUser, data);
      if (data && data.is_active === false) {
        await authSignOut();
        setProfile(null);
        return null;
      }
      setProfile(data);
      return data;
    } catch {
      setProfile(null);
      return null;
    }
  }, []);

  useEffect(() => {
    let mounted = true;

    async function init() {
      const { data: { session } } = await supabase.auth.getSession();
      if (!mounted) return;

      const sessionUser = session?.user ?? null;
      setUser(sessionUser);

      if (sessionUser) {
        await loadProfile(sessionUser.id, sessionUser);
      }

      if (mounted) setLoading(false);
    }

    init();

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (_event, session) => {
        if (!mounted) return;

        // Offline mode: a token refresh that failed for lack of internet is
        // not a sign-out; stay signed in as the saved admin.
        if (!session && offlineEnabled() && (!isOnline() || isOfflineSession()) && !wasSignedOut() && getIdentity()) return;

        const sessionUser = session?.user ?? null;
        setUser(sessionUser);

        if (sessionUser) {
          await loadProfile(sessionUser.id, sessionUser);
        } else {
          setProfile(null);
        }

        setLoading(false);
      }
    );

    // Signed in with no internet (offline mode): no Supabase auth event fires
    const offOffline = onOfflineSignIn((identity) => {
      if (!mounted) return;
      setUser(identity.user);
      if (identity.profile) setProfile(identity.profile);
      loadProfile(identity.user.id);
      setLoading(false);
    });

    return () => {
      mounted = false;
      offOffline();
      subscription.unsubscribe();
    };
  }, [loadProfile]);

  const signOut = async () => {
    await authSignOut();
    setUser(null);
    setProfile(null);
  };

  const refreshProfile = () => {
    if (user) return loadProfile(user.id);
    return Promise.resolve(null);
  };

  return (
    <AuthContext.Provider
      value={{ user, profile, loading, signOut, refreshProfile, setProfile }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
