/** SQLite materialization of the content schema, read by drizzle-kit. */
import { sqliteKit } from '@cpt/core';
import { contentSchema } from './schema.js';

export const { schemaState, components, types, entries, values, references } =
  contentSchema.build(sqliteKit);
