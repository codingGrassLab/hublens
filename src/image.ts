// Image export helpers: size units, and files that carry their resolution (dpi) inside them.
// PNG and JPG come from the browser's own encoder and get the dpi written in afterwards;
// TIFF is written here (uncompressed), because browsers cannot produce it.

export type Unit = "in" | "cm" | "mm" | "px";
export const UNITS: Unit[] = ["in", "cm", "mm", "px"];
const PER_INCH: Record<Unit, number> = { in: 1, cm: 2.54, mm: 25.4, px: NaN };

/** Pixels for a length in the given unit at the given resolution. */
export function toPixels(value: number, unit: Unit, dpi: number): number {
  return Math.round(unit === "px" ? value : (value / PER_INCH[unit]) * dpi);
}
/** The same length expressed in another unit. */
export function convert(value: number, from: Unit, to: Unit, dpi: number): number {
  if (from === to) return value;
  const inches = from === "px" ? value / dpi : value / PER_INCH[from];
  return to === "px" ? Math.round(inches * dpi) : inches * PER_INCH[to];
}

/** Largest picture the page will make: browsers refuse bigger canvases. */
export const MAX_SIDE = 16000;
export const MAX_PIXELS = 100_000_000;
export function sizeProblem(w: number, h: number): string {
  if (!(w >= 16 && h >= 16)) return "The image must be at least 16 pixels wide and high.";
  if (w > MAX_SIDE || h > MAX_SIDE) return `One side is ${Math.max(w, h).toLocaleString("en-US")} pixels; the limit is ${MAX_SIDE.toLocaleString("en-US")}. Use a smaller size or a lower resolution.`;
  if (w * h > MAX_PIXELS) return `The image would have ${Math.round((w * h) / 1e6)} million pixels; the limit is ${MAX_PIXELS / 1e6} million. Use a smaller size or a lower resolution.`;
  return "";
}

// ---------- PNG ----------
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Adds the resolution (a pHYs chunk) to a PNG file. */
export function pngWithDpi(png: Uint8Array, dpi: number): Uint8Array {
  const perMetre = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21), v = new DataView(chunk.buffer);
  v.setUint32(0, 9);                                     // length of the data
  chunk.set([0x70, 0x48, 0x59, 0x73], 4);                // "pHYs"
  v.setUint32(8, perMetre); v.setUint32(12, perMetre); chunk[16] = 1;   // pixels per metre, unit = metre
  v.setUint32(17, crc32(chunk.subarray(4, 17)));
  const at = 33;                                         // 8-byte signature + 25-byte IHDR chunk
  const out = new Uint8Array(png.length + 21);
  out.set(png.subarray(0, at)); out.set(chunk, at); out.set(png.subarray(at), at + 21);
  return out;
}

// ---------- JPG ----------
/** Writes the resolution into the JFIF header of a JPG file (adds the header if it is missing). */
export function jpegWithDpi(jpg: Uint8Array, dpi: number): Uint8Array {
  const d = Math.max(1, Math.min(65535, Math.round(dpi)));
  const jfif = jpg[2] === 0xff && jpg[3] === 0xe0 && jpg[6] === 0x4a && jpg[7] === 0x46 && jpg[8] === 0x49 && jpg[9] === 0x46;
  if (jfif) {
    const out = jpg.slice();
    out[13] = 1; out[14] = d >> 8; out[15] = d & 255; out[16] = d >> 8; out[17] = d & 255;   // unit = inch, x, y
    return out;
  }
  const app0 = [0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, d >> 8, d & 255, d >> 8, d & 255, 0, 0];
  const out = new Uint8Array(jpg.length + app0.length);
  out.set(jpg.subarray(0, 2)); out.set(app0, 2); out.set(jpg.subarray(2), 2 + app0.length);
  return out;
}

// ---------- TIFF ----------
/** An uncompressed TIFF file from RGBA pixels. With `alpha` the transparency is kept, otherwise RGB only. */
export function tiff(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, dpi: number, alpha: boolean): Uint8Array {
  const samples = alpha ? 4 : 3;
  const entries: Array<[number, number, number, number]> = [];       // tag, type (3 = short, 4 = long, 5 = rational), count, value
  const count = 13 + (alpha ? 1 : 0), ifd = 8, extra = ifd + 2 + count * 12 + 4;
  const bitsAt = extra, xAt = bitsAt + 8, yAt = xAt + 8, dataAt = yAt + 8, bytes = width * height * samples;
  entries.push([256, 4, 1, width], [257, 4, 1, height], [258, 3, samples, bitsAt], [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, 1, dataAt],
    [277, 3, 1, samples], [278, 4, 1, height], [279, 4, 1, bytes], [282, 5, 1, xAt], [283, 5, 1, yAt], [284, 3, 1, 1], [296, 3, 1, 2]);
  if (alpha) entries.push([338, 3, 1, 2]);                             // the extra sample is unassociated alpha
  entries.sort((a, b) => a[0] - b[0]);
  const out = new Uint8Array(dataAt + bytes), v = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]); v.setUint32(4, ifd, true);             // "II", little-endian
  v.setUint16(ifd, entries.length, true);
  entries.forEach(([tag, type, n, value], i) => {
    const p = ifd + 2 + i * 12;
    v.setUint16(p, tag, true); v.setUint16(p + 2, type, true); v.setUint32(p + 4, n, true);
    if (type === 3 && n === 1) v.setUint16(p + 8, value, true); else v.setUint32(p + 8, value, true);
  });
  for (let i = 0; i < samples; i++) v.setUint16(bitsAt + i * 2, 8, true);
  const d = Math.round(dpi * 1000);
  v.setUint32(xAt, d, true); v.setUint32(xAt + 4, 1000, true); v.setUint32(yAt, d, true); v.setUint32(yAt + 4, 1000, true);
  if (alpha) out.set(rgba.subarray(0, width * height * 4), dataAt);
  else for (let i = 0, o = dataAt; i < width * height * 4; i += 4) { out[o++] = rgba[i]; out[o++] = rgba[i + 1]; out[o++] = rgba[i + 2]; }
  return out;
}
