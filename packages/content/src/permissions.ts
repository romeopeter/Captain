import type { PermissionDefinition } from '@cpt/core';

export const CONTENT_PERMISSIONS: readonly PermissionDefinition[] = [
  { key: 'content.types.read', description: 'View content types and components' },
  {
    key: 'content.types.write',
    description: 'Create, change and delete content types and components',
  },
  {
    key: 'content.entries.read',
    description: 'Read drafts, private fields and non-public content types',
  },
  { key: 'content.entries.write', description: 'Create, edit and delete entries' },
  { key: 'content.entries.publish', description: 'Publish, unpublish and discard drafts' },
];
