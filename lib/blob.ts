// Helper Vercel Blob untuk foto bukti pengukuran.
import { del } from "@vercel/blob";

export function isBlobConfigured(): boolean {
  return !!process.env.BLOB_READ_WRITE_TOKEN;
}

/** Pastikan URL memang objek Vercel Blob (HTTPS, *.blob.vercel-storage.com)
 * sebelum memanggil `del()`, agar URL eksternal lain tidak dikirim ke Blob API. */
export function isVercelBlobUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname.toLowerCase().endsWith(".blob.vercel-storage.com")
    );
  } catch {
    return false;
  }
}

/** Hapus objek foto dari Vercel Blob secara best-effort (tidak melempar agar
 * tidak menutupi keberhasilan penghapusan baris DB). */
export async function deletePhotoBlob(
  url: string | null | undefined,
): Promise<void> {
  if (!url || !isBlobConfigured() || !isVercelBlobUrl(url)) return;
  try {
    await del(url);
  } catch (e) {
    console.error("[foto] Gagal hapus blob:", e);
  }
}
