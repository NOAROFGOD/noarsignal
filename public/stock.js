/* Stock page: quote header, interactive chart, tabs. Uses $, $$, esc, api, loading, errBox, agoTh from index.html. */
(()=>{
const S={sym:'',d:null,c:null,range:'6mo',type:'candle',on:{ma20:true,ma50:true,ma200:false,sr:false,rsi:false},tab:'sum',view:0,hover:null,seq:0};
const root=()=>$('#v-stock');
const fx=(x,d=2)=>x==null?'—':Number(x).toLocaleString('en',{minimumFractionDigits:d,maximumFractionDigits:d});
const big=v=>v==null?'—':Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:2}).format(v);
const VT={BUY:['ซื้อ','buy'],ACCUMULATE:['ทยอยสะสม','buy'],WAIT:['รอ','warn'],AVOID:['หลีกเลี่ยง','sell'],'INSUFFICIENT DATA':['ข้อมูลไม่พอ','warn']};
const css=`#v-stock .sk-h{text-align:center;font-size:clamp(2rem,10vw,3.2rem);line-height:1.15;margin:12vh 0 36px}
#v-stock .sk-s{display:flex;flex-direction:column;align-items:center;gap:22px;max-width:520px;margin:0 auto}#v-stock .sk-s input{width:100%;box-sizing:border-box;min-height:64px;font-size:1.15rem;text-align:center;border-radius:16px}#v-stock .sk-s button{min-width:55%;min-height:54px;font-size:1.05rem}
#v-stock.has .sk-h{margin:4px 0 16px;font-size:1.7rem}#v-stock.has .sk-s{gap:10px}
.sk-q{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;margin:14px 0 8px}.sk-q b{font-size:2rem;font-variant-numeric:tabular-nums}.sk-q h2{width:100%;margin:0;font-size:1.1rem}
.sk-bar{display:flex;overflow-x:auto;gap:2px;border-bottom:1px solid var(--line)}.sk-bar button{background:none;border:0;border-bottom:2px solid transparent;color:var(--mut);padding:10px 12px;white-space:nowrap;font:inherit;cursor:pointer}.sk-bar button[aria-pressed=true]{color:var(--tx);border-color:var(--info);font-weight:600}
#skC{width:100%;height:340px;display:block;touch-action:pan-y;cursor:crosshair}.sk-o{font-size:.8rem;color:var(--mut);min-height:2.6em;padding:4px 0;font-variant-numeric:tabular-nums}
.sk-r{display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid var(--line)}.sk-r small{display:block;color:var(--mut)}.sk-r>span:last-child{text-align:right}
.sk-m{height:8px;border-radius:4px;background:linear-gradient(90deg,var(--sell),var(--warn),var(--buy));position:relative;margin:10px 0}.sk-adv{border:1px solid currentColor;border-radius:12px;padding:12px 14px;margin-top:12px}.sk-adv h3{margin:0;font-size:20px}.sk-adv p{margin:6px 0 0;color:var(--tx);line-height:1.6}.sk-ml{display:flex;justify-content:space-between;font-size:12px;color:var(--mut);margin-bottom:8px}.sk-m i{position:absolute;top:-4px;width:4px;height:16px;background:var(--tx)}
.sk-f{display:flex;gap:12px;align-items:flex-end;height:150px;margin:12px 0}.sk-f>div{flex:1;display:flex;flex-wrap:wrap;gap:3px;align-items:flex-end;justify-content:center;height:100%;align-content:flex-end}.sk-f i{width:14px}.sk-f small{width:100%;text-align:center}
.warn{color:var(--warn)}`;
const row=(a,b,s)=>`<div class="sk-r"><span>${a}${s?`<small>${s}</small>`:''}</span><span>${b}</span></div>`;

function init(){if($('#skQ'))return;
 root().innerHTML=`<style>${css}</style><h2 class="sk-h">Stock Analysis</h2><div class="sk-s"><input type="search" id="skQ" placeholder="AAPL, RKLB, PTT.BK" aria-label="สัญลักษณ์หุ้น" maxlength="20" autocomplete="off"><button class="btn pri" id="skGo">ดูหุ้น</button></div><div id="skB"></div>`;
 const go=()=>{const s=$('#skQ').value.trim().toUpperCase();if(s)load(s)};$('#skGo').onclick=go;$('#skQ').onkeydown=e=>{if(e.key==='Enter')go()}}

