import { describe, expect, it } from "vitest";
import { buildDailyPdf, type PdfRow } from "./dailyPdf";

// 27 Nov 2026 — ronde lapangan asli dari foto laporan atasan (21 baris).
// Sebelum perbaikan, PDF ini jadi 2 halaman: tabel di hal. 1, blok "Mengetahui"
// sendirian di hal. 2 (keluhan atasan 30 Nov 2026).
const ROWS_27NOV: PdfRow[] = [
  { date: "2026-11-27", time: "08:30", point_name: "Kantor Pusat", debit_lps: 12.5, pressure_bar: 1.2, is_empty: false },
  { date: "2026-11-27", time: "09:04", point_name: "Dr. Tata", debit_lps: 6.27, pressure_bar: 0.8, is_empty: false },
  { date: "2026-11-27", time: "09:11", point_name: "Cilingga", debit_lps: 7.1, pressure_bar: 0.02, is_empty: false },
  { date: "2026-11-27", time: "09:17", point_name: "Jemb. Mina Tirta", debit_lps: 5.4, pressure_bar: 1.0, is_empty: false },
  { date: "2026-11-27", time: "09:17", point_name: "Jemb. Mina Tirta", debit_lps: 5.4, pressure_bar: 1.0, is_empty: false },
  { date: "2026-11-27", time: "09:28", point_name: "P. Aay", debit_lps: 8.2, pressure_bar: 1.1, is_empty: false },
  { date: "2026-11-27", time: "09:55", point_name: "Samsat", debit_lps: 9.0, pressure_bar: 0.9, is_empty: false },
  { date: "2026-11-27", time: "09:56", point_name: "Prm. Bumi Asri", debit_lps: null, pressure_bar: null, is_empty: true },
  { date: "2026-11-27", time: "09:56", point_name: "Prm. Bumi Asri", debit_lps: null, pressure_bar: null, is_empty: true },
  { date: "2026-11-27", time: "09:57", point_name: "Prm. Cisalak", debit_lps: null, pressure_bar: null, is_empty: true },
  { date: "2026-11-27", time: "10:13", point_name: "Jemb. Simpang Lima", debit_lps: 11.3, pressure_bar: 1.4, is_empty: false },
  { date: "2026-11-27", time: "10:15", point_name: "LP", debit_lps: 4.8, pressure_bar: 0.7, is_empty: false },
  { date: "2026-11-27", time: "10:30", point_name: "Jemb. Parahyangan", debit_lps: 40.7, pressure_bar: 1.0, is_empty: false },
  { date: "2026-11-27", time: "10:43", point_name: "Condong 250", debit_lps: 15.2, pressure_bar: 1.3, is_empty: false },
  { date: "2026-11-27", time: "10:48", point_name: "Condong 200", debit_lps: 14.6, pressure_bar: 1.2, is_empty: false },
  { date: "2026-11-27", time: "10:58", point_name: "SPK", debit_lps: 3.9, pressure_bar: 0.6, is_empty: false },
  { date: "2026-11-27", time: "11:04", point_name: "Hera", debit_lps: 7.7, pressure_bar: 1.0, is_empty: false },
  { date: "2026-11-27", time: "11:07", point_name: "Outlet Gn Tajur", debit_lps: 233.3, pressure_bar: 1.0, is_empty: false },
  { date: "2026-11-27", time: "11:09", point_name: "Bantar", debit_lps: 33.5, pressure_bar: null, is_empty: false },
  { date: "2026-11-27", time: "11:15", point_name: "Rongsok", debit_lps: 2.1, pressure_bar: 0.5, is_empty: false },
  { date: "2026-11-27", time: "11:16", point_name: "Logger Cibeureum", debit_lps: 6.55, pressure_bar: 0.01, is_empty: false },
];

describe("PDF laporan harian", () => {
  it("laporan 27 Nov (21 baris) muat 1 halaman — blok ttd tidak sendirian di hal. 2", () => {
    const doc = buildDailyPdf({
      rows: ROWS_27NOV,
      title: "Laporan data pengukuran",
      subtitle: "Tanggal: 2026-11-27",
      logoData: null,
    });
    expect(doc.getNumberOfPages()).toBe(1);
  });

  it("laporan pendek tetap 1 halaman", () => {
    const doc = buildDailyPdf({
      rows: ROWS_27NOV.slice(0, 3),
      title: "Laporan data pengukuran",
      subtitle: "Tanggal: 2026-11-27",
      logoData: null,
    });
    expect(doc.getNumberOfPages()).toBe(1);
  });

  it("laporan panjang tetap bisa multi-halaman tanpa crash", () => {
    const many: PdfRow[] = Array.from({ length: 60 }, (_, i) => ({
      date: "2026-11-27",
      time: "08:30",
      point_name: `Titik ${i + 1}`,
      debit_lps: 1,
      pressure_bar: 1,
      is_empty: false,
    }));
    const doc = buildDailyPdf({
      rows: many,
      title: "Laporan data pengukuran",
      subtitle: "Semua tanggal",
      logoData: null,
    });
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
  });
});
