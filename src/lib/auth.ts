import type { Role } from '../types.ts';

async function digest(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}

/** Constant-time comparison of two secrets (compares SHA-256 digests). */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export function bearer(header: string | null): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(\S{16,512})$/.exec(header);
  return m ? m[1] : null;
}

export interface TokenSet { sender?: string; viewer?: string; admin?: string; }

/** Returns the highest role matching the token, or null. Empty/unset secrets never match. */
export async function roleFor(token: string | null, t: TokenSet): Promise<Role | null> {
  if (!token) return null;
  if (t.admin && (await safeEqual(token, t.admin))) return 'admin';
  if (t.sender && (await safeEqual(token, t.sender))) return 'sender';
  if (t.viewer && (await safeEqual(token, t.viewer))) return 'viewer';
  return null;
}

/** admin may do everything; sender only ingest/upload; viewer only reads. */
export function allowed(role: Role | null, need: Role): boolean {
  if (!role) return false;
  if (role === 'admin') return true;
  return role === need;
}
