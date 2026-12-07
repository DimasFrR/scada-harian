// Sesi login berbasis HMAC dengan masa berlaku (exp) + pengenal unik (jti)
// yang diverifikasi di server serta mendukung revokasi saat logout.
// Format cookie:
//   v2 (password bersama): "v2.<exp_epoch_seconds>.<jti_hex>.<hmac_sha256_hex>"
//   v3 (akun username):    "v3.<username_b64url>.<exp_epoch_seconds>.<jti_hex>.<hmac_sha256_hex>"
// Token v2/v3 lama tanpa <jti> tetap diterima sampai habis masa berlakunya
// (agar pengguna aktif saat deploy tidak langsung terlempar) dan tetap bisa
// direvoke saat logout memakai kunci fallback "legacy:<hmac>".
//
// Revokasi server-side: saat logout, `jti` disimpan di tabel Postgres
// `revoked_sessions` (lihat lib/session-revocation.ts) dan dicek di middleware
// lewat Neon HTTP SQL (`isSessionRevokedEdge`). Bila DATABASE_URL kosong atau
// memakai Postgres non-Neon tanpa endpoint HTTP SQL, logout hanya menghapus
// cookie browser — rotasi APP_PASSWORD tetap menjadi kill switch global yang
// langsung membatalkan semua token sesi (termasuk salinan sebelum logout).
//
// Berfungsi di Edge runtime (middleware) maupun Node runtime (API routes)
// karena hanya memakai Web Crypto (globalThis.crypto) dan fetch standar.
// Password TIDAK PERNAH ditulis di kode — hanya dari env var APP_PASSWORD.

export const SESSION_COOKIE = "scada_session";
/** Sesi login berlaku 8 jam (satu hari kerja), diverifikasi di server lewat
 * claim `exp` yang ditandatangani HMAC sekaligus `maxAge` pada cookie. */
export const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;
/** Sesi "Remember me" (dicentang di form login): 24 jam, sesuai koreksi
 * user 2 Des 2026 ("sehari az 1x24jam cukup"). Tanpa centang, cookie jadi
 * cookie sesi (habis saat browser ditutup) dan token tetap dibatasi 8 jam. */
export const REMEMBER_ME_MAX_AGE_SECONDS = 24 * 60 * 60;

const SESSION_VERSION = "v2";
/** Token akun username+password: "v3.<username_b64url>.<exp>.<hmac>".
 * Username ikut ditandatangani HMAC supaya tidak bisa diganti. */
const USER_SESSION_VERSION = "v3";
const SESSION_DOMAIN = "scada-harian-session";

/** Username boleh huruf/angka kecil, garis bawah, strip, dan titik. */
export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;

/** base64url tanpa padding (aman dipakai di antara titik pemisah token). */
function encodeUsername(username: string): string {
  return btoa(username).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeUsername(encoded: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
  try {
    const padded = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
    return USERNAME_PATTERN.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function constantTimeEqualStrings(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function signSessionPayload(
  secret: string,
  payload: string,
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    enc.encode(`${SESSION_DOMAIN}:${payload}`),
  );
  return toHex(sig);
}

/** Bandingkan password input dengan secret secara constant-time tanpa
 * membocorkan panjang password (keduanya di-hash SHA-256 ke 32 byte tetap). */
export async function verifyPassword(
  input: string,
  secret: string,
): Promise<boolean> {
  if (!secret) return false;
  const enc = new TextEncoder();
  const [inputDigest, secretDigest] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(input)),
    crypto.subtle.digest("SHA-256", enc.encode(secret)),
  ]);
  return constantTimeEqualBytes(
    new Uint8Array(inputDigest),
    new Uint8Array(secretDigest),
  );
}

const JTI_PATTERN = /^[0-9a-f]{32}$/;

/** Pengenal unik sesi (128-bit acak, 32 karakter hex) untuk revokasi saat logout. */
function generateJti(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return toHex(bytes.buffer);
}

export interface ParsedSession {
  version: "v2" | "v3";
  /** Pengenal revokasi: `jti` acak 32-hex untuk token baru, atau `legacy:<sig>` untuk token lama tanpa jti. */
  jti: string;
  expSeconds: number;
  username: string | null;
}

