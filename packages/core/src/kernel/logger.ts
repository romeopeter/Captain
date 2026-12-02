import { type Logger as PinoLogger, pino } from 'pino';

export type Logger = PinoLogger;
export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

export interface LoggerOptions {
  level: LogLevel;
  name?: string;
}

/**
 * Structured JSON logger. Captain logs JSON in every environment; pipe through `pino-pretty`
 * during development for human-friendly output.
 */
export function createLogger(options: LoggerOptions): Logger {
  return pino({
    name: options.name ?? 'captain',
    level: options.level,
    redact: {
      paths: [
        'password',
        '*.password',
        'passwordHash',
        '*.passwordHash',
        'secret',
        '*.secret',
        'token',
        '*.token',
        'headers.authorization',
        '*.headers.authorization',
      ],
      censor: '[redacted]',
    },
  });
}

/** A logger that discards everything; used by tests and tooling. */
export function createSilentLogger(): Logger {
  return pino({ level: 'silent' });
}
