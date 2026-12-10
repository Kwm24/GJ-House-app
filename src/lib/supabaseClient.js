import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn(
    "PrintPress GH: Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env"
  );
}

// The real Supabase client. The app imports `supabase` from ./supabase.js,
// which wraps this one so it can fall back to the offline copy.
export const realSupabase = createClient(
  supabaseUrl ?? "",
  supabaseAnonKey ?? ""
);
