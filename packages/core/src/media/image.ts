/**
 * Image processing with sharp (libvips): fast, low-memory, and streaming.
 *
 * Every upload of a raster image produces responsive variants: one per (format x breakpoint),
 * never upscaled, EXIF-rotated, and stripped of metadata (GPS coordinates, camera serials). The
 * original is kept untouched so variants can always be regenerated with different settings.
 */

export type ImageFormat = 'webp' | 'avif' | 'jpeg' | 'png';

export interface ImageInfo {
  width: number;
  height: number;
  format: string;
  animated: boolean;
}

export interface RenderedVariant {
  name: string;
  format: ImageFormat;
  mimeType: string;
  width: number;
  height: number;
  body: Uint8Array;
}

/** Raster formats sharp can decode and that are worth re-encoding. */
export const PROCESSABLE_IMAGE_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/tiff',
  'image/gif',
]);

const MIME_BY_FORMAT: Record<ImageFormat, string> = {
  webp: 'image/webp',
  avif: 'image/avif',
  jpeg: 'image/jpeg',
  png: 'image/png',
};

async function loadSharp() {
  return (await import('sharp')).default;
}

/** Reads dimensions and format; returns undefined if the bytes are not a decodable image. */
export async function inspectImage(body: Uint8Array): Promise<ImageInfo | undefined> {
  const sharp = await loadSharp();
  try {
    const metadata = await sharp(body).metadata();
    if (
      metadata.width === undefined ||
      metadata.height === undefined ||
      metadata.format === undefined
    ) {
      return undefined;
    }
    // EXIF orientations 5-8 rotate by 90 degrees: report the dimensions as displayed.
    const rotated = (metadata.orientation ?? 1) >= 5;
    return {
      width: rotated ? metadata.height : metadata.width,
      height: rotated ? metadata.width : metadata.height,
      format: metadata.format,
      animated: (metadata.pages ?? 1) > 1,
    };
  } catch {
    return undefined;
  }
}

export interface VariantOptions {
  formats: readonly ImageFormat[];
  breakpoints: readonly number[];
  quality: number;
}

/** Target widths: every breakpoint narrower than the original, plus the original width. */
export function variantWidths(originalWidth: number, breakpoints: readonly number[]): number[] {
  const widths = new Set(breakpoints.filter((width) => width < originalWidth));
  widths.add(originalWidth);
  return [...widths].sort((a, b) => a - b);
}

export async function renderVariants(
  body: Uint8Array,
  info: ImageInfo,
  options: VariantOptions,
): Promise<RenderedVariant[]> {
  const sharp = await loadSharp();
  const variants: RenderedVariant[] = [];
  for (const format of options.formats) {
    for (const width of variantWidths(info.width, options.breakpoints)) {
      const { data, info: output } = await sharp(body)
        .rotate()
        .resize({ width, withoutEnlargement: true })
        .toFormat(format, { quality: options.quality })
        .toBuffer({ resolveWithObject: true });
      variants.push({
        name: width === info.width ? `original.${format}` : `w${width}.${format}`,
        format,
        mimeType: MIME_BY_FORMAT[format],
        width: output.width,
        height: output.height,
        body: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      });
    }
  }
  return variants;
}

export function mimeTypeForFormat(format: ImageFormat): string {
  return MIME_BY_FORMAT[format];
}
