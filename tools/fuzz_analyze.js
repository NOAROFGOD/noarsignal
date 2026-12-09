// node tools/fuzz_analyze.js — สุ่ม 400 ชุดข้อมูล (ราคา 0.0005–65000, วอลุ่มศูนย์, ไม่มี fund/vix/news) ตรวจว่าไม่ throw/NaN และลำดับระดับแผนถูกทิศ
const A = require('../app/analyze.js');
let s = 11; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
let bad = 0, cnt = { up: 0, down: 0, side: 0 };
for (let k = 0; k < 400; k++) {
  const n = 60 + Math.floor(rnd() * 240), vol = 0.003 + rnd() * 0.04, drift = (rnd() - 0.5) * 0.006, per = 20 + rnd() * 100, amp = rnd() * 0.08, start = [0.0005, 1, 50, 300, 65000][Math.floor(rnd() * 5)];
  const c = []; let p = start;
  for (let i = 0; i < n; i++) { p *= 1 + drift + (rnd() - 0.5) * vol; const v = p * (1 + amp * Math.sin(i / per * 6.28)); c.push(v); }
  const cs = c.map((x, i) => { const o = i ? c[i - 1] : x, h = Math.max(o, x) * (1 + rnd() * vol / 2), l = Math.min(o, x) * (1 - rnd() * vol / 2); return [i * 864e5, o, h, l, x, rnd() < 0.2 ? 0 : 1e5 * rnd()]; });
  let r; try { r = A.analyze({ sym: 'X', type: ['EQUITY', 'CRYPTOCURRENCY', 'CURRENCY', ''][k % 4], candles: cs, news: k % 3 ? [] : null, fund: k % 5 ? null : { pe: -3, debtEq: 300, target: c[n - 1] * 0.8 }, vix: k % 2 ? { last: 30 } : null, fng: k % 4 === 1 ? { value: 12, label: 'Extreme Fear' } : null }); } catch (e) { bad++; console.log('THROW', k, e.message); continue; }
  if (!r.ok) { bad++; console.log('notok', k, n); continue; }
  cnt[r.trend]++;
  const j = JSON.stringify(r); if (/NaN|Infinity|undefined|null%/.test(j)) { bad++; console.log('BADVAL', k, j.match(/.{30}(NaN|Infinity|undefined).{20}/)); }
  for (const pl of [r.plans.follow, r.plans.contra]) for (const g of pl.legs) { const d = g.side === 'BUY' ? 1 : -1; if (!(d * (g.tp1 - g.entry) > 0 && d * (g.tp2 - g.tp1) > 0 && d * (g.entry - g.sl) > 0)) { bad++; console.log('ORDER', k, r.trend, g.label, g.sl, g.entry, g.tp1, g.tp2); } }
}
console.log(cnt, bad ? 'BAD ' + bad : 'FUZZ PASS');
