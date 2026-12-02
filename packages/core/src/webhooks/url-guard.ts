import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { ValidationError } from '../kernel/errors.js';

/**
 * SSRF protection for outbound webhooks.
 *
 * A webhook URL is attacker-influenced input that makes the *server* send requests. Without a guard,
 * `http://169.254.169.254/latest/meta-data/` would leak cloud credentials and `http://localhost:5432`
 * would probe internal services. In production Captain refuses private, loopback, link-local and
 * CGNAT destinations both when the webhook is saved (literal IPs) and right before each delivery
 * (after DNS resolution, so a hostname cannot point inside the network).
 */
const PRIVATE_RANGES = new BlockList();
PRIVATE_RANGES.addSubnet('0.0.0.0', 8, 'ipv4');
PRIVATE_RANGES.addSubnet('10.0.0.0', 8, 'ipv4');
PRIVATE_RANGES.addSubnet('100.64.0.0', 10, 'ipv4');
PRIVATE_RANGES.addSubnet('127.0.0.0', 8, 'ipv4');
PRIVATE_RANGES.addSubnet('169.254.0.0', 16, 'ipv4');
PRIVATE_RANGES.addSubnet('172.16.0.0', 12, 'ipv4');
PRIVATE_RANGES.addSubnet('192.168.0.0', 16, 'ipv4');
PRIVATE_RANGES.addSubnet('198.18.0.0', 15, 'ipv4');
PRIVATE_RANGES.addAddress('::', 'ipv6');
PRIVATE_RANGES.addAddress('::1', 'ipv6');
PRIVATE_RANGES.addSubnet('fc00::', 7, 'ipv6');
PRIVATE_RANGES.addSubnet('fe80::', 10, 'ipv6');

export function isPrivateAddress(address: string): boolean {
  const mapped = address.toLowerCase().startsWith('::ffff:') ? address.slice(7) : address;
  const family = isIP(mapped);
  if (family === 0) return false;
  return PRIVATE_RANGES.check(mapped, family === 4 ? 'ipv4' : 'ipv6');
}

export interface UrlPolicy {
  allowPrivateNetworks: boolean;
}

/** Validates a webhook URL when it is created or updated. */
export function assertWebhookUrl(raw: string, policy: UrlPolicy): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ValidationError('Webhook URL is not a valid URL.', [
      { path: 'url', message: 'Invalid URL.' },
    ]);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new ValidationError('Webhook URLs must use http or https.', [
      { path: 'url', message: 'Unsupported scheme.' },
    ]);
  }
  if (url.username !== '' || url.password !== '') {
    throw new ValidationError('Put credentials in webhook headers, not in the URL.', [
      { path: 'url', message: 'Credentials in URL.' },
    ]);
  }
  if (!policy.allowPrivateNetworks) {
    if (url.protocol !== 'https:') {
      throw new ValidationError('Webhook URLs must use https in production.', [
        { path: 'url', message: 'Use https.' },
      ]);
    }
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host.endsWith('.localhost') || isPrivateAddress(host)) {
      throw new ValidationError('Webhook URLs may not target private networks.', [
        { path: 'url', message: 'Private or loopback address.' },
      ]);
    }
  }
  return url;
}

/** Resolves the host right before delivery and rejects private destinations. */
export async function assertPublicDestination(url: URL, policy: UrlPolicy): Promise<void> {
  if (policy.allowPrivateNetworks) return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses =
    isIP(host) !== 0 ? [host] : (await lookup(host, { all: true })).map((entry) => entry.address);
  if (addresses.some(isPrivateAddress)) {
    throw new Error(`Refusing to deliver: ${url.hostname} resolves to a private network address.`);
  }
}
