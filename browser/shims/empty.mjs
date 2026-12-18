// node:fs / node:path are only used by the local-folder store, which the browser build never uses.
export const promises = {};
export const join = (...a) => a.join('/');
export const dirname = (p) => p.split('/').slice(0, -1).join('/');
export default {};
