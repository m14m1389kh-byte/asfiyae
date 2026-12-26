export const ORDER_STATUSES = Object.freeze(["new","reviewing","contact_needed","accepted","completed","rejected"]);
const PROJECT_TYPES = new Set(["poster","editing","ai_video"]);
const SOCIAL_PLATFORMS = new Set(["telegram","eitaa","rubika"]);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function validateOrderPayload(data, now = new Date()) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("invalid_order");
  const fullName = String(data.fullName || "").trim();
  const phone = String(data.phone || "").trim();
  const socialPlatform = String(data.socialPlatform || "");
  const socialHandle = String(data.socialHandle || "").trim().replace(/^@/, "");
  const projectType = String(data.projectType || "");
  const formatKind = String(data.formatKind || "");
  const formatValue = String(data.formatValue || "");
  const description = String(data.description || "").trim();
  const budget = Number(data.budget);
  const deadline = String(data.deadline || "");
  const referenceUrl = String(data.referenceUrl || "").trim();

  if (fullName.length < 6 || fullName.length > 120 || !/^[\u0621-\u063A\u0641-\u064A\u067E\u0686\u0698\u06A9\u06AF\u06BE\u06CC ]+$/.test(fullName)) throw new Error("invalid_name");
  if (!/^\+98[1-9]\d{9}$/.test(phone)) throw new Error("invalid_phone");
  if (!SOCIAL_PLATFORMS.has(socialPlatform) || !/^[A-Za-z][A-Za-z0-9_.]{5,63}$/.test(socialHandle)) throw new Error("invalid_social_contact");
  if (!PROJECT_TYPES.has(projectType)) throw new Error("invalid_project_type");
  if (!["poster","aspect"].includes(formatKind)) throw new Error("invalid_format");
  if (description.length < 51 || description.length > 5000 || !/^[\u0621-\u063A\u0641-\u064A\u067E\u0686\u0698\u06A9\u06AF\u06BE\u06CC\s،؛؟.!؟,:;()\-ـ\n]+$/.test(description)) throw new Error("invalid_description");
  if (!Number.isSafeInteger(budget) || budget < 1 || budget > 999999999999) throw new Error("invalid_budget");
  const deadlineDate = new Date(deadline + "T00:00:00Z");
  if (!DATE_RE.test(deadline) || !Number.isFinite(deadlineDate.getTime()) || deadlineDate.toISOString().slice(0,10) !== deadline || deadline < now.toISOString().slice(0,10)) throw new Error("invalid_deadline");
  if (referenceUrl) {
    try { const parsed = new URL(referenceUrl); if (parsed.protocol !== "https:" || !parsed.hostname || referenceUrl.length > 2048) throw new Error(); }
    catch { throw new Error("invalid_reference_url"); }
  }
  if (data.privacyAccepted !== true) throw new Error("privacy_required");

  let width = null, height = null, unit = null;
  if (formatKind === "poster") {
    if (projectType !== "poster" || !["A0-vertical","A0-horizontal","A1-vertical","A1-horizontal","A2-vertical","A2-horizontal","A3-vertical","A3-horizontal","A4-vertical","A4-horizontal","A5-vertical","A5-horizontal","square","custom"].includes(formatValue)) throw new Error("invalid_format");
  } else {
    if (projectType === "poster" || !["vertical","horizontal","square","custom"].includes(formatValue)) throw new Error("invalid_format");
  }
  if (formatValue === "custom") {
    width = Number(data.width); height = Number(data.height); unit = String(data.unit || "");
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 || width > 20000 || height > 20000 || !["cm","px"].includes(unit)) throw new Error("invalid_dimensions");
    if (formatKind === "aspect" && unit !== "px") throw new Error("invalid_dimensions");
  }
  return {
    full_name: fullName, phone_e164: phone, social_platform: socialPlatform, social_handle: socialHandle,
    project_type: projectType, format_kind: formatKind, format_value: formatValue,
    custom_width: width, custom_height: height, custom_unit: unit,
    description, budget: String(budget), deadline, reference_url: referenceUrl || null,
    privacy_accepted_at: now.toISOString()
  };
}

async function hashIp(ip, secret) {
  if (typeof secret !== "string" || secret.length < 32) throw new Error("orders_unavailable");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(String(ip || "unknown")));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2,"0")).join("");
}

export async function createOrder(data, ip, env, now = new Date(), userId = null) {
  if (!env.ORDERS_DB) throw new Error("orders_unavailable");
  const clean = validateOrderPayload(data, now);
  const ipHash = await hashIp(ip, env.SESSION_SECRET);
  const cutoff = new Date(now.getTime() - 15 * 60 * 1000).toISOString();
  const id = crypto.randomUUID();
  const createdAt = now.toISOString();
  const result = await env.ORDERS_DB.prepare(`INSERT INTO project_orders (
    id, user_id, full_name, phone_e164, social_platform, social_handle, project_type,
    format_kind, format_value, custom_width, custom_height, custom_unit,
    description, budget, deadline, reference_url, privacy_accepted_at,
    status, internal_note, ip_hash, created_at, updated_at
  ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', '', ?, ?, ?
  WHERE (SELECT COUNT(*) FROM project_orders WHERE ip_hash = ? AND created_at >= ?) < 3`).bind(
    id, userId, clean.full_name, clean.phone_e164, clean.social_platform, clean.social_handle,
    clean.project_type, clean.format_kind, clean.format_value, clean.custom_width,
    clean.custom_height, clean.custom_unit, clean.description, clean.budget,
    clean.deadline, clean.reference_url, clean.privacy_accepted_at, ipHash, createdAt, createdAt, ipHash, cutoff
  ).run();
  if (Number(result.meta?.changes || 0) !== 1) throw new Error("rate_limited");
  return { id, createdAt };
}

const ORDER_COLUMNS = "id, full_name, phone_e164, social_platform, social_handle, project_type, format_kind, format_value, custom_width, custom_height, custom_unit, description, budget, deadline, reference_url, privacy_accepted_at, status, internal_note, created_at, updated_at";
export async function listOrders(env) {
  if (!env.ORDERS_DB) throw new Error("orders_unavailable");
  const result = await env.ORDERS_DB.prepare("SELECT " + ORDER_COLUMNS + " FROM project_orders ORDER BY created_at DESC LIMIT 200").all();
  return result.results || [];
}
export async function updateOrder(env, id, data, now = new Date()) {
  if (!env.ORDERS_DB) throw new Error("orders_unavailable");
  if (!ORDER_STATUSES.includes(data?.status)) throw new Error("invalid_order_status");
  const note = String(data.internalNote || "").trim();
  if (note.length > 2000) throw new Error("invalid_order_note");
  await env.ORDERS_DB.prepare("UPDATE project_orders SET status = ?, internal_note = ?, updated_at = ? WHERE id = ?").bind(data.status, note, now.toISOString(), id).run();
  const row = await env.ORDERS_DB.prepare("SELECT " + ORDER_COLUMNS + " FROM project_orders WHERE id = ?").bind(id).first();
  if (!row) throw new Error("order_not_found");
  return row;
}
export async function deleteOrder(env, id) {
  if (!env.ORDERS_DB) throw new Error("orders_unavailable");
  const result = await env.ORDERS_DB.prepare("DELETE FROM project_orders WHERE id = ?").bind(id).run();
  return Number(result.meta?.changes || 0) > 0;
}
