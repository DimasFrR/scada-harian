// Builder workbook Excel (.xlsx) laporan data pengukuran — supaya laporan bisa
// diedit atasan (keluhan 30 Nov 2026: PDF susah diedit + kepotong ke hal. 2).
// Debit/tekanan ditulis sebagai ANGKA (bukan teks) supaya bisa di-sum/rata-rata
// di Excel; KOSONG ditulis sebagai sel kosong. Judul + header di baris atas,
// data mulai baris 5. XLSX di-pass sebagai argumen supaya komponen bisa
// dynamic-import "xlsx" (tetap di luar bundle awal) — lihat ExcelButton.
import type * as XLSX from "xlsx";
import type { PdfRow } from "./dailyPdf";

export const EXCEL_HEADERS = ["Tanggal", "Jam", "Titik Ukur", "Debit (L/dtk)", "Tekanan (bar)", "Status"];

export function buildDataWorkbook(
  xlsx: typeof XLSX,
  rows: PdfRow[],
  title: string,
  subtitle?: string,
): XLSX.WorkBook {
  const aoa: (string | number | null)[][] = [
    [title],
    [subtitle ?? ""],
    [],
    EXCEL_HEADERS,
    ...rows.map((r) => [
      r.date,
      r.time,
      r.point_name,
      r.debit_lps,
      r.pressure_bar,
      r.is_empty ? "KOSONG" : "Normal",
    ]),
  ];
  const ws = xlsx.utils.aoa_to_sheet(aoa);
  // Judul + subjudul melebar selebar tabel
  ws["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 5 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 5 } },
  ];
  ws["!cols"] = [
    { wch: 12 }, // Tanggal
    { wch: 8 }, // Jam
    { wch: 26 }, // Titik Ukur
    { wch: 14 }, // Debit
    { wch: 14 }, // Tekanan
    { wch: 10 }, // Status
  ];
  const wb = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(wb, ws, "Data Pengukuran");
  return wb;
}
