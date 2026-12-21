/* News Pro view. Uses $, $$, esc, api, loading, errBox, agoTh from index.html. */
(()=>{
const I={tab:'politics',w:null,sym:''};
const big=v=>v==null?'—':Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:2}).format(v);
const pc=v=>`<span class="${v>=0?'buy':'sell'}">${v>=0?'+':''}${v.toFixed(1)}%</span>`;
const item=(x,lead)=>{const link=/^https?:/.test(x.link||''),tag=link?'a':'div';return `<${tag} class="ni${lead?' lead':''}"${link?` href="${esc(x.link)}" target="_blank" rel="noopener noreferrer"`:''}><b>${esc(x.title)}</b><small>${esc(x.source)}${x.time?' · '+agoTh(x.time):''}</small></${tag}>`};
const list=(n,lead=true)=>n&&n.items.length?`<div class="nlist">${n.items.map((x,i)=>item(x,lead&&!i)).join('')}</div>`:'<p class="mut">ยังไม่มีข่าวในตอนนี้</p>';
const table=(head,rows)=>`<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;white-space:nowrap">${[head,...rows].map(r=>`<tr>${r.map((c,i)=>`<td style="padding:6px 8px;border-bottom:1px solid var(--line);text-align:${i?'right':'left'}">${c}</td>`).join('')}</tr>`).join('')}</table></div>`;
const card=(t,b)=>`<div class="card" style="margin-top:16px"><h3>${t}</h3>${b}</div>`;

function world(){const w=I.w,el=$('#iWorld'),left=el.querySelector?.('.ntabs')?.scrollLeft||0,t=w.topics.find(x=>x.id===I.tab)||w.topics[0];
 const hot=[...w.topics].filter(x=>x.heat!=null).sort((a,b)=>b.heat-a.heat);
 el.innerHTML=card('ข่าวการเมืองและโลก',`<div class="ntabs">${w.topics.map(x=>`<button data-t="${x.id}" aria-pressed="${x===t}">${esc(x.name)}${x.heat>=1.5?'<i title="กำลังมาแรง"></i>':''}</button>`).join('')}</div>${list(t)}`)
 +(w.missing?`<p class="note">ดึงข้อมูลไม่ได้ ${w.missing} รายการ</p>`:'');
 const bar=el.querySelector?.('.ntabs');if(bar)bar.scrollLeft=left;
 $$('[data-t]',el).forEach(b=>b.onclick=()=>{I.tab=b.dataset.t;world()})}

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
