import { createHash, timingSafeEqual } from "node:crypto";
import { config, type BabConfig } from "./config";
import { DEMO_WRITE_MESSAGE } from "./demo";
import { isPublicPath } from "./public-paths";

/** Constant-time string compare: a length check first (lengths are not secret), then timingSafeEqual. */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function bearer(h: Headers): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(h.get("authorization") ?? "");
  return m ? m[1] : null;
}

interface TokenIndex {
  of: BabConfig;
  /** The email a token is pinned to, or null for a bare token, by the token's digest. */
  byDigest: Map<string, string | null>;
  emails: Set<string>;
}

let index: TokenIndex | null = null;

const digest = (token: string): string => createHash("sha256").update(token).digest("base64");

/**
 * Every call looks its token up at least twice, so the cost must not grow with the number of people.
 * Looking up a digest also keeps timing safe: the time can only depend on the digest, never on the token.
 */
function tokenIndex(): TokenIndex {
  const c = config();
  if (index?.of !== c) {
    const byDigest = new Map<string, string | null>();
    for (const t of c.tokens ?? []) byDigest.set(digest(t), null);
    for (const [t, email] of c.tokenIdentities) byDigest.set(digest(t), email);
    index = { of: c, byDigest, emails: new Set(c.tokenIdentities.values()) };
  }
  return index;
}

/** Where a presented token sits: a bare (access-only) token, a token pinned to an email, or unknown. */
function lookup(presented: string): { known: boolean; email: string | null } {
  const email = tokenIndex().byDigest.get(digest(presented));
  return { known: email !== undefined, email: email ?? null };
}

/** True when any API token is configured (token mode). */
export function tokenModeOn(): boolean {
  const c = config();
  return (c.tokens?.size ?? 0) > 0 || c.tokenIdentities.size > 0;
}

/** True when the request carries a bearer token this server knows. */
export function hasValidBearer(h: Headers): boolean {
  const presented = bearer(h);
  return !!presented && lookup(presented).known;
}

/**
 * Hook endpoints are public so a hook never fails, but in token mode they serve content only to a
 * caller that presents a valid bearer.
 */
export function hookMayServe(h: Headers): boolean {
  return !tokenModeOn() || hasValidBearer(h);
}

/** The email the request's bearer token is pinned to (token=email entries), else null. */
export function tokenIdentityFor(h: Headers): string | null {
  const presented = bearer(h);
  return presented ? lookup(presented).email : null;
}

/** True when `email` is the identity of a token=email entry: only a request carrying that token may act as them. */
export function isTokenBoundEmail(email: string): boolean {
  return tokenIndex().emails.has(email.trim().toLowerCase());
}

/** The refusal text for a request that claims a token-bound address without its token. */
export function tokenBoundMessage(email: string): string {
  return `${email.trim().toLowerCase()} is bound to an API token; connect with that token to act as them`;
}

function json(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json" } });
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** /api and /mcp: the paths an agent calls, and the only ones the token check covers. */
function isAgentPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/") || pathname === "/mcp" || pathname.startsWith("/mcp/");
}

/**
 * BAB_DEMO refuses every write except the MCP route, which keeps bab_search and
 * refuses the rest itself. POST /api/hook still answers 200 {} so a hook cannot
 * break a session, and it stores nothing.
 */
function demoWriteRefusal(pathname: string, method: string): Response | null {
  if (!config().demo || SAFE_METHODS.has(method.toUpperCase())) return null;
  if (pathname === "/mcp" || pathname.startsWith("/mcp/")) return null;
  if (pathname === "/api/hook" || pathname === "/api/hook/") {
    return new Response("{}", { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  }
  return json(403, DEMO_WRITE_MESSAGE);
}

/**
 * The request gate for /api/* and /mcp (proxy.ts calls it): null lets the request through, a
 * Response ends it. Enforces the body-size cap from Content-Length, then, when any API token is
 * configured, a valid `Authorization: Bearer` on every path that is not public. With no tokens
 * configured nothing is required (open mode). The proxy also sends the browser write prefixes
 * here (/me, /memory, /notify, /feedback, /admin): they get the size cap and the demo refusal,
 * never the token check.
 */
export function gate(req: Request): Response | null {
  const c = config();
  // collapse-slashes.cjs already cleans the URL; collapse again so this gate never sees a different path than the routes.
  const pathname = new URL(req.url).pathname.replace(/\/{2,}/g, "/");
  const length = Number(req.headers.get("content-length"));
  // /api/hook must always answer 200 {}: a hook failing loudly would break the agent session.
  // A file upload (POST /api/files, or an upload link /api/files/up/<token>) has its own cap, the
  // per-file size; lib/files.ts enforces it again on the bytes.
  const upload = pathname === "/api/files" || pathname.startsWith("/api/files/up/");
  const maxBody = upload ? Math.max(c.network.maxBodyBytes, c.files.maxFileBytes) : c.network.maxBodyBytes;
  if (pathname !== "/api/hook" && pathname !== "/api/hook/" && Number.isFinite(length) && length > maxBody) {
    // An MCP call this big is almost always a bab_files put: say how to send a big file instead.
    return json(413, pathname === "/mcp" ? "request body too large: for a file, use bab_files action=upload_link and curl" : "request body too large");
  }

  const demoRefusal = demoWriteRefusal(pathname, req.method);
  if (demoRefusal) return demoRefusal;

  // Browser pages reach the gate only for the demo refusal above: a browser carries no API token.
  if (!isAgentPath(pathname)) return null;

  const gated = tokenModeOn();
  if (!gated) return null;
  if (isPublicPath(pathname)) return null;

  const presented = bearer(req.headers);
  if (presented && lookup(presented).known) return null;
  return json(401, "token required");
}
