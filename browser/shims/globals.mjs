// Globals the Netlify API code expects (process.env, Buffer), provided in the browser.
import { Buffer as B } from 'buffer';
export const Buffer = B;
export const process = { env: {} };

// The browser Buffer package predates the "base64url" encoding that the API uses for tokens and session cookies.
const toStr = B.prototype.toString, from = B.from;
B.prototype.toString = function (enc, ...rest) {
  return enc === 'base64url' ? toStr.call(this, 'base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : toStr.call(this, enc, ...rest);
};
B.from = function (v, enc, len) {
  if (enc === 'base64url') return from.call(this, String(v).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  return from.call(this, v, enc, len);
};
