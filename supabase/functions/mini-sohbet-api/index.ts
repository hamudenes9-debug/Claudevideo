const projectUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const functionSlug = "mini-sohbet-api";
const functionBase = `${projectUrl.replace(/\/+$/, "")}/functions/v1/${functionSlug}`;
const googleScopes = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/drive.file",
];
const maxMembers = 5000;
const maxDriveTextChars = 20000;
const maxPageBytes = 2_000_000;

const corsOrigins = new Set([
  "https://hamudenes9-debug.github.io",
  "https://localhost",
  "capacitor://localhost",
  "http://localhost",
  ...((Deno.env.get("CORS_ORIGINS") ?? "").split(",").map((s) => s.trim()).filter(Boolean)),
]);

function json(data: unknown, status = 200, request?: Request): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  });
  applyCors(headers, request);
  return new Response(JSON.stringify(data), { status, headers });
}

function applyCors(headers: Headers, request?: Request) {
  const origin = request?.headers.get("Origin") ?? "";
  if (origin && corsOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
  }
  headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, apikey, x-client-info");
  headers.set("Access-Control-Max-Age", "600");
}

function htmlPage(message: string, status = 200, request?: Request): Response {
  const escaped = message.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  const headers = new Headers({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY" });
  applyCors(headers, request);
  return new Response(`<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Google bağlantısı</title><body style="font:16px system-ui;background:#101010;color:#f4f4f4;padding:36px;max-width:680px;margin:auto"><h1>Google hesabı</h1><p>${escaped}</p><p>Bu pencereyi kapatıp uygulamaya dön; yönetim panelinde durumu yenile.</p></body></html>`, { status, headers });
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}
function base64Url(bytes: Uint8Array): string {
  return base64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function utf8Base64(value: string): string { return base64(new TextEncoder().encode(value)); }
function randomToken(bytes = 32): string {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return base64Url(data);
}
function secureEqual(left: string, right: string): boolean {
  const a = new TextEncoder().encode(left), b = new TextEncoder().encode(right);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i % (a.length || 1)] ?? 0) ^ (b[i % (b.length || 1)] ?? 0);
  return diff === 0;
}
function nowIso(): string { return new Date().toISOString(); }

async function db(path: string, init: RequestInit = {}): Promise<any> {
  if (!projectUrl || !serviceKey) throw new Error("Supabase runtime anahtarları eksik.");
  const headers = new Headers(init.headers);
  headers.set("apikey", serviceKey);
  headers.set("Authorization", `Bearer ${serviceKey}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(`${projectUrl.replace(/\/+$/, "")}/rest/v1/${path}`, { ...init, headers });
  const text = await response.text();
  if (!response.ok) throw new Error(`Supabase veritabanı isteği başarısız (HTTP ${response.status}): ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

function adminAuthorized(request: Request): boolean {
  const expected = Deno.env.get("ADMIN_TOKEN") ?? "";
  const auth = request.headers.get("Authorization") ?? "";
  const supplied = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  return Boolean(expected) && secureEqual(supplied, expected);
}
function requireAdmin(request: Request): Response | null {
  if (!adminAuthorized(request)) return json({ error: "Yönetici anahtarı geçersiz veya eksik." }, 401, request);
  return null;
}
async function bodyJson(request: Request): Promise<Record<string, any>> {
  try { return await request.json(); } catch { return {}; }
}
function normalizeEmail(value: unknown): string {
  const email = String(value ?? "").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Geçerli bir e-posta adresi gir.");
  return email;
}
function normalizeUrl(value: unknown): string {
  let url: URL;
  try { url = new URL(String(value ?? "").trim()); } catch { throw new Error("Geçerli bir HTTPS adresi gir."); }
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname || url.hostname === "localhost" || /^127\.|^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(url.hostname)) throw new Error("Takip adresi herkese açık bir HTTPS sayfası olmalı.");
  url.hash = "";
  return url.toString();
}

function clientId(): string { return (Deno.env.get("GOOGLE_CLIENT_ID") ?? "").trim(); }
function clientSecret(): string { return (Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "").trim(); }
function redirectUri(): string { return (Deno.env.get("GOOGLE_REDIRECT_URI") ?? `${functionBase}/oauth/google/callback`).trim(); }
function googleConfigured(): boolean {
  return Boolean(clientId() && clientSecret() && Deno.env.get("GOOGLE_TOKEN_ENCRYPTION_KEY") && Deno.env.get("ADMIN_TOKEN") && projectUrl && serviceKey);
}

async function encryptionKey(): Promise<CryptoKey> {
  const raw = Deno.env.get("GOOGLE_TOKEN_ENCRYPTION_KEY") ?? "";
  if (!raw) throw new Error("Supabase GOOGLE_TOKEN_ENCRYPTION_KEY secret eksik.");
  const keyBytes = fromBase64(raw);
  if (keyBytes.length !== 32) throw new Error("GOOGLE_TOKEN_ENCRYPTION_KEY 32 bayt Base64 anahtar olmalı.");
  return await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
async function encryptSecret(value: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await encryptionKey(), new TextEncoder().encode(value));
  return `${base64(iv)}.${base64(new Uint8Array(cipher))}`;
}
async function decryptSecret(value: string): Promise<string> {
  const [ivPart, cipherPart] = value.split(".");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(ivPart) }, await encryptionKey(), fromBase64(cipherPart));
  return new TextDecoder().decode(plain);
}

