import { createSilentLogger } from '../src/index.js';

export const silentLogger = createSilentLogger();

/** Generates a real PNG with sharp so media tests exercise the full image pipeline. */
export async function pngFixture(width = 1600, height = 900): Promise<Uint8Array> {
  const sharp = (await import('sharp')).default;
  const buffer = await sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 80, b: 40 } },
  })
    .png()
    .toBuffer();
  return new Uint8Array(buffer);
}

export async function json<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T;
}
