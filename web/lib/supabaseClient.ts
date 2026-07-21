// web/lib/supabaseClient.ts
// SERVER-ONLY: uses SERVICE_ROLE_KEY, never exposed to client
import "server-only";

import { createClient } from "@supabase/supabase-js";

// Next.js automatically loads .env.local. For CLI scripts (seed, etc.),
// pass --env-file=.env.local to Node.js or set vars inline in the shell.
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseServiceKey) {
  throw new Error(
    "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set. " +
    "Next.js loads .env.local automatically. For CLI scripts, use: " +
    "$env:NODE_OPTIONS='--conditions=react-server'; npx tsx --env-file=.env.local scripts/seed.ts"
  );
}

/** Server-only Supabase client. Do not import this module from Client Components. */
export const supabase = createClient(supabaseUrl, supabaseServiceKey, {
  db: { schema: "public" },
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

// For client-side components that need to display public data,
// create a separate client with ANON_KEY (read-only)
export const supabaseClient = createClient(
  supabaseUrl,
  process.env.SUPABASE_ANON_KEY || supabaseServiceKey,
);
