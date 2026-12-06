import { describe, expect, it } from "vitest";
import {
  GPS_PERMISSION_DENIED_MESSAGE,
  GPS_TIMEOUT_MS,
  gpsErrorMessage,
} from "./photoGps";

describe("gpsErrorMessage", () => {
  it("pesan berbeda per kode error", () => {
    expect(gpsErrorMessage(1)).toContain("Izin lokasi ditolak");
    expect(gpsErrorMessage(2)).toContain("GPS tidak tersedia di lokasi ini");
    expect(gpsErrorMessage(3)).toContain("kehabisan waktu (10 detik)");
    expect(gpsErrorMessage(99)).toContain("GPS tidak tersedia");
  });

  it("pesan izin ditolak menyebut pengaturan HP dan tombol Coba lagi", () => {
    expect(GPS_PERMISSION_DENIED_MESSAGE).toContain("Pengaturan");
    expect(GPS_PERMISSION_DENIED_MESSAGE).toContain("Coba lagi");
    expect(gpsErrorMessage(1)).toContain("Coba lagi");
  });

  it("tenggat keras 10 detik", () => {
    expect(GPS_TIMEOUT_MS).toBe(10_000);
  });
});
