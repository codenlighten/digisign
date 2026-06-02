// Turning a signature into pixels, then onto the card.
//
// Two capture paths, both ending in a transparent-background PNG overlay:
//   - live:    stroke vectors (from a touchscreen/stylus) -> SVG -> PNG
//   - scanned: an uploaded ink photo -> background removed, recolored -> PNG
// Then we composite that overlay onto the card art to produce the final image
// collectors hold. The final image's hash is what the credential commits to.
import sharp from 'sharp';
import type { ImageRef } from '../autograph/credential.js';
import { sha256Hex } from '../util/canonical.js';

export interface Point {
  x: number;
  y: number;
}
export interface Stroke {
  points: Point[];
  width?: number;
  color?: string;
}

export interface RenderOptions {
  width: number;
  height: number;
  color?: string;
  strokeWidth?: number;
}

/** Live capture: render stylus stroke vectors to a transparent PNG. */
export async function renderStrokesToPng(strokes: Stroke[], opts: RenderOptions): Promise<Buffer> {
  const ink = opts.color ?? '#0b1f4d';
  const sw = opts.strokeWidth ?? 4;
  const paths = strokes
    .filter((s) => s.points.length > 0)
    .map((s) => {
      const d = s.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join(' ');
      return `<path d="${d}" fill="none" stroke="${s.color ?? ink}" stroke-width="${s.width ?? sw}" stroke-linecap="round" stroke-linejoin="round"/>`;
    })
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${opts.width}" height="${opts.height}">${paths}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/**
 * Scanned capture: knock out the (light) background of an ink photo and recolor it,
 * yielding a transparent PNG. Luminance becomes alpha: dark ink -> opaque.
 */
export async function cleanScannedSignature(
  input: Buffer,
  opts: { color?: string; maxWidth?: number; threshold?: number } = {},
): Promise<Buffer> {
  const color = hexToRgb(opts.color ?? '#0b1f4d');
  const maxWidth = opts.maxWidth ?? 1200;
  const threshold = opts.threshold ?? 24; // alpha below this is dropped to 0

  const gray = sharp(input).resize({ width: maxWidth, withoutEnlargement: true }).grayscale();
  const { data, info } = await gray.raw().toBuffer({ resolveWithObject: true });

  const rgba = Buffer.alloc(info.width * info.height * 4);
  for (let i = 0; i < info.width * info.height; i++) {
    const lum = data[i * info.channels]!; // 0=black ink, 255=white paper
    let alpha = 255 - lum; // ink -> opaque
    if (alpha < threshold) alpha = 0;
    rgba[i * 4] = color.r;
    rgba[i * 4 + 1] = color.g;
    rgba[i * 4 + 2] = color.b;
    rgba[i * 4 + 3] = alpha;
  }
  return sharp(rgba, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png()
    .trim()
    .toBuffer();
}

export interface Placement {
  top: number;
  left: number;
  /** Optional resize of the overlay before compositing. */
  width?: number;
  opacity?: number; // 0..1
}

/** Composite a transparent autograph overlay onto card art -> final PNG. */
export async function compositeAutograph(card: Buffer, overlay: Buffer, place: Placement): Promise<Buffer> {
  let ov = sharp(overlay);
  if (place.width) ov = ov.resize({ width: place.width });
  if (place.opacity !== undefined && place.opacity < 1) {
    ov = ov.ensureAlpha().composite([
      {
        input: Buffer.from([255, 255, 255, Math.round(place.opacity * 255)]),
        raw: { width: 1, height: 1, channels: 4 },
        tile: true,
        blend: 'dest-in',
      },
    ]);
  }
  const overlayBuf = await ov.png().toBuffer();
  return sharp(card)
    .composite([{ input: overlayBuf, top: place.top, left: place.left }])
    .png()
    .toBuffer();
}

/** Build the ImageRef (hash + dims + size) the credential records for an image. */
export async function imageRef(buf: Buffer): Promise<ImageRef> {
  const meta = await sharp(buf).metadata();
  return {
    mime: `image/${meta.format ?? 'png'}`,
    sha256: sha256Hex(buf),
    width: meta.width ?? 0,
    height: meta.height ?? 0,
    bytes: buf.length,
  };
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const h = hex.replace('#', '');
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}
