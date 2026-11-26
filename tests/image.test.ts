// The image files must really carry the size and resolution the person asked for.
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { convert, jpegWithDpi, pngWithDpi, sizeProblem, tiff, toPixels } from "../src/image";

/** A tiny valid PNG (1 x 1, RGBA) built by hand. */
function tinyPng(): Uint8Array {
  const crcTable = (() => { const t: number[] = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length), v = new DataView(out.buffer);
    v.setUint32(0, data.length); out.set([...type].map((c) => c.charCodeAt(0)), 4); out.set(data, 8);
    v.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13); new DataView(ihdr.buffer).setUint32(0, 1); new DataView(ihdr.buffer).setUint32(4, 1); ihdr.set([8, 6, 0, 0, 0], 8);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", new Uint8Array(deflateSync(new Uint8Array([0, 255, 0, 0, 255])))), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

describe("sizes", () => {
  it("turns inches, centimetres and millimetres into pixels", () => {
    expect(toPixels(7, "in", 300)).toBe(2100);
    expect(toPixels(7, "in", 600)).toBe(4200);
    expect(toPixels(2.54, "cm", 300)).toBe(300);
    expect(toPixels(25.4, "mm", 600)).toBe(600);
    expect(toPixels(1234, "px", 300)).toBe(1234);
  });
  it("converts a length between units", () => {
    expect(convert(1, "in", "cm", 300)).toBeCloseTo(2.54);
    expect(convert(50.8, "mm", "in", 300)).toBeCloseTo(2);
    expect(convert(2, "in", "px", 300)).toBe(600);
    expect(convert(600, "px", "cm", 300)).toBeCloseTo(5.08);
  });
  it("refuses sizes a browser cannot draw", () => {
    expect(sizeProblem(2100, 1500)).toBe("");
    expect(sizeProblem(20000, 100)).not.toBe("");
    expect(sizeProblem(12000, 12000)).not.toBe("");
    expect(sizeProblem(4, 4)).not.toBe("");
  });
});

describe("PNG", () => {
  it("gets a resolution chunk right after the header, with a correct checksum", () => {
    const before = tinyPng(), after = pngWithDpi(before, 300);
    expect(after.length).toBe(before.length + 21);
    const v = new DataView(after.buffer);
    expect(String.fromCharCode(...after.subarray(37, 41))).toBe("pHYs");
    expect(v.getUint32(41)).toBe(11811);                 // 300 dpi = 11811 pixels per metre
    expect(v.getUint32(45)).toBe(11811);
    expect(after[49]).toBe(1);
    expect(Array.from(after.subarray(0, 33))).toEqual(Array.from(before.subarray(0, 33)));
    expect(Array.from(after.subarray(54))).toEqual(Array.from(before.subarray(33)));
    expect(new DataView(pngWithDpi(before, 600).buffer).getUint32(41)).toBe(23622);
  });
});

describe("JPG", () => {
  it("writes the resolution into an existing JFIF header", () => {
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
    const out = jpegWithDpi(jpg, 300);
    expect(out.length).toBe(jpg.length);
    expect([out[13], (out[14] << 8) | out[15], (out[16] << 8) | out[17]]).toEqual([1, 300, 300]);
  });
  it("adds a JFIF header when there is none", () => {
    const out = jpegWithDpi(new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 2, 0xff, 0xd9]), 600);
    expect(Array.from(out.subarray(0, 4))).toEqual([0xff, 0xd8, 0xff, 0xe0]);
    expect((out[14] << 8) | out[15]).toBe(600);
    expect(Array.from(out.subarray(20))).toEqual([0xff, 0xdb, 0, 2, 0xff, 0xd9]);
  });
});

describe("TIFF", () => {
  const tags = (file: Uint8Array) => {
    const v = new DataView(file.buffer), ifd = v.getUint32(4, true), n = v.getUint16(ifd, true), out = new Map<number, { type: number; count: number; value: number }>();
    for (let i = 0; i < n; i++) {
      const p = ifd + 2 + i * 12, type = v.getUint16(p + 2, true), count = v.getUint32(p + 4, true);
      out.set(v.getUint16(p, true), { type, count, value: type === 3 && count === 1 ? v.getUint16(p + 8, true) : v.getUint32(p + 8, true) });
    }
    return { v, out };
  };
  const pixels = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 9, 8, 7, 255]);       // 2 x 2 RGBA

  it("writes size, resolution and RGB pixels", () => {
    const file = tiff(pixels, 2, 2, 300, false), { v, out } = tags(file);
    expect(Array.from(file.subarray(0, 4))).toEqual([0x49, 0x49, 42, 0]);
    expect([out.get(256)!.value, out.get(257)!.value, out.get(277)!.value, out.get(259)!.value, out.get(262)!.value, out.get(296)!.value]).toEqual([2, 2, 3, 1, 2, 2]);
    expect(out.has(338)).toBe(false);
    const x = out.get(282)!.value;
    expect(v.getUint32(x, true) / v.getUint32(x + 4, true)).toBe(300);
    const at = out.get(273)!.value;
    expect(out.get(279)!.value).toBe(12);
    expect(Array.from(file.subarray(at))).toEqual([255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 8, 7]);
    expect([...out.keys()]).toEqual([...out.keys()].sort((a, b) => a - b));
  });
  it("keeps transparency when asked", () => {
    const file = tiff(pixels, 2, 2, 600, true), { v, out } = tags(file);
    expect([out.get(277)!.value, out.get(338)!.value, out.get(279)!.value]).toEqual([4, 2, 16]);
    const bits = out.get(258)!.value;
    expect([0, 1, 2, 3].map((i) => v.getUint16(bits + i * 2, true))).toEqual([8, 8, 8, 8]);
    expect(Array.from(file.subarray(out.get(273)!.value))).toEqual(Array.from(pixels));
    const y = out.get(283)!.value;
    expect(v.getUint32(y, true) / v.getUint32(y + 4, true)).toBe(600);
  });
});
