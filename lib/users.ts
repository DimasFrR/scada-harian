// Akun petugas: login username + password (maintenance 6 Des 2026,
// port dari prototipe). Password disimpan sebagai hash scrypt
// (Node `crypto.scrypt`), TIDAK PERNAH plaintext.
// Dipakai HANYA di API route (runtime Node) — jangan diimpor middleware Edge.
import { randomBytes, scrypt as scryptCb } from "node:crypto";
import { query } from "./db";
import { USERNAME_PATTERN } from "./auth";

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

/** scrypt async via callback API (promisify() @types/node tidak
 * menerima argumen options ke-4 pada tipenya). */
function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(
      password,
      salt,
      SCRYPT_KEYLEN,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P },
      (err, derived) => {
        if (err) reject(err);
        else resolve(derived);
      },
    );
  });
}

export const MIN_USERNAME_LENGTH = 3;
export const MAX_USERNAME_LENGTH = 32;
export const MIN_PASSWORD_LENGTH = 6;
export const MAX_PASSWORD_LENGTH = 128;

/** Username "dimas" dicadangkan untuk login lama pemilik (username Dimas +
 * password bersama APP_PASSWORD, seperti di prototipe) — tidak bisa
 * didaftar siapa pun, supaya login Dimas yang sekarang tidak bisa
 * dibajak/ditiban akun baru. */
export const RESERVED_USERNAMES = ["dimas"];

export interface UserRow {
  id: number;
  username: string;
  display_name: string;
  password_hash: string;
  created_at: string;
}

/** Normalisasi username: trim + lowercase (unik tanpa peduli huruf besar/kecil). */
export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Validasi input sign-up. Mengembalikan pesan error (Indonesia) atau null
 * kalau lolos. Aturan disamakan dengan prototipe: username = nama,
 * password pilihan sendiri + konfirmasi. */
export function validateSignupInput(
  usernameRaw: string,
  password: string,
  confirmPassword: string,
): string | null {
  const username = normalizeUsername(usernameRaw);
  if (!username) return "Isi username (nama) dulu.";
  if (
    username.length < MIN_USERNAME_LENGTH ||
    username.length > MAX_USERNAME_LENGTH
  ) {
    return `Username minimal ${MIN_USERNAME_LENGTH} huruf, maksimal ${MAX_USERNAME_LENGTH} huruf.`;
  }
  if (!USERNAME_PATTERN.test(username)) {
    return "Username hanya boleh huruf, angka, titik, garis bawah (_), dan strip (-), diawali huruf/angka.";
  }
  if (RESERVED_USERNAMES.includes(username)) {
    return "Username ini sudah dipakai.";
  }
  if (!password) return "Isi password dulu.";
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password minimal ${MIN_PASSWORD_LENGTH} karakter.`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Password maksimal ${MAX_PASSWORD_LENGTH} karakter.`;
  }
  if (password !== confirmPassword) {
    return "Konfirmasi password tidak cocok.";
  }
  return null;
}

/** Hash password: "scrypt$<saltHex>$<hashHex>". Salt acak 16 byte per akun. */
export async function hashUserPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

/** Verifikasi password terhadap hash scrypt. Format tak dikenal = false. */
export async function verifyUserPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, saltHex, hashHex] = parts;
  if (!/^[0-9a-f]{32}$/.test(saltHex) || !/^[0-9a-f]{128}$/.test(hashHex)) {
    return false;
  }
  try {
    const hash = await scryptAsync(password, Buffer.from(saltHex, "hex"));
    const expected = Buffer.from(hashHex, "hex");
    if (hash.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < hash.length; i++) diff |= hash[i] ^ expected[i];
    return diff === 0;
  } catch {
    return false;
  }
}

export async function findUserByUsername(
  usernameRaw: string,
): Promise<UserRow | null> {
  const username = normalizeUsername(usernameRaw);
  const rows = await query<UserRow>(
    "SELECT id, username, display_name, password_hash, created_at FROM users WHERE username = $1",
    [username],
  );
  return rows[0] ?? null;
}

/** Buat akun baru. Mengembalikan null kalau username sudah dipakai
 * (race dilindungi UNIQUE constraint — tangkap 23505). */
export async function createUser(
  usernameRaw: string,
  displayNameRaw: string,
  password: string,
): Promise<UserRow | null> {
  const username = normalizeUsername(usernameRaw);
  const displayName = displayNameRaw.trim() || username;
  const passwordHash = await hashUserPassword(password);
  try {
    const rows = await query<UserRow>(
      `INSERT INTO users (username, display_name, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, username, display_name, password_hash, created_at`,
      [username, displayName, passwordHash],
    );
    return rows[0] ?? null;
  } catch (e) {
    // 23505 = unique_violation (username sudah ada).
    if (
      typeof e === "object" &&
      e !== null &&
      (e as { code?: unknown }).code === "23505"
    ) {
      return null;
    }
    throw e;
  }
}
