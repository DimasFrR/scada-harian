// Revokasi sesi server-side di Postgres (tabel `revoked_sessions`).
// Dipanggil saat logout (Node runtime) agar salinan cookie sebelum logout
// tidak lagi bisa dipakai meskipun belum melewati masa berlaku 8/24 jam.
//
// Kalau DATABASE_URL belum dikonfigurasi, modul fail-open (tidak crash)
// konsisten dengan lib/login-rate-limit.ts — rotasi APP_PASSWORD tetap
// berfungsi sebagai kill switch global untuk semua token.

import { DbNotConfigured, query } from "./db";

/** Catat jti sesi ke tabel revokasi lalu bersihkan baris yang sudah
 * melewati expires_at agar tabel tidak tumbuh terus. */
export async function revokeSession(
  jti: string,
  expSeconds: number,
): Promise<void> {
  if (!jti || !Number.isSafeInteger(expSeconds)) return;
  try {
    await query(
      `INSERT INTO revoked_sessions (jti, expires_at)
       VALUES ($1, to_timestamp($2))
       ON CONFLICT (jti) DO NOTHING`,
      [jti, expSeconds],
    );
    await query(`DELETE FROM revoked_sessions WHERE expires_at <= NOW()`);
  } catch (e) {
    if (e instanceof DbNotConfigured) return;
    throw e;
  }
}

/** Cek apakah jti sesi sudah direvoke (dan belum kedaluwarsa).
 * Dipakai di Node runtime / pengujian; middleware Edge memakai
 * `isSessionRevokedEdge` di lib/auth.ts karena driver `pg` hanya jalan di Node. */
export async function isSessionRevoked(jti: string): Promise<boolean> {
  if (!jti) return false;
  try {
    const rows = await query<{ ok: number }>(
      `SELECT 1 AS ok FROM revoked_sessions
        WHERE jti = $1 AND expires_at > NOW()
        LIMIT 1`,
      [jti],
    );
    return rows.length > 0;
  } catch (e) {
    if (e instanceof DbNotConfigured) return false;
    throw e;
  }
}
