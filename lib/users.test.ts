import { describe, expect, it } from "vitest";
import {
  createUser,
  findUserByUsername,
  hashUserPassword,
  normalizeUsername,
  validateSignupInput,
  verifyUserPassword,
} from "./users";

// Tes DB (createUser/findUserByUsername) butuh DATABASE_URL — di VM ini
// tidak ada, jadi dilewati; tes jalan penuh di environment yang punya DB.
const hasDb = !!process.env.DATABASE_URL;

describe("normalizeUsername", () => {
  it("trim + lowercase", () => {
    expect(normalizeUsername("  Budi Santoso ")).toBe("budi santoso");
  });
});

describe("validateSignupInput", () => {
  it("lolos untuk username + password + konfirmasi yang cocok", () => {
    expect(validateSignupInput("Budi", "rahasia123", "rahasia123")).toBe(null);
  });

  it("menolak username kosong / terlalu pendek / karakter ilegal", () => {
    expect(validateSignupInput("", "rahasia123", "rahasia123")).not.toBe(null);
    expect(validateSignupInput("ab", "rahasia123", "rahasia123")).not.toBe(null);
    expect(validateSignupInput("budi!", "rahasia123", "rahasia123")).not.toBe(
      null,
    );
    expect(
      validateSignupInput("budi santoso", "rahasia123", "rahasia123"),
    ).not.toBe(null);
  });

  it("menerima titik, garis bawah, dan strip di username", () => {
    expect(
      validateSignupInput("budi.santoso-1", "rahasia123", "rahasia123"),
    ).toBe(null);
    expect(validateSignupInput("budi_s", "rahasia123", "rahasia123")).toBe(
      null,
    );
  });

  it("menolak username 'dimas' yang dicadangkan untuk pemilik", () => {
    expect(validateSignupInput("Dimas", "rahasia123", "rahasia123")).toBe(
      "Username ini sudah dipakai.",
    );
    expect(validateSignupInput("DIMAS", "rahasia123", "rahasia123")).toBe(
      "Username ini sudah dipakai.",
    );
  });

  it("menolak password pendek dan konfirmasi yang tidak cocok", () => {
    expect(validateSignupInput("budi", "abc", "abc")).not.toBe(null);
    expect(validateSignupInput("budi", "rahasia123", "rahasia124")).toBe(
      "Konfirmasi password tidak cocok.",
    );
  });
});

describe("hashUserPassword & verifyUserPassword", () => {
  it("hash bisa diverifikasi, password salah ditolak", async () => {
    const hash = await hashUserPassword("rahasia123");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(await verifyUserPassword("rahasia123", hash)).toBe(true);
    expect(await verifyUserPassword("rahasia124", hash)).toBe(false);
    expect(await verifyUserPassword("", hash)).toBe(false);
  });

  it("dua hash password yang sama berbeda (salt acak)", async () => {
    const a = await hashUserPassword("rahasia123");
    const b = await hashUserPassword("rahasia123");
    expect(a).not.toBe(b);
    expect(await verifyUserPassword("rahasia123", a)).toBe(true);
    expect(await verifyUserPassword("rahasia123", b)).toBe(true);
  });

  it("menolak format hash tak dikenal", async () => {
    expect(await verifyUserPassword("x", "bukan-hash")).toBe(false);
    expect(await verifyUserPassword("x", "scrypt$zz$zz")).toBe(false);
  });
});

describe.skipIf(!hasDb)("createUser & findUserByUsername (butuh DB)", () => {
  it("membuat akun dan menemukannya lagi (case-insensitive)", async () => {
    const username = `tes-${Date.now()}`;
    const created = await createUser(username, "Tes Akun", "rahasia123");
    expect(created).not.toBe(null);
    expect(created?.username).toBe(username);
    const found = await findUserByUsername(username.toUpperCase());
    expect(found?.id).toBe(created?.id);
    expect(
      await verifyUserPassword("rahasia123", found!.password_hash),
    ).toBe(true);
    // Username sama tidak bisa dibuat dua kali.
    expect(await createUser(username, "Tes Akun", "rahasia123")).toBe(null);
  });
});
