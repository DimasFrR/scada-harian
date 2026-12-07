import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSessionToken,
  createUserSessionToken,
  getSessionUsername,
  isSessionRevokedEdge,
  isValidSession,
  parseSessionToken,
  REMEMBER_ME_MAX_AGE_SECONDS,
  SESSION_MAX_AGE_SECONDS,
  verifyPassword,
} from "./auth";

const SECRET = "rahasia-scada-tirta-sukapura-2026";
const T0 = 1_700_000_000_000; // epoch ms

describe("verifyPassword", () => {
  it("menerima password yang cocok persis", async () => {
    expect(await verifyPassword(SECRET, SECRET)).toBe(true);
  });

  it("menolak password salah dengan panjang sama maupun berbeda", async () => {
    expect(await verifyPassword("salah", SECRET)).toBe(false);
    expect(await verifyPassword(SECRET.slice(0, -1) + "X", SECRET)).toBe(false);
    expect(await verifyPassword("", SECRET)).toBe(false);
  });

  it("menolak jika secret kosong", async () => {
    expect(await verifyPassword("", "")).toBe(false);
  });
});

describe("createSessionToken & isValidSession (kedaluwarsa 8 jam di server)", () => {
  it("menerima token yang masih dalam masa berlaku 8 jam", async () => {
    const token = await createSessionToken(SECRET, T0);
    // 1 detik sebelum kedaluwarsa masih valid.
    const justBeforeExpiry = T0 + (SESSION_MAX_AGE_SECONDS - 1) * 1000;
    expect(await isValidSession(token, SECRET, justBeforeExpiry)).toBe(true);
  });

  it("menolak token curian yang sudah melewati 8 jam meski password belum diganti", async () => {
    const token = await createSessionToken(SECRET, T0);
    const atExpiry = T0 + SESSION_MAX_AGE_SECONDS * 1000;
    const afterExpiry = T0 + (SESSION_MAX_AGE_SECONDS + 3600) * 1000;

    expect(await isValidSession(token, SECRET, atExpiry)).toBe(false);
    expect(await isValidSession(token, SECRET, afterExpiry)).toBe(false);
  });

  it("menolak token jika timestamp exp atau jti dimanipulasi", async () => {
    const token = await createSessionToken(SECRET, T0);
    const [version, expStr, jti, sigHex] = token.split(".");
    const tamperedExp = `${version}.${Number(expStr) + 86400}.${jti}.${sigHex}`;
    const tamperedJti = `${version}.${expStr}.${"f".repeat(32)}.${sigHex}`;
    expect(await isValidSession(tamperedExp, SECRET, T0)).toBe(false);
    expect(await isValidSession(tamperedJti, SECRET, T0)).toBe(false);
  });

  it("menghasilkan jti unik per sesi meski dibuat di detik yang sama", async () => {
    const a = await createSessionToken(SECRET, T0);
    const b = await createSessionToken(SECRET, T0);
    expect(a).not.toBe(b);
    const pa = await parseSessionToken(a, SECRET, T0);
    const pb = await parseSessionToken(b, SECRET, T0);
    expect(pa?.jti).toMatch(/^[0-9a-f]{32}$/);
    expect(pb?.jti).toMatch(/^[0-9a-f]{32}$/);
    expect(pa?.jti).not.toBe(pb?.jti);
  });

  it("menolak token v2 yang jti-nya sudah direvoke meski belum kedaluwarsa", async () => {
    const token = await createSessionToken(SECRET, T0);
    const parsed = await parseSessionToken(token, SECRET, T0);
    expect(parsed).not.toBeNull();
    const revoked = new Set([parsed!.jti]);
    const check = async (jti: string) => revoked.has(jti);
    expect(await isValidSession(token, SECRET, T0, check)).toBe(false);
    // Token lain yang tidak direvoke tetap lolos.
    const other = await createSessionToken(SECRET, T0);
    expect(await isValidSession(other, SECRET, T0, check)).toBe(true);
  });

  it("menolak token jika APP_PASSWORD diganti", async () => {
    const token = await createSessionToken(SECRET, T0);
    expect(await isValidSession(token, "password-baru-2026", T0)).toBe(false);
  });

  it("menolak token v1 statis (64 hex tanpa exp) dan format rusak", async () => {
    const fakeV1 = "a".repeat(64);
    expect(await isValidSession(fakeV1, SECRET, T0)).toBe(false);
    expect(await isValidSession("v2.abc." + "a".repeat(64), SECRET, T0)).toBe(
      false,
    );
    expect(await isValidSession(undefined, SECRET, T0)).toBe(false);
    expect(await isValidSession(null, SECRET, T0)).toBe(false);
  });

  it("menerima token v2 dengan maxAge 24 jam (Remember me)", async () => {
    const token = await createSessionToken(
      SECRET,
      T0,
      REMEMBER_ME_MAX_AGE_SECONDS,
    );
    expect(
      await isValidSession(token, SECRET, T0 + 23 * 3600 * 1000),
    ).toBe(true);
    expect(
      await isValidSession(token, SECRET, T0 + 25 * 3600 * 1000),
    ).toBe(false);
  });
});

