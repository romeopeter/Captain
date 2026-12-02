import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Principal } from '../auth/dto.js';
import type { CptContext } from '../kernel/context.js';

/** Hono environment shared by every Captain route. */
export type AppEnv = {
  Variables: {
    /** The kernel context, available to every handler and middleware. */
    cpt: CptContext;
    /** The authenticated admin user, set by `authenticate`. */
    principal: Principal | undefined;
    requestId: string;
  };
};

/** The router a module receives in its `routes()` hook. */
export type CptRouter = OpenAPIHono<AppEnv>;