async function accountRow(): Promise<any | null> {
  const rows = await db("google_oauth_tokens?select=id,email,encrypted_refresh_token,scopes,updated_at&id=eq.1");
  return rows?.[0] ?? null;
}
async function googleAccessToken(): Promise<string> {
  const row = await accountRow();
  if (!row) throw new Error("Önce yönetim panelinden Google hesabını bağla.");
  let refreshToken: string;
  try { refreshToken = await decryptSecret(row.encrypted_refresh_token); }
  catch { throw new Error("Google oturum anahtarı çözülemedi; hesabı yeniden bağla."); }
  const form = new URLSearchParams({ client_id: clientId(), client_secret: clientSecret(), refresh_token: refreshToken, grant_type: "refresh_token" });
  const response = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw new Error("Google oturumu yenilenemedi; Google hesabını yeniden bağla.");
  return String(data.access_token);
}
async function googleRequest(url: string, token: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(url, { ...init, headers });
  if (!response.ok) {
    if (response.status === 401) throw new Error("Google erişimi süresi doldu; hesabı yeniden bağla.");
    if (response.status === 403) throw new Error("Google hesabına gereken Gmail/Drive izni verilmemiş veya API etkin değil.");
    if (response.status === 404) throw new Error("Google Drive dosyası bulunamadı veya bu hesap erişemiyor.");
    throw new Error(`Google API isteği başarısız oldu (HTTP ${response.status}).`);
  }
  return response;
}
function driveFileId(raw: string): string {
  let value = raw.trim();
  if (/^https?:\/\//i.test(value)) {
    const url = new URL(value);
    const match = url.pathname.match(/\/(?:document|spreadsheets|presentation|file)\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]+)/);
    value = match?.[1] ?? url.searchParams.get("id") ?? "";
  }
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(value)) throw new Error("Google Drive dosya ID’si geçersiz.");
  return value;
}
async function readDrive(rawId: string) {
  const fileId = driveFileId(rawId);
  const token = await googleAccessToken();
  const quoted = encodeURIComponent(fileId);
  const metadataResponse = await googleRequest(`https://www.googleapis.com/drive/v3/files/${quoted}?fields=id,name,mimeType`, token);
  const metadata = await metadataResponse.json();
  const exportTypes: Record<string, string> = {
    "application/vnd.google-apps.document": "text/plain",
    "application/vnd.google-apps.spreadsheet": "text/csv",
    "application/vnd.google-apps.presentation": "text/plain",
  };
  const mime = String(metadata.mimeType ?? "");
  let url: string;
  if (exportTypes[mime]) url = `https://www.googleapis.com/drive/v3/files/${quoted}/export?mimeType=${encodeURIComponent(exportTypes[mime])}`;
  else if (mime.startsWith("text/") || ["application/json", "application/rtf"].includes(mime)) url = `https://www.googleapis.com/drive/v3/files/${quoted}?alt=media`;
  else throw new Error("Şimdilik Google Docs, Sheets, Slides ve metin dosyaları içe alınabilir; PDF/ikili dosyaları desteklenmiyor.");
  const response = await googleRequest(url, token);
  const text = (await response.text()).trim();
  if (new TextEncoder().encode(text).length > maxPageBytes) throw new Error("Drive belgesi 2 MB sınırını aşıyor.");
  if (!text) throw new Error("Drive belgesinde okunabilir metin yok.");
  return { name: String(metadata.name ?? "Drive document"), mime_type: mime, text: text.slice(0, maxDriveTextChars) };
}

