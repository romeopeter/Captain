import { decodeJwt, jwtVerify, SignJWT } from 'jose';
import { newId } from '../db/ids.js';
import { UnauthorizedError } from '../kernel/errors.js';

export interface AccessTokenClaims {
  /** User id. */
  sub: string;
  jti: string;
  iat: number;
  exp: number;
}

export interface IssuedToken {
  token: string;
  expiresAt: Date;
}

export const ADMIN_TOKEN_AUDIENCE = 'cpt:admin';

/**
 * Stateless admin access tokens (JWT, HS256).
 *
 * The token carries identity only (`sub`), never permissions: the `authenticate` middleware loads
 * the user and role on every request, so deactivating a user or editing a role takes effect
 * immediately rather than when the token expires.
 */
export class TokenService {
  readonly #key: Uint8Array;
  readonly #ttl: string;
  readonly #issuer: string;

  constructor(options: { secret: string; ttl: string; issuer: string }) {
    this.#key = new TextEncoder().encode(options.secret);
    this.#ttl = options.ttl;
    this.#issuer = options.issuer;
  }

  async issue(userId: string): Promise<IssuedToken> {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(userId)
      .setIssuer(this.#issuer)
      .setAudience(ADMIN_TOKEN_AUDIENCE)
      .setJti(newId('tok'))
      .setIssuedAt()
      .setExpirationTime(this.#ttl)
      .sign(this.#key);
    const { exp } = decodeJwt(token);
    return { token, expiresAt: new Date((exp ?? 0) * 1000) };
  }

  async verify(token: string): Promise<AccessTokenClaims> {
    try {
      const { payload } = await jwtVerify(token, this.#key, {
        issuer: this.#issuer,
        audience: ADMIN_TOKEN_AUDIENCE,
        algorithms: ['HS256'],
      });
      if (typeof payload.sub !== 'string' || typeof payload.jti !== 'string') {
        throw new UnauthorizedError('Malformed access token.');
      }
      return { sub: payload.sub, jti: payload.jti, iat: payload.iat ?? 0, exp: payload.exp ?? 0 };
    } catch (error) {
      if (error instanceof UnauthorizedError) throw error;
      throw new UnauthorizedError('Invalid or expired access token.');
    }
  }
}
