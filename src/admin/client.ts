import { createClient } from "@supabase/supabase-js";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "../config";

// The panel's own session, in the admin origin's storage: the app's code never sees it.
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { flowType: "pkce", storageKey: "rc-admin-auth" },
});

export const PROJECT_REF = new URL(SUPABASE_URL).hostname.split(".")[0] ?? "";
