// Quick Supabase connectivity diagnostic
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { readFileSync, existsSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(__dirname, "..", ".env.local");

if (existsSync(envPath)) {
  config({ path: envPath });
  console.log("Loaded env from:", envPath);
} else {
  console.log("WARNING: .env.local not found at", envPath);
  config(); // fallback to .env
}

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

console.log("SUPABASE_URL:", url);
console.log("Key present:", !!key);

if (!url || !key) {
  console.log("ERROR: Missing env vars.");
  process.exit(1);
}

// Test DNS first
import dns from "node:dns";
try {
  const results = await dns.promises.lookup(new URL(url).hostname, { all: true, family: 0 });
  console.log("DNS resolved:", JSON.stringify(results.map(r => ({ address: r.address, family: r.family }))));
} catch (e) {
  console.log("DNS lookup FAILED:", e.code, e.message);
}

// Test Supabase connection
try {
  const supabase = createClient(url, key, { db: { schema: "public" } });
  const start = Date.now();
  const { data, error } = await supabase.from("repos").select("count", { count: "exact", head: true });
  const elapsed = Date.now() - start;

  if (error) {
    console.log(`\nSupabase query FAILED (${elapsed}ms):`, error.message);
    console.log("Full error:", JSON.stringify(error, null, 2));
    console.log("\n=== DIAGNOSIS ===");
    if (error.message?.includes("fetch failed")) {
      console.log("Root cause: Network unreachable. Likely IPv6 misconfiguration.");
      console.log("Check: Does your network support IPv6 to Supabase?");
      console.log("Fix options:");
      console.log("  1. VPN to get IPv4 connectivity");
      console.log("  2. Force Node.js to prefer IPv4: node --dns-result-order=ipv4first scripts/diag.mjs");
      console.log("  3. Check Supabase dashboard settings > Networking > allow your IP");
    }
  } else {
    console.log(`\nConnection OK! (${elapsed}ms) Repos count:`, JSON.stringify(data));
  }
} catch (e) {
  console.log("\nConnection THREW:", e.code, e.message);
  if (e.cause) console.log("Cause:", e.cause.code, e.cause.message);
}
