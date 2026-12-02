/**
 * Environment -> Captain configuration, shared by every preset.
 *
 * The kernel itself reads only a few variables (PORT, DATABASE_URL, CPT_JWT_SECRET, ...). This file
 * maps the rest of a twelve-factor deployment's environment (object storage, Redis events, CORS,
 * locales, currencies) onto `cpt.config.ts`, so the same config runs locally, in Docker, on Railway,
 * on Fly.io or on a VPS without edits.
 */
import type { CptConfig } from '@cpt/core';

export type Env = Readonly<Record<string, string | undefined>>;

/** Thrown for missing or invalid deployment variables; the message names every problem. */
export class EnvError extends Error {
  constructor(problems: string[]) {
    super(`Invalid environment:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    this.name = 'EnvError';
  }
}

function value(env: Env, name: string): string | undefined {
  const raw = env[name]?.trim();
  return raw === undefined || raw === '' ? undefined : raw;
}

export function list(env: Env, name: string): string[] | undefined {
  const raw = value(env, name);
  return raw === undefined
    ? undefined
    : raw
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
}

export function flag(env: Env, name: string): boolean | undefined {
  const raw = value(env, name)?.toLowerCase();
  if (raw === undefined) return undefined;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  throw new EnvError([`${name} must be true or false (got "${raw}").`]);
}

function required(env: Env, names: string[], problems: string[], context: string): void {
  const missing = names.filter((name) => value(env, name) === undefined);
  if (missing.length > 0) problems.push(`${context} requires ${missing.join(', ')}.`);
}

type Storage = NonNullable<CptConfig['storage']>;

/** CPT_STORAGE=local|s3|r2|cloudinary and the matching credentials. */
export function storageFromEnv(env: Env): Storage {
  const driver = value(env, 'CPT_STORAGE') ?? 'local';
  const problems: string[] = [];
  let storage: Storage;
  switch (driver) {
    case 'local':
      storage = { driver: 'local', root: value(env, 'CPT_UPLOADS_DIR') ?? 'uploads' };
      break;
    case 's3':
      required(env, ['S3_BUCKET'], problems, 'CPT_STORAGE=s3');
      storage = {
        driver: 's3',
        bucket: value(env, 'S3_BUCKET') ?? '',
        region: value(env, 'S3_REGION') ?? 'us-east-1',
        ...(value(env, 'S3_ENDPOINT') ? { endpoint: value(env, 'S3_ENDPOINT') } : {}),
        forcePathStyle: flag(env, 'S3_FORCE_PATH_STYLE') ?? false,
        ...(value(env, 'S3_ACCESS_KEY_ID') ? { accessKeyId: value(env, 'S3_ACCESS_KEY_ID') } : {}),
        ...(value(env, 'S3_SECRET_ACCESS_KEY')
          ? { secretAccessKey: value(env, 'S3_SECRET_ACCESS_KEY') }
          : {}),
        ...(value(env, 'S3_PUBLIC_URL') ? { publicUrl: value(env, 'S3_PUBLIC_URL') } : {}),
        prefix: value(env, 'S3_PREFIX') ?? '',
      };
      break;
    case 'r2':
      required(
        env,
        ['R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_PUBLIC_URL'],
        problems,
        'CPT_STORAGE=r2',
      );
      storage = {
        driver: 'r2',
        accountId: value(env, 'R2_ACCOUNT_ID') ?? '',
        bucket: value(env, 'R2_BUCKET') ?? '',
        accessKeyId: value(env, 'R2_ACCESS_KEY_ID') ?? '',
        secretAccessKey: value(env, 'R2_SECRET_ACCESS_KEY') ?? '',
        publicUrl: value(env, 'R2_PUBLIC_URL') ?? '',
        prefix: value(env, 'R2_PREFIX') ?? '',
      };
      break;
    case 'cloudinary': {
      // CLOUDINARY_URL=cloudinary://<api_key>:<api_secret>@<cloud_name>, as Cloudinary's dashboard shows it.
      const url = value(env, 'CLOUDINARY_URL');
      let parsed: { cloudName?: string; apiKey?: string; apiSecret?: string } = {};
      if (url !== undefined) {
        try {
          const u = new URL(url);
          parsed = {
            cloudName: u.hostname,
            apiKey: decodeURIComponent(u.username),
            apiSecret: decodeURIComponent(u.password),
          };
        } catch {
          problems.push(
            'CLOUDINARY_URL must look like cloudinary://<api_key>:<api_secret>@<cloud_name>.',
          );
        }
      } else {
        required(
          env,
          ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'],
          problems,
          'CPT_STORAGE=cloudinary (or set CLOUDINARY_URL)',
        );
      }
      storage = {
        driver: 'cloudinary',
        cloudName: parsed.cloudName ?? value(env, 'CLOUDINARY_CLOUD_NAME') ?? '',
        apiKey: parsed.apiKey ?? value(env, 'CLOUDINARY_API_KEY') ?? '',
        apiSecret: parsed.apiSecret ?? value(env, 'CLOUDINARY_API_SECRET') ?? '',
        folder: value(env, 'CLOUDINARY_FOLDER') ?? 'captain',
      };
      break;
    }
    default:
      throw new EnvError([`CPT_STORAGE must be local, s3, r2 or cloudinary (got "${driver}").`]);
  }
  if (problems.length > 0) throw new EnvError(problems);
  return storage;
}

/**
 * Infrastructure every preset shares: CORS, events, storage. Database URL, port, JWT secret and
 * Redis URL are read by the kernel itself.
 */
export function infrastructureFromEnv(env: Env): Pick<CptConfig, 'server' | 'events' | 'storage'> {
  const events = value(env, 'CPT_EVENTS') ?? 'memory';
  if (events !== 'memory' && events !== 'bullmq')
    throw new EnvError([`CPT_EVENTS must be memory or bullmq (got "${events}").`]);
  const origins = list(env, 'CPT_CORS_ORIGINS');
  return {
    server: { cors: { origins: origins === undefined || origins.includes('*') ? '*' : origins } },
    events: { driver: events },
    storage: storageFromEnv(env),
  };
}
