import { describe, expect, it, beforeEach } from "vitest";
import {
  __getTrackedIpCount,
  __resetLoginAttempts,
  clearLoginAttempts,
  getBlockRemainingSeconds,
  getClientIp,
  isLoginBlocked,
  LOGIN_BLOCK_MS,
  LOGIN_MAX_ATTEMPTS,
  LOGIN_WINDOW_MS,
  normalizeIp,
  recordLoginFailure,
  releaseLoginAttempt,
  tryAcquireLoginAttempt,
} from "./login-rate-limit";

const IP = "203.0.113.7";
const T0 = 1_000_000;

// Tes stateful (DB) butuh DATABASE_URL — di VM ini tidak ada, jadi
// dilewati; tes jalan penuh di environment yang punya DB (dan di production
// lewat endpoint /api/login).
const hasDb = !!process.env.DATABASE_URL;

describe.skipIf(!hasDb)("isLoginBlocked & jendela waktu (butuh DB)", () => {
  beforeEach(async () => {
    await __resetLoginAttempts();
  });

  it("tidak memblokir IP yang belum pernah gagal", async () => {
    expect(await isLoginBlocked(IP, T0)).toBe(false);
  });

  it("tidak memblokir di bawah batas percobaan", async () => {
    for (let i = 0; i < LOGIN_MAX_ATTEMPTS - 1; i++) {
      await recordLoginFailure(IP, T0 + i * 1000);
    }
    expect(await isLoginBlocked(IP, T0 + 60_000)).toBe(false);
  });

  it("memblokir setelah mencapai batas dalam jendela", async () => {
    for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) {
      await recordLoginFailure(IP, T0 + i * 1000);
    }
    expect(await isLoginBlocked(IP, T0 + 60_000)).toBe(true);
    expect(await getBlockRemainingSeconds(IP, T0 + 60_000)).toBeGreaterThan(0);
  });

  it("melepas blok setelah masa blokir lewat dan membersihkan baris", async () => {
    for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) {
      await recordLoginFailure(IP, T0 + i * 1000);
    }
    expect(await isLoginBlocked(IP, T0 + 60_000)).toBe(true);
    expect(
      await isLoginBlocked(IP, T0 + 60_000 + LOGIN_BLOCK_MS + 1000),
    ).toBe(false);
    expect(await __getTrackedIpCount()).toBe(0);
  });

  it("kegagalan lama di luar jendela tidak dihitung saat gagal baru terjadi", async () => {
    // 9 kali gagal di T0, lalu tunggu lewat LOGIN_WINDOW_MS, lalu gagal 1 kali lagi.
    // Tidak boleh langsung terblokir karena 9 kegagalan lama sudah kedaluwarsa.
    for (let i = 0; i < LOGIN_MAX_ATTEMPTS - 1; i++) {
      await recordLoginFailure(IP, T0 + i * 1000);
    }
    const afterWindow = T0 + LOGIN_WINDOW_MS + 60_000;
    await recordLoginFailure(IP, afterWindow);
    expect(await isLoginBlocked(IP, afterWindow + 1000)).toBe(false);
  });

  it("IP lain tidak ikut terblokir", async () => {
    for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) {
      await recordLoginFailure(IP, T0 + i * 1000);
    }
    expect(await isLoginBlocked("198.51.100.9", T0 + 60_000)).toBe(false);
  });
});

describe.skipIf(!hasDb)("clearLoginAttempts (butuh DB)", () => {
  beforeEach(async () => {
    await __resetLoginAttempts();
  });

  it("login berhasil menghapus hitungan sehingga petugas tidak terblokir", async () => {
    for (let i = 0; i < LOGIN_MAX_ATTEMPTS - 1; i++) {
      await recordLoginFailure(IP, T0 + i * 1000);
    }
    await clearLoginAttempts(IP);
    expect(await isLoginBlocked(IP, T0 + 60_000)).toBe(false);
    expect(await __getTrackedIpCount()).toBe(0);

    // Hitungan mulai dari nol lagi.
    for (let i = 0; i < LOGIN_MAX_ATTEMPTS - 1; i++) {
      await recordLoginFailure(IP, T0 + 60_000 + i * 1000);
    }
    expect(await isLoginBlocked(IP, T0 + 120_000)).toBe(false);
  });
});

