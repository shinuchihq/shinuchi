// ULIDs (Worker and newsletter tab, Security primitives): 48 bits of milliseconds since the Unix
// epoch, then 80 random bits, as 26 characters of uppercase Crockford Base32.
import { randomBytes } from './crypto.js';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function ulid(now: number = Date.now(), random: Uint8Array = randomBytes(10)): string {
  let time = '';
  let t = now;
  for (let i = 0; i < 10; i++) {
    time = (ALPHABET[t % 32] ?? '0') + time;
    t = Math.floor(t / 32);
  }
  // 80 bits as 16 characters of 5 bits each.
  let bits = 0;
  let value = 0;
  let rest = '';
  for (const byte of random) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      rest += ALPHABET[(value >> (bits - 5)) & 31] ?? '0';
      bits -= 5;
    }
  }
  return time + rest;
}