async function load(sym){S.sym=sym;root().classList.add('has');const my=++S.seq,el=$('#skB');loading(el,'cards');
 try{const d=await api('/api/analyze?symbol='+encodeURIComponent(sym));if(my!==S.seq)return;S.d=d;page();chart()}
 catch(e){if(my===S.seq&&e.message!=='unauthorized')errBox(el,e,()=>load(sym))}}

const bar=(id,items,cur)=>`<div class="sk-bar" id="${id}">${items.map(([k,n])=>`<button data-k="${k}" aria-pressed="${Array.isArray(cur)?cur.includes(k):k===cur}">${n}</button>`).join('')}</div>`;
const bind=(id,fn)=>$$('#'+id+' button').forEach(b=>b.onclick=()=>fn(b.dataset.k,b));
function page(){const d=S.d,up=d.changePct>=0,ch=d.prevClose==null?null:d.price-d.prevClose;
 $('#skB').innerHTML=`<div class="sk-q"><h2>${esc(d.name)} (${esc(d.symbol)})</h2><b>${fx(d.price,d.digits)}</b><span class="${up?'buy':'sell'}">${ch==null?'':(up?'+':'')+fx(ch,d.digits)+' ('+fx(d.changePct)+'%)'}</span><small class="mut">${esc(d.currency)} · ข้อมูล ${new Date(d.asOf*1000).toLocaleDateString('th-TH')}</small></div>
 <div class="card">${bar('skR',[['1d','1 วัน'],['5d','5 วัน'],['1mo','1 ด.'],['6mo','6 ด.'],['1y','1 ปี'],['5y','5 ปี']],S.range)}
 ${bar('skI',[['type','แท่งเทียน/เส้น'],['ma20','MA20'],['ma50','MA50'],['ma200','MA200'],['sr','แนวรับ/ต้าน'],['rsi','RSI']],Object.keys(S.on).filter(k=>S.on[k]))}
 <div class="sk-o" id="skO"></div><canvas id="skC" role="img" aria-label="กราฟราคา ${esc(d.symbol)}"></canvas><small class="mut">ลากเพื่อดูค่า · จีบสองนิ้วหรือเลื่อนล้อเมาส์เพื่อซูม</small></div>
 <div class="card" style="margin-top:12px">${bar('skT',[['sum','ภาพรวม'],['tech','เทคนิค'],['fin','งบการเงิน'],['news','ข่าว']],S.tab)}<div id="skP"></div></div>`;
 bind('skR',(k,b)=>{S.range=k;$$('#skR button').forEach(x=>x.setAttribute('aria-pressed',x===b));chart()});
 bind('skI',(k,b)=>{if(k==='type')S.type=S.type==='candle'?'line':'candle';else{S.on[k]=!S.on[k];b.setAttribute('aria-pressed',S.on[k])}draw()});
 bind('skT',(k,b)=>{S.tab=k;$$('#skT button').forEach(x=>x.setAttribute('aria-pressed',x===b));panel()});
 touch($('#skC'));panel()}

async function chart(){const key=S.sym+S.range;S.c=null;S.hover=null;draw();
 try{const c=await api(`/api/chart?symbol=${encodeURIComponent(S.sym)}&range=${S.range}`);if(key!==S.sym+S.range)return;S.c=c;S.view=c.shown;draw()}
 catch(e){if(key===S.sym+S.range)$('#skO').textContent='โหลดกราฟไม่ได้: '+e.message+' (กดช่วงเวลาเพื่อลองใหม่)'}}

const sma=(v,n)=>{let s=0;return v.map((x,i)=>{s+=x;if(i>=n)s-=v[i-n];return i>=n-1?s/n:null})};
const rsi=v=>{let g=0,l=0;return v.map((x,i)=>{if(!i)return null;const d=x-v[i-1],k=Math.min(i,14);g+=(Math.max(d,0)-g)/k;l+=(Math.max(-d,0)-l)/k;return i<14?null:l?100-100/(1+g/l):100})};
const when=t=>{const x=new Date((t+S.c.offset)*1000).toISOString();return S.range==='1d'||S.range==='5d'?x.slice(5,16).replace('T',' '):x.slice(0,10)};

