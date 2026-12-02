import { type CptRouter, errorResponses, guard, jsonBody, jsonResponse } from '@cpt/core';
import { createRoute, z } from '@hono/zod-openapi';
import { componentInputSchema, contentTypeInputSchema } from '../schema/definitions.js';
import type { FieldTypeRegistry } from '../schema/field-types/registry.js';
import type { ContentSchemaService } from '../schema/service.js';

const FieldSchema = z.record(z.string(), z.unknown()).openapi('ContentField');

const ContentTypeSchema = z
  .object({
    id: z.string(),
    apiId: z.string(),
    pluralApiId: z.string(),
    kind: z.enum(['collection', 'single']),
    displayName: z.string(),
    description: z.string().nullable(),
    options: z.object({
      draftAndPublish: z.boolean(),
      localized: z.boolean(),
      public: z.boolean(),
    }),
    fields: z.array(FieldSchema),
    owner: z.string().nullable(),
    version: z.number().int(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('ContentType');

const ComponentSchema = z
  .object({
    id: z.string(),
    uid: z.string(),
    category: z.string(),
    displayName: z.string(),
    description: z.string().nullable(),
    icon: z.string().nullable(),
    fields: z.array(FieldSchema),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('ContentComponent');

const FieldTypeSchema = z
  .object({
    type: z.string(),
    label: z.string(),
    description: z.string(),
    owner: z.string(),
    filterable: z.boolean(),
    supportsUnique: z.boolean(),
    topLevelOnly: z.boolean(),
    referenceKind: z.string().nullable(),
    optionsSchema: z.unknown(),
  })
  .openapi('ContentFieldType');

const apiIdParams = z.object({
  apiId: z.string().openapi({ param: { name: 'apiId', in: 'path' } }),
});
const uidParams = z.object({ uid: z.string().openapi({ param: { name: 'uid', in: 'path' } }) });

/** The Content-Type Builder API: `/admin/content/types`, `/admin/content/components`, field types. */
export function registerSchemaRoutes(
  router: CptRouter,
  schema: ContentSchemaService,
  fieldTypes: FieldTypeRegistry,
): void {
  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/content/field-types',
      tags: ['Content schema'],
      summary: 'Field types available to the Content-Type Builder (built-in and plugin)',
      ...guard('content.types.read'),
      responses: {
        200: jsonResponse(z.array(FieldTypeSchema), 'Field types'),
        ...errorResponses(401, 403),
      },
    }),
    (c) => c.json(fieldTypes.list(), 200),
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/content/types',
      tags: ['Content schema'],
      summary: 'List content types',
      ...guard('content.types.read'),
      responses: {
        200: jsonResponse(z.array(ContentTypeSchema), 'Content types'),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => c.json(await schema.listTypes(), 200),
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/admin/content/types',
      tags: ['Content schema'],
      summary: 'Create a content type',
      ...guard('content.types.write'),
      request: { body: jsonBody(contentTypeInputSchema) },
      responses: {
        201: jsonResponse(ContentTypeSchema, 'Created'),
        ...errorResponses(400, 401, 403, 409),
      },
    }),
    async (c) => c.json(await schema.createType(c.req.valid('json')), 201),
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/content/types/{apiId}',
      tags: ['Content schema'],
      summary: 'Get a content type',
      ...guard('content.types.read'),
      request: { params: apiIdParams },
      responses: {
        200: jsonResponse(ContentTypeSchema, 'The content type'),
        ...errorResponses(401, 403, 404),
      },
    }),
    async (c) => c.json(await schema.getType(c.req.valid('param').apiId), 200),
  );

  router.openapi(
    createRoute({
      method: 'put',
      path: '/admin/content/types/{apiId}',
      tags: ['Content schema'],
      summary: 'Replace a content type definition (indexes of existing entries are rebuilt)',
      ...guard('content.types.write'),
      request: { params: apiIdParams, body: jsonBody(contentTypeInputSchema) },
      responses: {
        200: jsonResponse(ContentTypeSchema, 'Updated'),
        ...errorResponses(400, 401, 403, 404, 409),
      },
    }),
    async (c) =>
      c.json(await schema.updateType(c.req.valid('param').apiId, c.req.valid('json')), 200),
  );

  router.openapi(
    createRoute({
      method: 'delete',
      path: '/admin/content/types/{apiId}',
      tags: ['Content schema'],
      summary: 'Delete a content type (pass purge=true to delete its entries too)',
      ...guard('content.types.write'),
      request: {
        params: apiIdParams,
        query: z.object({ purge: z.enum(['true', 'false']).optional() }),
      },
      responses: { 204: { description: 'Deleted' }, ...errorResponses(401, 403, 404, 409) },
    }),
    async (c) => {
      await schema.deleteType(c.req.valid('param').apiId, {
        purge: c.req.valid('query').purge === 'true',
      });
      return c.body(null, 204);
    },
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/content/types/{apiId}/schema',
      tags: ['Content schema'],
      summary: 'JSON Schema of the writable data of a content type',
      ...guard('content.types.read'),
      request: { params: apiIdParams },
      responses: {
        200: jsonResponse(z.record(z.string(), z.unknown()), 'JSON Schema'),
        ...errorResponses(401, 403, 404),
      },
    }),
    async (c) => {
      const type = await schema.compiledType(c.req.valid('param').apiId);
      return c.json(type.jsonSchema() as Record<string, unknown>, 200);
    },
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/content/components',
      tags: ['Content schema'],
      summary: 'List components',
      ...guard('content.types.read'),
      responses: {
        200: jsonResponse(z.array(ComponentSchema), 'Components'),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => c.json(await schema.listComponents(), 200),
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/admin/content/components',
      tags: ['Content schema'],
      summary: 'Create a component',
      ...guard('content.types.write'),
      request: { body: jsonBody(componentInputSchema) },
      responses: {
        201: jsonResponse(ComponentSchema, 'Created'),
        ...errorResponses(400, 401, 403, 409),
      },
    }),
    async (c) => c.json(await schema.createComponent(c.req.valid('json')), 201),
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/content/components/{uid}',
      tags: ['Content schema'],
      summary: 'Get a component',
      ...guard('content.types.read'),
      request: { params: uidParams },
      responses: {
        200: jsonResponse(ComponentSchema, 'The component'),
        ...errorResponses(401, 403, 404),
      },
    }),
    async (c) => c.json(await schema.getComponent(c.req.valid('param').uid), 200),
  );

  router.openapi(
    createRoute({
      method: 'put',
      path: '/admin/content/components/{uid}',
      tags: ['Content schema'],
      summary: 'Replace a component definition',
      ...guard('content.types.write'),
      request: { params: uidParams, body: jsonBody(componentInputSchema) },
      responses: {
        200: jsonResponse(ComponentSchema, 'Updated'),
        ...errorResponses(400, 401, 403, 404, 409),
      },
    }),
    async (c) =>
      c.json(await schema.updateComponent(c.req.valid('param').uid, c.req.valid('json')), 200),
  );

  router.openapi(
    createRoute({
      method: 'delete',
      path: '/admin/content/components/{uid}',
      tags: ['Content schema'],
      summary: 'Delete an unused component',
      ...guard('content.types.write'),
      request: { params: uidParams },
      responses: { 204: { description: 'Deleted' }, ...errorResponses(401, 403, 404, 409) },
    }),
    async (c) => {
      await schema.deleteComponent(c.req.valid('param').uid);
      return c.body(null, 204);
    },
  );
}