describe("createUserSessionToken & isValidSession v3 (akun username)", () => {
  it("menerima token v3 yang masih berlaku dan mengembalikan username-nya", async () => {
    const token = await createUserSessionToken(SECRET, "budi", 3600, T0);
    expect(await isValidSession(token, SECRET, T0 + 1800 * 1000)).toBe(true);
    expect(await getSessionUsername(token, SECRET, T0 + 1800 * 1000)).toBe(
      "budi",
    );
  });

  it("token v3 Remember me 24 jam: valid di jam ke-23, habis di jam ke-25", async () => {
    const token = await createUserSessionToken(
      SECRET,
      "budi.santoso",
      REMEMBER_ME_MAX_AGE_SECONDS,
      T0,
    );
    expect(await getSessionUsername(token, SECRET, T0)).toBe("budi.santoso");
    expect(
      await isValidSession(token, SECRET, T0 + 23 * 3600 * 1000),
    ).toBe(true);
    expect(
      await isValidSession(token, SECRET, T0 + 25 * 3600 * 1000),
    ).toBe(false);
    expect(await getSessionUsername(token, SECRET, T0 + 25 * 3600 * 1000)).toBe(
      null,
    );
  });

  it("menolak token v3 yang username-nya dimanipulasi", async () => {
    const token = await createUserSessionToken(SECRET, "budi", 3600, T0);
    const [version, , expStr, jti, sigHex] = token.split(".");
    const other = await createUserSessionToken(SECRET, "andi", 3600, T0);
    const otherUserB64 = other.split(".")[1];
    const tampered = `${version}.${otherUserB64}.${expStr}.${jti}.${sigHex}`;
    expect(await isValidSession(tampered, SECRET, T0)).toBe(false);
    expect(await getSessionUsername(tampered, SECRET, T0)).toBe(null);
  });

  it("menolak token v3 bila exp/jti dimanipulasi atau secret diganti", async () => {
    const token = await createUserSessionToken(SECRET, "budi", 3600, T0);
    const [version, userB64, expStr, jti, sigHex] = token.split(".");
    const tamperedExp = `${version}.${userB64}.${Number(expStr) + 86400}.${jti}.${sigHex}`;
    const tamperedJti = `${version}.${userB64}.${expStr}.${"f".repeat(32)}.${sigHex}`;
    expect(await isValidSession(tamperedExp, SECRET, T0)).toBe(false);
    expect(await isValidSession(tamperedJti, SECRET, T0)).toBe(false);
    expect(await isValidSession(token, "password-baru-2026", T0)).toBe(false);
  });

  it("menolak token v3 yang jti-nya sudah direvoke", async () => {
    const token = await createUserSessionToken(SECRET, "budi", 3600, T0);
    const parsed = await parseSessionToken(token, SECRET, T0);
    expect(parsed?.username).toBe("budi");
    const revoked = new Set([parsed!.jti]);
    const check = async (jti: string) => revoked.has(jti);
    expect(await isValidSession(token, SECRET, T0, check)).toBe(false);
    expect(await getSessionUsername(token, SECRET, T0, check)).toBe(null);
  });

  it("getSessionUsername mengembalikan null untuk token v2 (tanpa identitas)", async () => {
    const token = await createSessionToken(SECRET, T0);
    expect(await getSessionUsername(token, SECRET, T0)).toBe(null);
  });
});

describe("isSessionRevokedEdge", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const NEON_URL =
    "postgresql://user:pass@ep-demo-1234.us-east-2.aws.neon.tech/neondb?sslmode=require";

  it("mengembalikan true bila Neon HTTP SQL menemukan baris jti", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ rows: [{ "?column?": 1 }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    expect(await isSessionRevokedEdge("a".repeat(32), NEON_URL)).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://ep-demo-1234.us-east-2.aws.neon.tech/sql",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "Neon-Connection-String": NEON_URL,
        }),
      }),
    );
  });

  it("mengembalikan false bila jti tidak ada atau tabel belum dibuat (42P01)", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ rows: [] }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: "42P01" }), { status: 400 }),
      );
    expect(await isSessionRevokedEdge("a".repeat(32), NEON_URL)).toBe(false);
    expect(await isSessionRevokedEdge("a".repeat(32), NEON_URL)).toBe(false);
  });

  it("mengembalikan false tanpa fetch bila DATABASE_URL kosong atau non-Neon", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect(await isSessionRevokedEdge("a".repeat(32), undefined)).toBe(false);
    expect(
      await isSessionRevokedEdge(
        "a".repeat(32),
        "postgres://user:pass@localhost:5432/scada",
      ),
    ).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});