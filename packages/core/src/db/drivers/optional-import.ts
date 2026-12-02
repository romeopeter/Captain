import { ConfigError } from '../../kernel/errors.js';

/**
 * Imports an optional peer dependency, turning "module not found" into an actionable error.
 * Heavy or situational drivers (pg, PGlite, BullMQ, AWS SDK, Cloudinary) are only loaded when the
 * configuration actually selects them.
 */
export async function optionalImport<T>(
  load: () => Promise<T>,
  specifier: string,
  purpose: string,
): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if (isModuleNotFound(error, specifier)) {
      throw new ConfigError(
        `${purpose} requires the optional dependency "${specifier}". Install it with: npm install ${specifier}`,
      );
    }
    throw error;
  }
}

function isModuleNotFound(error: unknown, specifier: string): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  const notFound = code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND';
  return notFound && typeof message === 'string' && message.includes(specifier);
}
