import type { Env } from '../types.ts';
import { KeyError } from './keys.ts';

/** Member files (e-book PDF, Pine Script indicator), stored in the KEYS namespace: list in `site:library`, bytes in `file:<id>`. */
export interface LibFile { id: string; type: 'pdf' | 'pine'; title: string; desc: string; size: number; copy: boolean; created: string; cover?: boolean }
export const MAX_FILE = 20 * 1024 * 1024;   // KV allows 25 MiB per value

export async function listFiles(env: Env): Promise<LibFile[]> {
  try { return JSON.parse((await env.KEYS?.get('site:library')) || '[]'); } catch { return []; }
}
export async function addFile(env: Env, q: URLSearchParams, data: ArrayBuffer): Promise<LibFile[]> {
  const title = (q.get('title') ?? '').trim().slice(0, 100), name = (q.get('name') ?? '').toLowerCase();
  if (!title) throw new KeyError(422, 'กรุณาใส่ชื่อ');
  if (!data.byteLength || data.byteLength > MAX_FILE) throw new KeyError(413, 'ไฟล์ว่างหรือใหญ่เกิน 20 MB');
  const type = name.endsWith('.pdf') ? 'pdf' : /\.(pine|txt)$/.test(name) ? 'pine' : null;
  if (!type) throw new KeyError(422, 'รองรับเฉพาะ .pdf .pine .txt');
  if (type === 'pdf' && new TextDecoder().decode(data.slice(0, 5)) !== '%PDF-') throw new KeyError(422, 'ไฟล์นี้ไม่ใช่ PDF');
  const list = await listFiles(env);
  if (list.length >= 100) throw new KeyError(422, 'เก็บได้สูงสุด 100 ไฟล์');
  const f: LibFile = { id: crypto.randomUUID(), type, title, desc: (q.get('desc') ?? '').trim().slice(0, 500), size: data.byteLength, copy: type === 'pine' && q.get('copy') === '1', created: new Date().toISOString() };
  await env.KEYS!.put('file:' + f.id, data);
  const next = [f, ...list];
  await env.KEYS!.put('site:library', JSON.stringify(next));
  return next;
}
/** Book cover: a small JPEG made in the admin's browser, stored as `cover:<id>`. */
export async function setCover(env: Env, id: string | null, data: ArrayBuffer): Promise<LibFile[]> {
  const list = await listFiles(env), f = list.find((x) => x.id === id);
  if (!f || f.type !== 'pdf') throw new KeyError(404, 'ไม่พบไฟล์');
  const b = new Uint8Array(data);
  if (b.length > 300_000 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) throw new KeyError(422, 'ปกต้องเป็น JPEG ไม่เกิน 300 KB');
  await env.KEYS!.put('cover:' + f.id, data);
  f.cover = true;
  await env.KEYS!.put('site:library', JSON.stringify(list));
  return list;
}
export async function removeFile(env: Env, id: unknown): Promise<LibFile[]> {
  const list = await listFiles(env);
  if (!list.some((f) => f.id === id)) throw new KeyError(404, 'ไม่พบไฟล์');
  const next = list.filter((f) => f.id !== id);
  await env.KEYS!.put('site:library', JSON.stringify(next));
  await env.KEYS!.delete('file:' + id);
  await env.KEYS!.delete('cover:' + id);
  return next;
}
