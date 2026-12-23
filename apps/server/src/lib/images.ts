import sharp from 'sharp';
import { HttpError } from './http.js';

const ACCEPTED = new Set(['jpeg', 'png', 'webp', 'heif', 'avif', 'gif', 'tiff']);

/** The file type is checked by its content (magic bytes via libvips), not by its name. */
async function load(input: Buffer) {
  const image = sharp(input, { failOn: 'error', limitInputPixels: 60_000_000 });
  let format: string | undefined;
  try {
    format = (await image.metadata()).format;
  } catch {
    format = undefined;
  }
  if (!format || !ACCEPTED.has(format)) {
    throw new HttpError(415, 'Dieses Bildformat wird nicht unterstützt (JPEG, PNG, WebP, HEIC).');
  }
  return image.rotate(); // apply EXIF orientation
}

/** Profile picture: square 256 px WebP. Metadata (GPS etc.) is dropped. */
export async function processAvatar(input: Buffer): Promise<Buffer> {
  const image = await load(input);
  return image.resize(256, 256, { fit: 'cover' }).webp({ quality: 82 }).toBuffer();
}

/** Part of the picture, in shares of its width and height (as the browser shows it). */
export interface Crop {
  x: number;
  y: number;
  /** Side of the square, as a share of the width. */
  size: number;
}

/** Original for later changes: upright, at most 1600 px, without metadata. */
export async function avatarSource(input: Buffer): Promise<Buffer> {
  const image = await load(input);
  return image
    .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 85 })
    .toBuffer();
}

/** Square from the source, 256 px WebP. Without a part: the middle. */
export async function cropAvatar(source: Buffer, crop: Crop | null): Promise<Buffer> {
  const image = sharp(source, { failOn: 'error' });
  const { width = 0, height = 0 } = await image.metadata();
  if (!crop || width === 0 || height === 0) {
    return image.resize(256, 256, { fit: 'cover' }).webp({ quality: 82 }).toBuffer();
  }
  const side = Math.max(1, Math.min(width, height, Math.round(crop.size * width)));
  const left = Math.min(Math.max(0, Math.round(crop.x * width)), width - side);
  const top = Math.min(Math.max(0, Math.round(crop.y * height)), height - side);
  return image
    .extract({ left, top, width: side, height: side })
    .resize(256, 256)
    .webp({ quality: 82 })
    .toBuffer();
}

/** Logo: fits into 512 px, transparent background, PNG. */
export async function processLogo(input: Buffer): Promise<Buffer> {
  const image = await load(input);
  return image
    .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
}

/** Built-in logo (plan 11): a plain flame, deliberately no protected emblem. */
export const DEFAULT_LOGO_SVG = (color: string) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M32 6c5 10 15 15 15 28a15 15 0 0 1-30 0c0-7 4-12 8-14 0 5 2 9 6 9-3-8 0-15 1-23z" fill="${color}"/></svg>`,
  );

export function renderDefaultLogo(color: string): Promise<Buffer> {
  return sharp(DEFAULT_LOGO_SVG(color), { density: 576 }).resize(512, 512).png().toBuffer();
}

export type IconName =
  'icon-192.png' | 'icon-512.png' | 'maskable-512.png' | 'apple-touch-icon.png';

export const ICON_NAMES: IconName[] = [
  'icon-192.png',
  'icon-512.png',
  'maskable-512.png',
  'apple-touch-icon.png',
];

/** App icon: logo centred on the secondary colour (rounded by the OS). */
export async function renderIcon(name: IconName, logoPng: Buffer, background: string) {
  const size = name === 'icon-192.png' ? 192 : name === 'apple-touch-icon.png' ? 180 : 512;
  // Maskable icons need a safe zone: the logo must stay within the inner 80 %
  const logoShare = name === 'maskable-512.png' ? 0.55 : 0.7;
  const logoSize = Math.round(size * logoShare);
  const logo = await sharp(logoPng, { density: 300 })
    .resize(logoSize, logoSize, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background } })
    .composite([{ input: logo, gravity: 'center' }])
    .png()
    .toBuffer();
}

/**
 * Own category icon (plan 10.3: SVG or PNG). SVG is converted to PNG, so no
 * foreign SVG code (scripts, external links) ever reaches a browser.
 */
export async function processCategoryIcon(input: Buffer): Promise<Buffer> {
  // Bitmap formats never start with «<»; sharp rejects everything that is not a real SVG
  const start = input.subarray(0, 2000).toString('utf8').trimStart();
  const isSvg = start.startsWith('<') && start.includes('<svg');
  try {
    const image = isSvg
      ? sharp(input, { density: 300, limitInputPixels: 60_000_000 })
      : await load(input);
    return await image
      .resize(96, 96, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(415, 'Das Symbol konnte nicht gelesen werden (SVG oder PNG).');
  }
}
