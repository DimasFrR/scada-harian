import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import type { PdfRow } from "./dailyPdf";
import { buildDataWorkbook, EXCEL_HEADERS } from "./excel";

const ROWS: PdfRow[] = [
  { date: "2026-11-27", time: "08:30", point_name: "Kantor Pusat", debit_lps: 12.5, pressure_bar: 1.2, is_empty: false },
  { date: "2026-11-27", time: "09:56", point_name: "Prm. Bumi Asri", debit_lps: null, pressure_bar: null, is_empty: true },
  { date: "2026-11-27", time: "11:16", point_name: "Logger Cibeureum", debit_lps: 6.55, pressure_bar: 0.01, is_empty: false },
];

describe("Excel laporan data", () => {
  it("judul + header + data dalam urutan baris yang sama", () => {
    const wb = buildDataWorkbook(XLSX, ROWS, "Laporan data pengukuran", "Tanggal: 2026-11-27");
    const ws = wb.Sheets["Data Pengukuran"];
    expect(ws["A1"].v).toBe("Laporan data pengukuran");
    expect(ws["A2"].v).toBe("Tanggal: 2026-11-27");
    expect(XLSX.utils.sheet_to_json(ws, { header: 1 })[3]).toEqual(EXCEL_HEADERS);
    // baris data mulai baris 5
    expect(ws["A5"].v).toBe("2026-11-27");
    expect(ws["B5"].v).toBe("08:30");
    expect(ws["C5"].v).toBe("Kantor Pusat");
    expect(ws["F6"].v).toBe("KOSONG"); // baris ke-2 data = Prm. Bumi Asri
  });

  it("debit/tekanan berupa ANGKA (bisa di-sum di Excel), KOSONG = sel kosong", () => {
    const wb = buildDataWorkbook(XLSX, ROWS, "Laporan data pengukuran", "Tanggal: 2026-11-27");
    const ws = wb.Sheets["Data Pengukuran"];
    expect(ws["D5"].t).toBe("n");
    expect(ws["D5"].v).toBe(12.5);
    expect(ws["E5"].t).toBe("n");
    expect(ws["E5"].v).toBe(1.2);
    expect(ws["D6"]).toBeUndefined(); // debit KOSONG
    expect(ws["E6"]).toBeUndefined();
  });

  it("workbook bisa ditulis lalu dibaca kembali dengan jumlah baris yang sama", () => {
    const wb = buildDataWorkbook(XLSX, ROWS, "Laporan data pengukuran", "Tanggal: 2026-11-27");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    const back = XLSX.read(buf, { type: "buffer" });
    const rows = XLSX.utils.sheet_to_json(back.Sheets["Data Pengukuran"], { header: 1 });
    expect(rows.length).toBe(ROWS.length + 4); // judul + subjudul + kosong + header
  });
});