export type RevocationChecker = (jti: string) => Promise<boolean>;

/** Buat token sesi dengan timestamp kedaluwarsa & jti yang ditandatangani
 * HMAC-SHA256. maxAgeSeconds default 8 jam; isi 24 jam untuk "Remember me". */
export async function createSessionToken(
  secret: string,
  nowMs = Date.now(),
  maxAgeSeconds: number = SESSION_MAX_AGE_SECONDS,
): Promise<string> {
  const expSeconds = Math.floor(nowMs / 1000) + maxAgeSeconds;
  const jti = generateJti();
  const payload = `${SESSION_VERSION}.${expSeconds}.${jti}`;
  const sigHex = await signSessionPayload(secret, payload);
  return `${payload}.${sigHex}`;
}

/** Buat token sesi akun username+password (v3): "v3.<username_b64url>.<exp>.<jti>.<hmac>".
 * Username dan jti ikut ditandatangani. */
export async function createUserSessionToken(
  secret: string,
  username: string,
  maxAgeSeconds: number = SESSION_MAX_AGE_SECONDS,
  nowMs = Date.now(),
): Promise<string> {
  const expSeconds = Math.floor(nowMs / 1000) + maxAgeSeconds;
  const jti = generateJti();
  const payload = `${USER_SESSION_VERSION}.${encodeUsername(username)}.${expSeconds}.${jti}`;
  const sigHex = await signSessionPayload(secret, payload);
  return `${payload}.${sigHex}`;
}

/** Alias kompatibilitas mundur — gunakan `createSessionToken` untuk kode baru. */
export const expectedSessionToken = createSessionToken;

/** Verifikasi format, masa berlaku `exp`, dan tanda tangan HMAC secara
 * constant-time, lalu kembalikan metadata sesi (termasuk `jti` untuk revokasi).
 * Mengembalikan null bila token rusak, kedaluwarsa, atau tanda tangan tidak cocok. */
export async function parseSessionToken(
  cookieValue: string | undefined | null,
  secret: string | undefined,
  nowMs = Date.now(),
): Promise<ParsedSession | null> {
  if (!cookieValue || !secret) return null;
  const parts = cookieValue.split(".");
  const version = parts[0];
  const nowSeconds = Math.floor(nowMs / 1000);

  if (version === SESSION_VERSION) {
    let expStr: string;
    let jti: string;
    let sigHex: string;
    let payload: string;

    if (parts.length === 4) {
      [, expStr, jti, sigHex] = parts;
      if (!JTI_PATTERN.test(jti)) return null;
      payload = `${version}.${expStr}.${jti}`;
    } else if (parts.length === 3) {
      // Kompatibilitas mundur untuk cookie v2 lama sebelum penambahan jti.
      [, expStr, sigHex] = parts;
      jti = `legacy:${sigHex}`;
      payload = `${version}.${expStr}`;
    } else {
      return null;
    }

    if (!/^\d{1,12}$/.test(expStr)) return null;
    if (!/^[0-9a-f]{64}$/.test(sigHex)) return null;
    const expSeconds = Number(expStr);
    if (!Number.isSafeInteger(expSeconds)) return null;
    if (nowSeconds >= expSeconds) return null;
    const expectedSig = await signSessionPayload(secret, payload);
    if (!constantTimeEqualStrings(sigHex, expectedSig)) return null;
    return { version: SESSION_VERSION, jti, expSeconds, username: null };
  }

  if (version === USER_SESSION_VERSION) {
    let userB64: string;
    let expStr: string;
    let jti: string;
    let sigHex: string;
    let payload: string;

    if (parts.length === 5) {
      [, userB64, expStr, jti, sigHex] = parts;
      if (!JTI_PATTERN.test(jti)) return null;
      payload = `${version}.${userB64}.${expStr}.${jti}`;
    } else if (parts.length === 4) {
      // Kompatibilitas mundur untuk cookie v3 lama sebelum penambahan jti.
      [, userB64, expStr, sigHex] = parts;
      jti = `legacy:${sigHex}`;
      payload = `${version}.${userB64}.${expStr}`;
    } else {
      return null;
    }

    const username = decodeUsername(userB64);
    if (username === null) return null;
    if (!/^\d{1,12}$/.test(expStr)) return null;
    if (!/^[0-9a-f]{64}$/.test(sigHex)) return null;
    const expSeconds = Number(expStr);
    if (!Number.isSafeInteger(expSeconds)) return null;
    if (nowSeconds >= expSeconds) return null;
    const expectedSig = await signSessionPayload(secret, payload);
    if (!constantTimeEqualStrings(sigHex, expectedSig)) return null;
    return { version: USER_SESSION_VERSION, jti, expSeconds, username };
  }

  return null;
}

