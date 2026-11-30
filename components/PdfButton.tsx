"use client";

import { useState } from "react";
import { buildDailyPdf, type PdfAlarm, type PdfRow } from "@/lib/dailyPdf";

export type { PdfAlarm, PdfRow };

interface Props {
  rows: PdfRow[];
  // alarms dipakai di layar (Dashboard), TIDAK dicetak di PDF — laporan print hanya tabel data
  alarms: PdfAlarm[];
  title: string;
  subtitle?: string;
}

async function toDataUrl(path: string): Promise<string | null> {
  try {
    const r = await fetch(path);
    if (!r.ok) return null;
    const b = await r.blob();
    return await new Promise<string>((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result as string);
      fr.onerror = () => rej(new Error("read"));
      fr.readAsDataURL(b);
    });
  } catch {
    return null;
  }
}

/** Tombol Download PDF — laporan format surat resmi (kop + tabel data + 2 blok ttd manual). */
export default function PdfButton({ rows, title, subtitle }: Props) {
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const logoData = await toDataUrl("/logo.png");
      const doc = buildDailyPdf({ rows, title, subtitle, logoData });
      const stamp = new Date().toISOString().slice(0, 10);
      doc.save(`scada-harian-${stamp}.pdf`);
    } catch (e) {
      console.error(e);
      alert("Gagal membuat PDF. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button className="btn" onClick={download} disabled={busy || rows.length === 0}>
      {busy ? "Membuat PDF..." : "⬇ Download PDF"}
    </button>
  );
}
