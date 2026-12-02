import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { signWebhookPayload, ValidationError, verifyWebhookSignature } from '../src/index.js';
import { createTestCaptain, type TestCaptain } from '../src/testing/index.js';
import { assertWebhookUrl, isPrivateAddress } from '../src/webhooks/url-guard.js';
import { json } from './helpers.js';

describe('webhook signatures', () => {
  const secret = 'whsec_test';
  const body = JSON.stringify({ id: 'evt_1', type: 'media.uploaded' });

  it('signs and verifies payloads', () => {
    const header = signWebhookPayload(secret, body);
    expect(header).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(verifyWebhookSignature(secret, body, header)).toBe(true);
  });

  it('rejects tampering, wrong secrets and replays', () => {
    const header = signWebhookPayload(secret, body);
    expect(verifyWebhookSignature(secret, `${body} `, header)).toBe(false);
    expect(verifyWebhookSignature('whsec_other', body, header)).toBe(false);
    const old = signWebhookPayload(secret, body, Math.floor(Date.now() / 1000) - 3600);
    expect(verifyWebhookSignature(secret, body, old)).toBe(false);
    expect(verifyWebhookSignature(secret, body, undefined)).toBe(false);
  });
});

describe('SSRF guard', () => {
  it('classifies private and public addresses', () => {
    for (const address of [
      '10.1.2.3',
      '127.0.0.1',
      '169.254.169.254',
      '172.20.0.1',
      '192.168.1.1',
      '::1',
      'fd00::1',
      '::ffff:10.0.0.1',
    ]) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
    for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) {
      expect(isPrivateAddress(address), address).toBe(false);
    }
  });

  it('enforces https and public destinations in production', () => {
    const production = { allowPrivateNetworks: false };
    expect(() => assertWebhookUrl('http://example.com/hook', production)).toThrow(ValidationError);
    for (const url of [
      'https://localhost/hook',
      'https://10.0.0.5/hook',
      'https://169.254.169.254/latest',
      'https://[::1]/x',
    ]) {
      expect(() => assertWebhookUrl(url, production), url).toThrow(/private networks/);
    }
    expect(() => assertWebhookUrl('https://user:pw@example.com', production)).toThrow(
      /credentials/i,
    );
    expect(() => assertWebhookUrl('ftp://example.com', production)).toThrow(/http or https/);
    expect(assertWebhookUrl('https://example.com/hook', production).hostname).toBe('example.com');
    expect(
      assertWebhookUrl('http://localhost:3000/hook', { allowPrivateNetworks: true }).port,
    ).toBe('3000');
  });
});

interface Received {
  headers: IncomingMessage['headers'];
  body: string;
}

describe('webhook delivery', () => {
  let t: TestCaptain;
  let token: string;
  let server: Server;
  let receiverUrl: string;
  const received: Received[] = [];
  let responses: number[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        received.push({ headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
        res.statusCode = responses.shift() ?? 200;
        res.end('ok');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    receiverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
    t = await createTestCaptain({ webhooks: { retryBaseDelayMs: 1, maxAttempts: 3 } });
    token = await t.superAdminToken();
  });

  afterAll(async () => {
    await t.cleanup();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    received.length = 0;
    responses = [];
  });

  async function createHook(events: string[]) {
    const response = await t.request('/admin/webhooks', {
      method: 'POST',
      token,
      json: { name: 'receiver', url: receiverUrl, events, headers: { 'X-Tenant': 'acme' } },
    });
    expect(response.status).toBe(201);
    return json<{ id: string; secret: string }>(response);
  }

  it('returns the signing secret once and hides it afterwards', async () => {
    const hook = await createHook(['role.*']);
    expect(hook.secret).toMatch(/^whsec_/);
    const listed = await json<Record<string, unknown>[]>(
      await t.request('/admin/webhooks', { token }),
    );
    expect(listed.every((item) => !('secret' in item))).toBe(true);
    const rotated = await json<{ secret: string }>(
      await t.request(`/admin/webhooks/${hook.id}/rotate-secret`, { method: 'POST', token }),
    );
    expect(rotated.secret).not.toBe(hook.secret);
    await t.request(`/admin/webhooks/${hook.id}`, { method: 'DELETE', token });
  });

  it('delivers matching events with a verifiable signature', async () => {
    const hook = await createHook(['role.*']);
    await t.request('/admin/roles', {
      method: 'POST',
      token,
      json: { name: 'reviewer', permissions: ['core.media.read'] },
    });
    await t.captain.ctx.events.drain();

    expect(received).toHaveLength(1);
    const [delivery] = received;
    const payload = JSON.parse(delivery?.body ?? '{}') as { type: string; data: { name: string } };
    expect(payload.type).toBe('role.created');
    expect(payload.data.name).toBe('reviewer');
    expect(delivery?.headers['x-cpt-event']).toBe('role.created');
    expect(delivery?.headers['x-tenant']).toBe('acme');
    expect(
      verifyWebhookSignature(
        hook.secret,
        delivery?.body ?? '',
        String(delivery?.headers['x-cpt-signature']),
      ),
    ).toBe(true);

    const stored = await json<{ lastStatus: number; failureCount: number }>(
      await t.request(`/admin/webhooks/${hook.id}`, { token }),
    );
    expect(stored).toMatchObject({ lastStatus: 200, failureCount: 0 });
    await t.request(`/admin/webhooks/${hook.id}`, { method: 'DELETE', token });
  });

  it('retries transient failures and stops on permanent ones', async () => {
    const hook = await createHook(['role.updated', 'role.deleted']);
    const roles = await json<{ id: string; name: string }[]>(
      await t.request('/admin/roles', { token }),
    );
    const reviewer = roles.find((role) => role.name === 'reviewer');

    responses = [500, 503, 200];
    await t.request(`/admin/roles/${reviewer?.id}`, {
      method: 'PATCH',
      token,
      json: { description: 'x' },
    });
    await t.captain.ctx.events.drain();
    expect(received).toHaveLength(3);

    received.length = 0;
    responses = [400];
    await t.request(`/admin/roles/${reviewer?.id}`, { method: 'DELETE', token });
    await t.captain.ctx.events.drain();
    expect(received).toHaveLength(1);
    const stored = await json<{ lastStatus: number; failureCount: number; lastError: string }>(
      await t.request(`/admin/webhooks/${hook.id}`, { token }),
    );
    expect(stored).toMatchObject({ lastStatus: 400, failureCount: 1 });
    expect(stored.lastError).toContain('HTTP 400');
    await t.request(`/admin/webhooks/${hook.id}`, { method: 'DELETE', token });
  });

  it('sends a test ping on demand', async () => {
    const hook = await createHook(['media.uploaded']);
    const result = await json<{ ok: boolean; status: number; attempts: number }>(
      await t.request(`/admin/webhooks/${hook.id}/test`, { method: 'POST', token }),
    );
    expect(result).toMatchObject({ ok: true, status: 200, attempts: 1 });
    expect(JSON.parse(received[0]?.body ?? '{}')).toMatchObject({ type: 'webhook.ping' });
  });

  it('validates event patterns and reserved headers', async () => {
    const badPattern = await t.request('/admin/webhooks', {
      method: 'POST',
      token,
      json: { name: 'x', url: receiverUrl, events: ['Media Uploaded'] },
    });
    expect(badPattern.status).toBe(400);
    const reserved = await t.request('/admin/webhooks', {
      method: 'POST',
      token,
      json: {
        name: 'x',
        url: receiverUrl,
        events: ['*'],
        headers: { 'X-CPT-Signature': 'forged' },
      },
    });
    expect(reserved.status).toBe(400);
  });
});
