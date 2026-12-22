import type { Env } from '../types.ts';
export interface Site { mode: 'open' | 'maintenance' | 'closed'; notice: string; ips: string[]; tvUrl: string; ebookUrl: string }
const DEF: Site = { mode: 'open', notice: '', ips: [], tvUrl: '', ebookUrl: '' };
export async function getSite(env: Env): Promise<Site> {
  const raw = await env.KEYS?.get('site:control', { cacheTtl: 60 });
  try { return { ...DEF, ...(raw ? JSON.parse(raw) : {}) }; } catch { return { ...DEF }; }
}
const link = (v: unknown) => /^https:\/\/[^\s"'<>]{1,300}$/.test(String(v)) ? String(v) : '';
export async function saveSite(env: Env, b: Record<string, unknown>, myIp: string): Promise<Site> {
  const s = await getSite(env);
  if (b.mode === 'open' || b.mode === 'maintenance' || b.mode === 'closed') s.mode = b.mode;
  if (b.notice !== undefined) s.notice = String(b.notice).slice(0, 300);
  if (b.tvUrl !== undefined) s.tvUrl = link(b.tvUrl);
  if (b.ebookUrl !== undefined) s.ebookUrl = link(b.ebookUrl);
  const ban = String(b.banIp ?? '').trim();
  if (ban && ban !== myIp && /^[0-9a-fA-F.:]{3,45}$/.test(ban) && !s.ips.includes(ban)) s.ips.push(ban);
  if (b.unbanIp) s.ips = s.ips.filter((x) => x !== b.unbanIp);
  await env.KEYS!.put('site:control', JSON.stringify(s));
  return s;
}