/** Verifikasi format token, masa berlaku `exp` di sisi server, tanda tangan
 * HMAC secara constant-time, dan (bila `isRevoked` diberikan) status revokasi
 * server-side di tabel `revoked_sessions`. Token lama tanpa `exp` (v1) ditolak. */
export async function isValidSession(
  cookieValue: string | undefined | null,
  secret: string | undefined,
  nowMs = Date.now(),
  isRevoked?: RevocationChecker,
): Promise<boolean> {
  const parsed = await parseSessionToken(cookieValue, secret, nowMs);
  if (!parsed) return false;
  if (isRevoked) {
    if (await isRevoked(parsed.jti)) return false;
  }
  return true;
}

/** Username dari token sesi v3 yang valid; null untuk token v2 (login
 * password bersama, tanpa identitas) atau token tidak valid/direvoke. */
export async function getSessionUsername(
  cookieValue: string | undefined | null,
  secret: string | undefined,
  nowMs = Date.now(),
  isRevoked?: RevocationChecker,
): Promise<string | null> {
  const parsed = await parseSessionToken(cookieValue, secret, nowMs);
  if (!parsed || parsed.version !== USER_SESSION_VERSION || !parsed.username) {
    return null;
  }
  if (isRevoked) {
    if (await isRevoked(parsed.jti)) return null;
  }
  return parsed.username;
}

/** Cek revokasi `jti` dari Edge runtime (middleware) lewat Neon HTTP SQL API
 * tanpa dependensi tambahan dan tanpa driver TCP `pg`.
 * - Hanya aktif bila DATABASE_URL mengarah ke Neon / Vercel Postgres
 *   (`*.neon.tech` atau `*.vercel-storage.com`).
 * - Bila DATABASE_URL kosong, non-Neon, tabel belum dibuat (`42P01`), atau
 *   Neon tidak terjangkau sementara: fail-open (false) agar petugas tidak
 *   terkunci; rotasi APP_PASSWORD tetap menjadi kill switch global. */
export async function isSessionRevokedEdge(
  jti: string,
  dbUrl: string | undefined = process.env.DATABASE_URL,
): Promise<boolean> {
  if (!jti || !dbUrl) return false;
  let host: string;
  try {
    host = new URL(dbUrl).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (!host.endsWith(".neon.tech") && !host.endsWith(".vercel-storage.com")) {
    return false;
  }
  try {
    const res = await fetch(`https://${host}/sql`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Neon-Connection-String": dbUrl,
      },
      body: JSON.stringify({
        query:
          "SELECT 1 FROM revoked_sessions WHERE jti = $1 AND expires_at > NOW() LIMIT 1",
        params: [jti],
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as {
        code?: string;
      } | null;
      // 42P01 = tabel revoked_sessions belum dibuat (belum ada sesi yang pernah logout).
      if (errBody?.code === "42P01") return false;
      console.error("[auth] Gagal cek revoked_sessions di Edge:", res.status);
      return false;
    }
    const data = (await res.json().catch(() => null)) as {
      rows?: unknown[];
    } | null;
    return Array.isArray(data?.rows) && data.rows.length > 0;
  } catch (e) {
    console.error("[auth] Error cek revoked_sessions di Edge:", e);
    return false;
  }
}

export function getAppPassword(): string | undefined {
  const v = process.env.APP_PASSWORD;
  return v && v.trim() !== "" ? v : undefined;
}