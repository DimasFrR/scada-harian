// Builder PDF laporan harian — dipisah dari tombol supaya bisa dites di Node
// (jumlah halaman untuk laporan 27 Nov: 21 baris harus muat 1 halaman).
// Dipakai components/PdfButton.tsx (download) — logika layout HANYA di sini.
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { formatNum } from "./alarms";
import { SIGNER_LEFT, SIGNER_RIGHT, wibDateLine } from "./signers";

export interface PdfRow {
  date: string;
  time: string;
  point_name: string;
  debit_lps: number | null;
  pressure_bar: number | null;
  is_empty: boolean;
}

export interface PdfAlarm {
  point_name: string;
  level: "critical" | "warning";
  reasons: string[];
}

const LEFT_HEAD = SIGNER_LEFT.head;
const LEFT_ROLE = SIGNER_LEFT.role;
const LEFT_NAME = SIGNER_LEFT.name;
const LEFT_NUP = SIGNER_LEFT.nup;
const RIGHT_HEAD = SIGNER_RIGHT.head;
const RIGHT_ROLE = SIGNER_RIGHT.role;
const RIGHT_NAME = SIGNER_RIGHT.name;
const RIGHT_NUP = SIGNER_RIGHT.nup;

/** Bangun dokumen PDF laporan data pengukuran (A4 portrait). Mengembalikan
 *  doc — pemanggil yang menyimpan (doc.save) supaya fungsi ini murni. */
export function buildDailyPdf(opts: {
  rows: PdfRow[];
  title: string;
  subtitle?: string;
  logoData: string | null;
}): jsPDF {
  const { rows, title, subtitle, logoData } = opts;
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const W = 210;
  const M = 14; // margin kiri/kanan
  const CX = W / 2;

  // Tanggal surat mengikuti tanggal berjalan (WIB)
  const dateLine = wibDateLine();

  // --- Kop surat ---
  if (logoData) {
    try {
      doc.addImage(logoData, "PNG", M, 10, 20, 20);
    } catch {
      /* kop tetap jalan tanpa logo */
    }
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text("PERUMDA AIR MINUM TIRTA SUKAPURA", CX, 17, { align: "center" });
  doc.setFontSize(11);
  doc.text("KABUPATEN TASIKMALAYA", CX, 24, { align: "center" });
  // garis ganda kop
  doc.setLineWidth(0.8);
  doc.line(M, 32, W - M, 32);
  doc.setLineWidth(0.3);
  doc.line(M, 33.5, W - M, 33.5);

  // --- Judul laporan ---
  let y = 41;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text(title, CX, y, { align: "center" });
  y += 6;
  if (subtitle) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text(subtitle, CX, y, { align: "center" });
    y += 6;
  }
  y += 2;

  // --- Tabel data (tanpa Ringkasan Alarm) ---
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text(`Data Pengukuran (${rows.length} baris)`, M, y);
  autoTable(doc, {
    startY: y + 4,
    head: [["Tanggal", "Jam", "Titik Ukur", "Debit (L/dtk)", "Tekanan (bar)", "Status"]],
    body: rows.map((r) => [
      r.date,
      r.time,
      r.point_name,
      formatNum(r.debit_lps),
      formatNum(r.pressure_bar),
      r.is_empty ? "KOSONG" : "Normal",
    ]),
    styles: { fontSize: 9, cellPadding: 1.5 },
    headStyles: { fillColor: [14, 116, 144] },
    columnStyles: {
      0: { cellWidth: 22 },
      1: { cellWidth: 16 },
      2: { cellWidth: 61 },
      3: { cellWidth: 28, halign: "right" },
      4: { cellWidth: 28, halign: "right" },
      5: { cellWidth: 26 },
    },
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

  // --- Dua blok tanda tangan (kosong, ditandatangani manual setelah print) ---
  // Blok penuh butuh ~55mm. Kalau mepet, pakai jeda tanda tangan yang lebih
  // rapat (14mm, bukan 25mm) supaya blok tetap di halaman yang sama dengan
  // tabel — jangan sampai "Mengetahui" sendirian di halaman 2 (keluhan
  // atasan 30 Nov 2026 untuk laporan 27 Nov: 21 baris). Halaman baru hanya
  // kalau versi rapat pun tidak muat (laporan sangat panjang).
  const heads = signerHeadLines(doc, dateLine);
  const blockH = (gap: number) => heads.headH + 2 + gap + 10;
  let sigGap = 25;
  if (y + blockH(25) > 297 - M) {
    if (y + blockH(14) <= 297 - M) {
      sigGap = 14;
    } else {
      doc.addPage();
      y = 20;
    }
  }
  drawSigners(doc, y, sigGap, M, W, heads);
  return doc;
}

// Baris kepala kedua blok ttd (kiri: baris kosong + "Mengetahui/...";
// kanan: tanggal + "Diketahui Oleh,...") — dipakai hitung tinggi blok.
function signerHeadLines(doc: jsPDF, dateLine: string): { left: string[]; right: string[]; headH: number } {
  const colW = 85;
  const left = ["", LEFT_HEAD, ...doc.splitTextToSize(LEFT_ROLE, colW)];
  const right = [dateLine, RIGHT_HEAD, ...doc.splitTextToSize(RIGHT_ROLE, colW)];
  return { left, right, headH: Math.max(left.length, right.length) * 5 };
}

function drawSigners(
  doc: jsPDF,
  y: number,
  sigGap: number,
  M: number,
  W: number,
  heads: { left: string[]; right: string[]; headH: number },
): void {
  const leftCx = M + 45;
  const rightCx = W - M - 45;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  heads.left.forEach((ln, i) => doc.text(ln, leftCx, y + i * 5, { align: "center" }));
  heads.right.forEach((ln, i) => doc.text(ln, rightCx, y + i * 5, { align: "center" }));
  // ruang kosong buat tanda tangan manual
  const nameY = y + heads.headH + 2 + sigGap;
  doc.setFont("helvetica", "bold");
  doc.text(LEFT_NAME, leftCx, nameY, { align: "center" });
  doc.text(RIGHT_NAME, rightCx, nameY, { align: "center" });
  const lw = doc.getTextWidth(LEFT_NAME);
  const rw = doc.getTextWidth(RIGHT_NAME);
  doc.setLineWidth(0.4);
  doc.line(leftCx - lw / 2, nameY + 1, leftCx + lw / 2, nameY + 1);
  doc.line(rightCx - rw / 2, nameY + 1, rightCx + rw / 2, nameY + 1);
  doc.setFont("helvetica", "normal");
  doc.text(LEFT_NUP, leftCx, nameY + 6, { align: "center" });
  doc.text(RIGHT_NUP, rightCx, nameY + 6, { align: "center" });
}
