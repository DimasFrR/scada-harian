import { NextRequest, NextResponse } from "next/server";
import {
  REMEMBER_ME_MAX_AGE_SECONDS,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  createUserSessionToken,
  getAppPassword,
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
  createUser,
  findUserByUsername,
  validateSignupInput,
} from "@/lib/users";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

// Daftar akun petugas baru (username = nama, password pilihan sendiri).
// Langsung login setelah daftar, seperti di prototipe. Akun tersimpan
// di tabel `users` (Neon) dengan password hash scrypt — bukan localStorage.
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

  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return NextResponse.json(
      { ok: false, error: "Content-Type harus application/json." },
      { status: 415, headers: NO_STORE_HEADERS },
    );
  }

  // Rate limit yang sama dengan login: cegah borongan pembuatan akun
  // / tebakan username dari satu IP.
  const ip = getClientIp(req.headers);
  const slot = await tryAcquireLoginAttempt(ip);
  if (!slot.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Terlalu banyak percobaan. Coba lagi dalam beberapa menit.",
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
    let username = "";
    let password = "";
    let confirmPassword = "";
    let rememberMe = true;
    try {
      const body: unknown = await req.json();
      if (body === null || typeof body !== "object") {
        return NextResponse.json(
          { ok: false, error: "Permintaan tidak valid." },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      const b = body as Record<string, unknown>;
      if (
        typeof b.username !== "string" ||
        typeof b.password !== "string" ||
        typeof b.confirmPassword !== "string"
      ) {
        return NextResponse.json(
          { ok: false, error: "Permintaan tidak valid." },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      username = b.username;
      password = b.password;
      confirmPassword = b.confirmPassword;
      rememberMe = b.rememberMe !== false;
    } catch {
      return NextResponse.json(
        { ok: false, error: "Permintaan tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const validationError = validateSignupInput(
      username,
      password,
      confirmPassword,
    );
    if (validationError) {
      await recordLoginFailure(ip).catch(() => {});
      return NextResponse.json(
        { ok: false, error: validationError },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const maxAge = rememberMe
      ? REMEMBER_ME_MAX_AGE_SECONDS
      : SESSION_MAX_AGE_SECONDS;

    try {
      const existing = await findUserByUsername(username);
      if (existing) {
        await recordLoginFailure(ip).catch(() => {});
        return NextResponse.json(
          { ok: false, error: "Username ini sudah dipakai." },
          { status: 409, headers: NO_STORE_HEADERS },
        );
      }
      const user = await createUser(username, username, password);
      if (!user) {
        await recordLoginFailure(ip).catch(() => {});
        return NextResponse.json(
          { ok: false, error: "Username ini sudah dipakai." },
          { status: 409, headers: NO_STORE_HEADERS },
        );
      }
      await clearLoginAttempts(ip).catch(() => {});
      const token = await createUserSessionToken(secret, user.username, maxAge);
      const res = NextResponse.json(
        { ok: true, username: user.username },
        { headers: NO_STORE_HEADERS },
      );
      res.cookies.set(SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        ...(rememberMe ? { maxAge } : {}),
        secure: process.env.NODE_ENV === "production",
      });
      return res;
    } catch (e) {
      if (e instanceof DbNotConfigured) {
        return NextResponse.json(
          {
            ok: false,
            error: "Database belum dikonfigurasi di server (DATABASE_URL kosong).",
          },
          { status: 503, headers: NO_STORE_HEADERS },
        );
      }
      throw e;
    }
  } finally {
    await releaseLoginAttempt(ip).catch(() => {});
  }
}
