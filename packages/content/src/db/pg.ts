/** PostgreSQL materialization of the content schema, read by drizzle-kit. */
import { pgKit } from '@cpt/core';
import { contentSchema } from './schema.js';

export const { schemaState, components, types, entries, values, references } =
  contentSchema.build(pgKit);
