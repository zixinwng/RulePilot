import { randomBytes, pbkdf2 as pbkdf2Callback, timingSafeEqual as nodeTimingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const pbkdf2 = promisify(pbkdf2Callback);
const ITERATIONS = 120_000;
const KEY_LENGTH = 32;
const DIGEST = 'sha256';

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = (await pbkdf2(password, salt, ITERATIONS, KEY_LENGTH, DIGEST)) as Buffer;
  return ['pbkdf2', DIGEST, String(ITERATIONS), salt.toString('base64'), derived.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, digest, iterations, salt, hash] = stored.split('$');
  if (scheme !== 'pbkdf2' || !digest || !iterations || !salt || !hash) return false;
  const derived = (await pbkdf2(password, Buffer.from(salt, 'base64'), Number(iterations), KEY_LENGTH, digest)) as Buffer;
  const expected = Buffer.from(hash, 'base64');
  if (expected.length !== derived.length) return false;
  return nodeTimingSafeEqual(expected, derived);
}
