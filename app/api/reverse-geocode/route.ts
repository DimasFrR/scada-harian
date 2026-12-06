import { NextResponse } from "next/server";
import { formatNominatimAddress } from "@/lib/photoMap";

// Reverse-geocode gratis via Nominatim (OpenStreetMap, tanpa API key)
// untuk stempel foto. Dipanggil dari halaman Input setelah GPS didapat.
// Berada di balik middleware sesi seperti /api/photos — bukan proxy publik.
export async function GET(req: Request) {
  const u = new URL(req.url);
  const lat = Number(u.searchParams.get("lat"));
  const lon = Number(u.searchParams.get("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return NextResponse.json({ ok: false, address: null }, { status: 400 });
  }
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=18&addressdetails=1`,
      {
        headers: {
          "User-Agent": "scada-harian/1.0 (Perumda Air Minum Tirta Sukapura; field photo stamp)",
          "Accept-Language": "id",
        },
        signal: ctrl.signal,
      },
    );
    clearTimeout(t);
    if (!res.ok) return NextResponse.json({ ok: false, address: null });
    const j: unknown = await res.json();
    const address =
      j && typeof j === "object" && "address" in j
        ? formatNominatimAddress((j as { address: Record<string, unknown> }).address ?? {})
        : null;
    return NextResponse.json({ ok: true, address });
  } catch {
    return NextResponse.json({ ok: false, address: null });
  }
}
