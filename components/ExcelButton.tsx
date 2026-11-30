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

/** Tombol Download Excel — laporan yang sama dengan PDF, tapi bisa diedit. */
export default function ExcelButton({ rows, title, subtitle, date }: Props) {
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const XLSX = await import("xlsx");
      const wb = buildDataWorkbook(XLSX, rows, title, subtitle);
      const stamp = date || new Date().toISOString().slice(0, 10);
      XLSX.writeFile(wb, `scada-harian-${stamp}.xlsx`);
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
