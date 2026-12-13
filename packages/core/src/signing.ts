import { createHmac } from 'node:crypto';

/** Standard SearchLab outbound signature: `sha256=<hex(HMAC_SHA256(secret, raw_body))>`. */
export function searchlabSignature(secret: string, rawBody: string): string {
  return `sha256=${createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`;
}