function draw(){const cv=$('#skC');if(!cv)return;const W=cv.clientWidth,H=cv.clientHeight,r=devicePixelRatio||1;cv.width=W*r;cv.height=H*r;const g=cv.getContext('2d');g.scale(r,r);
 const st=getComputedStyle(document.documentElement),col=n=>st.getPropertyValue(n).trim();g.font='11px system-ui';g.fillStyle=col('--mut');
 if(!S.c){g.fillText('กำลังโหลดกราฟ…',10,20);$('#skO').textContent='';return}
 const all=S.c.bars,from=all.length-S.view,B=all.slice(from),close=all.map(b=>b[4]),R=56,pw=W-R,rh=S.on.rsi?70:0,ph=H-rh-18,step=pw/B.length;
 const mas=[['ma20',20,'--info'],['ma50',50,'--warn'],['ma200',200,'--acc']].filter(m=>S.on[m[0]]).map(([,n,c])=>[n,col(c),sma(close,n).slice(from)]);
 const L=S.d.levels,sr=S.on.sr?[[L.support,'--buy'],[L.resistance,'--sell']].filter(x=>x[0]!=null):[];
 const ys=[...B.flatMap(b=>[b[2],b[3]]),...sr.map(x=>x[0])];let lo=Math.min(...ys),hi=Math.max(...ys);const pad=(hi-lo)*.06||1;lo-=pad;hi+=pad;
 const Y=v=>(hi-v)/(hi-lo)*ph,X=i=>(i+.5)*step;
 const path=(a,c,y=Y)=>{g.strokeStyle=c;g.lineWidth=1.4;g.beginPath();let pen=false;a.forEach((v,i)=>{if(v==null)return;pen?g.lineTo(X(i),y(v)):g.moveTo(X(i),y(v));pen=true});g.stroke()};
 g.strokeStyle=col('--line');for(let i=0;i<5;i++){const v=lo+(hi-lo)*(i+.5)/5;g.beginPath();g.moveTo(0,Y(v));g.lineTo(pw,Y(v));g.stroke();g.fillText(fx(v,S.d.digits),pw+4,Y(v)+4)}
 const mv=Math.max(...B.map(b=>b[5]))||1;
 B.forEach((b,i)=>{const[,o,h,l,c,v]=b,k=col(c>=o?'--buy':'--sell'),w=Math.max(1,step*.65);g.fillStyle=g.strokeStyle=k;g.globalAlpha=.3;g.fillRect(X(i)-w/2,ph-v/mv*ph*.18,w,v/mv*ph*.18);g.globalAlpha=1;
  if(S.type==='candle'){g.lineWidth=1;g.beginPath();g.moveTo(X(i),Y(h));g.lineTo(X(i),Y(l));g.stroke();g.fillRect(X(i)-w/2,Y(Math.max(o,c)),w,Math.max(1,Math.abs(Y(o)-Y(c))))}});
 if(S.type==='line')path(B.map(b=>b[4]),col('--info'));
 mas.forEach(([,c,a])=>path(a,c));
 sr.forEach(([v,c])=>{g.setLineDash([5,4]);g.strokeStyle=col(c);g.beginPath();g.moveTo(0,Y(v));g.lineTo(pw,Y(v));g.stroke();g.setLineDash([])});
 if(rh){const y=v=>ph+4+(100-v)/100*(rh-8);g.strokeStyle=col('--line2');[30,70].forEach(v=>{g.beginPath();g.moveTo(0,y(v));g.lineTo(pw,y(v));g.stroke();g.fillStyle=col('--mut');g.fillText(v,pw+4,y(v)+4)});path(rsi(close).slice(from),col('--acc'),y)}
 g.fillStyle=col('--mut');g.fillText(when(B[0][0]),0,H-4);g.textAlign='right';g.fillText(when(B.at(-1)[0]),pw,H-4);g.textAlign='left';
 const i=S.hover==null?B.length-1:Math.max(0,Math.min(B.length-1,Math.floor(S.hover/step))),b=B[i],chg=(b[4]/B[0][1]-1)*100;
 if(S.hover!=null){g.strokeStyle=col('--mut');g.lineWidth=1;g.beginPath();g.moveTo(X(i),0);g.lineTo(X(i),H-16);g.moveTo(0,Y(b[4]));g.lineTo(pw,Y(b[4]));g.stroke()}
 const d=S.d.digits;$('#skO').innerHTML=`${when(b[0])} · O ${fx(b[1],d)} H ${fx(b[2],d)} L ${fx(b[3],d)} C ${fx(b[4],d)} · Vol ${big(b[5])} · <span class="${chg>=0?'buy':'sell'}">${fx(chg)}% ในช่วงนี้</span>${mas.map(([n,c,a])=>` · <span style="color:${c}">MA${n} ${fx(a[i],d)}</span>`).join('')}`}