describe.skipIf(!hasDb)(
  "tryAcquireLoginAttempt & proteksi race condition paralel (butuh DB)",
  () => {
    beforeEach(async () => {
      await __resetLoginAttempts();
    });

    it("menolak burst request paralel yang melebihi LOGIN_MAX_ATTEMPTS", async () => {
      for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) {
        const res = await tryAcquireLoginAttempt(IP, T0);
        expect(res).toEqual({ allowed: true });
      }
      // Request ke-11 paralel ditolak sebelum request 1-10 selesai.
      const blocked = await tryAcquireLoginAttempt(IP, T0);
      expect(blocked.allowed).toBe(false);
      if (!blocked.allowed) {
        expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
      }

      // Setelah semua dilepas tanpa kegagalan, slot kembali terbuka & baris bersih.
      for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) {
        await releaseLoginAttempt(IP, T0);
      }
      expect(await __getTrackedIpCount()).toBe(0);
      expect(await tryAcquireLoginAttempt(IP, T0)).toEqual({ allowed: true });
      await releaseLoginAttempt(IP, T0);
    });

    it("login berhasil saat ada request lain in-flight tetap membersihkan kegagalan tanpa bocor", async () => {
      expect(await tryAcquireLoginAttempt(IP, T0)).toEqual({ allowed: true });
      expect(await tryAcquireLoginAttempt(IP, T0)).toEqual({ allowed: true });
      await recordLoginFailure(IP, T0);
      await clearLoginAttempts(IP);
      await releaseLoginAttempt(IP, T0);
      await releaseLoginAttempt(IP, T0);
      expect(await __getTrackedIpCount()).toBe(0);
      expect(await isLoginBlocked(IP, T0)).toBe(false);
    });

    it("mengelompokkan rotasi alamat IPv6 dalam satu subnet /64 ke bucket yang sama", async () => {
      for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) {
        await recordLoginFailure(`2001:db8:85a3:1::${i + 1}`, T0 + i * 1000);
      }
      // Alamat IPv6 lain dalam subnet /64 yang sama ikut terblokir.
      expect(await isLoginBlocked("2001:db8:85a3:1::ffff", T0 + 60_000)).toBe(
        true,
      );
      // Subnet /64 berbeda tidak ikut terblokir.
      expect(await isLoginBlocked("2001:db8:85a3:2::1", T0 + 60_000)).toBe(
        false,
      );
    });

    it("menyamakan IPv4-mapped IPv6 dengan IPv4 aslinya", async () => {
      for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) {
        await recordLoginFailure(
          i % 2 === 0 ? "203.0.113.7" : "::ffff:203.0.113.7",
          T0 + i * 1000,
        );
      }
      expect(await isLoginBlocked("203.0.113.7", T0 + 60_000)).toBe(true);
    });
  },
);

describe("normalisasi IP & anti-bypass IPv6 / IPv4-mapped", () => {
  it("mengelompokkan rotasi alamat IPv6 dalam satu subnet /64", () => {
    expect(normalizeIp("2001:db8:85a3:1::1")).toBe("2001:0db8:85a3:0001::/64");
    expect(normalizeIp("2001:db8:85a3:1::ffff")).toBe(
      "2001:0db8:85a3:0001::/64",
    );
    expect(normalizeIp("2001:db8:85a3:2::1")).toBe("2001:0db8:85a3:0002::/64");
  });

  it("menyamakan IPv4-mapped IPv6 dengan IPv4 aslinya", () => {
    expect(normalizeIp("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });
});

function headersStub(values: Record<string, string>) {
  return {
    get(name: string) {
      return values[name.toLowerCase()] ?? null;
    },
  };
}

describe("getClientIp", () => {
  it("memprioritaskan x-vercel-forwarded-for jika ada", () => {
    expect(
      getClientIp(
        headersStub({
          "x-vercel-forwarded-for": "198.51.100.42",
          "x-real-ip": "203.0.113.7",
          "x-forwarded-for": "1.2.3.4, 203.0.113.7",
        }),
      ),
    ).toBe("198.51.100.42");
  });

  it("memakai x-real-ip kalau x-vercel-forwarded-for tidak ada", () => {
    expect(
      getClientIp(
        headersStub({
          "x-real-ip": "203.0.113.7",
          "x-forwarded-for": "1.2.3.4, 203.0.113.7",
        }),
      ),
    ).toBe("203.0.113.7");
  });

  it("mengambil entri TERAKHIR x-forwarded-for (entri pertama bisa dipalsukan)", () => {
    expect(
      getClientIp(
        headersStub({ "x-forwarded-for": "1.2.3.4, 198.51.100.9" }),
      ),
    ).toBe("198.51.100.9");
  });

  it("mengembalikan unknown kalau tidak ada header IP", () => {
    expect(getClientIp(headersStub({}))).toBe("unknown");
  });
});
