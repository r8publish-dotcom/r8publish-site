/* r8publish.com worker
   - ไฟล์เว็บทั่วไปส่งจาก assets ตามเดิม (worker รันก่อนเฉพาะ /Mochi/* และ /api/*)
   - /Mochi/ หน้าฟังเสียง: ลิงก์ส่วนตัว ?k=... นับจำนวนครั้ง, ไฟล์เสียงเปิดได้เฉพาะมีบัตรผ่าน (token) จาก /api/mochi/open
   - /api/mochi/admin/* หลังบ้านของบอม ต้องใช้รหัสจาก secret MOCHI_ADMIN (ตั้งใน Cloudflare ไม่อยู่ใน repo)
   ข้อมูลเก็บใน Durable Object (SQLite) ตัวเดียวชื่อ "main" */

import { DurableObject } from "cloudflare:workers";

const AUDIO_RE = /\.(mp3|m4a|aac|wav|ogg|opus|flac)$/i;
const TOKEN_TTL = 3 * 60 * 60;          // บัตรผ่านฟังเสียง 3 ชั่วโมง
const TZ_OFFSET = 7 * 60 * 60 * 1000;   // วันตามเวลาไทย
const MAX_FAILS = 10, FAIL_WINDOW = 15 * 60 * 1000;

let cachedKey = null; // HMAC key (cache ใน memory ของ worker)

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;
    try {
      if (p.startsWith("/api/mochi/")) return await api(req, env, url);
      if (p.startsWith("/Mochi/") && (AUDIO_RE.test(p) || p.startsWith("/Mochi/audio/"))) return await audio(req, env, url);
    } catch (e) {
      return json({ ok: false, error: "server" }, 500);
    }
    return env.ASSETS.fetch(req);
  }
};

function json(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex", ...extra }
  });
}

function store(env) { return env.MOCHI.get(env.MOCHI.idFromName("main")); }

