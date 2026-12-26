import { DurableObject } from "cloudflare:workers";
import { base32Encode, passwordHash, verifyPasswordHash, verifyTotp } from "./security-crypto.js";
import { BLOCK_DURATION_MS, getBlockUntil, getDurationUntil, isBlockActive, isPermanentBlock } from "./security-policy.js";
import { applyProjectChanges, cleanProjects, getProjectChanges } from "./project-policy.js";
import { makePortfolioCommitFiles, validatePortfolioImage } from "./portfolio-transaction.js";

const API = "https://api.github.com";
const COOKIE = "asfiyae_admin";
const SESSION_SECONDS = 8 * 60 * 60;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif" };
const LOGIN_WINDOW_SECONDS = 24 * 60 * 60;
const INVALID_SESSION_WINDOW_SECONDS = 30 * 24 * 60 * 60;
const SECURITY_EVENT_SECONDS = 30 * 24 * 60 * 60;
const SESSION_IDLE_SECONDS = 30 * 60;

function json(data, status, headers) {
  return new Response(JSON.stringify(data), { status: status || 200, headers: Object.assign({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-frame-options": "DENY",
    "permissions-policy": "camera=(), microphone=(), geolocation=()",
    "content-security-policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    "strict-transport-security": "max-age=31536000"
  }, headers || {}) });
}
async function boundedRequest(request, maxBytes) {
  const rawLength = request.headers.get("content-length");
  if (rawLength !== null && (!/^\d+$/.test(rawLength) || Number(rawLength) > maxBytes)) return null;
  if (!request.body) return request;
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  return new Request(request.url, { method: request.method, headers, body: bytes });
}
export class SecurityGuard extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS failures (ip_hash TEXT NOT NULL, kind TEXT NOT NULL, attempted_at INTEGER NOT NULL)");
      this.ctx.storage.sql.exec("CREATE INDEX IF NOT EXISTS failures_ip_kind_time ON failures(ip_hash, kind, attempted_at)");
      this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS blocks (ip_hash TEXT PRIMARY KEY, ip TEXT NOT NULL, reason TEXT NOT NULL, blocked_at TEXT NOT NULL)");
      try { this.ctx.storage.sql.exec("ALTER TABLE blocks ADD COLUMN blocked_until INTEGER"); } catch {}
      const legacyBlocks = this.ctx.storage.sql.exec("SELECT ip_hash, blocked_at FROM blocks WHERE blocked_until IS NULL").toArray();
      for (const block of legacyBlocks) this.ctx.storage.sql.exec("UPDATE blocks SET blocked_until = ? WHERE ip_hash = ? AND blocked_until IS NULL", getBlockUntil(block.blocked_at), block.ip_hash);
      this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
      this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS admins (email TEXT PRIMARY KEY, password_hash TEXT, permissions TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)");
      const alarm = await this.ctx.storage.getAlarm();
      if (alarm === null) await this.ctx.storage.setAlarm(Date.now() + 24 * 60 * 60 * 1000);
    });
  }
  async alarm() {
    const now = Date.now();
    this.ctx.storage.sql.exec(
      "DELETE FROM failures WHERE (kind = 'login' AND attempted_at < ?) OR (kind = 'invalid-session' AND attempted_at < ?)",
      now - 24 * 60 * 60 * 1000,
      now - 30 * 24 * 60 * 60 * 1000
    );
    await this.ctx.storage.setAlarm(now + 24 * 60 * 60 * 1000);
  }
  async getBlock(ipHash) {
    return this.ctx.storage.sql.exec("SELECT ip_hash, ip, reason, blocked_at AS blockedAt, blocked_until AS blockedUntil FROM blocks WHERE ip_hash = ? AND blocked_until > ?", ipHash, Date.now()).toArray()[0] || null;
  }
  async isBlocked(ipHash) {
    return !!(await this.getBlock(ipHash));
  }
  async listBlocked() {
    return this.ctx.storage.sql.exec("SELECT ip_hash, ip, reason, blocked_at AS blockedAt, blocked_until AS blockedUntil FROM blocks WHERE blocked_until > ?", Date.now()).toArray();
  }
  async recordFailure(ipHash, ip, kind, now, windowMs, threshold, reason) {
    this.ctx.storage.sql.exec("DELETE FROM failures WHERE ip_hash = ? AND kind = ? AND attempted_at < ?", ipHash, kind, now - windowMs);
    this.ctx.storage.sql.exec("INSERT INTO failures(ip_hash, kind, attempted_at) VALUES(?, ?, ?)", ipHash, kind, now);
    const count = this.ctx.storage.sql.exec("SELECT COUNT(*) AS count FROM failures WHERE ip_hash = ? AND kind = ?", ipHash, kind).one().count;
    if (count >= threshold) {
      const blockedAt = new Date(now).toISOString();
      const blockedUntil = now + BLOCK_DURATION_MS;
      this.ctx.storage.sql.exec("INSERT INTO blocks(ip_hash, ip, reason, blocked_at, blocked_until) VALUES(?, ?, ?, ?, ?) ON CONFLICT(ip_hash) DO UPDATE SET ip = excluded.ip, reason = excluded.reason, blocked_at = excluded.blocked_at, blocked_until = excluded.blocked_until", ipHash, ip, reason, blockedAt, blockedUntil);
      return { blocked: true, count, blockedAt, blockedUntil };
    }
    return { blocked: false, count };
  }
  async importFailures(ipHash, ip, kind, source, timestamps, now, windowMs, threshold, reason) {
    const marker = "legacy-import:" + ipHash + ":" + source;
    const imported = this.ctx.storage.sql.exec("SELECT value FROM settings WHERE key = ?", marker).toArray()[0];
    if (imported) return { imported: false, blocked: false, count: 0 };
    this.ctx.storage.sql.exec("DELETE FROM failures WHERE ip_hash = ? AND kind = ? AND attempted_at < ?", ipHash, kind, now - windowMs);
    for (const timestamp of timestamps) {
      if (Number.isSafeInteger(timestamp) && timestamp > now - windowMs && timestamp <= now) {
        this.ctx.storage.sql.exec("INSERT INTO failures(ip_hash, kind, attempted_at) VALUES(?, ?, ?)", ipHash, kind, timestamp);
      }
    }
    this.ctx.storage.sql.exec("INSERT INTO settings(key, value) VALUES(?, '1')", marker);
    const count = this.ctx.storage.sql.exec("SELECT COUNT(*) AS count FROM failures WHERE ip_hash = ? AND kind = ?", ipHash, kind).one().count;
    if (count >= threshold) {
      const blockedAt = new Date(now).toISOString();
      const blockedUntil = now + BLOCK_DURATION_MS;
      this.ctx.storage.sql.exec("INSERT INTO blocks(ip_hash, ip, reason, blocked_at, blocked_until) VALUES(?, ?, ?, ?, ?) ON CONFLICT(ip_hash) DO UPDATE SET ip = excluded.ip, reason = excluded.reason, blocked_at = excluded.blocked_at, blocked_until = excluded.blocked_until", ipHash, ip, reason, blockedAt, blockedUntil);
      return { imported: true, blocked: true, count, blockedAt, blockedUntil };
    }
    return { imported: true, blocked: false, count };
  }
  async clearFailures(ipHash, kind) {
    this.ctx.storage.sql.exec("DELETE FROM failures WHERE ip_hash = ? AND kind = ?", ipHash, kind);
  }
  async setBlock(ipHash, ip, reason, blockedAt, blockedUntil) {
    this.ctx.storage.sql.exec("INSERT INTO blocks(ip_hash, ip, reason, blocked_at, blocked_until) VALUES(?, ?, ?, ?, ?) ON CONFLICT(ip_hash) DO UPDATE SET ip = excluded.ip, reason = excluded.reason, blocked_at = excluded.blocked_at, blocked_until = excluded.blocked_until", ipHash, ip, reason, blockedAt, blockedUntil);
    return true;
  }
  async unblock(ipHash) {
    this.ctx.storage.sql.exec("DELETE FROM blocks WHERE ip_hash = ?", ipHash);
    this.ctx.storage.sql.exec("DELETE FROM failures WHERE ip_hash = ?", ipHash);
    return true;
  }
  async getValue(key) {
    const row = this.ctx.storage.sql.exec("SELECT value FROM settings WHERE key = ?", key).toArray()[0];
    return row ? row.value : null;
  }
  async putValue(key, value) {
    this.ctx.storage.sql.exec("INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, value);
  }
  async getAdmin(email) {
    return this.ctx.storage.sql.exec("SELECT email, password_hash AS passwordHash, permissions, created_at AS createdAt, updated_at AS updatedAt FROM admins WHERE email = ?", email).toArray()[0] || null;
  }
  async listAdmins() {
    return this.ctx.storage.sql.exec("SELECT email, password_hash AS passwordHash, permissions, created_at AS createdAt, updated_at AS updatedAt FROM admins ORDER BY email").toArray();
  }
  async putAdmin(email, passwordHashValue, permissions) {
    const now = new Date().toISOString();
    this.ctx.storage.sql.exec("INSERT INTO admins(email, password_hash, permissions, created_at, updated_at) VALUES(?, ?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash, permissions = excluded.permissions, updated_at = excluded.updated_at", email, passwordHashValue, JSON.stringify(permissions), now, now);
    return this.getAdmin(email);
  }
  async setAdminPermissions(email, permissions) {
    this.ctx.storage.sql.exec("UPDATE admins SET permissions = ?, updated_at = ? WHERE email = ?", JSON.stringify(permissions), new Date().toISOString(), email);
    return this.getAdmin(email);
  }
  async setInitialAdminPassword(email, passwordHashValue) {
    this.ctx.storage.sql.exec("UPDATE admins SET password_hash = ?, updated_at = ? WHERE email = ? AND password_hash IS NULL", passwordHashValue, new Date().toISOString(), email);
    return this.ctx.storage.sql.exec("SELECT changes() AS changed").one().changed === 1;
  }
  async deleteAdmin(email) {
    this.ctx.storage.sql.exec("DELETE FROM admins WHERE email = ?", email);
    return true;
  }
  async consumeTotpStep(step) {
    const row = this.ctx.storage.sql.exec("SELECT value FROM settings WHERE key = 'totp-last-step'").toArray()[0];
    if (row && step <= Number(row.value)) return false;
    this.ctx.storage.sql.exec("INSERT INTO settings(key, value) VALUES('totp-last-step', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", String(step));
    return true;
  }
}
function ipGuard(ip, env) {
  if (!env.SECURITY_GUARD) throw new Error("security_guard_unavailable");
  return env.SECURITY_GUARD.getByName("ip-shard:" + String(ip).slice(0, 1));
}
function adminGuard(env) {
  if (!env.SECURITY_GUARD) throw new Error("security_guard_unavailable");
  return env.SECURITY_GUARD.getByName("admin-auth");
}
async function migrateLegacyAttempts(ip, env) {
  const ipHash = await digestHex(ip);
  const guard = ipGuard(ipHash, env);
  const sources = [
    { key: "attempts:" + ipHash, kind: "login", window: LOGIN_WINDOW_SECONDS, threshold: 3, reason: "three_failed_logins" },
    { key: "bad-session:" + ipHash, kind: "invalid-session", window: INVALID_SESSION_WINDOW_SECONDS, threshold: 5, reason: "repeated_invalid_sessions" }
  ];
  for (const source of sources) {
    const raw = await env.SECURITY_KV.get(source.key);
    if (!raw) continue;
    let attempts = [];
    try {
      const parsed = JSON.parse(raw);
      attempts = Array.isArray(parsed.attempts) ? parsed.attempts : [];
    } catch {}
    const result = await guard.importFailures(ipHash, ip, source.kind, source.key, attempts, Date.now(), source.window * 1000, source.threshold, source.reason);
    await env.SECURITY_KV.delete(source.key);
    if (result.blocked) {
      const blockedAt = result.blockedAt || new Date().toISOString();
      const until = result.blockedUntil || getBlockUntil(blockedAt);
      try { await env.SECURITY_KV.put("blocked:" + ipHash, JSON.stringify({ permanent: false, ip, reason: source.reason, blockedAt, until })); } catch (error) { console.error("ASFIYAE_BLOCK_INDEX_WRITE_FAILED", ipHash); }
      try { await recordSecurityEvent(env, "ip_blocked_during_security_migration", ip, { attempts: result.count, permanent: false, blockedUntil: until }); } catch (error) { console.error("ASFIYAE_BLOCK_AUDIT_WRITE_FAILED", ipHash); }
    }
  }
}
async function recordFailure(ip, kind, env, windowSeconds, threshold, reason) {
  const ipHash = await digestHex(ip);
  const result = await ipGuard(ipHash, env).recordFailure(ipHash, ip, kind, Date.now(), windowSeconds * 1000, threshold, reason);
  try {
    await recordSecurityEvent(env, "failed_login_attempt", ip, { kind, attempts: result.count, threshold, blocked: result.blocked, reason });
  } catch (error) { console.error("ASFIYAE_FAILED_ATTEMPT_AUDIT_WRITE_FAILED", ipHash); }
  if (result.blocked) {
    const blockedAt = result.blockedAt || new Date().toISOString();
    const until = result.blockedUntil || getBlockUntil(blockedAt);
    try { await env.SECURITY_KV.put("blocked:" + ipHash, JSON.stringify({ permanent: false, ip, reason, blockedAt, until })); } catch (error) { console.error("ASFIYAE_BLOCK_INDEX_WRITE_FAILED", await digestHex(ip)); }
    try { await recordSecurityEvent(env, "ip_blocked_" + kind, ip, { attempts: result.count, permanent: false, blockedUntil: until }); } catch (error) { console.error("ASFIYAE_BLOCK_AUDIT_WRITE_FAILED", await digestHex(ip)); }
  }
  return result;
}
async function verifyAdminPassword(password, env, auth) {
  const stored = env.ADMIN_PASSWORD_HASH || await auth.getValue("password-hash");
  if (stored) return verifyPasswordHash(password, stored);
  if (!env.ADMIN_PASSWORD || !equal(password, env.ADMIN_PASSWORD)) return false;
  await auth.putValue("password-hash", await passwordHash(password));
  return true;
}
const ALL_PERMISSIONS = ["content:read","content:create","content:update","content:delete","media:upload","media:delete","security:read","security:unblock","sessions:read","sessions:revoke","assistant:knowledge","site:theme"];
const THEME_DEFAULTS = {
  light: { primary: "#2563eb", primaryHover: "#1d4ed8", primarySoft: "#eff6ff", bg: "#ffffff", surface: "#ffffff", subtle: "#f8fafc", border: "#e5e7eb", text: "#0f172a", muted: "#5b6678" },
  dark: { primary: "#3b82f6", primaryHover: "#60a5fa", primarySoft: "#0d1b36", bg: "#05070d", surface: "#090d17", subtle: "#0e1422", border: "#1d2638", text: "#f1f5f9", muted: "#9aa6ba" }
};
const THEME_FIELDS = ["primary","primaryHover","primarySoft","bg","surface","subtle","border","text","muted"];
function cleanSiteTheme(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const result = {};
  for (const mode of ["light","dark"]) {
    if (!value[mode] || typeof value[mode] !== "object" || Array.isArray(value[mode])) return null;
    result[mode] = {};
    for (const field of THEME_FIELDS) {
      const color = value[mode][field];
      if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)) return null;
      result[mode][field] = color.toLowerCase();
    }
  }
  return result;
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function normalizeEmail(value) { return String(value || "").trim().toLowerCase(); }
function validPersonalPassword(value) { return typeof value === "string" && value.length >= 12 && value.length <= 256; }
function parsePermissions(value) {
  let list = [];
  try { list = Array.isArray(value) ? value : JSON.parse(value || "[]"); } catch {}
  const permissions = new Set(list.filter(item => ALL_PERMISSIONS.includes(item)));
  if (["content:create","content:update","content:delete"].some(item => permissions.has(item))) permissions.add("content:read");
  if (permissions.has("security:unblock")) permissions.add("security:read");
  if (permissions.has("sessions:revoke")) permissions.add("sessions:read");
  return [...permissions];
}
async function ensurePrimaryAdmin(auth, env) {
  const primary = normalizeEmail(String(env.ADMIN_EMAILS || "").split(",")[0]);
  if (!EMAIL_RE.test(primary)) throw new Error("primary_admin_email_not_configured");
  const existing = await auth.getAdmin(primary);
  if (!existing) await auth.putAdmin(primary, null, ALL_PERMISSIONS);
  else if (parsePermissions(existing.permissions).length !== ALL_PERMISSIONS.length) await auth.setAdminPermissions(primary, ALL_PERMISSIONS);
  return primary;
}
function totpUri(secret, username) {
  const label = encodeURIComponent("Asfiyae:" + String(username || "admin"));
  return "otpauth://totp/" + label + "?secret=" + secret + "&issuer=Asfiyae&algorithm=SHA1&digits=6&period=30";
}
async function verifyLoginMfa(data, env, auth) {
  let secret = env.ADMIN_TOTP_SECRET || await auth.getValue("totp-secret");
  if (!secret) {
    let pending = null;
    try { pending = JSON.parse(await auth.getValue("totp-pending") || "null"); } catch {}
    if (!pending || pending.expiresAt <= Date.now()) {
      secret = base32Encode(crypto.getRandomValues(new Uint8Array(20)));
      pending = { secret, expiresAt: Date.now() + 10 * 60 * 1000 };
      await auth.putValue("totp-pending", JSON.stringify(pending));
    } else secret = pending.secret;
    if (!data.otp) return { setupRequired: true, secret, uri: totpUri(secret, data.username) };
    const step = await verifyTotp(secret, data.otp);
    if (step === null || !(await auth.consumeTotpStep(step))) return { invalid: true };
    await auth.putValue("totp-secret", secret);
    await auth.putValue("totp-pending", "");
    return { ok: true, enrolled: true };
  }
  if (!data.otp) return { required: true };
  const step = await verifyTotp(secret, data.otp);
  if (step === null || !(await auth.consumeTotpStep(step))) return { invalid: true };
  return { ok: true };
}
function hasJsonContentType(request) {
  return /^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "");
}
function b64url(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function fromB64(s) {
  return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
}
async function sign(value, secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}
function clientIp(request) {
  return request.headers.get("cf-connecting-ip") || "unknown";
}
async function digestHex(value) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}
async function recordSecurityEvent(env, type, ip, extra = {}) {
  const at = new Date().toISOString();
  const key = "event:" + Date.now() + ":" + crypto.randomUUID();
  const event = { type, ip, at, ...extra };
  await env.SECURITY_KV.put(key, JSON.stringify(event), { expirationTtl: SECURITY_EVENT_SECONDS });
  console.warn("ASFIYAE_SECURITY_EVENT", JSON.stringify({ type, ipHash: await digestHex(ip), at, ...extra }));
}
async function listSecurityAuditEvents(env) {
  const events = [];
  let cursor;
  for (let pageNumber = 0; pageNumber < 10; pageNumber++) {
    const page = await env.SECURITY_KV.list({ prefix: "event:", limit: 1000, ...(cursor ? { cursor } : {}) });
    const values = await Promise.all(page.keys.map(async key => {
      const raw = await env.SECURITY_KV.get(key.name);
      try { return raw ? JSON.parse(raw) : null; } catch { return null; }
    }));
    for (const event of values) if (event && event.at && (event.type === "failed_login_attempt" || String(event.type).startsWith("ip_blocked_"))) events.push(event);
    if (page.list_complete || !page.cursor) break;
    cursor = page.cursor;
  }
  return events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
async function blockedState(ip, env) {
  await migrateLegacyAttempts(ip, env);
  const ipHash = await digestHex(ip);
  const durableBlock = await ipGuard(ipHash, env).getBlock(ipHash);
  if (durableBlock) return { permanent: false, ip: durableBlock.ip, reason: durableBlock.reason, blockedAt: durableBlock.blockedAt, until: durableBlock.blockedUntil };
  const key = "blocked:" + ipHash;
  const raw = await env.SECURITY_KV.get(key);
  if (!raw) return null;
  let state;
  try { state = JSON.parse(raw); } catch { await env.SECURITY_KV.delete(key); return null; }
  // Convert legacy permanent rate-limit records to a finite cooldown based on their original timestamp.
  if (state.permanent === true && !state.until) state.until = getBlockUntil(state.blockedAt);
  if (!isBlockActive(state.until)) { await env.SECURITY_KV.delete(key); return null; }
  return { ...state, permanent: false };
}
function blockedResponse(headers, block) {
  const retryAfter = block && Number.isFinite(Number(block.until)) ? Math.max(1, Math.ceil((Number(block.until) - Date.now()) / 1000)) : null;
  const responseHeaders = retryAfter ? Object.assign({}, headers, { "retry-after": String(retryAfter) }) : headers;
  return json({ error: "ip_blocked", message: "به‌دلیل چند تلاش ناموفق، ورود موقتاً محدود شده است. کمی بعد دوباره تلاش کنید.", retryAfter }, 403, responseHeaders);
}
async function sessionToken(env, ip, adminEmail) {
  const sid = crypto.randomUUID();
  const ipHash = await digestHex(ip);
  const admin = await adminGuard(env).getAdmin(adminEmail);
  if (!admin || !admin.passwordHash) throw new Error("admin_password_not_initialized");
  const passwordVersion = await digestHex(admin.passwordHash);
  const now = Date.now();
  const exp = Math.floor(now / 1000) + SESSION_SECONDS;
  const payload = b64url(new TextEncoder().encode(JSON.stringify({ exp, sid, ipHash, adminEmail, passwordVersion, primaryEmail: normalizeEmail(String(env.ADMIN_EMAILS || "").split(",")[0]) })));
  await env.SECURITY_KV.put("session:" + sid, JSON.stringify({ ipHash, adminEmail, passwordVersion, createdAt: now, lastSeenAt: now }), { expirationTtl: SESSION_SECONDS });
  return payload + "." + await sign(payload, env.SESSION_SECRET);
}
async function readSession(request, env, allowExpired = false) {
  if (!env.SESSION_SECRET) return null;
  const authorization = request.headers.get("authorization") || "";
  const bearer = authorization.match(/^Bearer ([A-Za-z0-9._-]+)$/);
  if (!bearer) return null;
  const token = bearer[1].split(".");
  if (token.length !== 2 || !equal(await sign(token[0], env.SESSION_SECRET), token[1])) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromB64(token[0])));
    if (!payload.sid || (!allowExpired && payload.exp <= Math.floor(Date.now()/1000)) || payload.ipHash !== await digestHex(clientIp(request))) return null;
    return payload;
  } catch { return null; }
}
async function isLegacySession(request, env) {
  const payload = await readSession(request, env, true);
  if (!payload) return false;
  const raw = await env.SECURITY_KV.get("session:" + payload.sid);
  if (raw === payload.ipHash) return true;
  if (payload.exp <= Math.floor(Date.now() / 1000) || !raw) return payload.exp <= Math.floor(Date.now() / 1000);
  try {
    const state = JSON.parse(raw);
    return Number(state.lastSeenAt || 0) > 0 && Date.now() - Number(state.lastSeenAt) > SESSION_IDLE_SECONDS * 1000;
  } catch { return false; }
}
async function validSession(request, env) {
  const payload = await readSession(request, env);
  if (!payload || !payload.adminEmail) return false;
  const key = "session:" + payload.sid;
  const raw = await env.SECURITY_KV.get(key);
  if (!raw) return false;
  let state;
  try {
    state = JSON.parse(raw);
    if (!state || typeof state !== "object") throw new Error("invalid_session_record");
  } catch {
    await env.SECURITY_KV.delete(key);
    return false;
  }
  const now = Date.now();
  if (state.ipHash !== payload.ipHash || state.adminEmail !== payload.adminEmail || state.passwordVersion !== payload.passwordVersion || now - Number(state.lastSeenAt || 0) > SESSION_IDLE_SECONDS * 1000) {
    await env.SECURITY_KV.delete(key);
    return false;
  }
  const adminRecord = await adminGuard(env).getAdmin(payload.adminEmail);
  if (!adminRecord || !adminRecord.passwordHash || await digestHex(adminRecord.passwordHash) !== payload.passwordVersion) { await env.SECURITY_KV.delete(key); return false; }
  state.lastSeenAt = now;
  const ttl = Math.max(1, payload.exp - Math.floor(now / 1000));
  await env.SECURITY_KV.put(key, JSON.stringify(state), { expirationTtl: ttl });
  return true;
}
async function trackInvalidSession(request, env, ip) {
  if (!request.headers.has("authorization")) return false;
  const result = await recordFailure(ip, "invalid-session", env, INVALID_SESSION_WINDOW_SECONDS, 5, "repeated_invalid_sessions");
  return result.blocked;
}
function isAparatVideoUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "https:" || !(url.hostname === "aparat.com" || url.hostname.endsWith(".aparat.com"))) return false;
    return /^\/v\/[A-Za-z0-9]+(?:\/.*)?$/.test(url.pathname) ||
      /^\/video\/video\/embed\/videohash\/[A-Za-z0-9]+(?:\/.*)?$/.test(url.pathname);
  } catch { return false; }
}
function allowedOrigin(request, env) {
  const origin = request.headers.get("origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
  return allowed.includes(origin) ? origin : "";
}
function corsHeaders(origin) {
  return { "access-control-allow-origin": origin, "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS", "access-control-allow-headers": "content-type, authorization", "vary": "Origin" };
}
function cookie(value, maxAge) {
  return COOKIE + "=" + value + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + maxAge;
}
function equal(a, b) {
  const x = new TextEncoder().encode(a || ""), y = new TextEncoder().encode(b || "");
  let diff = x.length ^ y.length;
  for (let i=0;i<Math.max(x.length,y.length);i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}
function githubHeaders(env) {
  return { "authorization": "Bearer " + env.GITHUB_TOKEN, "accept": "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "asfiyae-admin" };
}
function repoPath(env, path, ref) {
  return API + "/repos/" + env.GITHUB_OWNER + "/" + env.GITHUB_REPO + "/contents/" + path.split("/").map(encodeURIComponent).join("/") + "?ref=" + encodeURIComponent(ref || env.GITHUB_BRANCH || "main");
}
async function readProjects(env, ref) {
  const r = await fetch(repoPath(env, "data/projects.json", ref), { headers: githubHeaders(env) });
  if (!r.ok) throw new Error("github_read_" + r.status);
  const item = await r.json();
  const raw = atob((item.content || "").replace(/\n/g, ""));
  const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
  return { projects: JSON.parse(new TextDecoder().decode(bytes)), sha: item.sha };
}
async function writeFile(env, path, content, message, sha) {
  const url = API + "/repos/" + env.GITHUB_OWNER + "/" + env.GITHUB_REPO + "/contents/" + path.split("/").map(encodeURIComponent).join("/");
  const body = { message, content, branch: env.GITHUB_BRANCH || "main" };
  if (sha) body.sha = sha;
  const r = await fetch(url, { method: "PUT", headers: Object.assign(githubHeaders(env), { "content-type": "application/json" }), body: JSON.stringify(body) });
  if (!r.ok) throw new Error("github_write_" + r.status);
  return r.json();
}
async function githubApi(env, path, options = {}) {
  const response = await fetch(API + path, {
    ...options,
    headers: Object.assign(githubHeaders(env), options.body ? { "content-type": "application/json" } : {}, options.headers || {})
  });
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok) {
    const error = new Error("github_api_" + response.status);
    error.status = response.status;
    throw error;
  }
  return data;
}
function encodeBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}
async function createPortfolioCommit(env, files, parentSha, message) {
  const branch = encodeURIComponent(env.GITHUB_BRANCH || "main");
  const ownerRepo = "/repos/" + env.GITHUB_OWNER + "/" + env.GITHUB_REPO;
  const parent = await githubApi(env, ownerRepo + "/git/commits/" + parentSha);
  const entries = [];
  for (const [path, bytes] of files) {
    if (bytes === null) { entries.push({ path, mode: "100644", type: "blob", sha: null }); continue; }
    const blob = await githubApi(env, ownerRepo + "/git/blobs", {
      method: "POST", body: JSON.stringify({ content: encodeBase64(bytes), encoding: "base64" })
    });
    entries.push({ path, mode: "100644", type: "blob", sha: blob.sha });
  }
  const tree = await githubApi(env, ownerRepo + "/git/trees", {
    method: "POST", body: JSON.stringify({ base_tree: parent.tree.sha, tree: entries })
  });
  const commit = await githubApi(env, ownerRepo + "/git/commits", {
    method: "POST", body: JSON.stringify({ message, tree: tree.sha, parents: [parentSha] })
  });
  try {
    await githubApi(env, ownerRepo + "/git/refs/heads/" + branch, {
      method: "PATCH", body: JSON.stringify({ sha: commit.sha, force: false })
    });
  } catch (error) {
    if (error.status === 409 || error.status === 422) throw new Error("github_ref_conflict");
    throw error;
  }
  return commit.sha;
}
async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method === "OPTIONS") {
    const origin = allowedOrigin(request, env);
    return origin ? new Response(null, { status: 204, headers: corsHeaders(origin) }) : new Response(null, { status: 403 });
  }
  const origin = allowedOrigin(request, env);
  if (!origin) return json({ error: "origin_not_allowed" }, 403);
  const headers = corsHeaders(origin);
  if (!env.SECURITY_KV || !env.SECURITY_GUARD) return json({ error: "security_storage_unavailable" }, 503, headers);
  const ip = clientIp(request);
  const activeBlock = await blockedState(ip, env);
  if (activeBlock) return blockedResponse(headers, activeBlock);
  if (path === "/api/health" && request.method === "GET") return json({ ok: true }, 200, headers);
  // Published assistant knowledge is read-only to visitors; only an authenticated administrator can replace it.
  if (path === "/api/assistant/knowledge" && request.method === "GET") {
    const markdown = await env.SECURITY_KV.get("assistant:knowledge");
    return json({ active: !!markdown, markdown: markdown || "", updatedAt: await env.SECURITY_KV.get("assistant:knowledge:updated") }, 200, headers);
  }
  if (path === "/api/site/theme" && request.method === "GET") {
    const rawTheme = await env.SECURITY_KV.get("site:theme");
    let theme = THEME_DEFAULTS;
    if (rawTheme) {
      try { theme = cleanSiteTheme(JSON.parse(rawTheme)) || THEME_DEFAULTS; } catch {}
    }
    return json({ theme, updatedAt: await env.SECURITY_KV.get("site:theme:updated") }, 200, headers);
  }
  if (path === "/api/login" && request.method === "POST") {
    const bounded = await boundedRequest(request, 8192);
    if (!bounded) return json({ error: "request_too_large" }, 413, headers);
    if (!hasJsonContentType(bounded)) return json({ error: "unsupported_media_type" }, 415, headers);
    if (!env.ADMIN_USERNAME || !env.SESSION_SECRET || !env.GITHUB_TOKEN) return json({ error: "admin_not_configured" }, 503, headers);
    let data;
    try { data = await bounded.json(); } catch { return json({ error: "invalid_request" }, 400, headers); }
    if (!data || typeof data.username !== "string" || typeof data.password !== "string" || data.username.length > 200 || data.password.length > 1024) return json({ error: "invalid_request" }, 400, headers);
    try {
      const auth = adminGuard(env);
      const sharedOk = equal(data.username, env.ADMIN_USERNAME) && await verifyAdminPassword(data.password, env, auth);
      if (!sharedOk) {
        const failed = await recordFailure(ip, "login", env, LOGIN_WINDOW_SECONDS, 3, "three_failed_logins");
        if (failed.blocked) return blockedResponse(headers, { until: failed.blockedUntil });
        return json({ error: "invalid_credentials", remainingAttempts: 3 - failed.count }, 401, headers);
      }
      const primaryEmail = await ensurePrimaryAdmin(auth, env);
      if (typeof data.email !== "string" || !data.email.trim()) return json({ emailRequired: true }, 200, headers);
      const email = normalizeEmail(data.email);
      if (!EMAIL_RE.test(email) || email.length > 254) return json({ error: "email_required" }, 400, headers);
      const admin = await auth.getAdmin(email);
      if (!admin) return json({ error: "email_not_allowed" }, 403, headers);
      if (!admin.passwordHash) {
        if (!validPersonalPassword(data.newPassword)) return json({ setupRequired: true, email }, 200, headers);
        const initialHash = await passwordHash(data.newPassword);
        const passwordWasSet = await auth.setInitialAdminPassword(email, initialHash);
        if (!passwordWasSet) return json({ personalPasswordRequired: true }, 200, headers);
        await recordSecurityEvent(env, "admin_personal_password_created", ip, { adminEmail: email });
      } else {
        if (typeof data.personalPassword !== "string") return json({ personalPasswordRequired: true }, 200, headers);
        if (!await verifyPasswordHash(data.personalPassword, admin.passwordHash)) {
          const failed = await recordFailure(ip, "login", env, LOGIN_WINDOW_SECONDS, 3, "three_failed_logins");
          if (failed.blocked) return blockedResponse(headers, { until: failed.blockedUntil });
          return json({ error: "personal_credentials_invalid", remainingAttempts: 3 - failed.count }, 401, headers);
        }
      }
      const ipHash = await digestHex(ip);
      await ipGuard(ipHash, env).clearFailures(ipHash, "login");
      await recordSecurityEvent(env, "admin_login_success", ip, { adminEmail: email });
      return json({ ok: true, token: await sessionToken(env, ip, email), adminEmail: email, primary: email === primaryEmail }, 200, headers);
    } catch (error) {
      console.error("ASFIYAE_ADMIN_AUTH_FAILURE", String(error && error.message || "unknown"));
      return json({ error: "security_service_unavailable" }, 503, headers);
    }
  }
  if (path === "/api/session" && request.method === "GET") {
    const legacy = await isLegacySession(request, env);
    const authenticated = await validSession(request, env);
    if (!authenticated && !legacy && await trackInvalidSession(request, env, ip)) return blockedResponse(headers);
    return json({ authenticated }, 200, headers);
  }
  if (path === "/api/logout" && request.method === "POST") {
    const legacy = await isLegacySession(request, env);
    const payload = await readSession(request, env);
    const authenticated = payload && await validSession(request, env);
    if (!authenticated && !legacy && await trackInvalidSession(request, env, ip)) return blockedResponse(headers);
    if (authenticated) await env.SECURITY_KV.delete("session:" + payload.sid);
    return json({ ok: true }, 200, headers);
  }
  const legacySession = await isLegacySession(request, env);
  if (!(await validSession(request, env))) {
    if (!legacySession && await trackInvalidSession(request, env, ip)) return blockedResponse(headers);
    return json({ error: "unauthorized" }, 401, headers);
  }
  const session = await readSession(request, env);
  const auth = adminGuard(env);
  const storedAdmin = session && await auth.getAdmin(session.adminEmail);
  if (!storedAdmin) return json({ error: "unauthorized" }, 401, headers);
  const primaryEmail = normalizeEmail(String(env.ADMIN_EMAILS || "").split(",")[0]);
  const admin = { email: storedAdmin.email, primaryEmail, permissions: parsePermissions(storedAdmin.permissions) };
  const permitted = permission => admin.email === primaryEmail || admin.permissions.includes(permission);
  if (path === "/api/me" && request.method === "GET") {
    return json({ email: admin.email, primary: admin.email === primaryEmail, permissions: admin.email === primaryEmail ? ALL_PERMISSIONS : admin.permissions }, 200, headers);
  }
  try {
    if (path === "/api/assistant/knowledge" && request.method === "POST") {
      if (!permitted("assistant:knowledge")) return json({ error: "forbidden" }, 403, headers);
      const bounded = await boundedRequest(request, 320 * 1024);
      if (!bounded || !hasJsonContentType(bounded)) return json({ error: "invalid_request" }, 400, headers);
      const data = await bounded.json();
      const markdown = typeof data.markdown === "string" ? data.markdown.trim() : "";
      if (!markdown || markdown.length > 300000) return json({ error: "invalid_knowledge_file" }, 400, headers);
      if (!/\S/.test(markdown) || !/^##\s+.{3,}/m.test(markdown)) return json({ error: "invalid_knowledge_file" }, 400, headers);
      await env.SECURITY_KV.put("assistant:knowledge", markdown);
      await env.SECURITY_KV.put("assistant:knowledge:updated", new Date().toISOString());
      await recordSecurityEvent(env, "assistant_knowledge_updated", ip, { characters: markdown.length });
      return json({ ok: true, characters: markdown.length }, 200, headers);
    }
    if (path === "/api/site/theme" && request.method === "PUT") {
      if (!permitted("site:theme")) return json({ error: "forbidden" }, 403, headers);
      const bounded = await boundedRequest(request, 8192);
      if (!bounded || !hasJsonContentType(bounded)) return json({ error: "invalid_request" }, 400, headers);
      let data;
      try { data = await bounded.json(); } catch { return json({ error: "invalid_request" }, 400, headers); }
      const theme = cleanSiteTheme(data && data.theme);
      if (!theme) return json({ error: "invalid_site_theme" }, 400, headers);
      await env.SECURITY_KV.put("site:theme", JSON.stringify(theme));
      const updatedAt = new Date().toISOString();
      await env.SECURITY_KV.put("site:theme:updated", updatedAt);
      await recordSecurityEvent(env, "site_theme_updated", ip, { modes: ["light","dark"] });
      return json({ ok: true, updatedAt }, 200, headers);
    }
    if (path === "/api/admins" && request.method === "GET") {
      if (admin.email !== primaryEmail) return json({ error: "forbidden" }, 403, headers);
      const items = await auth.listAdmins();
      return json({ admins: items.map(item => ({ email: item.email, permissions: item.email === primaryEmail ? ALL_PERMISSIONS : parsePermissions(item.permissions), configured: !!item.passwordHash, primary: item.email === primaryEmail })) }, 200, headers);
    }
    if (path === "/api/admins" && request.method === "POST") {
      if (admin.email !== primaryEmail) return json({ error: "forbidden" }, 403, headers);
      const bounded = await boundedRequest(request, 8192);
      if (!bounded || !hasJsonContentType(bounded)) return json({ error: "invalid_request" }, 400, headers);
      const data = await bounded.json(), email = normalizeEmail(data.email);
      if (!EMAIL_RE.test(email) || email.length > 254 || email === primaryEmail) return json({ error: "invalid_email" }, 400, headers);
      if (await auth.getAdmin(email)) return json({ error: "admin_exists" }, 409, headers);
      await auth.putAdmin(email, null, parsePermissions(data.permissions));
      await recordSecurityEvent(env, "admin_allowlisted", ip, { targetEmail: email });
      return json({ ok: true }, 201, headers);
    }
    if (path === "/api/admins" && request.method === "PUT") {
      if (admin.email !== primaryEmail) return json({ error: "forbidden" }, 403, headers);
      const bounded = await boundedRequest(request, 8192);
      if (!bounded || !hasJsonContentType(bounded)) return json({ error: "invalid_request" }, 400, headers);
      const data = await bounded.json(), email = normalizeEmail(data.email);
      if (!email || email === primaryEmail || !(await auth.getAdmin(email))) return json({ error: "invalid_admin" }, 404, headers);
      if (data.resetPassword === true) {
        await auth.putAdmin(email, null, parsePermissions(data.permissions));
        const active = await env.SECURITY_KV.list({ prefix: "session:", limit: 1000 });
        for (const item of active.keys) { const raw = await env.SECURITY_KV.get(item.name); try { if (raw && JSON.parse(raw).adminEmail === email) await env.SECURITY_KV.delete(item.name); } catch {} }
      } else await auth.setAdminPermissions(email, parsePermissions(data.permissions));
      await recordSecurityEvent(env, "admin_permissions_updated", ip, { targetEmail: email });
      return json({ ok: true }, 200, headers);
    }
    if (path === "/api/admins" && request.method === "DELETE") {
      if (admin.email !== primaryEmail) return json({ error: "forbidden" }, 403, headers);
      const email = normalizeEmail(url.searchParams.get("email"));
      if (!email || email === primaryEmail) return json({ error: "primary_admin_protected" }, 400, headers);
      await auth.deleteAdmin(email);
      const listed = await env.SECURITY_KV.list({ prefix: "session:", limit: 1000 });
      for (const item of listed.keys) {
        const raw = await env.SECURITY_KV.get(item.name);
        try { if (raw && JSON.parse(raw).adminEmail === email) await env.SECURITY_KV.delete(item.name); } catch {}
      }
      await recordSecurityEvent(env, "admin_removed", ip, { targetEmail: email });
      return json({ ok: true }, 200, headers);
    }
    if (path === "/api/security/attempts" && request.method === "GET") {
      if (admin.email !== primaryEmail) return json({ error: "forbidden" }, 403, headers);
      const events = await listSecurityAuditEvents(env);
      const groups = new Map();
      for (const event of events) {
        if (event.type !== "failed_login_attempt" || !event.ip) continue;
        const row = groups.get(event.ip) || { ip: event.ip, total: 0, login: 0, invalidSession: 0, blocked: false, lastAttemptAt: null };
        row.total++;
        if (event.kind === "login") row.login++;
        if (event.kind === "invalid-session") row.invalidSession++;
        row.blocked = row.blocked || event.blocked === true;
        if (!row.lastAttemptAt || Date.parse(event.at) > Date.parse(row.lastAttemptAt)) row.lastAttemptAt = event.at;
        groups.set(event.ip, row);
      }
      const shardIds = Array.from({ length: 16 }, (_, index) => index.toString(16));
      const blockGroups = await Promise.all(shardIds.map(shard => env.SECURITY_GUARD.getByName("ip-shard:" + shard).listBlocked()));
      const blocks = blockGroups.flat().map(item => ({ ip: item.ip, reason: item.reason, blockedAt: item.blockedAt, until: item.blockedUntil, permanent: isPermanentBlock(item.blockedUntil) }));
      const attempts = events.filter(event => event.type === "failed_login_attempt").slice(0, 250);
      return json({ summary: { attempts: events.filter(event => event.type === "failed_login_attempt").length, uniqueIps: groups.size, blockedIps: blocks.length }, byIp: [...groups.values()].sort((a,b) => Date.parse(b.lastAttemptAt || 0) - Date.parse(a.lastAttemptAt || 0)), attempts, blocks }, 200, headers);
    }
    if (path === "/api/security/notifications" && request.method === "GET") {
      if (admin.email !== primaryEmail) return json({ error: "forbidden" }, 403, headers);
      const guard = adminGuard(env);
      const previous = Number(await guard.getValue("security-notifications-last-seen") || 0);
      const events = await listSecurityAuditEvents(env);
      const fresh = events.filter(event => Date.parse(event.at) > previous);
      const failedAttempts = fresh.filter(event => event.type === "failed_login_attempt");
      const newlyBlocked = [...new Set(fresh.filter(event => String(event.type).startsWith("ip_blocked_")).map(event => event.ip).filter(Boolean))];
      await guard.putValue("security-notifications-last-seen", String(Date.now()));
      return json({ failedAttempts: failedAttempts.length, blockedIps: newlyBlocked, attemptsByIp: Object.entries(failedAttempts.reduce((acc,event) => { acc[event.ip] = (acc[event.ip] || 0) + 1; return acc; }, {})).map(([ip,count]) => ({ ip, count })) }, 200, headers);
    }
    if (path === "/api/security/blocked" && request.method === "GET") {
      if (!permitted("security:read")) return json({ error: "forbidden" }, 403, headers);
      const shardIds = Array.from({ length: 16 }, (_, index) => index.toString(16));
      const durableLists = await Promise.all(shardIds.map(shard => env.SECURITY_GUARD.getByName("ip-shard:" + shard).listBlocked()));
      const byIp = new Map();
      for (const group of durableLists) for (const item of group) byIp.set(item.ip, { permanent: isPermanentBlock(item.blockedUntil), ip: item.ip, reason: item.reason, blockedAt: item.blockedAt, until: item.blockedUntil });
      try {
        const page = await env.SECURITY_KV.list({ prefix: "blocked:", limit: 20 });
        const items = await Promise.all(page.keys.map(async item => {
          const value = await env.SECURITY_KV.get(item.name);
          try { return value ? JSON.parse(value) : null; } catch { return null; }
        }));
        for (const item of items) {
          if (!item || !item.ip) continue;
          if (item.permanent === true && !item.until) item.until = getBlockUntil(item.blockedAt);
          item.permanent = isPermanentBlock(item.until);
          if (!isBlockActive(item.until)) {
            const stale = page.keys[items.indexOf(item)];
            if (stale) await env.SECURITY_KV.delete(stale.name);
            continue;
          }
          if (!byIp.has(item.ip)) byIp.set(item.ip, item);
        }
      } catch (error) { console.error("ASFIYAE_BLOCK_INDEX_READ_FAILED"); }
      return json([...byIp.values()].sort((a,b) => (b.blockedAt || "").localeCompare(a.blockedAt || "")), 200, headers);
    }
    if (path === "/api/security/blocked" && request.method === "PUT") {
      if (admin.email !== primaryEmail) return json({ error: "forbidden" }, 403, headers);
      const bounded = await boundedRequest(request, 4096);
      if (!bounded || !hasJsonContentType(bounded)) return json({ error: "invalid_request" }, 400, headers);
      const data = await bounded.json();
      const targetIp = typeof data.ip === "string" ? data.ip.trim() : "";
      const until = getDurationUntil(data.duration);
      if (!targetIp || targetIp.length > 64 || until === null) return json({ error: "invalid_block_duration" }, 400, headers);
      const targetHash = await digestHex(targetIp);
      const key = "blocked:" + targetHash;
      const guard = ipGuard(targetHash, env);
      const durableBlock = await guard.getBlock(targetHash);
      let existing = null;
      try { const raw = await env.SECURITY_KV.get(key); existing = raw ? JSON.parse(raw) : null; } catch {}
      if (!durableBlock && !existing) return json({ error: "ip_not_blocked" }, 404, headers);
      const blockedAt = (durableBlock && durableBlock.blockedAt) || (existing && existing.blockedAt) || new Date().toISOString();
      const reason = (durableBlock && durableBlock.reason) || (existing && existing.reason) || "admin_extended_lockout";
      await guard.setBlock(targetHash, targetIp, reason, blockedAt, until);
      await env.SECURITY_KV.put(key, JSON.stringify({ permanent: isPermanentBlock(until), ip: targetIp, reason, blockedAt, until }));
      await recordSecurityEvent(env, "ip_lockout_duration_changed", targetIp, { duration: data.duration, until, adminIpHash: await digestHex(ip) });
      return json({ ok: true, permanent: isPermanentBlock(until), until }, 200, headers);
    }
    if (path === "/api/security/blocked" && request.method === "DELETE") {
      if (!permitted("security:unblock")) return json({ error: "forbidden" }, 403, headers);
      const targetIp = url.searchParams.get("ip") || "";
      if (!targetIp || targetIp.length > 64) return json({ error: "invalid_ip" }, 400, headers);
      const targetHash = await digestHex(targetIp);
      const key = "blocked:" + targetHash;
      const durableBlock = await ipGuard(targetHash, env).getBlock(targetHash);
      let existing = null;
      try { existing = await env.SECURITY_KV.get(key); } catch {}
      if (!durableBlock && !existing) return json({ error: "ip_not_blocked" }, 404, headers);
      await ipGuard(targetHash, env).unblock(targetHash);
      try { await env.SECURITY_KV.delete(key); } catch {}
      try { await recordSecurityEvent(env, "ip_unblocked_by_admin", targetIp, { adminIpHash: await digestHex(ip) }); } catch {}
      return json({ ok: true }, 200, headers);
    }
    if (path === "/api/sessions" && request.method === "GET") {
      if (!permitted("sessions:read")) return json({ error: "forbidden" }, 403, headers);
      const current = await readSession(request, env);
      const listed = await env.SECURITY_KV.list({ prefix: "session:", limit: 25 });
      const sessions = await Promise.all(listed.keys.map(async item => {
        const raw = await env.SECURITY_KV.get(item.name);
        if (!raw) return null;
        try {
          const state = JSON.parse(raw);
          if (!state || typeof state !== "object") return null;
          return { id: item.name.slice(8), createdAt: state.createdAt, lastSeenAt: state.lastSeenAt, current: item.name === "session:" + current?.sid };
        } catch { return null; }
      }));
      return json({ sessions: sessions.filter(Boolean).sort((a,b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0)), more: !listed.list_complete }, 200, headers);
    }
    if (path === "/api/sessions" && request.method === "DELETE") {
      if (!permitted("sessions:revoke")) return json({ error: "forbidden" }, 403, headers);
      const current = await readSession(request, env);
      const targetId = url.searchParams.get("id");
      let revoked = 0;
      let remaining = false;
      if (targetId) {
        if (!/^[0-9a-f-]{36}$/i.test(targetId)) return json({ error: "invalid_session_id" }, 400, headers);
        const key = "session:" + targetId;
        const existing = await env.SECURITY_KV.get(key);
        if (existing) { await env.SECURITY_KV.delete(key); revoked = 1; }
      } else {
        const currentKey = "session:" + current?.sid;
        const listed = await env.SECURITY_KV.list({ prefix: "session:", limit: 25 });
        for (const item of listed.keys) {
          if (item.name === currentKey) continue;
          await env.SECURITY_KV.delete(item.name);
          revoked++;
        }
        remaining = !listed.list_complete || listed.keys.some(item => item.name !== currentKey);
      }
      await recordSecurityEvent(env, "admin_sessions_revoked", ip, { revoked, targetId: targetId || null, othersOnly: true, remaining });
      return json({ ok: true, revoked, remaining }, 200, headers);
    }
    if (path === "/api/security/events" && request.method === "GET") {
      if (!permitted("security:read")) return json({ error: "forbidden" }, 403, headers);
      const listed = await env.SECURITY_KV.list({ prefix: "event:", limit: 30 });
      const items = await Promise.all(listed.keys.map(async item => {
        const value = await env.SECURITY_KV.get(item.name);
        try { return value ? JSON.parse(value) : null; } catch { return null; }
      }));
      return json(items.filter(Boolean).sort((a,b) => b.at.localeCompare(a.at)), 200, headers);
    }
    if (path === "/api/publish-status" && request.method === "GET") {
      if (!permitted("content:read")) return json({ error: "forbidden" }, 403, headers);
      const sha = url.searchParams.get("sha") || "";
      if (!/^[a-f0-9]{40}$/.test(sha)) return json({ error: "invalid_commit_sha" }, 400, headers);
      try {
        const workflow = await githubApi(env, "/repos/" + env.GITHUB_OWNER + "/" + env.GITHUB_REPO + "/actions/workflows/pages.yml/runs?head_sha=" + sha + "&per_page=5");
        const runs = Array.isArray(workflow.workflow_runs) ? workflow.workflow_runs : [];
        const run = runs.find(item => item.head_sha === sha);
        if (!run) return json({ state: "queued", commitSha: sha }, 200, headers);
        if (run.status !== "completed") return json({ state: "publishing", commitSha: sha, runUrl: run.html_url }, 200, headers);
        if (run.conclusion === "success") return json({ state: "published", commitSha: sha, runUrl: run.html_url }, 200, headers);
        return json({ state: "failed", commitSha: sha, conclusion: run.conclusion || "unknown", runUrl: run.html_url }, 200, headers);
      } catch (error) {
        console.error("ASFIYAE_PUBLISH_STATUS_FAILED", String(error.message || "unknown"));
        return json({ error: "publish_status_unavailable" }, 502, headers);
      }
    }
    if (path === "/api/portfolio/transaction" && request.method === "POST") {
      const bounded = await boundedRequest(request, 12 * 1024 * 1024);
      if (!bounded) return json({ error: "request_too_large" }, 413, headers);
      request = bounded;
      if (!hasJsonContentType(request)) return json({ error: "unsupported_media_type" }, 415, headers);
      let data;
      try { data = await request.json(); } catch { return json({ error: "invalid_request" }, 400, headers); }
      if (!data || !Array.isArray(data.projects)) return json({ error: "invalid_projects" }, 400, headers);
      const base = Array.isArray(data.baseProjects) ? cleanProjects(data.baseProjects) : null;
      if (!base) return json({ error: "project_baseline_required" }, 400, headers);
      const imageInput = data.image || null;
      let image = null;
      if (imageInput) {
        if (!permitted("media:upload")) return json({ error: "forbidden" }, 403, headers);
        if (typeof imageInput.base64 !== "string" || imageInput.base64.length > 11 * 1024 * 1024 ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/3}=)?$/.test(imageInput.base64)) {
          return json({ error: "invalid_image_upload" }, 400, headers);
        }
        const raw = atob(imageInput.base64);
        const bytes = Uint8Array.from(raw, char => char.charCodeAt(0));
        const meta = validatePortfolioImage({ slug: String(imageInput.slug || "").toLowerCase(), mime: imageInput.mime, bytes });
        image = { ...meta, bytes };
      }
      const desiredInput = data.projects;
      const intended = getProjectChanges(base, cleanProjects(desiredInput));
      if ((intended.added.length && !permitted("content:create")) ||
          (intended.removed.length && !permitted("content:delete")) ||
          (intended.changed.length && !permitted("content:update"))) return json({ error: "forbidden" }, 403, headers);
      if (image && !desiredInput.some(project => String(project.slug || project.id || "").toLowerCase() === imageInput.slug && project.cover === image.path)) {
        return json({ error: "image_project_mismatch" }, 400, headers);
      }
      for (let attempt = 0; attempt < 4; attempt++) {
        const head = await githubApi(env, "/repos/" + env.GITHUB_OWNER + "/" + env.GITHUB_REPO + "/git/ref/heads/" + encodeURIComponent(env.GITHUB_BRANCH || "main"));
        const parentSha = head.object.sha;
        const current = await readProjects(env, parentSha);
        let projects;
        try {
          projects = applyProjectChanges(current.projects, base, cleanProjects(desiredInput, current.projects));
        } catch (error) {
          if (error.message === "project_conflict") return json({ error: "project_conflict" }, 409, headers);
          throw error;
        }
        const actual = getProjectChanges(cleanProjects(current.projects, current.projects), projects);
        if ((actual.added.length && !permitted("content:create")) ||
            (actual.removed.length && !permitted("content:delete")) ||
            (actual.changed.length && !permitted("content:update"))) return json({ error: "forbidden" }, 403, headers);
        if (image && !projects.some(project => project.slug === imageInput.slug && project.cover === image.path)) {
          return json({ error: "image_project_mismatch" }, 400, headers);
        }
        const canDeleteMedia = permitted("media:delete");
        const files = makePortfolioCommitFiles(projects, image, canDeleteMedia ? current.projects : projects);
        if (!actual.added.length && !actual.removed.length && !actual.changed.length && !image && ![...files.values()].some(value => value === null)) {
          return json({ ok: true, unchanged: true, count: projects.length }, 200, headers);
        }
        try {
          const commitSha = await createPortfolioCommit(env, files, parentSha, "Publish portfolio changes");
          try {
            await recordSecurityEvent(env, "portfolio_transaction_committed", ip, {
              count: projects.length, added: actual.added.length, updated: actual.changed.length,
              removed: actual.removed.length, mediaUploaded: !!image
            });
          } catch (error) { console.error("ASFIYAE_PORTFOLIO_AUDIT_WRITE_FAILED", await digestHex(ip)); }
          return json({ ok: true, count: projects.length, commitSha, publication: "queued" }, 202, headers);
        } catch (error) {
          if (error.message === "github_ref_conflict" && attempt < 3) continue;
          if (error.message === "github_ref_conflict") return json({ error: "project_conflict" }, 409, headers);
          throw error;
        }
      }
      return json({ error: "project_conflict" }, 409, headers);
    }
    if (path === "/api/projects" && request.method === "GET") {
      if (!permitted("content:read")) return json({ error: "forbidden" }, 403, headers);
      const data = await readProjects(env);
      return json(data.projects, 200, headers);
    }
    if (path === "/api/projects" && request.method === "PUT") {
      const bounded = await boundedRequest(request, 256 * 1024);
      if (!bounded) return json({ error: "request_too_large" }, 413, headers);
      request = bounded;
      if (!hasJsonContentType(request)) return json({ error: "unsupported_media_type" }, 415, headers);
      const data = await request.json();
      const desired = cleanProjects(data.projects);
      const base = Array.isArray(data.baseProjects) ? cleanProjects(data.baseProjects) : null;
      const intended = base ? getProjectChanges(base, desired) : null;
      for (let attempt = 0; attempt < 3; attempt++) {
        const current = await readProjects(env);
        let projects;
        let changes;
        try {
          projects = base
            ? applyProjectChanges(current.projects, base, cleanProjects(data.projects, current.projects))
            : cleanProjects(data.projects, current.projects);
          changes = intended || getProjectChanges(cleanProjects(current.projects, current.projects), projects);
        } catch (error) {
          if (error.message === "project_conflict") return json({ error: "project_conflict" }, 409, headers);
          throw error;
        }
        const actualChanges = getProjectChanges(cleanProjects(current.projects, current.projects), projects);
        if ((changes.added.length && !permitted("content:create")) || (changes.removed.length && !permitted("content:delete")) || (changes.changed.length && !permitted("content:update"))) return json({ error: "forbidden" }, 403, headers);
        if (!actualChanges.added.length && !actualChanges.removed.length && !actualChanges.changed.length) return json({ ok: true, count: projects.length }, 200, headers);
        try {
          await writeFile(env, "data/projects.json", btoa(unescape(encodeURIComponent(JSON.stringify(projects, null, 2) + "\n"))), "Update portfolio projects from admin", current.sha);
          try {
            await recordSecurityEvent(env, "portfolio_projects_updated", ip, { count: projects.length });
          } catch (error) {
            console.error("ASFIYAE_PORTFOLIO_AUDIT_WRITE_FAILED", await digestHex(ip));
          }
          return json({ ok: true, count: projects.length }, 200, headers);
        } catch (error) {
          if (error.message === "github_write_409" && base && attempt < 2) continue;
          if (error.message === "github_write_409") return json({ error: "project_conflict" }, 409, headers);
          throw error;
        }
      }
      return json({ error: "project_conflict" }, 409, headers);
    }
    if (path === "/api/upload" && request.method === "POST") {
      if (!permitted("media:upload")) return json({ error: "forbidden" }, 403, headers);
      const bounded = await boundedRequest(request, MAX_IMAGE_BYTES + 64 * 1024);
      if (!bounded) return json({ error: "request_too_large" }, 413, headers);
      request = bounded;
      if (!/^multipart\/form-data(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) return json({ error: "unsupported_media_type" }, 415, headers);
      const form = await request.formData();
      const file = form.get("file");
      const slug = String(form.get("slug") || "").toLowerCase();
      if (!(file instanceof File) || !IMAGE_TYPES[file.type] || file.size < 16 || file.size > MAX_IMAGE_BYTES || !/^[a-z0-9][a-z0-9-]{1,63}$/.test(slug)) return json({ error: "invalid_image_upload" }, 400, headers);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const ascii = (start, end) => String.fromCharCode(...bytes.slice(start, end));
      const valid = file.type === "image/jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
        : file.type === "image/png" ? ascii(0, 8) === String.fromCharCode(137, 80, 78, 71, 13, 10, 26, 10)
        : file.type === "image/webp" ? ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP"
        : file.type === "image/gif" ? ["GIF87a", "GIF89a"].includes(ascii(0, 6))
        : file.type === "image/avif" ? ascii(4, 8) === "ftyp" && ["avif", "avis"].includes(ascii(8, 12))
        : false;
      if (!valid) return json({ error: "invalid_image_file" }, 400, headers);
      let binary = "";
      for (let i=0;i<bytes.length;i+=0x8000) binary += String.fromCharCode(...bytes.subarray(i, i+0x8000));
      const content = btoa(binary);
      const extension = IMAGE_TYPES[file.type];
      const pathName = "public/media/portfolio/" + slug + "." + extension;
      let sha;
      const check = await fetch(repoPath(env, pathName), { headers: githubHeaders(env) });
      if (check.ok) sha = (await check.json()).sha;
      else if (check.status !== 404) throw new Error("github_read_" + check.status);
      await writeFile(env, pathName, content, "Upload portfolio image " + slug, sha);
      await recordSecurityEvent(env, "portfolio_media_uploaded", ip, { path: "media/portfolio/" + slug + "." + extension, bytes: file.size, mime: file.type });
      return json({ path: "media/portfolio/" + slug + "." + extension }, 200, headers);
    }
    if (path === "/api/media" && request.method === "DELETE") {
      if (!permitted("media:delete")) return json({ error: "forbidden" }, 403, headers);
      const mediaPath = url.searchParams.get("path") || "";
      if (!/^media\/portfolio\/[a-z0-9-]+\.(?:jpg|jpeg|png|webp|gif|avif)$/.test(mediaPath)) return json({ error: "invalid_media_path" }, 400, headers);
      const check = await fetch(repoPath(env, "public/" + mediaPath), { headers: githubHeaders(env) });
      if (check.status === 404) return json({ ok: true }, 200, headers);
      if (!check.ok) throw new Error("github_read_" + check.status);
      const item = await check.json();
      const del = await fetch(API + "/repos/" + env.GITHUB_OWNER + "/" + env.GITHUB_REPO + "/contents/" + ("public/" + mediaPath).split("/").map(encodeURIComponent).join("/"), {
        method: "DELETE", headers: Object.assign(githubHeaders(env), { "content-type": "application/json" }),
        body: JSON.stringify({ message: "Delete portfolio image", sha: item.sha, branch: env.GITHUB_BRANCH || "main" })
      });
      if (!del.ok) throw new Error("github_delete_" + del.status);
      await recordSecurityEvent(env, "portfolio_media_deleted", ip, { path: mediaPath });
      return json({ ok: true }, 200, headers);
    }
    return json({ error: "not_found" }, 404, headers);
  } catch (e) {
    const message = String(e && e.message || "");
    const status = message === "invalid_projects" || message.startsWith("invalid_") || message === "title_required" || message === "poster_image_required" || message === "cover_image_required" || message === "valid_aparat_url_required" ? 400 : 502;
    return json({ error: status === 400 ? message : "github_operation_failed" }, status, headers);
  }
}
export default { async fetch(request, env) {
  try { return await handle(request, env); }
  catch (error) {
    console.error("ASFIYAE_REQUEST_FAILURE", String(error && error.message || "unknown"));
    return json({ error: "internal_error" }, 500);
  }
} };
