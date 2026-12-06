// Pembatas percobaan login (rate limit) untuk /api/login & /api/signup.
//
// Aturan: 10 kali salah dalam 5 menit dari satu IP -> diblokir 5 menit
// (respons 429 + header Retry-After). Login yang berhasil menghapus hitungan
// IP itu agar petugas kantor yang salah ketik tidak terkunci saat pemakaian normal.
//
// Penyimpanan: tabel `login_attempts` di Neon Postgres (maintenance 6 Des
// 2026) — menggantikan Map in-memory per instance serverless, yang tidak
// melindungi lintas instance di Vercel. Tiap mutasi jalan dalam satu
// transaksi dengan `SELECT ... FOR UPDATE` supaya burst paralel dari satu
// IP tetap terhitung atomik.
//
// Normalisasi IP & prioritas header dipertahankan dari versi in-memory:
// - IPv4-mapped IPv6 (::ffff:a.b.c.d) dan subnet IPv6 /64 (mencegah bypass rotasi IPv6).
// - Prioritas header x-vercel-forwarded-for -> x-real-ip -> entri terakhir x-forwarded-for.

import { DbNotConfigured, query, withTransaction } from "./db";

export const LOGIN_MAX_ATTEMPTS = 10;
export const LOGIN_WINDOW_MS = 5 * 60 * 1000; // 5 menit
export const LOGIN_BLOCK_MS = 5 * 60 * 1000; // diblokir 5 menit

/** Kalau DB belum dikonfigurasi (DATABASE_URL kosong), rate limit tidak
 * bisa mencatat — fail-open: login tetap jalan (password sendiri yang
 * melindungi), bukan 500. Ini menjaga perilaku lama login password
 * bersama yang tidak butuh DB. Error koneksi lain tetap dilempar. */
function isDbNotConfigured(e: unknown): e is DbNotConfigured {
  return e instanceof DbNotConfigured;
}

type AttemptRow = {
  /** Epoch-ms tiap percobaan gagal yang masih dalam jendela (pg kembalikan BIGINT sebagai string). */
  failures: (string | number)[];
  /** Epoch-ms akhir blokir; 0 = tidak diblokir. */
  blocked_until: string | number;
  /** Jumlah request login yang sedang berjalan paralel untuk IP ini. */
  in_flight: number;
};

export type AcquireResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

/** Normalisasi IP klien:
 * - trim & lowercase
 * - hilangkan kurung siku IPv6 (`[2001:db8::1]`) & zone ID (`%eth0`)
 * - ubah IPv4-mapped IPv6 (`::ffff:203.0.113.7`) ke IPv4 (`203.0.113.7`)
 * - kelompokkan alamat IPv6 ke prefix `/64` agar rotasi alamat dalam 1 subnet
 *   IPv6 tidak bisa mem-bypass rate limit. */
export function normalizeIp(raw: string): string {
  let ip = raw.trim().toLowerCase();
  if (!ip) return "unknown";

  if (ip.startsWith("[") && ip.endsWith("]")) {
    ip = ip.slice(1, -1);
  }
  const zoneIdx = ip.indexOf("%");
  if (zoneIdx !== -1) {
    ip = ip.slice(0, zoneIdx);
  }

  // IPv4-mapped IPv6, misal ::ffff:203.0.113.7
  const mappedPrefix = "::ffff:";
  if (ip.startsWith(mappedPrefix)) {
    const v4 = ip.slice(mappedPrefix.length);
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v4)) {
      return v4;
    }
  }

  // Jika bukan IPv6, kembalikan langsung (IPv4 atau "unknown")
  if (!ip.includes(":")) {
    return ip;
  }

  // Ekspansi IPv6 ke 8 hextet lalu ambil prefix /64 (4 hextet pertama)
  const doubleColonParts = ip.split("::");
  if (doubleColonParts.length > 2) {
    return ip; // format tidak valid, biarkan apa adanya
  }

  const left = doubleColonParts[0]
    ? doubleColonParts[0].split(":").filter(Boolean)
    : [];
  const right =
    doubleColonParts.length === 2 && doubleColonParts[1]
      ? doubleColonParts[1].split(":").filter(Boolean)
      : [];

  let groups: string[];
  if (doubleColonParts.length === 2) {
    const missing = 8 - (left.length + right.length);
    if (missing < 0) return ip;
    groups = [...left, ...Array<string>(missing).fill("0"), ...right];
  } else {
    if (left.length !== 8) return ip;
    groups = left;
  }

  const normalizedPrefix = groups
    .slice(0, 4)
    .map((g) => g.padStart(4, "0"))
    .join(":");
  return `${normalizedPrefix}::/64`;
}

