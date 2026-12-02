import { z } from 'zod';

/** BCP 47-style locale codes: `en`, `fr`, `en-US`, `pt-BR`, `zh-Hans`. */
export const LOCALE_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

const localeSchema = z
  .string()
  .regex(LOCALE_PATTERN, 'Use a locale code such as "en", "fr" or "en-US".');

/**
 * Options for `modules.content` in cpt.config.ts.
 *
 * Locales are deployment configuration (like currencies in commerce): version-controlled, reviewed,
 * and identical on every instance.
 */
export const contentOptionsSchema = z
  .strictObject({
    defaultLocale: localeSchema.default('en'),
    locales: z.array(localeSchema).min(1).optional(),
    defaultPageSize: z.int().min(1).max(1000).default(25),
    maxPageSize: z.int().min(1).max(1000).default(100),
  })
  .transform((options) => ({
    ...options,
    locales: [...new Set(options.locales ?? [options.defaultLocale])],
  }))
  .refine((options) => options.locales.includes(options.defaultLocale), {
    message: 'defaultLocale must be one of locales.',
    path: ['defaultLocale'],
  })
  .refine((options) => options.defaultPageSize <= options.maxPageSize, {
    message: 'defaultPageSize cannot exceed maxPageSize.',
    path: ['defaultPageSize'],
  });

export type ContentOptionsInput = z.input<typeof contentOptionsSchema>;
export type ContentOptions = z.output<typeof contentOptionsSchema>;
