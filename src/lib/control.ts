import type { Env } from '../types.ts';
export interface Site { mode: 'open' | 'maintenance' | 'closed'; notice: string; noticeTitle: string; noticeImage: string; theme: string; ips: string[]; tvUrl: string; ebookUrl: string }
const DEF: Site = { mode: 'open', notice: '', noticeTitle: '', noticeImage: '', theme: 'christmas', ips: [], tvUrl: '', ebookUrl: '' };
export async function getSite(env: Env): Promise<Site> {
  const raw = await env.KEYS?.get('site:control', { cacheTtl: 60 });
  try { return { ...DEF, ...(raw ? JSON.parse(raw) : {}) }; } catch { return { ...DEF }; }
}
const link = (v: unknown) => /^https:\/\/[^\s"'<>]{1,300}$/.test(String(v)) ? String(v) : '';
export async function saveSite(env: Env, b: Record<string, unknown>, myIp: string): Promise<Site> {
  const s = await getSite(env);
  if (b.mode === 'open' || b.mode === 'maintenance' || b.mode === 'closed') s.mode = b.mode;
  if (b.notice !== undefined) s.notice = String(b.notice).slice(0, 1000);
  if (b.noticeTitle !== undefined) s.noticeTitle = String(b.noticeTitle).slice(0, 100);
  if (b.noticeImage !== undefined) s.noticeImage = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]{1,300000}$/.test(String(b.noticeImage)) ? String(b.noticeImage) : '';
  if (b.theme !== undefined && /^[a-z]{1,20}$/.test(String(b.theme))) s.theme = String(b.theme);
  if (b.tvUrl !== undefined) s.tvUrl = link(b.tvUrl);
  if (b.ebookUrl !== undefined) s.ebookUrl = link(b.ebookUrl);
  const ban = String(b.banIp ?? '').trim();
  if (ban && ban !== myIp && /^[0-9a-fA-F.:]{3,45}$/.test(ban) && !s.ips.includes(ban)) s.ips.push(ban);
  if (b.unbanIp) s.ips = s.ips.filter((x) => x !== b.unbanIp);
  await env.KEYS!.put('site:control', JSON.stringify(s));
  return s;
}

export interface Ebook { title: string; url: string; cover: string }
export async function getEbooks(env: Env): Promise<Ebook[]> {
  try { return JSON.parse((await env.KEYS?.get('site:ebooks')) || '[]'); } catch { return []; }
}
export async function saveEbooks(env: Env, list: unknown): Promise<Ebook[]> {
  const out = (Array.isArray(list) ? list : []).slice(0, 30).map((b) => ({ title: String(b?.title ?? '').trim().slice(0, 100), url: link(b?.url),
    cover: /^data:image\/jpeg;base64,[A-Za-z0-9+/=]{1,200000}$/.test(String(b?.cover)) ? String(b.cover) : link(b?.cover) })).filter((b) => b.title && b.url);
  await env.KEYS!.put('site:ebooks', JSON.stringify(out));
  return out;
}
