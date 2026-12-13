import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const KEY_BYTES = 32;
const IV_BYTES = 12;
const VERSION = 'v1';

export class EncryptionKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EncryptionKeyError';
  }
}

export interface Encryption {
  encrypt: (plaintext: string) => string;
  decrypt: (envelope: string) => string;
}

/** Accepts base64, hex, or raw 32-byte material from RULEPILOT_ENCRYPTION_KEY. */
export function loadEncryptionKey(input: string | undefined | null): Buffer {
  if (!input) {
    throw new EncryptionKeyError('RULEPILOT_ENCRYPTION_KEY is required (32 bytes, base64/hex/raw)');
  }
  let key: Buffer | undefined;
  if (/^[0-9a-fA-F]{64}$/.test(input)) {
    key = Buffer.from(input, 'hex');
  } else {
    const base64 = Buffer.from(input, 'base64');
    if (base64.length === KEY_BYTES && base64.toString('base64').replace(/=+$/, '') === input.replace(/=+$/, '')) {
      key = base64;
    } else {
      const raw = Buffer.from(input, 'utf8');
      if (raw.length === KEY_BYTES) key = raw;
    }
  }
  if (!key || key.length !== KEY_BYTES) {
    throw new EncryptionKeyError('RULEPILOT_ENCRYPTION_KEY must decode to exactly 32 bytes');
  }
  return key;
}

export function createEncryption(secret: string): Encryption {
  const key = loadEncryptionKey(secret);
  return {
    encrypt(plaintext: string) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return [VERSION, iv.toString('base64'), tag.toString('base64'), ciphertext.toString('base64')].join(':');
    },
    decrypt(envelope: string) {
      const [version, ivPart, tagPart, cipherPart] = envelope.split(':');
      if (version !== VERSION || !ivPart || !tagPart || !cipherPart) {
        throw new Error('Unsupported encrypted value envelope');
      }
      const iv = Buffer.from(ivPart, 'base64');
      const tag = Buffer.from(tagPart, 'base64');
      if (iv.length !== IV_BYTES || tag.length !== 16) {
        throw new Error('Invalid encrypted value envelope');
      }
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(Buffer.from(cipherPart, 'base64')), decipher.final()]).toString('utf8');
    },
  };
}

export function maskSecret(secret: string | null | undefined): { has: boolean; hint?: string } {
  if (!secret) return { has: false };
  return { has: true, hint: `••••${secret.slice(-4)}` };
}
