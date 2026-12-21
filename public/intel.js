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
 el.innerHTML=card('แนวโน้มโลกตอนนี้',(hot[0]?`<p>ประเด็นที่ข่าวเร่งตัวที่สุด: <b>${esc(hot[0].name)}</b> (${hot[0].heat} เท่าของค่าเฉลี่ย 7 วัน)</p>`:'')+table(['ตลาด','ล่าสุด','1 วัน','1 เดือน','1 ปี'],w.macro.map(m=>[esc(m.name),big(m.last),pc(m.d),pc(m.m),pc(m.y)])))
 +card('ข่าวการเมืองและโลก',`<div class="nchips">${w.topics.map(x=>`<button data-t="${x.id}" aria-pressed="${x===t}">${esc(x.name)}${x.heat>=1.5?' 🔥':''}</button>`).join('')}</div>${list(t)}`)
 +(w.missing?`<p class="note">ดึงข้อมูลไม่ได้ ${w.missing} รายการ</p>`:'');
 $$('[data-t]',el).forEach(b=>b.onclick=()=>{I.tab=b.dataset.t;world()})}

function company(r){const f=r.fin,el=$('#iCo'),ys=f?f.years:[];
 if(!ys.length){el.innerHTML=card(esc(r.symbol),'<p class="mut">ไม่พบงบการเงิน (คู่เงิน คริปโต ดัชนี และทองคำไม่มีงบ หุ้นไทยให้เติม .BK)</p>')+card('ข่าวที่เกี่ยวข้อง',list(r.news));return}
 const L=ys[ys.length-1],head=['รายการ',...ys.map(y=>y.date.slice(0,4))];
 const sec=(title,items)=>card(title,table(head,items.map(([k,n])=>[n,...ys.map(y=>big(y[k]))])));
 const div=(a,b)=>a==null||!(b>0)?null:a/b,x=(v,s='x')=>v==null?'—':(s==='%'?(v*100).toFixed(1):v.toFixed(2))+s;
 const bar=(name,v,total)=>v==null||!(total>0)?'':`<div style="margin:8px 0">${name} <span class="mut">${big(v)} · ${(v/total*100).toFixed(0)}%</span><div style="height:8px;background:var(--line);border-radius:4px"><div style="height:8px;width:${Math.max(0,Math.min(100,v/total*100))}%;background:var(--acc);border-radius:4px"></div></div></div>`;
 el.innerHTML=card(`${esc(r.symbol)} · สุขภาพการเงินปีล่าสุด (${esc(f.currency)})`,table(['ตัวชี้วัด','ค่า'],[
  ['หนี้สินที่มีดอกเบี้ย / ส่วนผู้ถือหุ้น',x(div(L.TotalDebt,L.StockholdersEquity))],
  ['หนี้สินรวม / สินทรัพย์',x(div(L.TotalLiabilitiesNetMinorityInterest,L.TotalAssets),'%')],
  ['หนี้สุทธิ (หนี้ − เงินสด)',big(L.TotalDebt==null||L.CashAndCashEquivalents==null?null:L.TotalDebt-L.CashAndCashEquivalents)],
  ['สภาพคล่อง (Current ratio)',x(div(L.CurrentAssets,L.CurrentLiabilities))],
  ['อัตรากำไรสุทธิ',x(div(L.NetIncome,L.TotalRevenue),'%')],['ROE',x(div(L.NetIncome,L.StockholdersEquity),'%')]]))
 +card('องค์ประกอบงบดุล (% ของสินทรัพย์รวม)',bar('เงินสด',L.CashAndCashEquivalents,L.TotalAssets)+bar('สินทรัพย์หมุนเวียน',L.CurrentAssets,L.TotalAssets)+bar('หนี้สินรวม',L.TotalLiabilitiesNetMinorityInterest,L.TotalAssets)+bar('ส่วนผู้ถือหุ้น',L.StockholdersEquity,L.TotalAssets))
 +sec('งบกำไรขาดทุน',[['TotalRevenue','รายได้'],['GrossProfit','กำไรขั้นต้น'],['OperatingIncome','กำไรจากการดำเนินงาน'],['NetIncome','กำไรสุทธิ']])
 +sec('กระแสเงินสด',[['OperatingCashFlow','จากการดำเนินงาน'],['InvestingCashFlow','จากการลงทุน'],['FinancingCashFlow','จากการจัดหาเงิน'],['CapitalExpenditure','รายจ่ายลงทุน'],['FreeCashFlow','กระแสเงินสดอิสระ']])
 +sec('งบดุลและหนี้สิน',[['TotalAssets','สินทรัพย์รวม'],['TotalLiabilitiesNetMinorityInterest','หนี้สินรวม'],['CurrentLiabilities','หนี้สินหมุนเวียน'],['TotalDebt','หนี้ที่มีดอกเบี้ย'],['StockholdersEquity','ส่วนผู้ถือหุ้น']])
 +card('ข่าวที่เกี่ยวข้อง',list(r.news))}

let seq=0;
async function load(path,el,done,retry){const my=el.dataset.n=String(++seq);loading(el,'cards');
 try{const r=await api(path);if(el.dataset.n===my)done(r)}catch(e){if(el.dataset.n===my&&e.message!=='unauthorized')errBox(el,e,retry)}}
const loadWorld=()=>load('/api/intel/world',$('#iWorld'),r=>{I.w=r;world()},loadWorld);
const loadCo=()=>{const s=$('#iQ').value.trim().toUpperCase();if(!s)return;I.sym=s;load('/api/intel/company?symbol='+encodeURIComponent(s),$('#iCo'),company,loadCo)};
window.renderIntel=()=>{$('#iGo').onclick=loadCo;$('#iQ').onkeydown=e=>{if(e.key==='Enter')loadCo()};if(!I.w||Date.now()/1000-I.w.at>300)loadWorld()};
})();
