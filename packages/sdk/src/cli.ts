#!/usr/bin/env node
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createClient } from './client.js';
import { generateContentTypes } from './codegen.js';

const USAGE = `Usage: cpt-sdk generate --url <captain base url> [--out <file>] [--token <admin token>]

Generates TypeScript types for your content types from GET /api/content/_schema.
Without --token only public content types are included.`;

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command !== 'generate') {
    process.stdout.write(`${USAGE}\n`);
    return command === undefined || command === 'help' || command === '--help' ? 0 : 2;
  }
  const { values } = parseArgs({
    args: rest,
    options: { url: { type: 'string' }, out: { type: 'string' }, token: { type: 'string' } },
    strict: true,
  });
  if (values.url === undefined) {
    process.stderr.write(`--url is required.\n\n${USAGE}\n`);
    return 2;
  }
  const client = createClient({
    baseUrl: values.url,
    token: values.token ?? process.env.CPT_TOKEN,
  });
  const source = generateContentTypes(await client.content.schema());
  if (values.out === undefined) process.stdout.write(source);
  else {
    await writeFile(values.out, source);
    process.stderr.write(`Wrote ${values.out}\n`);
  }
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  },
);
