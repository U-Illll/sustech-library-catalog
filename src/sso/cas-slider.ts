import { createCipheriv } from "node:crypto";
import type { RgbaImage } from "./png.js";

/**
 * SUSTech CAS serves an aj-captcha `blockPuzzle` slider when its risk control
 * is tripped. The challenge is a jigsaw piece (RGBA PNG) that must be slid
 * onto its matching notch in the background image (RGB PNG); the only
 * accepted answer is the piece's left offset `x` (with a fixed `y`).
 *
 * The solver is a 1D normalized cross-correlation (NCC) scan over the piece's
 * opaque pixels, ported from the working offline prototype.
 */
export interface SliderPuzzleResult {
  /** Left offset of the jigsaw piece inside the background image. */
  x: number;
  y: number;
  /** Best NCC score in [-1, 1]; higher is better. */
  score: number;
  /** Best score at least 4px away from `x`; a low value means the match is unambiguous. */
  second: number;
}

export const SLIDER_POINT_Y = 5;
export const SLIDER_MIN_SCORE = 0.35;
const ALPHA_THRESHOLD = 10;
const MIN_OPAQUE_PIXELS = 30;

export function solveSliderPuzzle(background: RgbaImage, jigsaw: RgbaImage): SliderPuzzleResult {
  const bgGray = toGray(background);
  const jigGray = toGray(jigsaw);
  const width = background.width;
  const pieceWidth = jigsaw.width;

  let top = -1;
  let bottom = -1;
  for (let y = 0; y < jigsaw.height; y += 1) {
    for (let x = 0; x < pieceWidth; x += 1) {
      if (jigsaw.data[(y * pieceWidth + x) * 4 + 3]! > ALPHA_THRESHOLD) {
        if (top < 0) top = y;
        bottom = y;
        break;
      }
    }
  }
  if (top < 0) throw new Error("The captcha piece is fully transparent.");

  // (row, column) of every opaque sample pixel inside the piece's opaque band.
  const sampleRows: number[] = [];
  const sampleCols: number[] = [];
  for (let y = top; y <= bottom; y += 1) {
    for (let x = 0; x < pieceWidth; x += 1) {
      if (jigsaw.data[(y * pieceWidth + x) * 4 + 3]! > ALPHA_THRESHOLD) {
        sampleRows.push(y - top);
        sampleCols.push(x);
      }
    }
  }
  const count = sampleRows.length;
  if (count < MIN_OPAQUE_PIXELS) throw new Error("The captcha piece has too few opaque pixels.");
  if (pieceWidth > width || bottom >= background.height) throw new Error("The captcha images have mismatched sizes.");

  const pieceValues = new Float64Array(count);
  let pieceSum = 0;
  for (let index = 0; index < count; index += 1) {
    const value = jigGray[(top + sampleRows[index]!) * pieceWidth + sampleCols[index]!]!;
    pieceValues[index] = value;
    pieceSum += value;
  }
  const pieceMean = pieceSum / count;
  let pieceVariance = 0;
  for (let index = 0; index < count; index += 1) {
    const delta = pieceValues[index]! - pieceMean;
    pieceVariance += delta * delta;
  }
  const pieceNorm = Math.sqrt(pieceVariance);

  const scores: Array<{ x: number; score: number }> = [];
  for (let offset = 0; offset <= width - pieceWidth; offset += 1) {
    const backgroundValues = new Float64Array(count);
    let backgroundSum = 0;
    for (let index = 0; index < count; index += 1) {
      const value = bgGray[(top + sampleRows[index]!) * width + offset + sampleCols[index]!]!;
      backgroundValues[index] = value;
      backgroundSum += value;
    }
    const backgroundMean = backgroundSum / count;
    let dot = 0;
    let backgroundVariance = 0;
    for (let index = 0; index < count; index += 1) {
      const pieceDelta = pieceValues[index]! - pieceMean;
      const backgroundDelta = backgroundValues[index]! - backgroundMean;
      dot += pieceDelta * backgroundDelta;
      backgroundVariance += backgroundDelta * backgroundDelta;
    }
    const denominator = pieceNorm * Math.sqrt(backgroundVariance);
    scores.push({ x: offset, score: denominator > 1e-6 ? dot / denominator : -1 });
  }

  const ranked = [...scores].sort((left, right) => right.score - left.score || left.x - right.x);
  const best = ranked[0]!;
  const runnerUp = ranked.find((candidate) => Math.abs(candidate.x - best.x) > 4);
  return { x: best.x, y: SLIDER_POINT_Y, score: best.score, second: runnerUp ? runnerUp.score : -1 };
}

/** AES-128-ECB + PKCS7, base64 encoded — the format aj-captcha expects. */
export function aes128EcbBase64(plainText: string, key: string): string {
  const cipher = createCipheriv("aes-128-ecb", Buffer.from(key, "utf8"), null);
  return Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]).toString("base64");
}

/** Build the `pointJson` and `captchaVerification` payloads for one solved point. */
export function sliderPointPayload(
  secretKey: string,
  token: string,
  x: number,
  y: number = SLIDER_POINT_Y,
): { pointJson: string; captchaVerification: string } {
  const point = JSON.stringify({ x, y });
  return {
    pointJson: aes128EcbBase64(point, secretKey),
    captchaVerification: aes128EcbBase64(`${token}---${point}`, secretKey),
  };
}

function toGray(image: RgbaImage): Float32Array {
  const gray = new Float32Array(image.width * image.height);
  for (let index = 0; index < gray.length; index += 1) {
    const source = index * 4;
    gray[index] = image.data[source]! * 0.299 + image.data[source + 1]! * 0.587 + image.data[source + 2]! * 0.114;
  }
  return gray;
}
