import { afterEach, describe, expect, it, vi } from "vitest";

const delMock = vi.fn();
vi.mock("@vercel/blob", () => ({
  del: (...args: unknown[]) => delMock(...args),
}));

import { deletePhotoBlob, isVercelBlobUrl } from "./blob";

describe("isVercelBlobUrl & deletePhotoBlob", () => {
  const originalToken = process.env.BLOB_READ_WRITE_TOKEN;

  afterEach(() => {
    delMock.mockReset();
    if (originalToken === undefined) {
      delete process.env.BLOB_READ_WRITE_TOKEN;
    } else {
      process.env.BLOB_READ_WRITE_TOKEN = originalToken;
    }
  });

  it("hanya menerima URL HTTPS dari *.blob.vercel-storage.com", () => {
    expect(
      isVercelBlobUrl(
        "https://abc123.public.blob.vercel-storage.com/pengukuran/2026-12-07/foto.jpg",
      ),
    ).toBe(true);
    expect(
      isVercelBlobUrl(
        "http://abc123.public.blob.vercel-storage.com/pengukuran/foto.jpg",
      ),
    ).toBe(false);
    expect(isVercelBlobUrl("https://example.com/foto.jpg")).toBe(false);
    expect(isVercelBlobUrl("bukan-url")).toBe(false);
  });

  it("memanggil del() untuk URL Blob valid saat token dikonfigurasi", async () => {
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_test";
    delMock.mockResolvedValueOnce(undefined);
    const url =
      "https://abc123.public.blob.vercel-storage.com/pengukuran/2026-12-07/foto.jpg";
    await deletePhotoBlob(url);
    expect(delMock).toHaveBeenCalledTimes(1);
    expect(delMock).toHaveBeenCalledWith(url);
  });

  it("melewati del() bila token kosong atau URL bukan Vercel Blob", async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    await deletePhotoBlob(
      "https://abc123.public.blob.vercel-storage.com/pengukuran/foto.jpg",
    );
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_test";
    await deletePhotoBlob("https://example.com/foto.jpg");
    await deletePhotoBlob(null);
    expect(delMock).not.toHaveBeenCalled();
  });

  it("tidak melempar error bila del() gagal", async () => {
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_test";
    delMock.mockRejectedValueOnce(new Error("blob down"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      deletePhotoBlob(
        "https://abc123.public.blob.vercel-storage.com/pengukuran/foto.jpg",
      ),
    ).resolves.toBeUndefined();
    expect(delMock).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
  });
});
