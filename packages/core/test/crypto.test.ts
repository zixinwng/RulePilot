import { describe, expect, it } from 'vitest';
import { createEncryption, loadEncryptionKey, maskSecret } from '../src/crypto.js';
import { TEST_KEY } from './helpers.js';

describe('AES-256-GCM credential encryption', () => {
  it('round-trips secrets and produces a versioned envelope', () => {
    const encryption = createEncryption(TEST_KEY);
    const envelope = encryption.encrypt('super-secret-token');
    expect(envelope.startsWith('v1:')).toBe(true);
    expect(envelope).not.toContain('super-secret-token');
    expect(encryption.decrypt(envelope)).toBe('super-secret-token');
  });

  it('fails on tampered ciphertext, IV, or tag', () => {
    const encryption = createEncryption(TEST_KEY);
    const [version, iv, tag, cipher] = encryption.encrypt('secret').split(':');
    const flip = (value: string) => (value[0] === 'A' ? 'B' : 'A') + value.slice(1);
    expect(() => encryption.decrypt([version, flip(iv!), tag!, cipher!].join(':'))).toThrow();
    expect(() => encryption.decrypt([version, iv!, flip(tag!), cipher!].join(':'))).toThrow();
    expect(() => encryption.decrypt([version, iv!, tag!, flip(cipher!)].join(':'))).toThrow();
  });

  it('rejects a missing or invalid encryption key', () => {
    expect(() => loadEncryptionKey(undefined)).toThrow(/RULEPILOT_ENCRYPTION_KEY/);
    expect(() => loadEncryptionKey('')).toThrow(/RULEPILOT_ENCRYPTION_KEY/);
    expect(() => loadEncryptionKey('too-short')).toThrow(/32 bytes/);
    expect(() => loadEncryptionKey(Buffer.alloc(16, 1).toString('base64'))).toThrow(/32 bytes/);
  });

  it('accepts base64, hex, and raw 32-byte keys', () => {
    const bytes = Buffer.alloc(32, 3);
    expect(loadEncryptionKey(bytes.toString('base64'))).toHaveLength(32);
    expect(loadEncryptionKey(bytes.toString('hex'))).toHaveLength(32);
    expect(loadEncryptionKey(bytes.toString('latin1'))).toHaveLength(32);
  });

  it('masks secrets for read APIs', () => {
    expect(maskSecret('abcdefghijklmnop')).toEqual({ has: true, hint: '••••mnop' });
    expect(maskSecret('')).toEqual({ has: false });
    expect(maskSecret(null)).toEqual({ has: false });
  });
});
