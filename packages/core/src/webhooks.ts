import { timingSafeEqual } from 'node:crypto';
import type { Database } from './db/types.js';
import type { Encryption } from './crypto.js';
import { randomId, sha256Hex } from './ids.js';
import { searchlabSignature } from './signing.js';
import { isUniqueViolation } from './actions/registry.js';

export const WEBHOOK_DELIVERY_RETENTION_DAYS = 7;
export const WEBHOOK_TIMEOUT_MS = 5000;

export type WebhookSource = 'trafficlab' | 'queryjudge' | 'caseloop' | 'searchgateway';
export type WebhookDirection = 'inbound' | 'outbound';
export type WebhookDeliveryStatus = 'processing' | 'processed' | 'ignored' | 'sent' | 'failed';

export interface WebhookDeliveryRow {
  id: string;
  tenant_id: string;
  direction: WebhookDirection;
  source: WebhookSource;
  delivery_id: string;
  event: string;
  payload_sha256: string;
  status: WebhookDeliveryStatus;
  attempts: number;
  last_error: string | null;
  created_at: string;
}

export interface InboundLinkRow {
  id: string;
  tenant_id: string;
  endpoint: string;
  token_encrypted: string | null;
  config_json: string;
}

/** Constant-time verification of `sha256=<hex(HMAC_SHA256(secret, raw_body))>`. */
export function verifySearchlabSignature(
  secret: string,
  rawBody: string,
  header: string | undefined,
): boolean {
  if (!header) return false;
  const expected = searchlabSignature(secret, rawBody);
  const left = Buffer.from(header.trim());
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/** Resolves the tenant link that signed an inbound webhook by trying each enabled link secret. */
export async function findLinkBySignature(
  db: Database,
  encryption: Encryption | undefined,
  source: WebhookSource,
  rawBody: string,
  signature: string | undefined,
): Promise<{ link: InboundLinkRow; secret: string } | null> {
  if (!signature) return null;
  const links = await db.all<InboundLinkRow>(
    'select id, tenant_id, endpoint, token_encrypted, config_json from sister_links where type = ? and enabled = 1',
    [source],
  );
  for (const link of links) {
    if (!link.token_encrypted) continue;
    let secret: string;
    try {
      secret = encryption ? encryption.decrypt(link.token_encrypted) : '';
    } catch {
      continue;
    }
    if (verifySearchlabSignature(secret, rawBody, signature)) {
      return { link, secret };
    }
  }
  return null;
}

export function parseLinkConfig(link: InboundLinkRow): Record<string, unknown> {
  try {
    return JSON.parse(link.config_json) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export interface BeginInboundInput {
  tenantId: string;
  source: WebhookSource;
  deliveryId: string;
  event: string;
  rawBody: string;
  now: Date;
}

/** Inserts an inbound delivery exactly once; returns `duplicate: true` for replays. */
export async function beginInboundDelivery(
  db: Database,
  input: BeginInboundInput,
): Promise<{ duplicate: boolean; id: string }> {
  const existing = await db.get<{ id: string }>(
    `select id from webhook_deliveries
      where tenant_id = ? and source = ? and direction = 'inbound' and delivery_id = ?`,
    [input.tenantId, input.source, input.deliveryId],
  );
  if (existing) return { duplicate: true, id: existing.id };
  const id = randomId('whd');
  try {
    await db.run(
      `insert into webhook_deliveries
        (id, tenant_id, direction, source, delivery_id, event, payload_sha256, status, attempts, last_error, created_at)
       values (?, ?, 'inbound', ?, ?, ?, ?, 'processing', 1, null, ?)`,
      [
        id,
        input.tenantId,
        input.source,
        input.deliveryId,
        input.event,
        sha256Hex(input.rawBody),
        input.now.toISOString(),
      ],
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      const row = await db.get<{ id: string }>(
        `select id from webhook_deliveries
          where tenant_id = ? and source = ? and direction = 'inbound' and delivery_id = ?`,
        [input.tenantId, input.source, input.deliveryId],
      );
      return { duplicate: true, id: row?.id ?? id };
    }
    throw error;
  }
  return { duplicate: false, id };
}

export async function finishInboundDelivery(
  db: Database,
  id: string,
  status: Exclude<WebhookDeliveryStatus, 'processing' | 'sent'>,
  lastError?: string,
): Promise<void> {
  await db.run('update webhook_deliveries set status = ?, last_error = ? where id = ?', [
    status,
    lastError ?? null,
    id,
  ]);
}

export interface OutboundInput {
  tenantId: string;
  source: WebhookSource;
  event: string;
  url: string;
  secret: string;
  body: Record<string, unknown>;
  now: Date;
  fetchImpl?: typeof fetch;
}

export interface OutboundResult {
  status: 'sent' | 'failed';
  delivery_id: string;
  error?: string;
}

/**
 * Best-effort outbound delivery. Never throws: failures are recorded and audited by callers.
 */
export async function sendOutboundWebhook(
  db: Database,
  input: OutboundInput,
): Promise<OutboundResult> {
  const deliveryId = randomId('whd');
  const rawBody = JSON.stringify(input.body);
  let status: 'sent' | 'failed' = 'failed';
  let error: string | undefined;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);
  try {
    const response = await (input.fetchImpl ?? fetch)(input.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-searchlab-signature': searchlabSignature(input.secret, rawBody),
        'x-searchlab-delivery-id': deliveryId,
        'x-searchlab-event': input.event,
      },
      body: rawBody,
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Webhook responded ${response.status}`);
    status = 'sent';
  } catch (cause) {
    const name = (cause as { name?: string } | undefined)?.name;
    error = name === 'AbortError' ? 'Webhook timed out' : 'Webhook delivery failed';
  } finally {
    clearTimeout(timeout);
  }
  await db.run(
    `insert into webhook_deliveries
      (id, tenant_id, direction, source, delivery_id, event, payload_sha256, status, attempts, last_error, created_at)
     values (?, ?, 'outbound', ?, ?, ?, ?, ?, 1, ?, ?)`,
    [
      deliveryId,
      input.tenantId,
      input.source,
      deliveryId,
      input.event,
      sha256Hex(rawBody),
      status,
      error ?? null,
      input.now.toISOString(),
    ],
  );
  return { status, delivery_id: deliveryId, ...(error ? { error } : {}) };
}
