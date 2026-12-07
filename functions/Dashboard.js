// GET /dashboard — เข้าได้เฉพาะคนที่ล็อกอินแล้ว (ตรวจ session ใน KV)
const page = (s) => `<!DOCTYPE html>
<html lang="th"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>NOARSignal</title>
<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Noto+Sans+Thai:wght@400;500;700&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0}
body{font-family:'Noto Sans Thai',system-ui,sans-serif;color:#fff;min-height:100vh;background:#000 linear-gradient(180deg,#000,#140203)}
header{display:flex;justify-content:space-between;align-items:center;padding:20px clamp(16px,5vw,48px)}
.logo{font-family:'Bebas Neue',sans-serif;font-size:36px;letter-spacing:2px;color:#E50914;text-decoration:none}
a.out{color:#fff;background:#333;padding:10px 16px;border-radius:4px;text-decoration:none;font-size:15px}
a.out:hover{background:#444}
main{max-width:720px;margin:0 auto;padding:32px 16px}
h1{font-size:28px;margin-bottom:8px}
p{color:#8c8c8c;line-height:1.7}
.box{background:#141414;border-radius:6px;padding:18px;margin-top:24px}
.box b{color:#fff}
</style></head><body>
<header><a class="logo" href="/dashboard">NOARSignal</a><a class="out" href="/api/logout">ออกจากระบบ</a></header>
<main>
<h1>ยินดีต้อนรับ</h1>
<p>เข้าสู่ระบบสำเร็จ หน้านี้พร้อมให้ใส่เนื้อหาต่อ</p>
<div class="box"><p>คีย์: <b>${s.mask}</b></p><p>${s.exp}</p></div>
</main></body></html>`;

export async function onRequestGet({ request, env }) {
  const sid = /(?:^|;\s*)noar_session=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  const raw = sid ? await env.KEYS.get('sess:' + sid) : null;
  const deny = () => new Response(null, { status: 302, headers: { Location: '/' } });
  if (!raw) return deny();
  const s = JSON.parse(raw);
  if (s.expires && Date.parse(s.expires) <= Date.now()) return deny();
  const mask = s.key.slice(0, 4) + '-••••-••••';
  const exp = s.expires
    ? 'ใช้ได้ถึง ' + new Date(s.expires).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' })
    : 'ใช้ได้ตลอดชีพ';
  return new Response(page({ mask, exp }), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
