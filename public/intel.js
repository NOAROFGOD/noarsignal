/* News Pro view. Uses $, $$, esc, api, loading, errBox, agoTh from index.html. */
(()=>{
const I={w:null};
const item=(x,lead)=>{const link=/^https?:/.test(x.link||''),tag=link?'a':'div';return `<${tag} class="ni${lead?' lead':''}"${link?` href="${esc(/^https?:\/\//i.test(x.link)?x.link:'#')}" target="_blank" rel="noopener noreferrer"`:''}><b>${esc(x.title)}</b><small>${esc(x.source)}${x.time?' · '+agoTh(x.time):''}</small></${tag}>`};
const list=(n,lead=true)=>n&&n.items.length?`<div class="nlist">${n.items.map((x,i)=>item(x,lead&&!i)).join('')}</div>`:'<p class="mut">ยังไม่มีข่าวในตอนนี้</p>';
const card=(t,b)=>`<div class="card" style="margin-top:16px"><h3>${t}</h3>${b}</div>`;

const CSS=`.nw{margin-top:18px;padding:0;overflow:hidden}.nw h3{margin:0;padding:14px 16px;border-bottom:1px solid var(--line)}
.nw a,.nw .it{display:flex;gap:12px;padding:12px 16px;border-bottom:1px solid var(--line);color:inherit;text-decoration:none;align-items:center}
.nw .ph{flex:none;width:88px;height:66px;border-radius:10px;background:var(--line);display:grid;place-items:center;font-size:28px;overflow:hidden;position:relative}.nw .ph img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.nw .top{display:block;padding:0 0 12px}.nw .top .ph{width:100%;height:auto;aspect-ratio:16/9;border-radius:0;font-size:56px;margin-bottom:10px}.nw .top b,.nw .top small{padding:0 16px}
.nw b{display:block;line-height:1.5;font-weight:600}.nw small{display:block;color:var(--mut);margin-top:4px}.nw summary{padding:12px 16px;cursor:pointer;text-align:center}`;
const IC={politics:'🏛️',conflict:'🛡️',economy:'🏦',trade:'🚢',tech:'💻',energy:'🛢️',thai:'🇹🇭'};
function story(x,ic,top){const ok=/^https?:\/\//i.test(x.link||''),tag=ok?'a':'div',pic=/^https:\/\//i.test(x.image||'')?`<img src="${esc(x.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:'';
 return `<${tag} class="it${top?' top':''}"${ok?` href="${esc(x.link)}" target="_blank" rel="noopener noreferrer"`:''}><span class="ph">${ic}${pic}</span><span><b>${esc(x.title)}</b><small>${esc(x.source)}${x.time?' · '+agoTh(x.time):''}</small></span></${tag}>`}
function layer(t){const ic=IC[t.id]||'📰',n=t.items;if(!n.length)return'';
 return `<section class="card nw"><h3>${ic} ${esc(t.name)}</h3>${story(n[0],ic,true)}${n.slice(1,4).map(x=>story(x,ic)).join('')}${n.length>4?`<details><summary>ดูข่าวเพิ่ม (${n.length-4})</summary>${n.slice(4).map(x=>story(x,ic)).join('')}</details>`:''}</section>`}
function world(){const el=$('#iWorld'),body=I.w.topics.map(layer).join('');
 el.innerHTML=`<style>${CSS}</style>`+(body||card('ข่าว','<p class="mut">ดึงข่าวไม่ได้ในตอนนี้</p><button class="btn" id="nwRetry">ลองอีกครั้ง</button>'));
 $$('img',el).forEach(i=>i.onerror=()=>i.remove());const r=$('#nwRetry');if(r)r.onclick=loadWorld}
let seq=0;
async function load(path,el,done,retry){const my=el.dataset.n=String(++seq);loading(el,'cards');
 try{const r=await api(path);if(el.dataset.n===my)done(r)}catch(e){if(el.dataset.n===my&&e.message!=='unauthorized')errBox(el,e,retry)}}
const loadWorld=()=>load('/api/intel/world',$('#iWorld'),r=>{I.w=r;world()},loadWorld);
// หน้าหลัก: นาฬิกาตลาดหุ้น (เวลาท้องถิ่น, นาทีนับจากเที่ยงคืน) และข่าวล่าสุด
const M=[['ไทย (SET)','Asia/Bangkok',[[600,750],[840,990]]],['ญี่ปุ่น (โตเกียว)','Asia/Tokyo',[[540,690],[750,930]]],['อังกฤษ (ลอนดอน)','Europe/London',[[480,990]]],['สหรัฐฯ (นิวยอร์ก)','America/New_York',[[570,960]]]];
const dur=m=>m>=1440?`${Math.floor(m/1440)} วัน ${Math.floor(m%1440/60)} ชม.`:`${Math.floor(m/60)} ชม. ${m%60} นาที`;
function clock(){const el=$('#hClock');if(!el)return;el.innerHTML=M.map(([name,tz,ss])=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).map(x=>[x.type,x.value])),day=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(p.weekday),now=+p.hour*60+ +p.minute;
 const work=d=>d%7>0&&d%7<6,open=work(day)&&ss.find(([a,b])=>now>=a&&now<b);let left=0;
 if(open)left=open[1]-now;else for(let i=0;i<8&&!left;i++){const n=work(day+i)&&ss.find(([a])=>i*1440+a>now);if(n)left=i*1440+n[0]-now}
 return `<div><b>${name}</b><span class="${open?'on':'mut'}">${open?'เปิดอยู่':'ปิด'}</span><small>เวลาท้องถิ่น ${p.hour}:${p.minute}</small><span><small>${open?'ปิด':'เปิด'}ในอีก ${dur(left)}</small></span></div>`}).join('')}
async function headlines(){const el=$('#hNews');if(!el)return;try{if(!I.w||Date.now()/1000-I.w.at>300)I.w=await api('/api/intel/world');const seen=new Set(),items=I.w.topics.flatMap(t=>t.items).filter(x=>!seen.has(x.title)&&seen.add(x.title)).sort((a,b)=>(b.time||0)-(a.time||0)).slice(0,4);el.innerHTML=list({items},false)}catch(e){el.innerHTML='<p class="mut">ดึงข่าวไม่ได้ ลองเปิดหน้านี้ใหม่อีกครั้ง</p>'}}
window.renderHome=()=>{clock();headlines()};
setInterval(()=>{if(!document.hidden)clock()},30000);
window.renderIntel=()=>{if(!I.w||Date.now()/1000-I.w.at>300)loadWorld()};
})();
