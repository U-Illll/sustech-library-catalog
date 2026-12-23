import { inflateSync } from "node:zlib";

/** Minimal RGBA image buffer produced by {@link decodePng}. */
export interface RgbaImage {
  width: number;
  height: number;
  /** Rows of RGBA bytes (4 bytes per pixel, row-major). */
  data: Uint8Array;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const CHANNELS_BY_COLOR_TYPE: Readonly<Record<number, number>> = { 0: 1, 2: 3, 4: 2, 6: 4 };

/** CRC-32 (IEEE 802.3, polynomial 0xedb88320) used by PNG chunks. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc ^= bytes[index]!;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Decode an 8-bit, non-interlaced PNG (grey, RGB, grey+alpha or RGBA) into RGBA.
 * Palette images and every other bit depth are rejected explicitly.
 */
export function decodePng(input: Uint8Array): RgbaImage {
  if (input.length < 8 || SIGNATURE.some((byte, index) => input[index] !== byte)) {
    throw new Error("Not a PNG image.");
  }
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  let colorType = -1;
  const idat: Uint8Array[] = [];
  let seenHeader = false;
  let seenEnd = false;

  while (offset + 8 <= input.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(
      input[offset + 4]!, input[offset + 5]!, input[offset + 6]!, input[offset + 7]!,
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > input.length) throw new Error("Truncated PNG chunk.");
    const data = input.subarray(dataStart, dataEnd);
    // CRC covers the chunk type followed by the chunk data.
    const expected = view.getUint32(dataEnd);
    if (crc32(input.subarray(offset + 4, dataEnd)) !== expected) {
      throw new Error(`Corrupt PNG chunk (${type}) checksum.`);
    }
    if (type === "IHDR") {
      if (length < 13) throw new Error("Invalid PNG header.");
      width = view.getUint32(dataStart);
      height = view.getUint32(dataStart + 4);
      const bitDepth = input[dataStart + 8]!;
      colorType = input[dataStart + 9]!;
      const compression = input[dataStart + 10]!;
      const filter = input[dataStart + 11]!;
      const interlace = input[dataStart + 12]!;
      channels = CHANNELS_BY_COLOR_TYPE[colorType] ?? 0;
      if (bitDepth !== 8 || channels === 0 || compression !== 0 || filter !== 0 || interlace !== 0) {
        throw new Error("Unsupported PNG format (need 8-bit non-interlaced grey/RGB/RGBA).");
      }
      if (width === 0 || height === 0) throw new Error("Empty PNG image.");
      seenHeader = true;
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      seenEnd = true;
      break;
    }
    offset = dataEnd + 4;
  }
  if (!seenHeader || !seenEnd || idat.length === 0) throw new Error("Incomplete PNG stream.");

  const raw = inflateSync(Buffer.concat(idat.map((chunk) => Buffer.from(chunk))));
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) throw new Error("Truncated PNG image data.");

  const pixels = new Uint8Array(stride * height);
  const bpp = channels;
  for (let y = 0; y < height; y += 1) {
    const filterType = raw[y * (stride + 1)]!;
    const rowStart = y * (stride + 1) + 1;
    const outStart = y * stride;
    const prevStart = (y - 1) * stride;
    for (let x = 0; x < stride; x += 1) {
      const value = raw[rowStart + x]!;
      const left = x >= bpp ? pixels[outStart + x - bpp]! : 0;
      const up = y > 0 ? pixels[prevStart + x]! : 0;
      const upLeft = y > 0 && x >= bpp ? pixels[prevStart + x - bpp]! : 0;
      let restored: number;
      switch (filterType) {
        case 0: restored = value; break;
        case 1: restored = value + left; break;
        case 2: restored = value + up; break;
        case 3: restored = value + ((left + up) >> 1); break;
        case 4: restored = value + paeth(left, up, upLeft); break;
        default: throw new Error(`Unsupported PNG filter type ${filterType}.`);
      }
      pixels[outStart + x] = restored & 0xff;
    }
  }

  const data = new Uint8Array(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    const source = index * channels;
    const target = index * 4;
    if (colorType === 0) {
      const grey = pixels[source]!;
      data[target] = grey; data[target + 1] = grey; data[target + 2] = grey; data[target + 3] = 255;
    } else if (colorType === 2) {
      data[target] = pixels[source]!;
      data[target + 1] = pixels[source + 1]!;
      data[target + 2] = pixels[source + 2]!;
      data[target + 3] = 255;
    } else if (colorType === 4) {
      const grey = pixels[source]!;
      data[target] = grey; data[target + 1] = grey; data[target + 2] = grey;
      data[target + 3] = pixels[source + 1]!;
    } else {
      data[target] = pixels[source]!;
      data[target + 1] = pixels[source + 1]!;
      data[target + 2] = pixels[source + 2]!;
      data[target + 3] = pixels[source + 3]!;
    }
  }
  return { width, height, data };
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const distLeft = Math.abs(estimate - left);
  const distUp = Math.abs(estimate - up);
  const distUpLeft = Math.abs(estimate - upLeft);
  if (distLeft <= distUp && distLeft <= distUpLeft) return left;
  return distUp <= distUpLeft ? up : upLeft;
}
