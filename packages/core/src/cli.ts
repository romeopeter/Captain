import { parseArgs } from 'node:util';
import { SUPER_ADMIN_ROLE } from './auth/service.js';
import { loadConfig } from './config/load-config.js';
import { createCaptain, migrateDatabase } from './kernel/captain.js';
import { isCptError } from './kernel/errors.js';
import { CPT_VERSION } from './version.js';

export interface CliIo {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  cwd: string;
  env: Record<string, string | undefined>;
}

const USAGE = `Captain (CPT) ${CPT_VERSION}

Usage: cpt <command> [options]

Commands:
  start                 Boot Captain and serve HTTP (runs pending migrations unless database.autoMigrate is false)
  migrate               Apply pending migrations for the core and every enabled module, then exit
  user:create           Create an admin user
      --email <email>       (required)
      --password <pw>       (or set CPT_ADMIN_PASSWORD)
      --role <name>         role name, default "${SUPER_ADMIN_ROLE}"
      --name <display name>
  version               Print the version
  help                  Show this message

Global options:
  --config <path>       Path to cpt.config.ts (default: ./cpt.config.ts)
`;

const defaultIo: CliIo = {
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
  cwd: process.cwd(),
  env: process.env,
};

/** Entry point of the `cpt` binary. Resolves with the process exit code. */
export async function runCli(argv: readonly string[], io: CliIo = defaultIo): Promise<number> {
  const [command = 'help', ...rest] = argv;
  try {
    const { values } = parseArgs({
      args: [...rest],
      options: {
        config: { type: 'string' },
        email: { type: 'string' },
        password: { type: 'string' },
        role: { type: 'string' },
        name: { type: 'string' },
      },
      strict: true,
      allowPositionals: false,
    });
    const configOptions = {
      cwd: io.cwd,
      ...(values.config === undefined ? {} : { path: values.config }),
    };

    switch (command) {
      case 'start': {
        const { config } = await loadConfig(configOptions);
        const captain = await createCaptain(config, { env: io.env, cwd: io.cwd });
        await captain.listen();
        await waitForShutdownSignal();
        await captain.close();
        return 0;
      }
      case 'migrate': {
        const { config } = await loadConfig(configOptions);
        const applied = await migrateDatabase(
          { ...config, logger: { level: 'warn' } },
          { env: io.env, cwd: io.cwd },
        );
        io.stdout(`Migrations up to date for: ${applied.join(', ')}`);
        return 0;
      }
      case 'user:create': {
        const email = values.email;
        const password = values.password ?? io.env.CPT_ADMIN_PASSWORD;
        if (email === undefined || password === undefined) {
          io.stderr('user:create requires --email and --password (or CPT_ADMIN_PASSWORD).');
          return 2;
        }
        const { config } = await loadConfig(configOptions);
        const captain = await createCaptain(
          { ...config, logger: { level: 'warn' } },
          { env: io.env, cwd: io.cwd },
        );
        try {
          const roleName = values.role ?? SUPER_ADMIN_ROLE;
          const role = (await captain.ctx.auth.listRoles()).find(
            (candidate) => candidate.name === roleName,
          );
          if (role === undefined) {
            io.stderr(`Role "${roleName}" does not exist.`);
            return 2;
          }
          const user = await captain.ctx.auth.createUser({
            email,
            password,
            displayName: values.name ?? null,
            roleId: role.id,
          });
          io.stdout(`Created ${user.email} (${user.id}) with role ${role.name}.`);
          return 0;
        } finally {
          await captain.close();
        }
      }
      case 'version':
      case '--version':
      case '-v':
        io.stdout(CPT_VERSION);
        return 0;
      case 'help':
      case '--help':
      case '-h':
        io.stdout(USAGE);
        return 0;
      default:
        io.stderr(`Unknown command "${command}".\n\n${USAGE}`);
        return 2;
    }
  } catch (error) {
    if (isCptError(error)) {
      io.stderr(`${error.title}: ${error.message}`);
      for (const issue of error.issues ?? []) io.stderr(`  - ${issue.path}: ${issue.message}`);
      return 1;
    }
    io.stderr(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return 1;
  }
}

function waitForShutdownSignal(): Promise<void> {
  return new Promise((resolve) => {
    const stop = () => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      resolve();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
}
