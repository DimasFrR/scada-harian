import { NextRequest, NextResponse } from "next/server";
import { deletePhotoBlob, isBlobConfigured, isVercelBlobUrl } from "@/lib/blob";
import { DbNotConfigured, getPoints, query } from "@/lib/db";

function dbError(e: unknown) {
  if (e instanceof DbNotConfigured) {
    return NextResponse.json(
      { ok: false, error: "Database belum dikonfigurasi (DATABASE_URL kosong)." },
      { status: 503 },
    );
  }
  console.error(e);
  return NextResponse.json({ ok: false, error: "Kesalahan server." }, { status: 500 });
}

export async function GET() {
  try {
    const points = await getPoints();
    return NextResponse.json({ ok: true, points });
  } catch (e) {
    return dbError(e);
  }
}

const MAX_POINT_NAME_LENGTH = 100;
const CONTROL_OR_NEWLINE_RE = /[\r\n\u2028\u2029\x00-\x1f\x7f]/;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!name) {
      return NextResponse.json({ ok: false, error: "Nama titik wajib diisi." }, { status: 400 });
    }
    if (CONTROL_OR_NEWLINE_RE.test(name)) {
      return NextResponse.json(
        { ok: false, error: "Nama titik harus berupa satu baris teks tanpa baris baru atau karakter kontrol." },
        { status: 400 },
      );
    }
    if (name.length > MAX_POINT_NAME_LENGTH) {
      return NextResponse.json(
        { ok: false, error: `Nama titik maksimal ${MAX_POINT_NAME_LENGTH} karakter.` },
        { status: 400 },
      );
    }
    const rows = await query<{ id: number }>(
      `INSERT INTO points (name, sort_order)
       VALUES ($1, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM points))
       ON CONFLICT (name) DO NOTHING RETURNING id`,
      [name],
    );
    if (rows.length === 0) {
      return NextResponse.json({ ok: false, error: "Titik dengan nama itu sudah ada." }, { status: 409 });
    }
    return NextResponse.json({ ok: true, id: rows[0].id });
  } catch (e) {
    return dbError(e);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const id = Number(req.nextUrl.searchParams.get("id"));
    if (!id) {
      return NextResponse.json({ ok: false, error: "ID titik tidak valid." }, { status: 400 });
    }
    const photos = isBlobConfigured()
      ? await query<{ photo_url: string }>(
          "SELECT DISTINCT photo_url FROM measurements WHERE point_id = $1 AND photo_url IS NOT NULL",
          [id],
        )
      : [];
    await query("DELETE FROM points WHERE id = $1", [id]);
    for (const row of photos) {
      if (!isVercelBlobUrl(row.photo_url)) continue;
      const refs = await query<{ id: number }>(
        "SELECT id FROM measurements WHERE photo_url = $1 LIMIT 1",
        [row.photo_url],
      ).catch(() => [{ id: 1 }]);
      if (refs.length === 0) {
        await deletePhotoBlob(row.photo_url);
      }
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return dbError(e);
  }
}
