"use client";

import { useState } from "react";
import type { PdfRow } from "@/lib/dailyPdf";
import { buildDataWorkbook } from "@/lib/excel";

interface Props {
  rows: PdfRow[];
  title: string;
  subtitle?: string;
  /** tanggal filter (YYYY-MM-DD) — dipakai nama file; kosong = tanggal hari ini */
  date?: string;
}

/** Tombol Download Excel — laporan format surat resmi (kop + logo + 2 blok ttd),
 *  sama seperti PDF tapi bisa diedit. */
export default function ExcelButton({ rows, title, subtitle, date }: Props) {
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const ExcelJS = await import("exceljs");
      let logoBuffer: ArrayBuffer | null = null;
      try {
        const r = await fetch("/logo.png");
        if (r.ok) logoBuffer = await r.arrayBuffer();
      } catch {
        /* laporan tetap jalan tanpa logo */
      }
      const wb = buildDataWorkbook(ExcelJS, rows, title, subtitle, logoBuffer);
      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const stamp = date || new Date().toISOString().slice(0, 10);
      a.download = `scada-harian-${stamp}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error(e);
      alert("Gagal membuat Excel. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button className="btn" onClick={download} disabled={busy || rows.length === 0}>
      {busy ? "Membuat Excel..." : "⬇ Download Excel"}
    </button>
  );
}
