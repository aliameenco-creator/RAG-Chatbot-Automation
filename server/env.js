// ---------------------------------------------------------------------------
// env.js — decide whether a given key/URL is a REAL configured value or just
// a placeholder from .env.example. Placeholder-looking values and empty values
// count as "not set", which flips that service into LOCAL MODE.
// ---------------------------------------------------------------------------

export function isReal(value) {
  if (!value) return false;
  const v = String(value).trim();
  if (v === '') return false;
  const normalized = v.toLowerCase();
  if (/^your-[a-z0-9._-]+$/.test(normalized)) return false; // e.g. "your-pinecone-api-key"
  if (/^https?:\/\/your-[a-z0-9._-]+\.supabase\.co\/?$/.test(normalized)) return false;
  return true;
}
