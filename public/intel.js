/* News Pro view. Uses $, $$, esc, api, loading, errBox, agoTh from index.html. */
(()=>{
const I={tab:'politics',w:null,sym:''};
const big=v=>v==null?'—':Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:2}).format(v);
const pc=v=>`<span class="${v>=0?'buy':'sell'}">${v>=0?'+':''}${v.toFixed(1)}%</span>`;
const list=n=>n&&n.items.length?n.items.map(x=>`<div class="hl">${x.link?`<a href="${esc(x.link)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a>`:esc(x.title)}<div class="m">${esc(x.source)}${x.time?' · '+agoTh(x.time):''}</div></div>`).join(''):'<p class="mut">ไม่มีข่าว หรือดึงข่าวไม่ได้</p>';
const table=(head,rows)=>`<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;white-space:nowrap">${[head,...rows].map(r=>`<tr>${r.map((c,i)=>`<td style="padding:6px 8px;border-bottom:1px solid var(--line);text-align:${i?'right':'left'}">${c}</td>`).join('')}</tr>`).join('')}</table></div>`;
const card=(t,b)=>`<div class="card" style="margin-top:16px"><h3>${t}</h3>${b}</div>`;

function world(){const w=I.w,el=$('#iWorld'),t=w.topics.find(x=>x.id===I.tab)||w.topics[0];
 const hot=[...w.topics].filter(x=>x.heat!=null).sort((a,b)=>b.heat-a.heat);
 el.innerHTML=card('ข่าวการเมืองและโลก',`<div class="nchips">${w.topics.map(x=>`<button data-t="${x.id}" aria-pressed="${x===t}">${esc(x.name)}${x.heat>=1.5?' 🔥':''}</button>`).join('')}</div>${list(t)}`)
 +(w.missing?`<p class="note">ดึงข้อมูลไม่ได้ ${w.missing} รายการ</p>`:'');
 $$('[data-t]',el).forEach(b=>b.onclick=()=>{I.tab=b.dataset.t;world()})}

let seq=0;
async function load(path,el,done,retry){const my=el.dataset.n=String(++seq);loading(el,'cards');
 try{const r=await api(path);if(el.dataset.n===my)done(r)}catch(e){if(el.dataset.n===my&&e.message!=='unauthorized')errBox(el,e,retry)}}
const loadWorld=()=>load('/api/intel/world',$('#iWorld'),r=>{I.w=r;world()},loadWorld);
window.renderIntel=()=>{if(!I.w||Date.now()/1000-I.w.at>300)loadWorld()};
})();
