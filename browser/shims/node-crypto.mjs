// Synchronous subset of node:crypto used by netlify/lib/auth.mjs and store.mjs, built on @noble/hashes.
// scrypt uses Node's defaults (N=16384, r=8, p=1), so password hashes made on Netlify still verify.
import { Buffer } from 'buffer';
import { scrypt } from '@noble/hashes/scrypt';
import { sha256 } from '@noble/hashes/sha256';
import { sha1 } from '@noble/hashes/sha1';
import { hmac } from '@noble/hashes/hmac';

const bytes = (x) => (typeof x === 'string' ? new TextEncoder().encode(x) : x instanceof Uint8Array ? x : new Uint8Array(x));
const out = (u8, enc) => { const b = Buffer.from(u8); return enc ? b.toString(enc) : b; };

export const randomBytes = (n) => Buffer.from(crypto.getRandomValues(new Uint8Array(n)));
export const scryptSync = (password, salt, len) => out(scrypt(bytes(password), bytes(salt), { N: 16384, r: 8, p: 1, dkLen: len }));
export const timingSafeEqual = (a, b) => { if (a.length !== b.length) throw new RangeError('length'); let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; };

function collector(finish) {
  const parts = [];
  const o = { update(x) { parts.push(bytes(x)); return o; }, digest(enc) { const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { all.set(p, i); i += p.length; } return out(finish(all), enc); } };
  return o;
}
export const createHash = (alg) => collector((all) => (alg === 'sha1' ? sha1(all) : sha256(all)));
export const createHmac = (alg, key) => collector((all) => hmac(sha256, bytes(key), all));