function toMs(v: string | number): number {
  return typeof v === "string" ? Number(v) : v;
}

/** Buang kegagalan di luar jendela; lepas blok yang sudah lewat. */
function pruneRow(
  row: AttemptRow,
  now: number,
): { failures: number[]; blockedUntil: number } {
  let failures = row.failures.map(toMs).filter((t) => now - t < LOGIN_WINDOW_MS);
  let blockedUntil = toMs(row.blocked_until);
  if (blockedUntil > 0 && now >= blockedUntil) {
    blockedUntil = 0;
    failures = [];
  }
  return { failures, blockedUntil };
}

/** Sisa waktu blokir (detik, dibulatkan ke atas); 0 jika tidak diblokir. */
export async function getBlockRemainingSeconds(
  ip: string,
  now = Date.now(),
): Promise<number> {
  const key = normalizeIp(ip);
  let rows: { blocked_until: string | number }[];
  try {
    rows = await query<{ blocked_until: string | number }>(
      "SELECT blocked_until FROM login_attempts WHERE ip = $1",
      [key],
    );
  } catch (e) {
    if (isDbNotConfigured(e)) return 0;
    throw e;
  }
  if (rows.length === 0) return 0;
  const blockedUntil = toMs(rows[0].blocked_until);
  if (blockedUntil <= now) return 0;
  return Math.max(1, Math.ceil((blockedUntil - now) / 1000));
}

/** true kalau IP ini sedang diblokir (terlalu banyak gagal). */
export async function isLoginBlocked(
  ip: string,
  now = Date.now(),
): Promise<boolean> {
  return (await getBlockRemainingSeconds(ip, now)) > 0;
}

/** Reservasi slot percobaan login sebelum operasi async (req.json /
 * verifikasi password) agar burst request paralel tidak bisa melewati
 * batas LOGIN_MAX_ATTEMPTS. Wajib dipasangkan dengan
 * `releaseLoginAttempt(ip)` di blok `finally`. */
export async function tryAcquireLoginAttempt(
  ip: string,
  now = Date.now(),
): Promise<AcquireResult> {
  const key = normalizeIp(ip);
  try {
    return await withTransaction(async (client) => {
    const { rows } = await client.query<AttemptRow>(
      "SELECT failures, blocked_until, in_flight FROM login_attempts WHERE ip = $1 FOR UPDATE",
      [key],
    );
    if (rows.length === 0) {
      await client.query(
        "INSERT INTO login_attempts (ip, failures, blocked_until, in_flight) VALUES ($1, '{}', 0, 1)",
        [key],
      );
      return { allowed: true };
    }
    const { failures, blockedUntil } = pruneRow(rows[0], now);
    const inFlight = rows[0].in_flight;

    if (blockedUntil > now) {
      await client.query(
        "UPDATE login_attempts SET failures = $2, blocked_until = $3 WHERE ip = $1",
        [key, failures, blockedUntil],
      );
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((blockedUntil - now) / 1000),
        ),
      };
    }

    if (failures.length + inFlight >= LOGIN_MAX_ATTEMPTS) {
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(LOGIN_BLOCK_MS / 1000),
      };
    }

    await client.query(
      "UPDATE login_attempts SET failures = $2, blocked_until = $3, in_flight = in_flight + 1 WHERE ip = $1",
      [key, failures, blockedUntil],
    );
    return { allowed: true };
    });
  } catch (e) {
    if (isDbNotConfigured(e)) return { allowed: true };
    throw e;
  }
}

/** Lepas slot percobaan login yang sedang berjalan (panggil di `finally`). */
export async function releaseLoginAttempt(
  ip: string,
  now = Date.now(),
): Promise<void> {
  const key = normalizeIp(ip);
  try {
    await withTransaction(async (client) => {
    const { rows } = await client.query<AttemptRow>(
      "SELECT failures, blocked_until, in_flight FROM login_attempts WHERE ip = $1 FOR UPDATE",
      [key],
    );
    if (rows.length === 0) return;
    const { failures, blockedUntil } = pruneRow(rows[0], now);
    const inFlight = Math.max(0, rows[0].in_flight - 1);
    if (
      failures.length === 0 &&
      blockedUntil === 0 &&
      inFlight === 0
    ) {
      await client.query("DELETE FROM login_attempts WHERE ip = $1", [key]);
      return;
    }
    await client.query(
      "UPDATE login_attempts SET failures = $2, blocked_until = $3, in_flight = $4 WHERE ip = $1",
      [key, failures, blockedUntil, inFlight],
    );
    });
  } catch (e) {
    if (isDbNotConfigured(e)) return;
    throw e;
  }
}

