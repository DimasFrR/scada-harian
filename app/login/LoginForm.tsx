"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";

// Kartu login ↔ sign-up yang bergeser (port dari prototipe, 24 Nov 2026):
// panel navy di atas bergeser mengikuti mode, form ikut bergeser.
// - Masuk: username + password akun petugas, ATAU kosongkan username untuk
//   login lama dengan password bersama (APP_PASSWORD) — tetap jalan.
// - Daftar: username = nama + password pilihan sendiri + konfirmasi;
//   akun benar-benar dibuat di server (tabel users) dan langsung login.
// - Remember me (default tercentang): sesi 24 jam; tanpa centang, sesi
//   berakhir saat browser ditutup.
export default function LoginForm({ notConfigured }: { notConfigured: boolean }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const search = useSearchParams();
  const next = search.get("next") || "/";

  function goNext() {
    // Navigasi penuh (bukan router.push): cookie sesi yang baru diset
    // dijamin ikut terkirim pada request dokumen berikutnya, jadi
    // middleware langsung mengenali sesi dan tidak melempar balik ke
    // halaman login.
    window.location.href = next;
  }

  async function submitLogin(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: username.trim() === "" ? undefined : username,
          password,
          rememberMe,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        goNext();
      } else {
        setError(data.error || "Username atau password salah.");
      }
    } catch {
      setError("Tidak bisa terhubung ke server. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  async function submitSignup(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          password,
          confirmPassword,
          rememberMe,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        goNext();
      } else {
        setError(data.error || "Pendaftaran gagal.");
      }
    } catch {
      setError("Tidak bisa terhubung ke server. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  function switchMode(nextMode: "login" | "signup") {
    setError("");
    setMode(nextMode);
  }

  return (
    <div className="card login-card">
      <div style={{ textAlign: "center", marginBottom: 8 }}>
        <img src="/logo.png" alt="Logo Tirta Sukapura" width={84} height={84} style={{ borderRadius: "50%" }} />
      </div>
      <h1>Login SCADA Harian</h1>
      <p className="lead">Perumda Air Minum Tirta Sukapura</p>
      {notConfigured ? (
        <div className="notice">
          Password login belum diatur di server (env var <b>APP_PASSWORD</b> kosong).
          Minta admin mengatur APP_PASSWORD di Vercel, lalu buka lagi halaman ini.
        </div>
      ) : (
        <>
          {/* Saklar geser Masuk / Daftar — panel navy ikut bergeser. */}
          <div className="auth-switch" role="tablist" aria-label="Masuk atau daftar">
            <span
              className={`auth-switch-pill${mode === "signup" ? " right" : ""}`}
              aria-hidden="true"
            />
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              className={mode === "login" ? "active" : ""}
              onClick={() => switchMode("login")}
            >
              Masuk
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "signup"}
              className={mode === "signup" ? "active" : ""}
              onClick={() => switchMode("signup")}
            >
              Daftar
            </button>
          </div>

          <div className="auth-slider">
            <div
              className="auth-track"
              style={{ transform: mode === "signup" ? "translateX(-50%)" : "translateX(0)" }}
            >
              <form className="auth-panel" onSubmit={submitLogin}>
                <label htmlFor="username">Username</label>
                <input
                  id="username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Nama akun petugas"
                  autoComplete="username"
                />
                <label htmlFor="password">Password</label>
                <input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan password"
                  autoComplete="current-password"
                  required
                />
                <div className="check-row">
                  <input
                    id="rememberMe"
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                  />
                  <label htmlFor="rememberMe">Remember me</label>
                </div>
                {error && mode === "login" && <div className="error">{error}</div>}
                <div style={{ marginTop: 16 }}>
                  <button className="btn btn-block" type="submit" disabled={busy}>
                    {busy ? "Memeriksa..." : "Masuk"}
                  </button>
                </div>
                <p className="hint">
                  Belum punya akun? Pindah ke tab Daftar. Kosongkan username
                  untuk login lama dengan password bersama.
                </p>
              </form>

              <form className="auth-panel" onSubmit={submitSignup}>
                <label htmlFor="su-username">Username (nama)</label>
                <input
                  id="su-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Nama, contoh: Budi"
                  autoComplete="username"
                  required
                />
                <label htmlFor="su-password">Password</label>
                <input
                  id="su-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password pilihan sendiri (min. 6 karakter)"
                  autoComplete="new-password"
                  required
                />
                <label htmlFor="su-confirm">Konfirmasi password</label>
                <input
                  id="su-confirm"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Ulangi password"
                  autoComplete="new-password"
                  required
                />
                <div className="check-row">
                  <input
                    id="su-rememberMe"
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                  />
                  <label htmlFor="su-rememberMe">Remember me</label>
                </div>
                {error && mode === "signup" && <div className="error">{error}</div>}
                <div style={{ marginTop: 16 }}>
                  <button className="btn btn-block" type="submit" disabled={busy}>
                    {busy ? "Mendaftarkan..." : "Daftar & Masuk"}
                  </button>
                </div>
                <p className="hint">
                  Akun tersimpan di server dan langsung bisa dipakai login.
                  Username tidak bisa dipakai orang lain.
                </p>
              </form>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
