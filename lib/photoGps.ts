// Penanganan GPS untuk foto bukti (port dari prototipe, 2 Des 2026).
// Dipakai halaman Input: query izin dulu, getCurrentPosition akurasi
// tinggi, watchPosition sebagai jalur kedua, tenggat keras 10 detik.

/** Tenggat keras total untuk memperoleh lokasi — tidak boleh mentok
 * "menunggu GPS..." lebih lama dari ini, termasuk saat callback
 * geolocation tidak pernah terpanggil (penampil memblokir lokasi). */
export const GPS_TIMEOUT_MS = 10_000;

/** Pesan error per kode GeolocationPositionError (1/2/3). */
export function gpsErrorMessage(code: number): string {
  switch (code) {
    case 1: // PERMISSION_DENIED
      return (
        "Izin lokasi ditolak. Buka Pengaturan HP → Aplikasi → " +
        "(browser / SCADA Harian) → Izin → Lokasi, izinkan, lalu tekan Coba lagi."
      );
    case 2: // POSITION_UNAVAILABLE
      return (
        "GPS tidak tersedia di lokasi ini (sinyal GPS tidak ketemu). " +
        "Foto tetap bisa disimpan tanpa koordinat."
      );
    case 3: // TIMEOUT
      return (
        "GPS kehabisan waktu (10 detik) — penampil ini mungkin memblokir " +
        "lokasi; di browser/APK asli GPS biasanya jalan normal. " +
        "Foto tetap bisa disimpan tanpa koordinat."
      );
    default:
      return "GPS tidak tersedia. Foto tetap bisa disimpan tanpa koordinat.";
  }
}

/** Pesan saat navigator.permissions.query sudah melaporkan "denied"
 * sebelum getCurrentPosition dipanggil. */
export const GPS_PERMISSION_DENIED_MESSAGE =
  "Izin lokasi sudah ditolak di pengaturan HP. Buka Pengaturan → Aplikasi → " +
  "(browser / SCADA Harian) → Izin → Lokasi, izinkan, lalu tekan Coba lagi.";
