// ponytail: a page-local counter is enough for a React key. crypto.randomUUID()
// would need a secure context (HTTPS or localhost).
let nextClientKey = 0;

/** Returns a key that stays unique for the lifetime of the page. */
export const newClientKey = (): string => `client-${nextClientKey++}`;

/** Returns a new id (a random UUID) for something the server will store. */
export const newId = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'));
  return hex.join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
};
