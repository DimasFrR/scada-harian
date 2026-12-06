import { describe, expect, it } from "vitest";
import { formatDms, formatNominatimAddress, lonLatToTileFloat } from "./photoMap";

describe("formatDms", () => {
  it("koordinat contoh Setiaratu (referensi Timemark user 6 Des 2026)", () => {
    expect(formatDms(-7.3397, 108.24)).toBe(`7°20'23"S, 108°14'24"E`);
  });
  it("nol dan belahan lain", () => {
    expect(formatDms(0, 0)).toBe(`0°0'0"N, 0°0'0"E`);
    expect(formatDms(51.5074, -0.1278)).toBe(`51°30'27"N, 0°7'40"W`);
  });
  it("pembulatan 60 detik naik ke menit", () => {
    // 10,99999 derajat ~ 10°59'60" -> harus jadi 11°0'0"
    expect(formatDms(10.99999, 0)).toBe(`11°0'0"N, 0°0'0"E`);
  });
});

describe("lonLatToTileFloat", () => {
  it("pusat peta dunia di zoom 0", () => {
    const { x, y } = lonLatToTileFloat(0, 0, 0);
    expect(x).toBeCloseTo(0.5, 6);
    expect(y).toBeCloseTo(0.5, 6);
  });
  it("naik zoom menggandakan koordinat tile", () => {
    const a = lonLatToTileFloat(-7.3397, 108.24, 10);
    const b = lonLatToTileFloat(-7.3397, 108.24, 11);
    expect(b.x).toBeCloseTo(a.x * 2, 6);
    expect(b.y).toBeCloseTo(a.y * 2, 6);
  });
});

describe("formatNominatimAddress", () => {
  it("alamat lengkap ala Setiaratu", () => {
    expect(
      formatNominatimAddress({
        village: "Setiaratu",
        city_district: "Cibeureum",
        city: "Kota Tasikmalaya",
        state: "Jawa Barat",
        postcode: "46196",
        country: "Indonesia",
      }),
    ).toBe("Setiaratu, Kec. Cibeureum, Kota Tasikmalaya, Jawa Barat, 46196");
  });
  it("field kosong -> null, duplikat dibuang", () => {
    expect(formatNominatimAddress({})).toBeNull();
    expect(
      formatNominatimAddress({
        suburb: "Cibeureum",
        city_district: "Cibeureum",
        city: "Kota Tasikmalaya",
      }),
    ).toBe("Kec. Cibeureum, Kota Tasikmalaya");
  });
});
