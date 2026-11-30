// Builder workbook Excel (.xlsx) laporan data pengukuran — format surat resmi
// seperti PDF: kop + logo + tabel + 2 blok ttd (Mengetahui / Diketahui Oleh),
// supaya atasan bisa langsung print/edit tanpa tampilan "polos" (keluhan user
// 30 Nov 2026). Pakai ExcelJS (bukan SheetJS) karena butuh styling: bold,
// rata tengah, warna header, border, gambar logo, dan print setup.
// Debit/tekanan ditulis sebagai ANGKA (bisa di-sum di Excel); KOSONG = sel kosong.
// ExcelJS di-pass sebagai argumen supaya komponen bisa dynamic-import "exceljs"
// (tetap di luar bundle awal) — lihat ExcelButton.
import type * as ExcelJS from "exceljs";
import type { PdfRow } from "./dailyPdf";
import { SIGNER_LEFT, SIGNER_RIGHT, wibDateLine } from "./signers";

export const EXCEL_HEADERS = ["Tanggal", "Jam", "Titik Ukur", "Debit (L/dtk)", "Tekanan (bar)", "Status"];

// Baris layout (1-based): 1 kop nama, 2 kop kabupaten, 3 judul, 4 subjudul,
// 5 "Data Pengukuran (N baris)", 6 header tabel, 7.. data, lalu blok ttd.
const HEADER_ROW = 6;

export function buildDataWorkbook(
  exceljs: typeof ExcelJS,
  rows: PdfRow[],
  title: string,
  subtitle?: string,
  logoBuffer?: ArrayBuffer | null,
): ExcelJS.Workbook {
  const wb = new exceljs.Workbook();
  wb.creator = "SCADA Harian Tirta Sukapura";
  const ws = wb.addWorksheet("Data Pengukuran");

  ws.columns = [
    { key: "date", width: 12 },
    { key: "time", width: 8 },
    { key: "point", width: 26 },
    { key: "debit", width: 14 },
    { key: "pressure", width: 14 },
    { key: "status", width: 10 },
  ];

  const center: Partial<ExcelJS.Alignment> = { horizontal: "center", vertical: "middle" };
  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: "thin" },
    left: { style: "thin" },
    bottom: { style: "thin" },
    right: { style: "thin" },
  };
  const merge = (range: string) => ws.mergeCells(range);

  // --- Kop surat ---
  if (logoBuffer) {
    try {
      const imageId = wb.addImage({ buffer: logoBuffer, extension: "png" });
      ws.addImage(imageId, { tl: { col: 0, row: 0 }, ext: { width: 52, height: 52 } });
    } catch {
      /* laporan tetap jalan tanpa logo */
    }
  }
  merge("A1:F1");
  const kop1 = ws.getCell("A1");
  kop1.value = "PERUMDA AIR MINUM TIRTA SUKAPURA";
  kop1.font = { bold: true, size: 14 };
  kop1.alignment = center;
  merge("A2:F2");
  const kop2 = ws.getCell("A2");
  kop2.value = "KABUPATEN TASIKMALAYA";
  kop2.font = { bold: true, size: 11 };
  kop2.alignment = center;
  // garis kop (seperti garis ganda di PDF — satu garis tebal cukup di Excel)
  for (let c = 1; c <= 6; c++) {
    ws.getCell(2, c).border = { bottom: { style: "medium" } };
  }
  ws.getRow(1).height = 28;
  ws.getRow(2).height = 20;

  // --- Judul laporan ---
  merge("A3:F3");
  const t = ws.getCell("A3");
  t.value = title;
  t.font = { bold: true, size: 12 };
  t.alignment = center;
  merge("A4:F4");
  const st = ws.getCell("A4");
  st.value = subtitle ?? "";
  st.font = { size: 10 };
  st.alignment = center;

  // --- Tabel data ---
  const label = ws.getCell("A5");
  label.value = `Data Pengukuran (${rows.length} baris)`;
  label.font = { bold: true, size: 11 };
  const headRow = ws.getRow(HEADER_ROW);
  EXCEL_HEADERS.forEach((h, i) => {
    const cell = headRow.getCell(i + 1);
    cell.value = h;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0E7490" } };
    cell.alignment = center;
    cell.border = thinBorder;
  });
  rows.forEach((r, i) => {
    const row = ws.getRow(HEADER_ROW + 1 + i);
    const vals: (string | number | null)[] = [
      r.date,
      r.time,
      r.point_name,
      r.debit_lps,
      r.pressure_bar,
      r.is_empty ? "KOSONG" : "Normal",
    ];
    vals.forEach((v, j) => {
      const cell = row.getCell(j + 1);
      if (v !== null) cell.value = v;
      cell.border = thinBorder;
    });
    // angka pakai format desimal supaya tampil "6,12" di locale Indonesia
    row.getCell(4).numFmt = "#,##0.00";
    row.getCell(5).numFmt = "#,##0.00";
  });

  // --- Dua blok tanda tangan (seperti PDF; ditandatangani manual setelah print) ---
  const sigStart = HEADER_ROW + 1 + rows.length + 1; // 1 baris kosong setelah tabel
  const leftRange = (r: number) => `A${r}:C${r}`;
  const rightRange = (r: number) => `D${r}:F${r}`;
  const signerCell = (range: string, value: string, bold = false, underline = false) => {
    merge(range);
    const cell = ws.getCell(range.split(":")[0]);
    cell.value = value;
    cell.font = { bold, underline, size: 10 };
    cell.alignment = { ...center, wrapText: true };
    return cell;
  };
  // baris tanggal (kanan) — kiri dikosongkan supaya sejajar seperti PDF
  signerCell(leftRange(sigStart), "");
  signerCell(rightRange(sigStart), wibDateLine());
  signerCell(leftRange(sigStart + 1), SIGNER_LEFT.head);
  signerCell(rightRange(sigStart + 1), SIGNER_RIGHT.head);
  signerCell(leftRange(sigStart + 2), SIGNER_LEFT.role);
  signerCell(rightRange(sigStart + 2), SIGNER_RIGHT.role);
  ws.getRow(sigStart + 2).height = 28;
  // ruang kosong buat tanda tangan manual (~21mm)
  ws.getRow(sigStart + 3).height = 30;
  ws.getRow(sigStart + 4).height = 30;
  signerCell(leftRange(sigStart + 5), SIGNER_LEFT.name, true, true);
  signerCell(rightRange(sigStart + 5), SIGNER_RIGHT.name, true, true);
  signerCell(leftRange(sigStart + 6), SIGNER_LEFT.nup);
  signerCell(rightRange(sigStart + 6), SIGNER_RIGHT.nup);

  // --- Print ---
  // (Dulu header dibekukan/freeze supaya kop + judul kolom diam saat scroll —
  //  user 30 Nov 2026 minta dilepas, "kek biasanya": semua baris ikut ke-scroll.)
  ws.pageSetup = {
    orientation: "portrait",
    paperSize: 9, // A4
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: "1:6",
  };
  return wb;
}
