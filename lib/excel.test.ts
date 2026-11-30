import * as ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import type { PdfRow } from "./dailyPdf";
import { buildDataWorkbook, EXCEL_HEADERS } from "./excel";

// PNG 1x1 transparan — pengganti logo asli di tes.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const ROWS: PdfRow[] = [
  { date: "2026-11-27", time: "08:30", point_name: "Kantor Pusat", debit_lps: 12.5, pressure_bar: 1.2, is_empty: false },
  { date: "2026-11-27", time: "09:56", point_name: "Prm. Bumi Asri", debit_lps: null, pressure_bar: null, is_empty: true },
  { date: "2026-11-27", time: "11:16", point_name: "Logger Cibeureum", debit_lps: 6.55, pressure_bar: 0.01, is_empty: false },
];

function allText(wb: ExcelJS.Workbook): string[] {
  const out: string[] = [];
  wb.eachSheet((ws) => {
    ws.eachRow((row) => {
      row.eachCell((cell) => {
        if (typeof cell.value === "string") out.push(cell.value);
      });
    });
  });
  return out;
}

describe("Excel laporan data (format surat resmi)", () => {
  it("kop surat + judul + subjudul di baris atas", () => {
    const wb = buildDataWorkbook(ExcelJS, ROWS, "Laporan data pengukuran", "Tanggal: 2026-11-27", TINY_PNG);
    const ws = wb.getWorksheet("Data Pengukuran")!;
    expect(ws.getCell("A1").value).toBe("PERUMDA AIR MINUM TIRTA SUKAPURA");
    expect(ws.getCell("A2").value).toBe("KABUPATEN TASIKMALAYA");
    expect(ws.getCell("A3").value).toBe("Laporan data pengukuran");
    expect(ws.getCell("A4").value).toBe("Tanggal: 2026-11-27");
    expect(ws.getCell("A5").value).toBe("Data Pengukuran (3 baris)");
  });

  it("logo tertanam bila buffer diberikan, tidak ada bila tidak", () => {
    const withLogo = buildDataWorkbook(ExcelJS, ROWS, "Laporan data pengukuran", "Tanggal: 2026-11-27", TINY_PNG);
    expect(withLogo.getWorksheet("Data Pengukuran")!.getImages()).toHaveLength(1);
    const noLogo = buildDataWorkbook(ExcelJS, ROWS, "Laporan data pengukuran", "Tanggal: 2026-11-27");
    expect(noLogo.getWorksheet("Data Pengukuran")!.getImages()).toHaveLength(0);
  });

  it("header + data dalam urutan baris yang sama, debit berupa ANGKA", () => {
    const wb = buildDataWorkbook(ExcelJS, ROWS, "Laporan data pengukuran", "Tanggal: 2026-11-27", TINY_PNG);
    const ws = wb.getWorksheet("Data Pengukuran")!;
    const head = ws.getRow(6);
    expect(EXCEL_HEADERS.map((_, i) => head.getCell(i + 1).value)).toEqual(EXCEL_HEADERS);
    // data mulai baris 7
    expect(ws.getCell("A7").value).toBe("2026-11-27");
    expect(ws.getCell("B7").value).toBe("08:30");
    expect(ws.getCell("C7").value).toBe("Kantor Pusat");
    expect(typeof ws.getCell("D7").value).toBe("number");
    expect(ws.getCell("D7").value).toBe(12.5);
    expect(ws.getCell("F8").value).toBe("KOSONG");
    expect(ws.getCell("D8").value).toBeNull(); // debit KOSONG = sel kosong
    expect(ws.getCell("E8").value).toBeNull();
  });

  it("blok Mengetahui / Diketahui Oleh + nama + NUP ada di bawah tabel", () => {
    const wb = buildDataWorkbook(ExcelJS, ROWS, "Laporan data pengukuran", "Tanggal: 2026-11-27", TINY_PNG);
    const text = allText(wb);
    expect(text).toContain("Mengetahui,");
    expect(text).toContain("Diketahui Oleh,");
    expect(text).toContain("Kepala Bagian Transmisi dan Distribusi");
    expect(text).toContain("Kepala Sub Bagian Pengendalian Kehilangan Air");
    expect(text).toContain("CECEP WENDI SETIADI, S.IP");
    expect(text).toContain("JONI KUSWARA, S.Sos");
    expect(text).toContain("NUP 0221");
    expect(text).toContain("NUP 0304");
    expect(text.some((t) => t.startsWith("Tasikmalaya, "))).toBe(true);
  });

  it("tidak ada freeze panes — semua baris ikut ke-scroll (permintaan user 30 Nov 2026)", () => {
    const wb = buildDataWorkbook(ExcelJS, ROWS, "Laporan data pengukuran", "Tanggal: 2026-11-27", TINY_PNG);
    const ws = wb.getWorksheet("Data Pengukuran")!;
    expect(ws.views).toEqual([]);
  });

  it("workbook bisa ditulis lalu dibaca kembali dengan jumlah baris yang sama", async () => {
    const wb = buildDataWorkbook(ExcelJS, ROWS, "Laporan data pengukuran", "Tanggal: 2026-11-27", TINY_PNG);
    const buf = await wb.xlsx.writeBuffer();
    const back = new ExcelJS.Workbook();
    await back.xlsx.load(buf as ArrayBuffer);
    const ws = back.getWorksheet("Data Pengukuran")!;
    expect(ws.getCell("A7").value).toBe("2026-11-27");
    expect(ws.getCell("C9").value).toBe("Logger Cibeureum");
    expect(allText(back)).toContain("Mengetahui,");
  });
});
