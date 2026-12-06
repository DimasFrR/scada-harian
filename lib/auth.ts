// Sesi login berbasis HMAC stateless dengan masa berlaku (exp) yang diverifikasi di server.
// Format cookie: "v2.<exp_epoch_seconds>.<hmac_sha256_hex>"
// Signature = HMAC-SHA256(APP_PASSWORD, "scada-harian-session:v2.<exp_epoch_seconds>")
//
// Berfungsi di Edge runtime (middleware) maupun Node runtime (API routes)
// karena memakai Web Crypto (globalThis.crypto.subtle).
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

/** Buat token sesi stateless dengan timestamp kedaluwarsa yang ditandatangani
 * HMAC-SHA256. maxAgeSeconds default 8 jam; isi 24 jam untuk "Remember me". */
export async function createSessionToken(
  secret: string,
  nowMs = Date.now(),
  maxAgeSeconds: number = SESSION_MAX_AGE_SECONDS,
): Promise<string> {
  const expSeconds = Math.floor(nowMs / 1000) + maxAgeSeconds;
  const payload = `${SESSION_VERSION}.${expSeconds}`;
  const sigHex = await signSessionPayload(secret, payload);
  return `${payload}.${sigHex}`;
}

/** Buat token sesi akun username+password (v3): "v3.<username_b64url>.<exp>.<hmac>".
 * Username (sudah dinormalisasi lowercase) ikut ditandatangani. */
export async function createUserSessionToken(
  secret: string,
  username: string,
  maxAgeSeconds: number = SESSION_MAX_AGE_SECONDS,
  nowMs = Date.now(),
): Promise<string> {
  const expSeconds = Math.floor(nowMs / 1000) + maxAgeSeconds;
  const payload = `${USER_SESSION_VERSION}.${encodeUsername(username)}.${expSeconds}`;
  const sigHex = await signSessionPayload(secret, payload);
  return `${payload}.${sigHex}`;
}

/** Alias kompatibilitas mundur — gunakan `createSessionToken` untuk kode baru. */
export const expectedSessionToken = createSessionToken;

/** Verifikasi format token, masa berlaku `exp` di sisi server, dan tanda tangan
 * HMAC secara constant-time. Token lama tanpa `exp` (v1) otomatis ditolak.
 * Menerima v2 (login password bersama) dan v3 (akun username+password). */
export async function isValidSession(
  cookieValue: string | undefined | null,
  secret: string | undefined,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!cookieValue || !secret) return false;
  const parts = cookieValue.split(".");
  const version = parts[0];

  if (version === SESSION_VERSION) {
    if (parts.length !== 3) return false;
    const [, expStr, sigHex] = parts;
    if (!/^\d{1,12}$/.test(expStr)) return false;
    if (!/^[0-9a-f]{64}$/.test(sigHex)) return false;
    const expSeconds = Number(expStr);
    if (!Number.isSafeInteger(expSeconds)) return false;
    const nowSeconds = Math.floor(nowMs / 1000);
    if (nowSeconds >= expSeconds) return false;
    const expectedSig = await signSessionPayload(secret, `${version}.${expStr}`);
    return constantTimeEqualStrings(sigHex, expectedSig);
  }

  if (version === USER_SESSION_VERSION) {
    if (parts.length !== 4) return false;
    const [, userB64, expStr, sigHex] = parts;
    if (decodeUsername(userB64) === null) return false;
    if (!/^\d{1,12}$/.test(expStr)) return false;
    if (!/^[0-9a-f]{64}$/.test(sigHex)) return false;
    const expSeconds = Number(expStr);
    if (!Number.isSafeInteger(expSeconds)) return false;
    const nowSeconds = Math.floor(nowMs / 1000);
    if (nowSeconds >= expSeconds) return false;
    const expectedSig = await signSessionPayload(
      secret,
      `${version}.${userB64}.${expStr}`,
    );
    return constantTimeEqualStrings(sigHex, expectedSig);
  }

  return false;
}

/** Username dari token sesi v3 yang valid; null untuk token v2 (login
 * password bersama, tanpa identitas) atau token tidak valid. */
export async function getSessionUsername(
  cookieValue: string | undefined | null,
  secret: string | undefined,
  nowMs = Date.now(),
): Promise<string | null> {
  if (!cookieValue || !secret) return null;
  const parts = cookieValue.split(".");
  if (parts[0] !== USER_SESSION_VERSION || parts.length !== 4) return null;
  if (!(await isValidSession(cookieValue, secret, nowMs))) return null;
  return decodeUsername(parts[1]);
}

export function getAppPassword(): string | undefined {
  const v = process.env.APP_PASSWORD;
  return v && v.trim() !== "" ? v : undefined;
}