function touch(cv){const P=new Map();let dist=0;
 const zoom=f=>{if(!S.c)return;S.view=Math.round(Math.max(Math.min(15,S.c.bars.length),Math.min(S.c.bars.length,S.view*f)));draw()};
 cv.onpointerdown=cv.onpointermove=e=>{P.set(e.pointerId,e.offsetX);if(P.size===2){const[a,b]=[...P.values()],n=Math.abs(a-b);if(dist&&n)zoom(dist/n);dist=n}else{S.hover=e.offsetX;draw()}};
 cv.onpointerup=cv.onpointercancel=cv.onpointerleave=e=>{P.delete(e.pointerId);dist=0};
 cv.onwheel=e=>{e.preventDefault();zoom(e.deltaY>0?1.15:.87)};cv.style.touchAction='pan-y'}

// คำแนะนำจังหวะซื้อ คิดจากเกณฑ์และแนวรับแนวต้านชุดเดียวกับผลวิเคราะห์
function advice(d,p){const{support:s,resistance:r,stopLoss:st,rr}=d.levels,t=d.tech,trend=d.gates.find(g=>g.id==='trend')?.pass;
 const best=r!=null&&st!=null?(r+1.5*st)/2.5:null,low=rr!=null&&rr<1.5,dip=best!=null?`รอราคาย่อลงมาไม่เกิน ${p(best)} จึงจะคุ้มความเสี่ยง (กำไรต่อความเสี่ยงตั้งแต่ 1.5)`:'';
 if(d.verdict==='INSUFFICIENT DATA')return['ยังตัดสินไม่ได้',['ข้อมูลมีไม่พอ ยังไม่ควรซื้อตามผลนี้']];
 if(trend===false){const need=t.sma50==null?'รอให้แนวโน้มกลับเป็นขาขึ้น':d.price<=t.sma50?`รอราคาปิดกลับขึ้นเหนือเส้นเฉลี่ย 50 วัน (${p(t.sma50)}) และเส้น 50 วันอยู่เหนือเส้น 200 วัน`:`รอเส้นเฉลี่ย 50 วันตัดขึ้นเหนือเส้น 200 วัน`;return[d.verdict==='AVOID'?'ยังไม่ควรซื้อ':'ควรรอ ยังไม่ซื้อ',['แนวโน้มยังไม่ผ่านเกณฑ์',need]]}
 if(d.verdict==='AVOID')return['ยังไม่ควรซื้อ',[`ผ่านแค่ ${esc(d.passed)} จาก ${esc(d.evaluated)} เกณฑ์ รอให้ดีขึ้นก่อน`]];
 if(d.verdict==='WAIT')return['ควรรอ ยังไม่ซื้อ',[`ต้องผ่านเกณฑ์เพิ่มอีกประมาณ ${Math.max(1,Math.ceil(d.evaluated*.65)-d.passed)} ข้อ`,low?dip:'']];
 if(low)return['รอราคาย่อก่อนซื้อ',['ภาพรวมดี แต่ราคาตอนนี้ใกล้แนวต้านเกินไป',dip]];
 return[d.verdict==='BUY'?'ซื้อได้':'ทยอยซื้อได้ทีละส่วน',[s!=null?`แนวรับ ${p(s)}`:'',st!=null?`ตัดขาดทุนถ้าราคาหลุด ${p(st)}`:'']]}

