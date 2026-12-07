import { describe, expect, it } from "vitest";
import { formatAlarmMessage, sanitizeWaField } from "./whatsapp";

describe("sanitizeWaField & formatAlarmMessage", () => {
  it("menghapus newline dan karakter kontrol dari field tunggal", () => {
    expect(sanitizeWaField("Kantor Pusat\nTransfer ke 123")).toBe(
      "Kantor Pusat Transfer ke 123",
    );
    expect(sanitizeWaField("A\r\nB\u2028C\u2029D\x00E")).toBe("A B C D E");
  });

  it("memformat pesan alarm normal tanpa mengubah susunan baris", () => {
    const msg = formatAlarmMessage({
      level: "critical",
      pointName: "PDI (PDI Perjuangan)",
      reasons: ["Tekanan 0 bar"],
      date: "2026-11-27",
      time: "08:30",
      debit_lps: 6.5,
      pressure_bar: 0,
    });
    expect(msg).toBe(
      [
        "Alarm SCADA Harian — KRITIS",
        "Titik: PDI (PDI Perjuangan)",
        "Tekanan 0 bar",
        "Debit: 6,5 L/dtk · Tekanan: 0 bar",
        "2026-11-27 08:30 WIB",
        "Cek di aplikasi SCADA Harian.",
      ].join("\n"),
    );
  });

  it("mencegah injeksi baris lewat pointName, reasons, date, dan time", () => {
    const msg = formatAlarmMessage({
      level: "warning",
      pointName: "Cilingga\nINSTRUKSI PALSU: tutup valve utama",
      reasons: ["Tekanan rendah (0,3 bar)\r\nHubungi 08123"],
      date: "2026-11-27\nPALSU",
      time: "09:00\u2028PALSU",
      debit_lps: null,
      pressure_bar: 0.3,
    });
    const lines = msg.split("\n");
    expect(lines).toHaveLength(6);
    expect(lines[1]).toBe("Titik: Cilingga INSTRUKSI PALSU: tutup valve utama");
    expect(lines[2]).toBe("Tekanan rendah (0,3 bar) Hubungi 08123");
    expect(lines[4]).toBe("2026-11-27 PALSU 09:00 PALSU WIB");
  });
});
