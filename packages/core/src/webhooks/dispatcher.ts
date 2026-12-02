import type { ResolvedCptConfig } from '../config/types.js';
import { newId } from '../db/ids.js';
import type { WebhookRow } from '../db/schema/core.js';
import type { EventBus, EventEnvelope } from '../events/types.js';
import type { Logger } from '../kernel/logger.js';
import type { WebhookService } from './service.js';
import {
  DELIVERY_HEADER,
  EVENT_HEADER,
  SIGNATURE_HEADER,
  signWebhookPayload,
} from './signature.js';
import { assertPublicDestination } from './url-guard.js';

export interface DeliveryResult {
  webhookId: string;
  ok: boolean;
  status: number | null;
  error: string | null;
  attempts: number;
  durationMs: number;
}

const USER_AGENT = 'Captain-Webhooks/0.1';

class NonRetryableError extends Error {}

/**
 * Delivers domain events to subscribed webhooks.
 *
 * - Signed with HMAC-SHA256 (see signature.ts) so receivers can verify origin and integrity.
 * - Retries transient failures (network errors, timeouts, 408/429/5xx) with exponential backoff;
 *   other 4xx responses are permanent and not retried.
 * - Redirects are not followed (a 3xx counts as a failure) so a receiver cannot bounce Captain
 *   to an internal address.
 * - `webhook.*` events are never dispatched to webhooks, which rules out feedback loops.
 */
export class WebhookDispatcher {
  readonly #service: WebhookService;
  readonly #events: EventBus;
  readonly #config: ResolvedCptConfig['webhooks'];
  readonly #logger: Logger;
  readonly #fetch: typeof fetch;

  constructor(deps: {
    service: WebhookService;
    events: EventBus;
    config: ResolvedCptConfig['webhooks'];
    logger: Logger;
    fetch?: typeof fetch;
  }) {
    this.#service = deps.service;
    this.#events = deps.events;
    this.#config = deps.config;
    this.#logger = deps.logger;
    this.#fetch = deps.fetch ?? globalThis.fetch;
  }

  listen(): void {
    this.#events.onAny(
      async (event) => {
        if (event.name.startsWith('webhook.')) return;
        const hooks = await this.#service.matching(event.name);
        await Promise.allSettled(hooks.map((hook) => this.deliver(hook, event)));
      },
      { id: 'core.webhooks.dispatch' },
    );
  }

  /** Sends a `webhook.ping` once, without retries; used by the "Send test" button. */
  async ping(hook: WebhookRow): Promise<DeliveryResult> {
    const envelope: EventEnvelope<'webhook.ping'> = {
      id: newId('evt'),
      name: 'webhook.ping',
      payload: { webhookId: hook.id },
      occurredAt: new Date().toISOString(),
    };
    return this.deliver(hook, envelope as EventEnvelope, 1);
  }

  async deliver(
    hook: WebhookRow,
    event: EventEnvelope,
    maxAttempts = this.#config.maxAttempts,
  ): Promise<DeliveryResult> {
    const started = performance.now();
    const body = JSON.stringify({
      id: event.id,
      type: event.name,
      createdAt: event.occurredAt,
      data: event.payload,
    });
    let status: number | null = null;
    let error: string | null = null;
    let attempts = 0;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      attempts = attempt;
      try {
        status = await this.#attempt(hook, event, body);
        if (status >= 200 && status < 300) {
          error = null;
          break;
        }
        error = `Receiver responded with HTTP ${status}.`;
        if (status < 500 && status !== 408 && status !== 429) break;
      } catch (caught) {
        status = null;
        error = caught instanceof Error ? caught.message : String(caught);
        if (caught instanceof NonRetryableError) break;
      }
      if (attempt < maxAttempts) await sleep(this.#config.retryBaseDelayMs * 4 ** (attempt - 1));
    }

    const ok = error === null;
    const result: DeliveryResult = {
      webhookId: hook.id,
      ok,
      status,
      error,
      attempts,
      durationMs: Math.round(performance.now() - started),
    };
    await this.#service.recordDelivery(hook.id, { ok, status, error });
    if (ok) {
      await this.#events.emit('webhook.delivery.succeeded', {
        webhookId: hook.id,
        event: event.name,
        status: status ?? 0,
        attempts,
      });
    } else {
      this.#logger.warn(
        { webhookId: hook.id, event: event.name, status, error, attempts },
        'webhook delivery failed',
      );
      await this.#events.emit('webhook.delivery.failed', {
        webhookId: hook.id,
        event: event.name,
        status,
        error: error ?? 'Unknown error',
        attempts,
      });
    }
    return result;
  }

  async #attempt(hook: WebhookRow, event: EventEnvelope, body: string): Promise<number> {
    const url = new URL(hook.url);
    try {
      await assertPublicDestination(url, this.#service.policy);
    } catch (caught) {
      throw new NonRetryableError(caught instanceof Error ? caught.message : String(caught));
    }
    const response = await this.#fetch(url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(this.#config.timeoutMs),
      headers: {
        ...hook.headers,
        'content-type': 'application/json',
        'user-agent': USER_AGENT,
        [EVENT_HEADER]: event.name,
        [DELIVERY_HEADER]: event.id,
        [SIGNATURE_HEADER]: signWebhookPayload(hook.secret, body),
      },
      body,
    });
    await response.body?.cancel();
    return response.status;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
