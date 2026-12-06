import { NextRequest, NextResponse } from "next/server";
import {
  REMEMBER_ME_MAX_AGE_SECONDS,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  createSessionToken,
  createUserSessionToken,
  getAppPassword,
  verifyPassword,
} from "@/lib/auth";
import { DbNotConfigured } from "@/lib/db";
import {
  clearLoginAttempts,
  getClientIp,
  recordLoginFailure,
  releaseLoginAttempt,
  tryAcquireLoginAttempt,
} from "@/lib/login-rate-limit";
import {
  findUserByUsername,
  normalizeUsername,
  verifyUserPassword,
} from "@/lib/users";

const MAX_PASSWORD_LENGTH = 1024;
const MAX_USERNAME_LENGTH = 64;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

type LoginBody = {
  password?: unknown;
  username?: unknown;
  rememberMe?: unknown;
};

function setSessionCookie(
  res: NextResponse,
  token: string,
  rememberMe: boolean,
  maxAgeSeconds: number,
): void {
  // Remember me dicentang -> cookie bertahan 24 jam (maxAge).
  // Tidak dicentang -> cookie sesi: habis saat browser ditutup
  // (tanpa maxAge); tokennya sendiri tetap dibatasi 8 jam di server.
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    ...(rememberMe ? { maxAge: maxAgeSeconds } : {}),
    secure: process.env.NODE_ENV === "production",
  });
}

export async function POST(req: NextRequest) {
  const secret = getAppPassword();
  if (!secret) {
    return NextResponse.json(
      {
        ok: false,
        error: "Password login belum diatur di server (APP_PASSWORD kosong).",
      },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  // Tolak permintaan non-JSON untuk mencegah Login CSRF lewat HTML <form> sederhana.
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return NextResponse.json(
      { ok: false, error: "Content-Type harus application/json." },
      { status: 415, headers: NO_STORE_HEADERS },
    );
  }

  // Batasi percobaan login (termasuk proteksi race condition burst paralel):
  // 10x salah dalam 5 menit dari satu IP -> 429 + Retry-After.
  // Rate limit berbasis DB (tabel login_attempts); kalau DATABASE_URL
  // kosong, modul fail-open (login tetap jalan, lihat lib/login-rate-limit.ts).
  const ip = getClientIp(req.headers);
  const slot = await tryAcquireLoginAttempt(ip);
  if (!slot.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Terlalu banyak percobaan login yang salah. Coba lagi dalam beberapa menit.",
      },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(slot.retryAfterSeconds),
        },
      },
    );
  }

  try {
    let body: LoginBody;
    try {
      const parsed: unknown = await req.json();
      if (parsed === null || typeof parsed !== "object") {
        return NextResponse.json(
          { ok: false, error: "Permintaan tidak valid." },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      body = parsed as LoginBody;
    } catch {
      return NextResponse.json(
        { ok: false, error: "Permintaan tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const rememberMe = body.rememberMe === true;
    const maxAge = rememberMe
      ? REMEMBER_ME_MAX_AGE_SECONDS
      : SESSION_MAX_AGE_SECONDS;

    // Batasi panjang input untuk mencegah CPU DoS saat hashing payload raksasa.
    if (
      typeof body.password !== "string" ||
      body.password.length > MAX_PASSWORD_LENGTH
    ) {
      return NextResponse.json(
        { ok: false, error: "Permintaan tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    const password = body.password;

    // --- Login username + password (akun petugas, sign-up di /api/signup).
    // Username kosong = login lama password bersama (tanpa username).
    if (typeof body.username === "string" && body.username.trim() !== "") {
      if (body.username.length > MAX_USERNAME_LENGTH) {
        return NextResponse.json(
          { ok: false, error: "Permintaan tidak valid." },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      const username = normalizeUsername(body.username);
      let ok = false;
      let token: string | null = null;
      let dbDown = false;
      try {
        const user = await findUserByUsername(username);
        if (user) {
          ok = await verifyUserPassword(password, user.password_hash);
        } else if (username === "dimas") {
          // Kompatibilitas prototipe: username 'Dimas' + password bersama
          // yang lama tetap bisa masuk meski belum daftar akun.
          ok = await verifyPassword(password, secret);
        }
      } catch (e) {
        // DB tidak terjangkau: login username tidak bisa diperiksa.
        // Login password bersama (tanpa username) tidak butuh DB dan
        // tetap jalan — jadi jangan jatuhkan seluruh route di sini.
        if (e instanceof DbNotConfigured) dbDown = true;
        else throw e;
      }
      if (dbDown) {
        return NextResponse.json(
          {
            ok: false,
            error: "Database belum dikonfigurasi di server (DATABASE_URL kosong).",
          },
          { status: 503, headers: NO_STORE_HEADERS },
        );
      }
      if (!ok) {
        // Pencatatan rate limit bersifat best-effort: kegagalan tulis
        // tidak boleh mengubah jawaban login.
        await recordLoginFailure(ip).catch(() => {});
        return NextResponse.json(
          { ok: false, error: "Username atau password salah." },
          { status: 401, headers: NO_STORE_HEADERS },
        );
      }
      token = await createUserSessionToken(secret, username, maxAge);
      await clearLoginAttempts(ip).catch(() => {});
      const res = NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
      setSessionCookie(res, token, rememberMe, maxAge);
      return res;
    }

    // --- Login lama: password bersama saja (APP_PASSWORD). Tetap jalan,
    // tidak berubah: sesi 8 jam (atau 24 jam bila Remember me dicentang).
    const valid = await verifyPassword(password, secret);
    if (!valid) {
      await recordLoginFailure(ip).catch(() => {});
      return NextResponse.json(
        { ok: false, error: "Password salah." },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }

    await clearLoginAttempts(ip).catch(() => {});
    const token = await createSessionToken(secret, Date.now(), maxAge);
    const res = NextResponse.json(
      { ok: true },
      { headers: NO_STORE_HEADERS },
    );
    setSessionCookie(res, token, rememberMe, maxAge);
    return res;
  } finally {
    // Lepas slot rate limit (best-effort — kalau DB sempat mati,
    // jangan sampai finally ini menutupi respons login).
    await releaseLoginAttempt(ip).catch(() => {});
  }
}