/** Catat satu percobaan gagal. Kalau mencapai batas, IP diblokir. */
export async function recordLoginFailure(
  ip: string,
  now = Date.now(),
): Promise<void> {
  const key = normalizeIp(ip);
  try {
    await withTransaction(async (client) => {
    const { rows } = await client.query<AttemptRow>(
      "SELECT failures, blocked_until, in_flight FROM login_attempts WHERE ip = $1 FOR UPDATE",
      [key],
    );
    if (rows.length === 0) {
      await client.query(
        "INSERT INTO login_attempts (ip, failures, blocked_until, in_flight) VALUES ($1, ARRAY[$2]::bigint[], 0, 0)",
        [key, now],
      );
      return;
    }
    const { failures, blockedUntil } = pruneRow(rows[0], now);
    // Jika sudah diblokir, jangan terus menumpuk array failures.
    if (blockedUntil > now) {
      await client.query(
        "UPDATE login_attempts SET failures = $2, blocked_until = $3 WHERE ip = $1",
        [key, failures, blockedUntil],
      );
      return;
    }
    failures.push(now);
    const nextBlockedUntil =
      failures.length >= LOGIN_MAX_ATTEMPTS
        ? now + LOGIN_BLOCK_MS
        : blockedUntil;
    await client.query(
      "UPDATE login_attempts SET failures = $2, blocked_until = $3 WHERE ip = $1",
      [key, failures, nextBlockedUntil],
    );
    });
  } catch (e) {
    if (isDbNotConfigured(e)) return;
    throw e;
  }
}

/** Hapus hitungan gagal IP ini — dipanggil saat login berhasil. */
export async function clearLoginAttempts(ip: string): Promise<void> {
  const key = normalizeIp(ip);
  try {
    await withTransaction(async (client) => {
    const { rows } = await client.query<{ in_flight: number }>(
      "SELECT in_flight FROM login_attempts WHERE ip = $1 FOR UPDATE",
      [key],
    );
    if (rows.length === 0) return;
    if (rows[0].in_flight > 0) {
      await client.query(
        "UPDATE login_attempts SET failures = '{}', blocked_until = 0 WHERE ip = $1",
        [key],
      );
    } else {
      await client.query("DELETE FROM login_attempts WHERE ip = $1", [key]);
    }
    });
  } catch (e) {
    if (isDbNotConfigured(e)) return;
    throw e;
  }
}

/** Ambil IP klien dari header (sudah dinormalisasi).
 * Urutan prioritas:
 * 1. `x-vercel-forwarded-for` (diset langsung oleh Vercel Edge, tidak bisa dipalsukan klien)
 * 2. `x-real-ip` (diset oleh Vercel / reverse proxy tepercaya)
 * 3. Entri TERAKHIR `x-forwarded-for` (proxy menambahkan IP asli di belakang) */
export function getClientIp(
  headers: { get(name: string): string | null },
): string {
  const vercelForwarded = headers.get("x-vercel-forwarded-for");
  if (vercelForwarded) {
    const parts = vercelForwarded
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const last = parts[parts.length - 1];
    if (last) return normalizeIp(last);
  }

  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return normalizeIp(realIp);

  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const parts = forwarded
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const last = parts[parts.length - 1];
    if (last) return normalizeIp(last);
  }

  return "unknown";
}

/** Hanya untuk tes: jumlah IP yang saat ini tersimpan di DB. */
export async function __getTrackedIpCount(): Promise<number> {
  const rows = await query<{ c: string }>(
    "SELECT COUNT(*)::text AS c FROM login_attempts",
  );
  return Number(rows[0]?.c ?? 0);
}

/** Hanya untuk tes: kosongkan semua hitungan. */
export async function __resetLoginAttempts(): Promise<void> {
  await query("DELETE FROM login_attempts");
}