async function sendGmail(to: string, from: string, subject: string, body: string): Promise<void> {
  const token = await googleAccessToken();
  const encodedSubject = `=?UTF-8?B?${utf8Base64(subject)}?=`;
  const raw = `To: ${to}\r\nFrom: ${from}\r\nSubject: ${encodedSubject}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${utf8Base64(body)}`;
  await googleRequest("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ raw: base64Url(new TextEncoder().encode(raw)) }),
  });
}
async function archiveDrive(subject: string, body: string, sent: number): Promise<any> {
  const token = await googleAccessToken();
  const date = new Date();
  const stamp = date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const boundary = `mini-sohbet-${randomToken(12)}`;
  const content = `${subject}\nTarih: ${date.toISOString()}\nGönderilen üye sayısı: ${sent}\n\n${body}\n`;
  const metadata = JSON.stringify({ name: `Duyuru - ${stamp}.txt`, mimeType: "text/plain" });
  const multipart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${content}\r\n--${boundary}--`;
  const response = await googleRequest("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink", token, {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body: multipart,
  });
  return await response.json();
}

async function statusResponse(request: Request): Promise<Response> {
  const [members, watches, log, account] = await Promise.all([
    db("members?select=id"), db("watches?select=id"), db("mail_log?select=kind,url,sent_count,created_at&order=id.desc&limit=1"), accountRow(),
  ]);
  return json({ admin_configured: true, smtp_configured: false, google_oauth_configured: googleConfigured(), google_connected: Boolean(account), google_email: account?.email ?? "", poll_seconds: 900, member_count: members.length, watch_count: watches.length, latest: log[0] ?? null }, 200, request);
}

async function handle(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    const headers = new Headers(); applyCors(headers, request);
    return new Response(null, { status: 204, headers });
  }
  const prefix = `/functions/v1/${functionSlug}`;
  const url = new URL(request.url);
  const path = url.pathname.startsWith(prefix) ? (url.pathname.slice(prefix.length) || "/") : url.pathname;
  if (request.method === "GET" && path === "/oauth/google/callback") return await oauthCallback(url, request);
  if ((request.method === "GET" || request.method === "POST") && path.startsWith("/unsubscribe/")) return await unsubscribe(path.slice("/unsubscribe/".length), request);
  if (request.method === "GET" && path === "/") return json({ service: "Mini Sohbet YZ API", ok: true }, 200, request);
  const authError = requireAdmin(request);
  if (authError) return authError;

  if (request.method === "GET" && path === "/api/status") return await statusResponse(request);
  if (request.method === "GET" && path === "/api/members") {
    const members = await db("members?select=id,name,email,group_name,created_at&order=group_name.asc,name.asc");
    return json({ members }, 200, request);
  }
  if (request.method === "POST" && path === "/api/members") {
    const data = await bodyJson(request);
    const name = String(data.name ?? "").trim(), email = normalizeEmail(data.email), group = String(data.group_name ?? "Genel").trim() || "Genel";
    if (!name || name.length > 100) return json({ error: "Kişinin adını gir (en fazla 100 karakter)." }, 400, request);
    if (group.length > 80) return json({ error: "Klasör adı en fazla 80 karakter olabilir." }, 400, request);
    const existing = await db("members?select=id&limit=5001");
    if (existing.length >= maxMembers) return json({ error: `En fazla ${maxMembers} e-posta üyesi eklenebilir.` }, 400, request);
    try {
      await db("members", { method: "POST", body: JSON.stringify({ name, email, group_name: group, unsubscribe_token: randomToken(), created_at: nowIso() }), headers: { Prefer: "return=representation" } });
    } catch (error) {
      if (String(error).includes("23505")) return json({ error: "Bu e-posta zaten üye listesinde." }, 409, request);
      throw error;
    }
    return json({ ok: true }, 201, request);
  }
  const memberDelete = path.match(/^\/api\/members\/(\d+)$/);
  if (request.method === "DELETE" && memberDelete) {
    const rows = await db(`members?id=eq.${memberDelete[1]}&select=id`, { method: "DELETE", headers: { Prefer: "return=representation" } });
    if (!rows?.length) return json({ error: "Üye bulunamadı." }, 404, request);
    return json({ ok: true }, 200, request);
  }
  if (request.method === "GET" && path === "/api/watches") return json({ watches: await db("watches?select=id,url,group_name,checked_at,last_error,created_at&order=id.desc") }, 200, request);
  if (request.method === "POST" && path === "/api/watches") {
    const data = await bodyJson(request); const url = normalizeUrl(data.url); const group = String(data.group_name ?? "").trim();
    if (group.length > 80) return json({ error: "Klasör adı en fazla 80 karakter olabilir." }, 400, request);
    if (group) {
      const matching = await db(`members?select=id&group_name=eq.${encodeURIComponent(group)}&limit=1`);
      if (!matching.length) return json({ error: "Bu klasörde kişi yok. Önce klasöre kişi ekle." }, 400, request);
    }
    const count = await db("watches?select=id&limit=101");
    if (count.length >= 100) return json({ error: "En fazla 100 adres takip edilebilir." }, 400, request);
    try { await db("watches", { method: "POST", body: JSON.stringify({ url, group_name: group, created_at: nowIso() }), headers: { Prefer: "return=representation" } }); }
    catch (error) { if (String(error).includes("23505")) return json({ error: "Bu adres zaten takip ediliyor." }, 409, request); throw error; }
    return json({ ok: true, url, message: "Adres eklendi. Otomatik arka plan kontrolü Supabase sürümünde etkin değil." }, 201, request);
  }
  const watchDelete = path.match(/^\/api\/watches\/(\d+)$/);
  if (request.method === "DELETE" && watchDelete) {
    const rows = await db(`watches?id=eq.${watchDelete[1]}&select=id`, { method: "DELETE", headers: { Prefer: "return=representation" } });
    if (!rows?.length) return json({ error: "Takip adresi bulunamadı." }, 404, request);
    return json({ ok: true }, 200, request);
  }
  if (request.method === "POST" && path === "/api/google/auth-url") {
    if (!googleConfigured()) return json({ error: "Supabase Google OAuth secret ayarları eksik." }, 503, request);
    const state = randomToken();
    await db("google_oauth_states", { method: "POST", body: JSON.stringify({ state, created_at: nowIso() }), headers: { Prefer: "return=minimal" } });
    const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authUrl.search = new URLSearchParams({ client_id: clientId(), redirect_uri: redirectUri(), response_type: "code", scope: googleScopes.join(" "), access_type: "offline", prompt: "consent select_account", state }).toString();
    return json({ authorization_url: authUrl.toString() }, 200, request);
  }
  if (request.method === "POST" && path === "/api/google/disconnect") {
    const account = await accountRow(); let revoked = false;
    if (account) {
      try {
        const refresh = await decryptSecret(account.encrypted_refresh_token);
        const res = await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: refresh }) });
        revoked = res.ok;
      } catch { /* always remove the local token */ }
      await db("google_oauth_tokens?id=eq.1", { method: "DELETE" });
    }
    return json({ ok: true, revoked }, 200, request);
  }
  if (request.method === "POST" && path === "/api/google/drive/read") {
    const data = await bodyJson(request);
    try { return json({ ok: true, ...await readDrive(String(data.file_id ?? "")) }, 200, request); }
    catch (error) { return json({ error: String(error).slice(0, 350) }, 400, request); }
  }
  if (request.method === "POST" && path === "/api/broadcast") {
    const data = await bodyJson(request); const message = String(data.message ?? "").trim();
    if (!message) return json({ error: "Duyuru metni boş olamaz." }, 400, request);
    if (message.length > 2000) return json({ error: "Duyuru metni en fazla 2000 karakter olabilir." }, 400, request);
    if (data.confirmed !== true) return json({ error: "Gönderim için uygulamadaki açık onay gerekli." }, 400, request);
    const members = await db("members?select=name,email,unsubscribe_token&order=id.asc");
    if (!members.length) return json({ error: "Henüz e-posta üyesi eklenmemiş." }, 400, request);
    const account = await accountRow();
    if (!account) return json({ error: "Önce yönetim panelinden Google hesabını bağla." }, 400, request);
    const subject = `Duyuru: ${message.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").slice(0, 70)}`;
    let sent = 0, failed = 0;
    for (const member of members) {
      const link = `${functionBase}/unsubscribe/${encodeURIComponent(member.unsubscribe_token)}`;
      const content = `Merhaba ${member.name || "arkadaş"},\n\n${message}\n\nE-posta bildirimlerini durdurmak için bu bağlantıyı aç:\n${link}`;
      try { await sendGmail(member.email, account.email, subject, content); sent++; } catch { failed++; }
    }
    if (!sent) return json({ error: "Hiçbir e-posta gönderilemedi. Gmail API izinlerini kontrol et." }, 400, request);
    let archive: any = null, archiveError = "";
    try { archive = await archiveDrive(subject, message, sent); } catch (error) { archiveError = String(error).slice(0, 250); }
    await db("mail_log", { method: "POST", body: JSON.stringify({ kind: "broadcast", url: "", sent_count: sent, created_at: nowIso() }), headers: { Prefer: "return=minimal" } });
    return json({ ok: true, sent, failed, archived: Boolean(archive), archive, archive_error: archiveError }, 200, request);
  }
  if (request.method === "POST" && path === "/api/announce") return json({ error: "Bu uç nokta kullanılmıyor. Sohbette duyuruyu inceleyip açıkça onayla." }, 405, request);
  return json({ error: "API endpoint bulunamadı." }, 404, request);
}