async function hmacKey(env) {
  if (cachedKey) return cachedKey;
  const raw = await store(env).getSecretKey();
  cachedKey = await crypto.subtle.importKey("raw", b64d(raw), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  return cachedKey;
}

function b64e(buf) {
  let s = ""; const a = new Uint8Array(buf);
  for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64d(str) {
  str = str.replace(/-/g, "+").replace(/_/g, "/"); while (str.length % 4) str += "=";
  const s = atob(str); const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}

async function makeToken(env) {
  const exp = Math.floor(Date.now() / 1000) + TOKEN_TTL;
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(env), new TextEncoder().encode("mochi." + exp));
  return { token: exp + "." + b64e(sig), exp };
}
async function checkToken(env, t) {
  if (!t) return false;
  const m = /^(\d{9,12})\.([A-Za-z0-9_-]{20,})$/.exec(t);
  if (!m) return false;
  if (+m[1] < Date.now() / 1000) return false;
  try {
    return await crypto.subtle.verify("HMAC", await hmacKey(env), b64d(m[2]), new TextEncoder().encode("mochi." + m[1]));
  } catch (e) { return false; }
}

async function audio(req, env, url) {
  if (!(await checkToken(env, url.searchParams.get("t")))) {
    return new Response("ต้องเปิดจากหน้าฟังเสียง", { status: 403, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  const clean = new URL(url); clean.search = "";
  const res = await env.ASSETS.fetch(new Request(clean, req));
  const h = new Headers(res.headers);
  h.set("cache-control", "private, max-age=3600");
  h.set("x-robots-tag", "noindex");
  h.set("accept-ranges", "bytes");
  /* iPhone ขอไฟล์เสียงเป็นช่วง (Range) ถ้า assets ส่งมาทั้งไฟล์ ตัดช่วงให้เอง */
  const range = req.headers.get("range");
  const m = range && res.status === 200 && /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (m && (m[1] || m[2])) {
    const buf = await res.arrayBuffer();
    const size = buf.byteLength;
    let start, end;
    if (m[1]) { start = +m[1]; end = m[2] ? Math.min(+m[2], size - 1) : size - 1; }
    else { start = Math.max(0, size - +m[2]); end = size - 1; }
    if (start >= size || start > end) {
      h.set("content-range", "bytes */" + size); h.delete("content-length");
      return new Response(null, { status: 416, headers: h });
    }
    h.set("content-range", "bytes " + start + "-" + end + "/" + size);
    h.set("content-length", String(end - start + 1));
    return new Response(req.method === "HEAD" ? null : buf.slice(start, end + 1), { status: 206, headers: h });
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

async function api(req, env, url) {
  const p = url.pathname;
  const s = store(env);
  if (p === "/api/mochi/open" && req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    const k = typeof body.k === "string" ? body.k.slice(0, 64) : "";
    const r = await s.open(k, Date.now());
    if (!r.ok) return json(r);
    const t = await makeToken(env);
    return json({ ...r, token: t.token, exp: t.exp });
  }
  if (p.startsWith("/api/mochi/admin/")) {
    if (req.method !== "POST") return json({ ok: false, error: "method" }, 405);
    const ip = req.headers.get("cf-connecting-ip") || "?";
    if (await s.tooManyFails(ip, Date.now())) return json({ ok: false, error: "locked" }, 429);
    const auth = await adminOk(env, req.headers.get("authorization"));
    if (auth !== true) {
      if (auth === "nosecret") return json({ ok: false, error: "nosecret" }, 503);
      await s.addFail(ip, Date.now());
      return json({ ok: false, error: "auth" }, 401);
    }
    const body = await req.json().catch(() => ({}));
    const act = p.slice("/api/mochi/admin/".length);
    if (act === "list") return json(await s.list(Date.now()));
    if (act === "create") return json(await s.create(body, Date.now()));
    if (act === "toggle") return json(await s.setDisabled(String(body.k || ""), !!body.disabled));
    if (act === "lock") return json(await s.setLock(!!body.lock));
    if (act === "login") return json({ ok: true });
    return json({ ok: false, error: "unknown" }, 404);
  }
  return json({ ok: false, error: "notfound" }, 404);
}

async function adminOk(env, header) {
  const secret = env.MOCHI_ADMIN;
  if (!secret || String(secret).length < 8) return "nosecret";
  const m = /^Bearer (.+)$/.exec(header || "");
  if (!m) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(m[1])), crypto.subtle.digest("SHA-256", enc.encode(String(secret)))]);
  return crypto.subtle.timingSafeEqual(a, b);
}

/* ---------- วันที่ตามเวลาไทย ---------- */
function thDay(ms) { return new Date(ms + TZ_OFFSET).toISOString().slice(0, 10); }
function thDate(ms) {
  const d = new Date(ms + TZ_OFFSET);
  const mon = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."][d.getUTCMonth()];
  return d.getUTCDate() + " " + mon;
}


export class MochiStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS links(
      k TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL,
      n INTEGER, days INTEGER, perday INTEGER,
      created INTEGER NOT NULL, first_open INTEGER, last_open INTEGER,
      used INTEGER NOT NULL DEFAULT 0, day TEXT, day_used INTEGER NOT NULL DEFAULT 0,
      disabled INTEGER NOT NULL DEFAULT 0)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS fails(ip TEXT, ts INTEGER)`);
  }

  setting(key) { const r = this.sql.exec("SELECT value FROM settings WHERE key=?", key).toArray(); return r.length ? r[0].value : null; }
  setSetting(key, v) { this.sql.exec("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", key, v); }

  getSecretKey() {
    let k = this.setting("hmac");
    if (!k) { k = b64e(crypto.getRandomValues(new Uint8Array(32))); this.setSetting("hmac", k); }
    return k;
  }

  /* สถานะของลิงก์ ณ เวลานี้ (ยังไม่นับ) */
  view(row, now) {
    const v = { name: row.name, type: row.type };
    if (row.disabled) return { ...v, allowed: false, reason: "disabled" };
    if (row.type === "total") {
      const left = Math.max(0, row.n - row.used);
      return { ...v, allowed: left > 0, left, total: row.n, reason: left > 0 ? null : "used" };
    }
    // trial: ไม่จำกัด X วันนับจากเปิดครั้งแรก แล้ววันละ Y ครั้ง
    const start = row.first_open || now;
    const until = start + row.days * 86400000;
    if (now < until) return { ...v, allowed: true, unlimited: true, until, untilText: thDate(until - 1), perday: row.perday, days: row.days, started: !!row.first_open };
    const usedToday = row.day === thDay(now) ? row.day_used : 0;
    const left = Math.max(0, row.perday - usedToday);
    return { ...v, allowed: left > 0, perday: row.perday, leftToday: left, reason: left > 0 ? null : "today" };
  }

  open(k, now) {
    const lock = this.setting("lock") === "1";
    if (!k) return lock ? { ok: false, reason: "locked" } : { ok: true, anon: true };
    const rows = this.sql.exec("SELECT * FROM links WHERE k=?", k).toArray();
    if (!rows.length) return { ok: false, reason: "badlink" };
    const row = rows[0];
    const v = this.view(row, now);
    if (!v.allowed) return { ok: false, ...v };
    const today = thDay(now);
    const dayUsed = row.day === today ? row.day_used + 1 : 1;
    this.sql.exec("UPDATE links SET used=used+1, day=?, day_used=?, last_open=?, first_open=COALESCE(first_open, ?) WHERE k=?", today, dayUsed, now, now, k);
    const after = this.view(this.sql.exec("SELECT * FROM links WHERE k=?", k).toArray()[0], now);
    return { ok: true, ...after, allowed: true, reason: null };
  }

  create(b, now) {
    const name = String(b.name || "").trim().slice(0, 40);
    if (!name) return { ok: false, error: "name" };
    const type = b.type === "trial" ? "trial" : "total";
    const n = Math.floor(+b.n), days = Math.floor(+b.days), perday = Math.floor(+b.perday);
    if (type === "total" && !(n >= 1 && n <= 100000)) return { ok: false, error: "n" };
    if (type === "trial" && !(days >= 1 && days <= 3650 && perday >= 1 && perday <= 1000)) return { ok: false, error: "rule" };
    const abc = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let k;
    do {
      const r = crypto.getRandomValues(new Uint8Array(12));
      k = Array.from(r, x => abc[x % abc.length]).join("");
    } while (this.sql.exec("SELECT 1 FROM links WHERE k=?", k).toArray().length);
    this.sql.exec("INSERT INTO links(k,name,type,n,days,perday,created) VALUES(?,?,?,?,?,?,?)",
      k, name, type, type === "total" ? n : null, type === "trial" ? days : null, type === "trial" ? perday : null, now);
    return { ok: true, k };
  }

  list(now) {
    const rows = this.sql.exec("SELECT * FROM links ORDER BY created DESC LIMIT 1000").toArray();
    return {
      ok: true, lock: this.setting("lock") === "1",
      links: rows.map(r => ({ k: r.k, name: r.name, type: r.type, n: r.n, days: r.days, perday: r.perday, created: r.created,
        first_open: r.first_open, last_open: r.last_open, used: r.used, disabled: !!r.disabled, view: this.view(r, now) }))
    };
  }

  setDisabled(k, d) {
    this.sql.exec("UPDATE links SET disabled=? WHERE k=?", d ? 1 : 0, k);
    return { ok: true };
  }
  setLock(lock) { this.setSetting("lock", lock ? "1" : "0"); return { ok: true, lock }; }

  tooManyFails(ip, now) {
    this.sql.exec("DELETE FROM fails WHERE ts<?", now - FAIL_WINDOW);
    return this.sql.exec("SELECT COUNT(*) AS c FROM fails WHERE ip=?", ip).toArray()[0].c >= MAX_FAILS;
  }
  addFail(ip, now) { this.sql.exec("INSERT INTO fails(ip,ts) VALUES(?,?)", ip, now); }
}
