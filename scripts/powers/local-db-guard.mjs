/**
 * Shared local-only MongoDB guard for Stage 1 migration tooling.
 * Refuses remote hosts, non-MongoDB schemes, and non-test database names.
 */
const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1"]);

export function isLocalMongoUri(uri) {
  if (typeof uri !== "string" || !uri.trim()) return false;
  if (!uri.startsWith("mongodb://")) return false;
  let url;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.protocol !== "mongodb:") return false;
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (!LOCAL_HOSTNAMES.has(hostname)) return false;
  // Defend against seed lists or encoded host separators accepted by some clients.
  if (url.host.includes(",") || url.pathname.includes(",")) return false;
  return true;
}

export function assertLocalMongoUri(uri) {
  if (!uri) throw new Error("Missing explicit --uri (local only, e.g. mongodb://127.0.0.1:27019)");
  if (!isLocalMongoUri(uri)) {
    throw new Error("Refusing non-local MongoDB URI. Stage 1 tools are local-only (localhost, 127.0.0.1, or ::1 with mongodb://).");
  }
}

export function assertStage1DatabaseName(database) {
  if (!/^test(?:_p6_[A-Za-z0-9_-]+)?$/.test(String(database))) {
    throw new Error(`Stage 1 tools only accept local database names test or test_p6_*; got ${database}`);
  }
}