async function oauthCallback(url: URL, request: Request): Promise<Response> {
  const code = url.searchParams.get("code") ?? "";
  const state = url.searchParams.get("state") ?? "";
  const oauthError = url.searchParams.get("error");
  if (oauthError) return htmlPage("Google yetkilendirmesi tamamlanmadı. Uygulamaya dönüp yeniden dene.", 400, request);
  if (!code || !state) return htmlPage("OAuth isteği eksik.", 400, request);
  try {
    const rows = await db(`google_oauth_states?select=state,created_at&state=eq.${encodeURIComponent(state)}`);
    await db(`google_oauth_states?state=eq.${encodeURIComponent(state)}`, { method: "DELETE" });
    const started = rows?.[0] ? Date.parse(rows[0].created_at) : 0;
    if (!started || Date.now() - started > 10 * 60 * 1000) return htmlPage("OAuth isteği geçersiz veya süresi dolmuş. Uygulamadan yeniden başlat.", 400, request);
    if (!googleConfigured()) return htmlPage("Supabase Google OAuth secret ayarları eksik.", 503, request);
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, client_id: clientId(), client_secret: clientSecret(), redirect_uri: redirectUri(), grant_type: "authorization_code" }) });
    const tokenData = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok) throw new Error(`Google token isteği reddedildi (HTTP ${tokenResponse.status}).`);
    const accessToken = String(tokenData.access_token ?? ""), refreshToken = String(tokenData.refresh_token ?? "");
    if (!accessToken) throw new Error("Google erişim anahtarı döndürmedi.");
    const profileResponse = await googleRequest("https://www.googleapis.com/oauth2/v2/userinfo", accessToken);
    const profile = await profileResponse.json();
    const email = String(profile.email ?? "").trim();
    if (!email) throw new Error("Google hesabının e-posta adresini alamadım.");
    const granted = new Set(String(tokenData.scope ?? "").split(/\s+/).filter(Boolean));
    if (googleScopes.some((scope) => !granted.has(scope))) throw new Error("Google hesabına Gmail gönderme ve Drive erişimi için istenen izinlerin tümünü ver.");
    let refresh = refreshToken;
    if (!refresh) {
      const existing = await accountRow();
      if (existing?.email?.toLowerCase() === email.toLowerCase()) refresh = await decryptSecret(existing.encrypted_refresh_token);
    }
    if (!refresh) throw new Error("Google yenileme anahtarı vermedi. Bağlantıyı kaldırıp yeniden yetkilendir ve izinleri onayla.");
    await db("google_oauth_tokens?on_conflict=id", { method: "POST", body: JSON.stringify({ id: 1, email, encrypted_refresh_token: await encryptSecret(refresh), scopes: String(tokenData.scope ?? ""), updated_at: nowIso() }), headers: { Prefer: "resolution=merge-duplicates,return=minimal" } });
    return htmlPage(`Google hesabı ${email} bağlandı. Gmail ve Drive erişimi hazır.`);
  } catch (error) { return htmlPage(String(error).slice(0, 400) || "Google hesabı bağlanamadı.", 502, request); }
}

