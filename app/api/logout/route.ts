import { NextRequest, NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  getAppPassword,
  parseSessionToken,
} from "@/lib/auth";
import { revokeSession } from "@/lib/session-revocation";

// Logout HANYA via POST. Sebelumnya ini GET, dan tombol "Keluar" adalah
// <Link href="/api/logout"> — Next.js me-prefetch link itu begitu tampil
// di layar, sehingga sesi langsung terhapus sendiri beberapa detik setelah
// login. Itulah penyebab sebenarnya "tiap balik mesti login ulang":
// bukan cookie yang tidak tersimpan, melainkan logout yang terpanggil
// otomatis oleh prefetch. GET kini ditolak (405) supaya prefetch apa pun
// tidak bisa menghapus sesi lagi.
//
// Revokasi server-side: jti token yang sedang logout dicatat ke tabel
// `revoked_sessions` (sekaligus membersihkan entri revokasi yang sudah
// kedaluwarsa), sehingga salinan cookie sebelum logout ditolak di middleware.
// Bila DATABASE_URL kosong atau non-Neon, rotasi APP_PASSWORD tetap menjadi
// kill switch global untuk semua sesi.
//
// PERHATIAN: cookie sesi dihapus dengan atribut yang SAMA PERSIS seperti
// saat login (app/api/login/route.ts): httpOnly, sameSite lax, path /,
// secure di production. Kalau atributnya beda, browser (Chrome/WebView)
// tidak menganggap itu cookie yang sama — cookie Secure lama TIDAK
// tertimpa oleh Set-Cookie non-Secure, jadi sesi tetap hidup dan habis
// logout user langsung dilempar balik ke dashboard. Itu bug 23 Nov 2026.
export async function POST(req: NextRequest) {
  const secret = getAppPassword();
  const cookieValue = req.cookies.get(SESSION_COOKIE)?.value;
  if (secret && cookieValue) {
    const parsed = await parseSessionToken(cookieValue, secret);
    if (parsed) {
      // Best-effort: kegagalan DB sementara tidak boleh menghalangi penghapusan cookie.
      await revokeSession(parsed.jti, parsed.expSeconds).catch((e) => {
        console.error("[logout] Gagal mencatat revokasi sesi:", e);
      });
    }
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    secure: process.env.NODE_ENV === "production",
  });
  return res;
}

export async function GET(req: NextRequest) {
  return NextResponse.json(
    { ok: false, error: "Gunakan tombol Keluar (POST) untuk logout." },
    { status: 405 },
  );
}
