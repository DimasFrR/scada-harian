// Stempel foto gaya Timemark (6 Des 2026, permintaan user): peta mini +
// alamat di bawah foto, bukan koordinat saja.
// - Peta: tile satelit Esri (gratis, tanpa API key), fallback tile OSM.
// - Alamat: reverse-geocode via /api/reverse-geocode (proxy Nominatim,
//   gratis, tanpa API key). Keduanya fail-soft: kalau gagal/offline,
//   stempel kembali ke format lama (koordinat desimal saja).

/** "7°20'23"S, 108°14'24"E" — format derajat-menit-detik. */
export function formatDms(lat: number, lon: number): string {
  const part = (v: number, pos: string, neg: string): string => {
    const totalSec = Math.round(Math.abs(v) * 3600);
    const d = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    return `${d}°${m}'${s}"${v >= 0 ? pos : neg}`;
  };
  return `${part(lat, "N", "S")}, ${part(lon, "E", "W")}`;
}

/** Posisi float (dalam satuan tile) dari lat/lon pada zoom z. */
export function lonLatToTileFloat(lat: number, lon: number, z: number): { x: number; y: number } {
  const n = 2 ** z;
  const x = ((lon + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

export type NominatimAddress = Record<string, unknown>;

/** Rangkai alamat pendek dari field Nominatim, mis. "Setiaratu,
 * Kec. Cibeureum, Kota Tasikmalaya, Jawa Barat, 46196". */
export function formatNominatimAddress(a: NominatimAddress): string | null {
  const pick = (...keys: string[]): string => {
    for (const k of keys) {
      const v = a[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return "";
  };
  const village = pick("village", "neighbourhood");
  const district = pick("city_district");
  const area = district ? `Kec. ${district}` : pick("suburb");
  const city = pick("city", "town", "municipality", "county", "state_district");
  const state = pick("state");
  const postcode = pick("postcode");
  const parts = [village, area, city, state, postcode].filter(Boolean);
  const unique = [...new Set(parts)];
  return unique.length ? unique.join(", ") : null;
}

const TILE_SIZE = 256;
const MAP_ZOOM = 17;
const MAP_PX = 512; // kanvas peta 512x512 (3x3 tile), diskalakan saat distempel

function loadTile(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.crossOrigin = "anonymous";
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error("tile gagal dimuat"));
    im.src = url;
  });
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);
}

interface TileProvider {
  name: string;
  attribution: string;
  url: (z: number, x: number, y: number) => string;
}

const TILE_PROVIDERS: TileProvider[] = [
  {
    name: "Esri",
    attribution: "Esri, Maxar, Earthstar Geographics",
    url: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
  },
  {
    name: "OSM",
    attribution: "© OpenStreetMap",
    url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  },
];

/** Unduh tile di sekitar titik, susun jadi kanvas 512x512 dengan pin di
 * tengah. Null kalau semua provider gagal (offline / tile diblokir). */
export async function fetchMapCanvas(lat: number, lon: number): Promise<HTMLCanvasElement | null> {
  const { x, y } = lonLatToTileFloat(lat, lon, MAP_ZOOM);
  const px = x * TILE_SIZE;
  const py = y * TILE_SIZE;
  const tx0 = Math.floor((px - MAP_PX / 2) / TILE_SIZE);
  const ty0 = Math.floor((py - MAP_PX / 2) / TILE_SIZE);
  const offX = px - MAP_PX / 2 - tx0 * TILE_SIZE;
  const offY = py - MAP_PX / 2 - ty0 * TILE_SIZE;
  const tilesPerSide = Math.ceil(MAP_PX / TILE_SIZE) + 1;

  for (const provider of TILE_PROVIDERS) {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = MAP_PX;
      canvas.height = MAP_PX;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      const loads: Promise<void>[] = [];
      for (let i = 0; i < tilesPerSide; i++) {
        for (let j = 0; j < tilesPerSide; j++) {
          loads.push(
            loadTile(provider.url(MAP_ZOOM, tx0 + i, ty0 + j)).then((img) => {
              ctx.drawImage(img, i * TILE_SIZE - offX, j * TILE_SIZE - offY);
            }),
          );
        }
      }
      await withTimeout(Promise.all(loads), 8000);
      // Pin merah di tengah (titik foto).
      const cx = MAP_PX / 2;
      const cy = MAP_PX / 2;
      ctx.beginPath();
      ctx.arc(cx, cy, 22, 0, Math.PI * 2);
      ctx.fillStyle = "#e11d48";
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, 8, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      // Atribusi kecil di pojok bawah.
      ctx.font = "11px system-ui, sans-serif";
      ctx.fillStyle = "rgba(0,0,0,0.6)";
      const label = provider.attribution;
      const w = ctx.measureText(label).width + 8;
      ctx.fillRect(MAP_PX - w - 4, MAP_PX - 18, w, 16);
      ctx.fillStyle = "#fff";
      ctx.fillText(label, MAP_PX - w, MAP_PX - 6);
      return canvas;
    } catch {
      // Coba provider berikutnya; kalau semua gagal -> null.
    }
  }
  return null;
}

/** Alamat pendek dari koordinat via API route (proxy Nominatim).
 * Null kalau gagal/timeout — stempel tetap jalan tanpa alamat. */
export async function fetchAddress(lat: number, lon: number, timeoutMs = 5000): Promise<string | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`/api/reverse-geocode?lat=${lat}&lon=${lon}`, { signal: ctrl.signal });
    if (!res.ok) return null;
    const j: unknown = await res.json();
    if (j && typeof j === "object" && "address" in j) {
      const addr = (j as { address: unknown }).address;
      return typeof addr === "string" && addr ? addr : null;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}