async function unsubscribe(token: string, request: Request): Promise<Response> {
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(token)) return htmlPage("Abonelik bağlantısı geçersiz.", 400, request);
  if (request.method === "GET") {
    const headers = new Headers({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }); applyCors(headers, request);
    return new Response(`<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Abonelik</title><body style="font:16px system-ui;background:#090909;color:#f7f7f7;padding:40px;text-align:center"><h1>E-posta bildirimlerini durdur</h1><p>Bu e-posta listesinden çıkmak için düğmeye dokun.</p><form method="post"><button style="padding:12px 18px;border:0;border-radius:10px;font:inherit" type="submit">Abonelikten çık</button></form></body></html>`, { headers });
  }
  await db(`members?unsubscribe_token=eq.${encodeURIComponent(token)}`, { method: "DELETE" });
  const headers = new Headers({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }); applyCors(headers, request);
  return new Response("<!doctype html><html lang='tr'><meta charset='utf-8'><title>Abonelikten çıkıldı</title><body><h1>E-posta bildirimleri durduruldu.</h1></body></html>", { headers });
}

Deno.serve(async (request) => {
  try { return await handle(request); }
  catch (error) {
    console.error("Mini Sohbet API error:", error);
    return json({ error: String(error).slice(0, 350) }, 500, request);
  }
});