function panel(){const d=S.d,t=d.tech,el=$('#skP'),[vn,vc]=VT[d.verdict],L=d.levels,p=x=>fx(x,d.digits);
 const gates=list=>list.map(g=>row(esc(g.name),`<b class="${g.pass?'buy':'sell'}">${g.pass?'ผ่าน':'ไม่ผ่าน'}</b><small>${esc(g.value)}</small>`,esc(g.rule))).join('');
 const known=d.gates.filter(g=>g.pass!==null);
 if(S.tab==='sum')el.innerHTML=(([head,why])=>`<div class="sk-adv ${vc}"><h3>${head}</h3>${why.filter(Boolean).map(x=>`<p>${x}</p>`).join('')}</div>`)(advice(d,p))+`<div class="sk-m"><i style="left:${Number(d.score)||0}%"></i></div><div class="sk-ml"><span>หลีกเลี่ยง</span><span>ผ่าน ${esc(d.passed)}/${esc(d.evaluated)} เกณฑ์</span><span>ซื้อ</span></div>
  ${row('ช่วง 52 สัปดาห์',`อยู่ที่ ${fx(t.posIn52*100,0)}% ของช่วง`)}${row('แนวรับ / แนวต้าน',p(L.support)+' / '+p(L.resistance))}${row('จุดตัดขาดทุน',p(L.stopLoss))}${row('กำไรต่อความเสี่ยง',fx(L.rr))}
  <details><summary>ดูเกณฑ์ทั้งหมด (${known.length} ข้อที่มีข้อมูล)</summary>${gates(known)}</details><p class="note">${d.notes.map(esc).join('<br>')}<br>คำนวณจากกฎตายตัว ไม่ใช่คำแนะนำการลงทุน</p>`;
 if(S.tab==='tech'){const sig=(n,v,b)=>[n,v,b];const a=[t.sma20!=null&&sig('SMA20',p(t.sma20),d.price>t.sma20),t.sma50!=null&&sig('SMA50',p(t.sma50),d.price>t.sma50),t.sma200!=null&&sig('SMA200',p(t.sma200),d.price>t.sma200),t.macd&&sig('MACD histogram',fx(t.macd.hist,4),t.macd.hist>0),t.rsi14!=null&&sig('RSI (14)',fx(t.rsi14,0),t.rsi14>50),t.roc63!=null&&sig('ผลตอบแทน 3 เดือน',fx(t.roc63)+'%',t.roc63>0)].filter(Boolean),n=a.filter(x=>x[2]).length;
  el.innerHTML=`<h3>สัญญาณบวก ${n} · ลบ ${a.length-n}</h3><div class="sk-m"><i style="left:${a.length?n/a.length*100:50}%"></i></div>${a.map(([k,v,b])=>row(k,`${v} <b class="${b?'buy':'sell'}">${b?'บวก':'ลบ'}</b>`)).join('')}${row('ความผันผวนต่อปี',fx(t.vol20Annual,1)+'%')}${row('ลดลงสูงสุดใน 1 ปี',fx(t.maxDrawdown1y,1)+'%')}`}
 if(S.tab==='fin'){const y=d.fin?.years??[],F=[['TotalRevenue','รายได้'],['GrossProfit','กำไรขั้นต้น'],['NetIncome','กำไรสุทธิ'],['FreeCashFlow','กระแสเงินสดอิสระ'],['TotalDebt','หนี้สินรวมที่มีดอกเบี้ย'],['StockholdersEquity','ส่วนของผู้ถือหุ้น']],m=Math.max(1,...y.flatMap(a=>[Math.abs(a.TotalRevenue||0),Math.abs(a.NetIncome||0)]));
  const col=v=>v==null?'':`<i title="${big(v)}" style="height:${Math.abs(v)/m*80}%;background:var(${v<0?'--sell':'--info'})"></i>`;
  el.innerHTML=y.length?`<div class="sk-f">${y.map(a=>`<div>${col(a.TotalRevenue)}${col(a.NetIncome)}<small>${esc(a.date.slice(0,4))}</small></div>`).join('')}</div><small class="mut">แท่งซ้ายรายได้ แท่งขวากำไรสุทธิ (สีแดงคือติดลบ) · ${esc(d.fin.currency)}</small>${F.map(([k,n])=>row(n,y.map(a=>big(a[k])).join(' → '))).join('')}`:'<p class="mut">ดึงงบของหุ้นตัวนี้ไม่ได้</p>'}
 if(S.tab==='news')el.innerHTML=d.news.length?d.news.map(n=>row(/^https:/.test(n.link||'')?`<a href="${esc(/^https?:\/\//i.test(n.link)?n.link:'#')}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a>`:esc(n.title),'',esc(n.source||''))).join(''):'<p class="mut">ไม่มีข่าว</p>'}

addEventListener('resize',()=>draw());
window.renderStock=()=>{init();if(S.d)requestAnimationFrame(draw)};
})();
