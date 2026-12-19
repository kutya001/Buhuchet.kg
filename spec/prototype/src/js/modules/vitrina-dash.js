'use strict';
/* Дашборды «Витрины данных» (доработки 11.12.2026: дашборды и просмотр по ссылке, решения заказчика 11.12.2026; прототип v207).
   Дашборд принадлежит шаблону: шаблон выполняется один раз, срезы, фильтры и нажатия на диаграммы пересчитываются в браузере по уже полученным строкам.
   Вид по умолчанию строит только администратор платформы (окно шаблона → «Дашборд», вопрос 1); сотрудник меняет в своём представлении всё (вопрос 2)
   и сбрасывает его кнопкой; после новой версии администратора своё представление остаётся, сверху плашка (вопрос 11).
   Диаграммы — свой SVG без библиотек: 8 цветов в постоянном порядке (src/css/vitrina-dash.css), одна ось значений, без карт и формул DAX (вопрос 3). */
const DD_KINDS=[['card','Карточка','Числа','gauge'],['multi','Несколько чисел','Числа','cards'],['kpi','Индикатор с целью (KPI)','Числа','gauge'],
  ['col','Гистограмма','Сравнение','chart'],['bar','Линейчатая','Сравнение','list'],['line','График','Время','chart'],['area','С областями','Время','chart'],['combo','Столбцы и линия','Время','chart'],
  ['pie','Круговая','Доли','circle'],['donut','Кольцевая','Доли','circle'],['tree','Древовидная карта','Доли','board'],['funnel','Воронка','Прочее','filter'],['scatter','Точечная','Прочее','more'],
  ['wf','Каскадная','Прочее','columns'],['table','Таблица','Таблицы','table'],['matrix','Матрица','Таблицы','matrix'],['sl','Срез','Срезы','sliders']];
const DD_KN=Object.fromEntries(DD_KINDS.map(k=>[k[0],k[1]]));
const DD_AGG={sum:'Сумма',count:'Количество',dcount:'Количество разных',avg:'Среднее',min:'Минимум',max:'Максимум',share:'Доля от итога'};
const DD_SL={list:'Список с галочками',drop:'Выпадающий список',tiles:'Плитки',date:'Диапазон дат',num:'Диапазон чисел',search:'Поиск по тексту'};
const DD_LV={y:'Год',q:'Квартал',m:'Месяц',d:'День'};
const DD_MODE={'':'Обычная',stack:'С накоплением',pct:'100 %'};
const DD_OP={in:'равно',ge:'с',le:'по',gt:'больше',lt:'меньше',top:'Первые N'};
const DD_ROWH=40,DD_GAP=10,DD_TBL=200;
const DD_LIVE=new Set();let DD_UID=0;
const DM_VIEWS=DB.dmViews;

/* Поля и значения */
const ddF=t=>t.cols.filter(c=>c.type!=='cp');
const ddC=(t,k)=>k?t.cols.find(c=>c.k===k)||null:null;
const ddIsM=c=>!!c&&(c.type==='num'||c.type==='money');
const ddIsT=c=>!!c&&['date','datetime','month'].includes(c.type);
const ddHas=t=>!!(t&&t.dash&&Array.isArray(t.dash.pages)&&t.dash.pages.length);
const ddId=()=>'i'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const ddCap=s=>s?s[0].toUpperCase()+s.slice(1):s;
const ddCol=i=>`var(--dd${i%8+1})`;
function ddKey(r,c,lv){let v=r[c.k];if(v==null||v==='')return '';if(c.type==='bool')return v?'Да':'Нет';
  if(ddIsT(c)){v=String(v);const y=v.slice(0,4),m=+v.slice(5,7);lv=lv||'m';return lv==='y'?y:lv==='q'?y+'-К'+Math.ceil(m/3):lv==='m'||c.type==='month'?v.slice(0,7):v.slice(0,10)}
  return String(v)}
function ddLbl(k,c,lv,short){if(k==='')return '(пусто)';if(!ddIsT(c))return k;lv=lv||'m';
  if(lv==='y')return k;if(lv==='q')return `${k.slice(6)} кв. ${k.slice(0,4)}`;
  if(k.length===7){const m=+k.slice(5,7);return short?`${MONTHS[m-1].slice(0,3)} ${k.slice(2,4)}`:`${ddCap(MONTHS[m-1])} ${k.slice(0,4)}`}
  return short?k.slice(8,10)+'.'+k.slice(5,7):fmtD(k)}
function ddFmt(v,ty,short){if(v==null||isNaN(v))return '—';if(ty==='pct')return String(Math.round(v*10)/10).replace('.',',')+' %';
  if(short){const a=Math.abs(v);if(a>=1e6)return String(Math.round(v/1e5)/10).replace('.',',')+' млн';if(a>=1e4)return Math.round(v/1e3)+' тыс'}
  return fmtM(v,Math.round(v*100)%100!==0)}
const ddTy=(t,x)=>x.a==='share'?'pct':x.a==='count'||x.a==='dcount'?'n':(ddC(t,x.f)||{}).type==='money'?'money':'n';
function ddVn(t,x){const c=ddC(t,x.f),l=c?c.label:'';return x.n||(x.a==='count'?'Количество строк':x.a==='sum'?l:x.a==='share'?`${l}, доля`:`${DD_AGG[x.a]}: ${l.toLowerCase()}`)}
function ddA(rs,x){if(x.a==='count')return rs.length;const vs=rs.map(r=>r[x.f]).filter(v=>v!=null&&v!=='');if(x.a==='dcount')return new Set(vs).size;
  const n=vs.map(Number).filter(v=>!isNaN(v));if(!n.length)return 0;if(x.a==='avg')return n.reduce((a,b)=>a+b,0)/n.length;
  if(x.a==='min')return Math.min(...n);if(x.a==='max')return Math.max(...n);return n.reduce((a,b)=>a+b,0)}
const ddVs=(V,it)=>(it.v||[]).filter(x=>x.a==='count'||ddC(V.t,x.f));
const ddEmpty=()=>({pages:[{id:'p1',n:'Страница 1',items:[]}],flt:[]});
// Заголовок по умолчанию: «Сумма к оплате по контрагентам»
function ddTitle(V,it){if(it.ttl)return it.ttl;const t=V.t,c=ddC(t,it.ax),vs=ddVs(V,it);if(it.k==='sl')return (ddC(t,it.f)||{label:'Срез'}).label;
  if(it.k==='table'||it.k==='matrix')return DD_KN[it.k];const v=vs[0]?ddVn(t,vs[0]):DD_KN[it.k];return c?`${v} по ${c.label.toLowerCase()}`:v}

/* Отбор строк элемента: фильтры всего дашборда, страницы и элемента → срезы страницы (кроме самого элемента) → нажатие на другой элемент (связь элементов) */
const ddPg=V=>V.dash.pages[Math.min(V.pg,V.dash.pages.length-1)];
function ddPass(t,r,f){const c=ddC(t,f.f);if(!c)return true;const v=r[c.k];
  switch(f.op){case 'in':return (f.v||[]).includes(ddKey(r,c,ddIsT(c)?'d':null));case 'ge':return v!=null&&String(v).slice(0,10)>=f.v;case 'le':return v!=null&&String(v).slice(0,10)<=f.v;
    case 'gt':return +v>+f.v;case 'lt':return +v<+f.v;default:return true}}
function ddSlPass(t,r,s,v){const c=ddC(t,s.f);if(!c||!v)return true;const x=r[c.k];
  if(v.in&&v.in.length)return v.in.includes(ddKey(r,c,'d'));if(v.from&&!(x!=null&&String(x).slice(0,10)>=v.from))return false;if(v.to&&!(x!=null&&String(x).slice(0,10)<=v.to))return false;
  if(v.min!=null&&v.min!==''&&!(+x>=+v.min))return false;if(v.max!=null&&v.max!==''&&!(+x<=+v.max))return false;if(v.q&&!String(x??'').toLowerCase().includes(v.q.toLowerCase()))return false;return true}
function ddRows(V,it,noSel){const t=V.t,pg=ddPg(V);let rs=V.rows;
  const fl=(V.dash.flt||[]).filter(f=>f.op!=='top'&&(f.lv==='d'||f.lv==='p'&&f.pg===pg.id||f.lv==='i'&&f.it===it.id));
  if(fl.length)rs=rs.filter(r=>fl.every(f=>ddPass(t,r,f)));
  pg.items.forEach(s=>{if(s.k==='sl'&&s.id!==it.id&&V.sl[s.id])rs=rs.filter(r=>ddSlPass(t,r,s,V.sl[s.id]))});
  if(!noSel&&V.sel&&V.sel.it!==it.id){const c=ddC(t,V.sel.f);if(c)rs=rs.filter(r=>ddKey(r,c,V.sel.lv)===V.sel.k)}
  return rs}
const ddTop=(V,it)=>{const f=(V.dash.flt||[]).find(x=>x.op==='top'&&x.lv==='i'&&x.it===it.id);return f?+f.v||0:0};

/* Данные элемента: категории оси, ряды (значения или легенда); цвет ряда легенды и доли — по порядку во всех строках, нажатие и срез его не меняют */
function ddGroup(V,it,rs){const t=V.t,ca=ddC(t,it.ax),lv=ca&&ddIsT(ca)?it.lv||'m':null,cl=ddC(t,it.lg),vs=ddVs(V,it);
  const by=new Map();rs.forEach(r=>{const k=ca?ddKey(r,ca,lv):'';let g=by.get(k);if(!g)by.set(k,g=[]);g.push(r)});let ks=[...by.keys()];let ser;
  if(cl&&vs.length&&!['table','matrix','scatter','kpi','multi','card'].includes(it.k)){const x=vs[0],tot=new Map();V.rows.forEach(r=>{const k=ddKey(r,cl);tot.set(k,(tot.get(k)||0)+(x.a==='count'?1:+r[x.f]||0))});
    const lk=[...tot.keys()].sort((a,b)=>tot.get(b)-tot.get(a)).slice(0,8);
    ser=lk.map((l,ci)=>({n:ddLbl(l,cl),ci,x,ty:ddTy(t,x),vals:ks.map(k=>ddA(by.get(k).filter(r=>ddKey(r,cl)===l),x))})).filter(s=>s.vals.some(v=>v))}
  else ser=vs.map((x,ci)=>({n:ddVn(t,x),ci,x,ty:ddTy(t,x),vals:ks.map(k=>ddA(by.get(k),x))}));
  ser.forEach(s=>{if(s.x.a==='share'){const sm=s.vals.reduce((a,b)=>a+b,0)||1;s.vals=s.vals.map(v=>v/sm*100)}});
  const tot=ks.map((_,i)=>ser.reduce((a,s)=>a+(s.vals[i]||0),0));let ix=ks.map((_,i)=>i);const so=(V.srt[it.id]||it.sort||'');
  if(ca&&ddIsT(ca)&&!so)ix.sort((a,b)=>ks[a].localeCompare(ks[b]));else if(so==='n')ix.sort((a,b)=>ks[a].localeCompare(ks[b],'ru'));else if(so==='va')ix.sort((a,b)=>tot[a]-tot[b]);else ix.sort((a,b)=>tot[b]-tot[a]);
  const top=ddTop(V,it);if(top&&ix.length>top){const keep=new Set(ix.slice().sort((a,b)=>tot[b]-tot[a]).slice(0,top));ix=ix.filter(i=>keep.has(i))}
  ks=ix.map(i=>ks[i]);ser.forEach(s=>{s.vals=ix.map(i=>s.vals[i])});
  return {ks,ca,lv,ser,by,tot:ix.map(i=>tot[i]),lab:ks.map(k=>ca?ddLbl(k,ca,lv,true):''),full:ks.map(k=>ca?ddLbl(k,ca,lv):'')}}

/* SVG: шкала, сетка, подписи */
function ddNice(x){if(x<=0)return 1;const e=Math.pow(10,Math.floor(Math.log10(x))),f=x/e;const st=(f<=1?1:f<=2?2:f<=5?5:10)*e;return x>=1&&st<1?1:st}
function ddAxis(lo,hi){if(hi===lo)hi=lo+1;const st=ddNice((hi-lo)/4),top=Math.ceil(hi/st)*st,bot=Math.floor(lo/st)*st,t=[];for(let v=bot;v<=top+st/2;v+=st)t.push(Math.round(v*1e6)/1e6);return {lo:bot,top,t}}
const ddNo=(w='Нет данных для выбранных срезов и фильтров')=>`<div class="dd-no">${ic('chart')}<span>${esc(w)}</span></div>`;
const ddTip=(...a)=>esc(a.filter(Boolean).join('\n'));
const ddSel=(V,it,k)=>V.sel&&V.sel.it===it.id?(V.sel.k===k?' dd-on':' dd-dim'):'';
const ddMk=(V,it,g,i)=>`data-dk="${esc(g.ks[i])}" data-di="${it.id}"`;
function ddShare(g,i){const s=g.tot.reduce((a,b)=>a+b,0);return s?`Доля: ${ddFmt(g.tot[i]/s*100,'pct')}`:''}
function ddLegend(g){return g.ser.length>1?`<div class="dd-lg">${g.ser.map(s=>`<span><i style="background:${ddCol(s.ci)}"></i>${esc(s.n)}</span>`).join('')}</div>`:''}
function ddSvg(W,H,body,lab){return `<svg class="dd-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(lab||'Диаграмма')}">${body}</svg>`}
const ddTw=s=>String(s).length*6.3;
// Столбцы (вертикальные) и линейчатая (горизонтальная): обычная, с накоплением, 100 %
function ddBars(V,it,g,W,H){const hor=it.k==='bar',S=g.ser,n=g.ks.length;if(!n||!S.length)return ddNo();
  const st=!!it.mode&&S.length>1,pc=it.mode==='pct'&&S.length>1,tv=g.ks.map((_,i)=>S.reduce((a,s)=>a+Math.abs(s.vals[i]||0),0)||1),seg=[];
  g.ks.forEach((k,i)=>{let a=0,b=0;S.forEach((s,j)=>{let v=s.vals[i]||0;if(pc)v=v/tv[i]*100;if(st){if(v>=0){seg.push({i,j,v0:a,v1:a+v,v});a+=v}else{seg.push({i,j,v0:b+v,v1:b,v});b+=v}}else seg.push({i,j,v0:Math.min(0,v),v1:Math.max(0,v),v})})});
  const ax=ddAxis(Math.min(0,...seg.map(x=>x.v0)),Math.max(0,...seg.map(x=>x.v1))),ty=pc?'pct':S[0].ty,tl=ax.t.map(v=>ddFmt(v,ty,true));let o='';
  const tip=x=>ddTip(g.full[x.i],`${S[x.j].n}: ${ddFmt(S[x.j].vals[x.i],S[x.j].ty)}`,pc?`Доля: ${ddFmt(x.v,'pct')}`:S.length===1?ddShare(g,x.i):'');
  if(!hor){const L=Math.max(...tl.map(ddTw))+10,B=20,T=8,R=4,pw=W-L-R,ph=H-T-B,band=pw/n,y=v=>T+ph*(ax.top-v)/(ax.top-ax.lo),bw=Math.min(band*.72,64),sw=st?bw:bw/S.length;
    ax.t.forEach((v,i)=>{o+=`<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" class="dd-gl"/><text x="${L-6}" y="${y(v)+4}" text-anchor="end" class="dd-tx">${tl[i]}</text>`});
    const ev=Math.ceil(n/Math.max(1,Math.floor(pw/Math.max(30,Math.max(...g.lab.map(ddTw))+8))));
    g.lab.forEach((l,i)=>{if(i%ev===0)o+=`<text x="${L+band*(i+.5)}" y="${H-5}" text-anchor="middle" class="dd-tx">${esc(l)}</text>`});
    o+=seg.map(x=>{const bx=L+band*x.i+(band-bw)/2+(st?0:sw*x.j),y1=y(x.v1),h=Math.max(x.v?1:0,y(x.v0)-y1);return `<rect x="${bx+.5}" y="${y1}" width="${Math.max(1,sw-1)}" height="${h}" rx="2" fill="${ddCol(S[x.j].ci)}" class="dd-m${ddSel(V,it,g.ks[x.i])}" ${ddMk(V,it,g,x.i)} data-tip="${tip(x)}"/>`}).join('');
    o+=`<line x1="${L}" x2="${W-R}" y1="${y(0)}" y2="${y(0)}" class="dd-bl"/>`}
  else{const L=Math.min(W*.38,Math.max(...g.lab.map(ddTw))+12),T=4,B=18,R=16,pw=W-L-R,ph=H-T-B,band=ph/n,x=v=>L+pw*(v-ax.lo)/(ax.top-ax.lo),bh=Math.min(band*.72,30),sh=st?bh:bh/S.length;
    ax.t.forEach((v,i)=>{o+=`<line y1="${T}" y2="${H-B}" x1="${x(v)}" x2="${x(v)}" class="dd-gl"/><text y="${H-4}" x="${x(v)}" text-anchor="${i===ax.t.length-1?'end':i===0&&v<0?'start':'middle'}" class="dd-tx">${tl[i]}</text>`});
    if(band>=11)g.lab.forEach((l,i)=>{const s=ddTw(l)>L-8?l.slice(0,Math.floor((L-8)/6.3)-1)+'…':l;o+=`<text x="${L-6}" y="${T+band*(i+.5)+4}" text-anchor="end" class="dd-tx">${esc(s)}</text>`});
    o+=seg.map(s=>{const by=T+band*s.i+(band-bh)/2+(st?0:sh*s.j),x0=x(s.v0),w=Math.max(s.v?1:0,x(s.v1)-x0);return `<rect y="${by+.5}" x="${x0}" height="${Math.max(1,sh-1)}" width="${w}" rx="2" fill="${ddCol(S[s.j].ci)}" class="dd-m${ddSel(V,it,g.ks[s.i])}" ${ddMk(V,it,g,s.i)} data-tip="${tip(s)}"/>`}).join('');
    o+=`<line y1="${T}" y2="${H-B}" x1="${x(0)}" x2="${x(0)}" class="dd-bl"/>`}
  return ddSvg(W,H,o,ddTitle(V,it))}
// График, с областями, столбцы и линия: одна ось значений; наведение — по всей полосе категории, со всеми рядами
function ddLines(V,it,g,W,H){const S=g.ser,n=g.ks.length;if(!n||!S.length)return ddNo();const cb=it.k==='combo'&&S.length>1,bs=cb?[S[0]]:[],ls=cb?S.slice(1):S;
  const all=S.flatMap(s=>s.vals),ax=ddAxis(Math.min(0,...all),Math.max(0,...all)),tl=ax.t.map(v=>ddFmt(v,S[0].ty,true)),L=Math.max(...tl.map(ddTw))+10,B=20,T=8,R=6,pw=W-L-R,ph=H-T-B,band=pw/n,y=v=>T+ph*(ax.top-v)/(ax.top-ax.lo),X=i=>L+band*(i+.5);let o='';
  ax.t.forEach((v,i)=>{o+=`<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" class="dd-gl"/><text x="${L-6}" y="${y(v)+4}" text-anchor="end" class="dd-tx">${tl[i]}</text>`});
  const ev=Math.ceil(n/Math.max(1,Math.floor(pw/Math.max(30,Math.max(...g.lab.map(ddTw))+8))));g.lab.forEach((l,i)=>{if(i%ev===0)o+=`<text x="${X(i)}" y="${H-5}" text-anchor="middle" class="dd-tx">${esc(l)}</text>`});
  bs.forEach(s=>{const bw=Math.min(band*.6,48);s.vals.forEach((v,i)=>{const y1=y(Math.max(0,v));o+=`<rect x="${X(i)-bw/2}" y="${y1}" width="${bw}" height="${Math.abs(y(v)-y(0))}" rx="2" fill="${ddCol(s.ci)}" class="dd-m${ddSel(V,it,g.ks[i])}" style="pointer-events:none"/>`})});
  ls.forEach(s=>{const pts=s.vals.map((v,i)=>`${X(i)},${y(v)}`).join(' ');
    if(it.k==='area')o+=`<polygon points="${X(0)},${y(0)} ${pts} ${X(n-1)},${y(0)}" fill="${ddCol(s.ci)}" opacity=".16" style="pointer-events:none"/>`;
    o+=`<polyline points="${pts}" fill="none" stroke="${ddCol(s.ci)}" stroke-width="2" stroke-linejoin="round" style="pointer-events:none"/>`;
    if(n<=40)s.vals.forEach((v,i)=>{o+=`<circle cx="${X(i)}" cy="${y(v)}" r="4" fill="${ddCol(s.ci)}" stroke="var(--pane)" stroke-width="2" class="${ddSel(V,it,g.ks[i]).trim()}" style="pointer-events:none"/>`})});
  o+=`<line x1="${L}" x2="${W-R}" y1="${y(0)}" y2="${y(0)}" class="dd-bl"/>`;
  o+=g.ks.map((k,i)=>`<rect x="${X(i)-band/2}" y="${T}" width="${band}" height="${ph}" fill="transparent" class="dd-hit" ${ddMk(V,it,g,i)} data-tip="${ddTip(g.full[i],...S.map(s=>`${s.n}: ${ddFmt(s.vals[i],s.ty)}`))}"/>`).join('');
  return ddSvg(W,H,o,ddTitle(V,it))}
// Каскадная: как каждая категория изменила итог; рост — цвет 1, снижение — цвет 2, итог — серый
function ddWf(V,it,g,W,H){const s=g.ser[0],n=g.ks.length;if(!n||!s)return ddNo();let a=0;const seg=s.vals.map((v,i)=>{const o={i,v0:a,v1:a+v,v};a+=v;return o});seg.push({i:n,v0:0,v1:a,v:a,tot:true});
  const ax=ddAxis(Math.min(0,...seg.map(x=>Math.min(x.v0,x.v1))),Math.max(0,...seg.map(x=>Math.max(x.v0,x.v1)))),tl=ax.t.map(v=>ddFmt(v,s.ty,true)),L=Math.max(...tl.map(ddTw))+10,B=20,T=8,R=4,pw=W-L-R,ph=H-T-B,band=pw/(n+1),y=v=>T+ph*(ax.top-v)/(ax.top-ax.lo),bw=Math.min(band*.7,56);let o='';
  ax.t.forEach((v,i)=>{o+=`<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" class="dd-gl"/><text x="${L-6}" y="${y(v)+4}" text-anchor="end" class="dd-tx">${tl[i]}</text>`});
  const labs=[...g.lab,'Итого'],ev=Math.ceil((n+1)/Math.max(1,Math.floor(pw/Math.max(30,Math.max(...labs.map(ddTw))+8))));labs.forEach((l,i)=>{if(i%ev===0||i===n)o+=`<text x="${L+band*(i+.5)}" y="${H-5}" text-anchor="middle" class="dd-tx">${esc(l)}</text>`});
  seg.forEach(x=>{const y1=y(Math.max(x.v0,x.v1)),h=Math.max(1,Math.abs(y(x.v0)-y(x.v1))),f=x.tot?'var(--faint)':x.v>=0?ddCol(0):ddCol(1);
    o+=`<rect x="${L+band*x.i+(band-bw)/2}" y="${y1}" width="${bw}" height="${h}" rx="2" fill="${f}" class="dd-m${x.tot?'':ddSel(V,it,g.ks[x.i])}" ${x.tot?'':ddMk(V,it,g,x.i)} data-tip="${ddTip(x.tot?'Итого':g.full[x.i],`${x.tot?'Итог':x.v>=0?'Рост':'Снижение'}: ${ddFmt(x.v,s.ty)}`)}"/>`});
  o+=`<line x1="${L}" x2="${W-R}" y1="${y(0)}" y2="${y(0)}" class="dd-bl"/>`;return ddSvg(W,H,o,ddTitle(V,it))}
// Точечная: точка на категорию оси, X — первое значение, Y — второе
function ddScatter(V,it,g,W,H){const[a,b]=g.ser;if(!a||!b)return ddNo('Нужны два значения: для оси X и для оси Y');if(!g.ks.length)return ddNo();
  const xa=ddAxis(Math.min(0,...a.vals),Math.max(0,...a.vals)),ya=ddAxis(Math.min(0,...b.vals),Math.max(0,...b.vals)),tl=ya.t.map(v=>ddFmt(v,b.ty,true)),L=Math.max(...tl.map(ddTw))+10,B=30,T=8,R=12,pw=W-L-R,ph=H-T-B;
  const X=v=>L+pw*(v-xa.lo)/(xa.top-xa.lo),Y=v=>T+ph*(ya.top-v)/(ya.top-ya.lo);let o='';
  ya.t.forEach((v,i)=>{o+=`<line x1="${L}" x2="${W-R}" y1="${Y(v)}" y2="${Y(v)}" class="dd-gl"/><text x="${L-6}" y="${Y(v)+4}" text-anchor="end" class="dd-tx">${tl[i]}</text>`});
  xa.t.forEach((v,i)=>{o+=`<text x="${X(v)}" y="${H-16}" text-anchor="${i===xa.t.length-1?'end':'middle'}" class="dd-tx">${ddFmt(v,a.ty,true)}</text>`});
  o+=`<text x="${L+pw/2}" y="${H-2}" text-anchor="middle" class="dd-tx dd-axl">${esc(a.n)} →</text>`;
  o+=g.ks.map((k,i)=>`<circle cx="${X(a.vals[i])}" cy="${Y(b.vals[i])}" r="5" fill="${ddCol(0)}" fill-opacity=".75" stroke="var(--pane)" stroke-width="2" class="dd-m${ddSel(V,it,k)}" ${ddMk(V,it,g,i)} data-tip="${ddTip(g.full[i]||'Итого',`${a.n}: ${ddFmt(a.vals[i],a.ty)}`,`${b.n}: ${ddFmt(b.vals[i],b.ty)}`)}"/>`).join('');
  return ddSvg(W,H,o,ddTitle(V,it))}
// Круговая и кольцевая: 7 крупнейших и «Прочие» — больше восьми цветов не бывает
function ddPie(V,it,g,W,H){const s=g.ser[0];if(!s||!g.ks.length)return ddNo();let ix=g.ks.map((_,i)=>i).filter(i=>s.vals[i]>0).sort((a,b)=>s.vals[b]-s.vals[a]);if(!ix.length)return ddNo('Нет положительных значений');
  const all=V.rows.length?ddGroup(V,Object.assign({},it,{sort:'vd'}),V.rows):g,ord=new Map(all.ks.map((k,i)=>[k,i]));
  let part=ix.slice(0,7).map(i=>({k:g.ks[i],l:g.full[i],v:s.vals[i],c:Math.min(6,ord.get(g.ks[i])??6)}));if(ix.length>7)part.push({k:null,l:'Прочие',v:ix.slice(7).reduce((a,i)=>a+s.vals[i],0),c:-1});
  const used=new Set();part.forEach(p=>{if(p.c<0)return;while(used.has(p.c))p.c=(p.c+1)%7;used.add(p.c)});
  const sum=part.reduce((a,p)=>a+p.v,0),side=W>H*1.35,R=Math.max(20,Math.min(side?H/2-8:W/2-8,side?W*.3:(H-18*Math.min(part.length,4))/2-8)),cx=side?R+8:W/2,cy=side?H/2:R+8,ri=it.k==='donut'?R*.6:0;let a0=-Math.PI/2,o='';
  part.forEach(p=>{const a1=a0+p.v/sum*Math.PI*2,lg=a1-a0>Math.PI?1:0,P=(r,a)=>`${cx+r*Math.cos(a)},${cy+r*Math.sin(a)}`;const full=part.length===1;
    const d=full?(ri?`M${cx-R},${cy}a${R},${R} 0 1,0 ${2*R},0a${R},${R} 0 1,0 ${-2*R},0M${cx-ri},${cy}a${ri},${ri} 0 1,1 ${2*ri},0a${ri},${ri} 0 1,1 ${-2*ri},0`:`M${cx-R},${cy}a${R},${R} 0 1,0 ${2*R},0a${R},${R} 0 1,0 ${-2*R},0`)
      :ri?`M${P(R,a0)}A${R},${R} 0 ${lg},1 ${P(R,a1)}L${P(ri,a1)}A${ri},${ri} 0 ${lg},0 ${P(ri,a0)}Z`:`M${cx},${cy}L${P(R,a0)}A${R},${R} 0 ${lg},1 ${P(R,a1)}Z`;
    o+=`<path d="${d}" fill="${p.c<0?'var(--faint)':ddCol(p.c)}" fill-rule="evenodd" stroke="var(--pane)" stroke-width="2" class="dd-m${p.k==null?'':ddSel(V,it,p.k)}" ${p.k==null?'':`data-dk="${esc(p.k)}" data-di="${it.id}"`} data-tip="${ddTip(p.l,`${s.n}: ${ddFmt(p.v,s.ty)}`,`Доля: ${ddFmt(p.v/sum*100,'pct')}`)}"/>`;a0=a1});
  if(ri)o+=`<text x="${cx}" y="${cy-2}" text-anchor="middle" class="dd-ct">${ddFmt(sum,s.ty,true)}</text><text x="${cx}" y="${cy+14}" text-anchor="middle" class="dd-tx">всего</text>`;
  const lg=part.map(p=>`<span><i style="background:${p.c<0?'var(--faint)':ddCol(p.c)}"></i>${esc(p.l)} <b>${ddFmt(p.v/sum*100,'pct')}</b></span>`).join('');
  return `<div class="dd-pie${side?' dd-pl':''}">${ddSvg(side?R*2+16:W,side?H:R*2+16,o,ddTitle(V,it))}<div class="dd-lg dd-lgv">${lg}</div></div>`}
// Древовидная карта: прямоугольник делится пополам по сумме вдоль длинной стороны; один цвет, яркость — по величине
function ddTree(V,it,g,W,H){const s=g.ser[0];if(!s)return ddNo();const L=g.ks.map((k,i)=>({k,l:g.full[i],v:s.vals[i]})).filter(x=>x.v>0).sort((a,b)=>b.v-a.v).slice(0,40);if(!L.length)return ddNo('Нет положительных значений');
  const mx=L[0].v,sum=L.reduce((a,x)=>a+x.v,0);let o='';
  const cut=(a,x,y,w,h)=>{if(!a.length)return;if(a.length===1){const p=a[0],op=.35+.65*p.v/mx;o+=`<g class="dd-m${ddSel(V,it,p.k)}" data-dk="${esc(p.k)}" data-di="${it.id}" data-tip="${ddTip(p.l,`${s.n}: ${ddFmt(p.v,s.ty)}`,`Доля: ${ddFmt(p.v/sum*100,'pct')}`)}"><rect x="${x+1}" y="${y+1}" width="${Math.max(0,w-2)}" height="${Math.max(0,h-2)}" rx="3" fill="${ddCol(0)}" fill-opacity="${op}"/>${w>60&&h>34?`<text x="${x+7}" y="${y+17}" class="dd-tl${op<.62?' dd-tld':''}">${esc(p.l.length>w/7?p.l.slice(0,Math.floor(w/7)-1)+'…':p.l)}</text><text x="${x+7}" y="${y+32}" class="dd-tl dd-tlv${op<.62?' dd-tld':''}">${ddFmt(p.v,s.ty,true)}</text>`:''}</g>`;return}
    const tot=a.reduce((q,z)=>q+z.v,0);let acc=0,i=0;while(i<a.length-1&&acc+a[i].v<tot/2)acc+=a[i++].v;if(i===0){acc=a[0].v;i=1}
    const f=acc/tot;if(w>=h){cut(a.slice(0,i),x,y,w*f,h);cut(a.slice(i),x+w*f,y,w*(1-f),h)}else{cut(a.slice(0,i),x,y,w,h*f);cut(a.slice(i),x,y+h*f,w,h*(1-f))}};
  cut(L,0,0,W,H);return ddSvg(W,H,o,ddTitle(V,it))}
// Воронка: категории по убыванию, доля от первой ступени
function ddFunnel(V,it,g,W,H){const s=g.ser[0];if(!s)return ddNo();const L=g.ks.map((k,i)=>({k,l:g.full[i],v:s.vals[i]})).filter(x=>x.v>0).sort((a,b)=>b.v-a.v).slice(0,12);if(!L.length)return ddNo();
  const bh=Math.min(36,(H-4)/L.length),mx=L[0].v,lw=Math.min(W*.34,Math.max(...L.map(x=>ddTw(x.l)))+10),pw=W-lw-8;let o='';
  L.forEach((p,i)=>{const w=Math.max(2,pw*p.v/mx),x=lw+(pw-w)/2,y=i*bh+2;o+=`<text x="${lw-6}" y="${y+bh/2+4}" text-anchor="end" class="dd-tx">${esc(p.l.length>lw/6.3?p.l.slice(0,Math.floor(lw/6.3)-1)+'…':p.l)}</text><rect x="${x}" y="${y+1}" width="${w}" height="${bh-3}" rx="3" fill="${ddCol(0)}" class="dd-m${ddSel(V,it,p.k)}" data-dk="${esc(p.k)}" data-di="${it.id}" data-tip="${ddTip(p.l,`${s.n}: ${ddFmt(p.v,s.ty)}`,`От первой ступени: ${ddFmt(p.v/mx*100,'pct')}`)}"/>${bh>16?`<text x="${lw+pw/2}" y="${y+bh/2+4}" text-anchor="middle" class="dd-tl dd-tlc">${ddFmt(p.v,s.ty,true)}</text>`:''}`});
  return ddSvg(W,Math.max(H,L.length*bh+4),o,ddTitle(V,it))}
// Карточка, несколько чисел, индикатор с целью
function ddCards(V,it,g){const S=g.ser;if(!S.length)return ddNo('Укажите значение');const v=s=>s.vals.reduce((a,b)=>a+b,0);
  if(it.k==='kpi'){const a=S[0],act=v(a),goal=it.goal!=null&&it.goal!==''?+it.goal:S[1]?v(S[1]):null,p=goal?act/goal*100:null,ok=p!=null&&p>=100;
    return `<div class="dd-kpi"><span class="dd-big">${ddFmt(act,a.ty)}</span><span class="hint">${esc(a.n)}</span>${goal!=null?`<div class="dd-pb"><i style="width:${Math.min(100,Math.max(0,p||0))}%"></i></div><span class="dd-kg ${ok?'ok':'no'}">${ic(ok?'check':'alert','sm')}${ok?'Цель достигнута':'До цели'}: ${ddFmt(p,'pct')} · цель ${ddFmt(goal,a.ty)}${S[1]&&(it.goal==null||it.goal==='')?` (${esc(S[1].n.toLowerCase())})`:''}</span>`:'<span class="faint">Цель не задана</span>'}</div>`}
  return `<div class="dd-cards">${S.slice(0,it.k==='card'?1:6).map(s=>`<div class="dd-card" data-tip="${ddTip(s.n,ddFmt(v(s),s.ty))}"><span class="dd-big">${ddFmt(v(s),s.ty,v(s)>=1e7)}</span><span class="hint">${esc(s.n)}</span></div>`).join('')}</div>`}
// Таблица: строки по полям «Строки», значения — суммы; итог внизу; цвет по правилу; двойное нажатие — строки, из которых сложилась цифра
function ddTable(V,it,rs){const t=V.t,ds=(it.rows||[]).map(k=>ddC(t,k)).filter(Boolean),vs=ddVs(V,it);if(!ds.length&&!vs.length)return ddNo('Добавьте поля в «Строки» или «Значения»');
  const by=new Map();rs.forEach(r=>{const k=ds.map(c=>ddKey(r,c,ddIsT(c)?'d':null)).join('\u0001');let a=by.get(k);if(!a)by.set(k,a=[]);a.push(r)});
  let L=[...by.entries()].map(([k,a])=>({k,ks:k.split('\u0001'),a,v:vs.map(x=>ddA(a,x))}));vs.forEach((x,j)=>{if(x.a==='share'){const s=L.reduce((q,r)=>q+r.v[j],0)||1;L.forEach(r=>r.v[j]=r.v[j]/s*100)}});
  const so=V.tso[it.id]||(it.tsort?{c:it.tsort,d:-1}:vs.length?{c:'v0',d:-1}:{c:'d0',d:1});const cv=r=>so.c[0]==='v'?r.v[+so.c.slice(1)]:r.ks[+so.c.slice(1)]||'';
  L.sort((a,b)=>{const x=cv(a),y=cv(b);return (typeof x==='number'?x-y:String(x).localeCompare(String(y),'ru'))*so.d});
  const top=ddTop(V,it);if(top)L=L.slice(0,top);const rule=it.rule&&it.rule.gt!=null&&it.rule.gt!==''?it.rule:null;
  const th=(c,l,num)=>`<th class="${num?'num':''}" data-dts="${c}" title="Сортировать">${esc(l)}${so.c===c?` ${so.d>0?'▲':'▼'}`:''}</th>`;
  const tot=vs.map((x,j)=>x.a==='share'?100:x.a==='avg'||x.a==='min'||x.a==='max'||x.a==='dcount'?ddA(rs,x):L.reduce((q,r)=>q+r.v[j],0));
  const one=ds.length===1;
  return `<div class="dd-tw"><table class="mini dd-tbl"><thead><tr>${ds.map((c,i)=>th('d'+i,c.label)).join('')}${vs.map((x,j)=>th('v'+j,ddVn(t,x),true)).join('')}</tr></thead><tbody>${L.slice(0,DD_TBL).map(r=>`<tr class="${one?ddSel(V,it,r.ks[0]).trim():''}" ${one?`data-dk="${esc(r.ks[0])}" data-di="${it.id}"`:''} data-drow="${esc(r.k)}">${r.ks.map((k,i)=>`<td>${esc(ddLbl(k,ds[i],ddIsT(ds[i])?'d':null))}</td>`).join('')}${r.v.map((v,j)=>`<td class="num${rule&&+rule.v===j&&v>+rule.gt?' dd-bad':''}">${ddFmt(v,ddTy(t,vs[j]))}</td>`).join('')}</tr>`).join('')}</tbody>
    ${vs.length?`<tfoot><tr><td colspan="${Math.max(1,ds.length)}"><b>Итого</b>${L.length>DD_TBL?` <span class="hint">· показаны ${DD_TBL} из ${L.length}: остальные — «Показать как таблицу» или «В Excel»</span>`:''}</td>${tot.map((v,j)=>`<td class="num"><b>${ddFmt(v,ddTy(t,vs[j]))}</b></td>`).join('')}</tr></tfoot>`:''}</table></div>`}
// Матрица: строки (с раскрытием второго уровня) × столбцы, значение, итоги по строкам и столбцам
function ddMatrix(V,it,rs){const t=V.t,ra=ddC(t,it.ax),r2=ddC(t,it.ax2),ca=ddC(t,it.lg),x=ddVs(V,it)[0];if(!ra||!x)return ddNo('Укажите поле строк и значение');
  const lr=c=>c&&ddIsT(c)?it.lv||'m':null,K=(r,c)=>ddKey(r,c,lr(c));const cks=ca?[...new Set(rs.map(r=>K(r,ca)))].sort((a,b)=>a.localeCompare(b,'ru')).slice(0,24):[];
  const rks=[...new Set(rs.map(r=>K(r,ra)))].sort((a,b)=>ddIsT(ra)?a.localeCompare(b):ddA(rs.filter(r=>K(r,ra)===b),x)-ddA(rs.filter(r=>K(r,ra)===a),x));
  const ty=ddTy(t,x),cell=a=>ddFmt(a.length?ddA(a,x):null,ty),ex=V.mx[it.id]||(V.mx[it.id]=new Set());
  const row=(a,lab,cls,attr)=>`<tr class="${cls}" ${attr}><td>${lab}</td>${cks.map(c=>`<td class="num">${cell(a.filter(r=>K(r,ca)===c))}</td>`).join('')}<td class="num"><b>${cell(a)}</b></td></tr>`;
  let b='';rks.slice(0,DD_TBL).forEach(k=>{const a=rs.filter(r=>K(r,ra)===k),o=ex.has(k);
    b+=row(a,`${r2?`<button type="button" class="dd-ex" data-dmx="${esc(k)}" aria-expanded="${o}">${o?'−':'+'}</button>`:''}${esc(ddLbl(k,ra,lr(ra)))}`,ddSel(V,it,k).trim(),`data-dk="${esc(k)}" data-di="${it.id}" data-drow="${esc(k)}"`);
    if(r2&&o)[...new Set(a.map(r=>K(r,r2)))].sort((p,q)=>p.localeCompare(q,'ru')).forEach(k2=>{b+=row(a.filter(r=>K(r,r2)===k2),`<span class="dd-l2">${esc(ddLbl(k2,r2,lr(r2)))}</span>`,'dd-sub','')})});
  return `<div class="dd-tw"><table class="mini dd-tbl dd-mx"><thead><tr><th>${esc(ra.label)}${r2?` <button type="button" class="linkbtn" data-dmx-all>${ex.size?'Свернуть всё':'Раскрыть всё'}</button>`:''}</th>${cks.map(c=>`<th class="num">${esc(ddLbl(c,ca,lr(ca),true))}</th>`).join('')}<th class="num">Итого</th></tr></thead><tbody>${b}</tbody>
    <tfoot>${row(rs,'<b>Итого</b>','','')}</tfoot></table></div>`}
// Срезы: список с галочками, выпадающий список, плитки, диапазон дат и чисел, поиск
function ddSlHtml(V,it){const c=ddC(V.t,it.f);if(!c)return ddNo('Выберите поле среза');const v=V.sl[it.id]||{},st=it.st||'list',id=it.id;
  if(st==='date')return `<div class="dd-slr"><input type="date" class="inp" data-dsl="${id}" data-dsk="from" value="${esc(v.from||'')}" aria-label="С"><span>—</span><input type="date" class="inp" data-dsl="${id}" data-dsk="to" value="${esc(v.to||'')}" aria-label="По"></div>`;
  if(st==='num')return `<div class="dd-slr"><input type="number" class="inp" data-dsl="${id}" data-dsk="min" value="${esc(v.min??'')}" placeholder="от" aria-label="От"><span>—</span><input type="number" class="inp" data-dsl="${id}" data-dsk="max" value="${esc(v.max??'')}" placeholder="до" aria-label="До"></div>`;
  if(st==='search')return `<input type="search" class="inp" data-dsl="${id}" data-dsk="q" value="${esc(v.q||'')}" placeholder="Найти в «${esc(c.label)}»">`;
  const ks=[...new Set(V.rows.map(r=>ddKey(r,c,'d')))].sort((a,b)=>a.localeCompare(b,'ru')),on=new Set(v.in||[]),lb=k=>ddLbl(k,c,'d');
  if(st==='drop')return `<select class="inp" data-dsl="${id}" data-dsk="one"><option value="">Все</option>${ks.map(k=>`<option value="${esc(k)}" ${on.has(k)?'selected':''}>${esc(lb(k))}</option>`).join('')}</select>`;
  if(st==='tiles')return `<div class="dd-tiles">${ks.slice(0,40).map(k=>`<button type="button" class="dd-tile${on.has(k)?' on':''}" data-dsl="${id}" data-dsv="${esc(k)}" aria-pressed="${on.has(k)}">${esc(lb(k))}</button>`).join('')}</div>`;
  return `<div class="dd-sll">${ks.slice(0,300).map(k=>`<label class="check-row"><input type="checkbox" data-dsl="${id}" data-dsv="${esc(k)}" ${on.has(k)?'checked':''}><span>${esc(lb(k))}</span></label>`).join('')}</div>`}

/* Отрисовка элемента в его рамке: размер берётся с экрана, после раскладки сетки */
function ddPaint(V,it,host){const W=Math.max(80,Math.floor(host.clientWidth)),H=Math.max(60,Math.floor(host.clientHeight));
  if(it.k==='sl'){host.innerHTML=ddSlHtml(V,it);return}
  const rs=ddRows(V,it),k=it.k;
  if(k==='table'){host.innerHTML=ddTable(V,it,rs);return}if(k==='matrix'){host.innerHTML=ddMatrix(V,it,rs);return}
  const g=ddGroup(V,['card','multi','kpi'].includes(k)?Object.assign({},it,{ax:null}):it,rs);
  if(['card','multi','kpi'].includes(k)){host.innerHTML=ddCards(V,it,g);return}
  const lg=['col','bar','line','area','combo'].includes(k)?ddLegend(g):'',lh=lg?22:0;
  const f={col:ddBars,bar:ddBars,line:ddLines,area:ddLines,combo:ddLines,wf:ddWf,scatter:ddScatter,pie:ddPie,donut:ddPie,tree:ddTree,funnel:ddFunnel}[k];
  host.innerHTML=f?lg+f(V,it,g,W,H-lh):ddNo('Неизвестный вид элемента')}

/* Корень дашборда: панель, холст, фильтры, страницы */
function ddMount(host,o){const V={uid:++DD_UID,host,o,t:o.t,mode:o.mode,dash:structuredClone(o.dash||ddEmpty()),pg:0,sl:o.slKey?store.get(o.slKey,{})||{}:{},sel:null,edit:!!o.edit,side:false,cur:null,srt:{},tso:{},mx:{},p:o.p||{},rows:[],at:null,ms:0,none:false};
  if(!V.dash.flt)V.dash.flt=[];V.load=()=>{const r=o.run(V.p);V.none=!r;V.rows=r?r.rows.filter(x=>o.cp==null||o.cp===''||String(x._cp)===String(o.cp)):[];V.ms=r?r.ms:0;V.at=nowStamp()};V.load();DD_LIVE.add(V);ddDraw(V);return V}
const ddCanEdit=V=>V.o.canEdit&&!isMobile();
function ddDraw(V){const{host,o,t}=V,pg=ddPg(V),nF=(V.dash.flt||[]).length+Object.values(V.sl).filter(x=>x&&Object.values(x).some(y=>Array.isArray(y)?y.length:y!=null&&y!=='')).length+(o.cp?1:0);
  if(V.none){host.innerHTML=`<div class="note">${ic('info')}<span>Прототип не выполняет SQL: дашборд этого шаблона появится на тестовом стенде. Здесь дашборды строятся по готовым шаблонам и их копиям.</span></div>`;return}
  const st=V.dash.pages.length>1||V.edit;const items=pg.items.slice().sort((a,b)=>a.y-b.y||a.x-b.x);const rowsN=Math.max(6,...items.map(i=>i.y+i.h));
  const nar=!V.fs&&(isMobile()||host.clientWidth>0&&host.clientWidth<720);
  host.innerHTML=`<div class="dd-root${nar?' dd-nar':''}${V.edit?' dd-edit':''}${V.side?' dd-side-on':''}${V.fs?' dd-fs':''}" data-dd="${V.uid}">
    <div class="dd-bar"><span class="hint dd-at">${ic('clock','sm')}Данные на ${fmtD(V.at.slice(0,10))} ${V.at.slice(11)} · строк ${fmtM(V.rows.length,false)}${o.cp?` · закреплён контрагент`:''}</span>
      <button type="button" class="btn sm" data-dda="refresh">${ic('refresh','sm')}Обновить данные</button><span class="grow"></span>
      ${o.bar||''}
      <button type="button" class="btn sm${V.side?' on':''}" data-dda="side" aria-pressed="${V.side}">${ic('filter','sm')}Фильтры${nF?` <span class="badge">${nF}</span>`:''}</button>
      ${V.edit&&o.mode==='user'?`<button type="button" class="btn sm ghost" data-dda="cancel">Отмена</button><button type="button" class="btn sm cta" data-dda="done">${ic('check','sm')}Готово</button>`:!V.edit&&ddCanEdit(V)?`<button type="button" class="btn sm" data-dda="edit" title="Изменить своё представление: другие его не видят">${ic('edit','sm')}Изменить</button>`:''}
      <button type="button" class="icon-btn" data-dda="fs" title="${V.fs?'Выйти из полноэкранного режима':'Дашборд на весь экран'}" aria-label="${V.fs?'Выйти из полноэкранного режима':'Дашборд на весь экран'}">${ic(V.fs?'minimize':'maximize')}</button>
      <button type="button" class="icon-btn dd-noph" data-dda="print" title="Печать / PDF" aria-label="Печать или PDF">${ic('download')}</button></div>
    ${V.edit&&!ddCanEdit(V)&&o.mode==='user'?'':''}
    <div class="dd-main"><div class="dd-cv" style="--rows:${rowsN}">${items.map(it=>ddItemHtml(V,it)).join('')}${!items.length?`<div class="dd-empty state">${ic('chart','lg')}<b>На странице пока нет элементов</b><span>${V.edit?'Выберите вид справа: элемент встанет на холст, поля подставятся сами.':'Администратор ещё не добавил элементы.'}</span></div>`:''}</div>
      <aside class="dd-side" aria-label="Фильтры и поля">${V.side||V.edit?ddSide(V):''}</aside></div>
    ${st?`<div class="dd-pgs" role="tablist">${V.dash.pages.map((p,i)=>`<button type="button" role="tab" class="dd-pg${i===V.pg?' on':''}" data-ddp="${i}" aria-selected="${i===V.pg}">${esc(p.n)}${V.edit&&V.dash.pages.length>1&&i===V.pg?`<span class="dd-px" data-ddpx="${i}" title="Удалить страницу" aria-label="Удалить страницу">${ic('x','sm')}</span>`:''}</button>`).join('')}${V.edit?`<button type="button" class="dd-pg dd-pga" data-dda="page">${ic('plus','sm')}Страница</button>`:''}</div>`:''}</div>`;
  ddBind(V);ddPaintAll(V)}
function ddItemHtml(V,it){const c=ddC(V.t,it.ax),tl=c&&ddIsT(c)&&!['card','multi','kpi','sl','table'].includes(it.k),menu=it.k!=='sl';
  return `<div class="dd-it dd-k-${it.k}${it.k==='sl'?' dd-isl':''}${V.cur===it.id?' cur':''}" data-it="${it.id}" style="--x:${it.x};--y:${it.y};--w:${it.w};--h:${it.h}"><div class="dd-ih"${V.edit?' data-ddmove title="Перетащите, чтобы передвинуть"':''}><b class="dd-it-t">${esc(ddTitle(V,it))}</b><span class="grow"></span>
    ${tl?`<select class="dd-lv" data-ddlv="${it.id}" aria-label="Уровень детализации">${(c.type==='month'?['y','q','m']:['y','q','m','d']).map(l=>`<option value="${l}" ${(it.lv||'m')===l?'selected':''}>${DD_LV[l]}</option>`).join('')}</select>`:''}
    ${menu?`<button type="button" class="icon-btn sm dd-mn" data-ddm="${it.id}" aria-label="Действия с элементом" title="Действия">${ic('more','sm')}</button>`:''}${V.edit?`<button type="button" class="icon-btn sm" data-ddx="${it.id}" aria-label="Убрать элемент" title="Убрать элемент">${ic('trash','sm')}</button>`:''}</div>
    <div class="dd-b"></div>${V.edit?'<span class="dd-rs" data-ddrs title="Потяните, чтобы изменить размер"></span>':''}</div>`}
function ddPaintAll(V){$$('.dd-it',V.host).forEach(el=>{const it=ddPg(V).items.find(x=>x.id===el.dataset.it);if(it)ddPaint(V,it,$('.dd-b',el))});const ms=$('.dd-slm',V.host);if(ms)$$('[data-dslm]',ms).forEach(b=>{const it=ddPg(V).items.find(x=>x.id===b.dataset.dslm);if(it)b.innerHTML=ddSlHtml(V,it)})}

/* Боковая панель: на телефоне — срезы страницы; «Фильтры» на элементе, странице и всём дашборде; в режиме правки — «Элементы» и «Поля» */
function ddFltTxt(V,f){const c=ddC(V.t,f.f),l=c?c.label:f.f;if(f.op==='top')return `Первые ${f.v} по значению`;if(f.op==='in')return `${l}: ${(f.v||[]).map(k=>ddLbl(k,c,'d')).join(', ')}`;
  if(f.op==='ge'||f.op==='le')return `${l} ${DD_OP[f.op]} ${fmtD(f.v)}`;return `${l} ${DD_OP[f.op]} ${ddFmt(+f.v,c&&c.type==='money'?'money':'n')}`}
function ddSide(V){const t=V.t,pg=ddPg(V),cur=pg.items.find(x=>x.id===V.cur),fs=V.dash.flt||[],sls=pg.items.filter(x=>x.k==='sl');
  const grp=(lv,ttl,L)=>`<div class="dd-fg"><h4>${ttl}</h4>${L.length?L.map(f=>`<div class="dd-fr"><span>${esc(ddFltTxt(V,f))}</span><button type="button" class="icon-btn sm" data-ddfx="${f.id}" aria-label="Убрать фильтр">${ic('x','sm')}</button></div>`).join(''):'<span class="faint">Нет</span>'}
    <button type="button" class="linkbtn" data-ddfa="${lv}">${ic('plus','sm')}Добавить фильтр</button><div class="dd-fadd" data-ddff="${lv}" hidden></div></div>`;
  const fx=V.o.cp?`<div class="dd-fr dd-fix">${ic('lock','sm')}<span>Контрагент: ${esc(V.o.cpName||'')}<br><span class="hint">закреплён ссылкой, снять нельзя</span></span></div>`:'';
  let h=`<div class="dd-sideh"><b>Фильтры и срезы</b><button type="button" class="btn sm cta" data-dda="side">Готово</button></div>${sls.length?`<div class="dd-slm"><h4>Срезы страницы</h4>${sls.map(s=>`<div class="fld"><label>${esc(ddTitle(V,s))}</label><div data-dslm="${s.id}"></div></div>`).join('')}</div>`:''}
    <div class="dd-sec"><h3>${ic('filter','sm')}Фильтры</h3>${fx}${cur&&cur.k!=='sl'?grp('i',`На элементе «${esc(ddTitle(V,cur))}»`,fs.filter(f=>f.lv==='i'&&f.it===cur.id)):`<div class="hint">Выберите элемент на холсте, чтобы поставить фильтр только на него и «Первые N».</div>`}
    ${grp('p','На этой странице',fs.filter(f=>f.lv==='p'&&f.pg===pg.id))}${grp('d','На всех страницах',fs.filter(f=>f.lv==='d'))}</div>`;
  if(V.edit)h=`<div class="dd-sec"><h3>${ic('layers','sm')}Элементы</h3><div class="dd-kinds">${DD_KINDS.map(([k,n,g,i])=>`<button type="button" class="dd-kb${cur&&cur.k===k?' on':''}" data-ddk="${k}" title="${esc(g+': '+n)}">${ic(i,'sm')}<span>${esc(n)}</span></button>`).join('')}</div><span class="hint">${cur?'Нажатие меняет вид выбранного элемента. Чтобы добавить новый, снимите выбор: Esc или нажатие на пустое место холста.':'Нажмите вид — элемент встанет на холст, поля подставятся сами.'}</span></div>
    ${cur?ddWells(V,cur):`<div class="dd-sec"><h3>${ic('columns','sm')}Поля</h3><span class="hint">Выберите элемент на холсте: здесь появятся «Ось», «Значения», «Легенда».</span></div>`}
    <div class="dd-sec"><h3>${ic('list','sm')}Поля шаблона</h3><div class="dd-chips">${ddF(t).map(c=>`<span class="chip dd-fc" draggable="true" data-ddfc="${c.k}" title="Перетащите в «Ось», «Значения» или «Легенда»">${ic(ddIsM(c)?'coins':ddIsT(c)?'calendar':'tag','sm')}${esc(c.label)}</span>`).join('')}</div></div>`+h;
  return h}
// Поля выбранного элемента: перетащить поле или выбрать в списке
function ddWells(V,it){const t=V.t,F=ddF(t),dims=F.filter(c=>!ddIsM(c)),k=it.k,o=(L,cur,none)=>`${none?`<option value="">${none}</option>`:''}${L.map(c=>`<option value="${c.k}" ${c.k===cur?'selected':''}>${esc(c.label)}</option>`).join('')}`;
  const well=(w,lab,inner)=>`<div class="fld dd-well" data-ddw="${w}"><label>${lab}</label>${inner}</div>`;
  const vals=(max,lab)=>well('v',lab,`${(it.v||[]).map((x,i)=>`<div class="dd-vr"><select class="inp" data-ddvf="${i}">${x.a==='count'?'<option value="" selected>Строки</option>':''}${o(F,x.f)}</select><select class="inp" data-ddva="${i}">${Object.entries(DD_AGG).map(([a,n])=>`<option value="${a}" ${x.a===a?'selected':''}>${n}</option>`).join('')}</select>${(it.v||[]).length>1?`<button type="button" class="icon-btn sm" data-ddvx="${i}" aria-label="Убрать значение">${ic('x','sm')}</button>`:''}</div>`).join('')}${(it.v||[]).length<max?`<button type="button" class="linkbtn" data-ddva-add>${ic('plus','sm')}Значение</button>`:''}`);
  let h=fld('Заголовок',`<input class="inp" data-ddt value="${esc(it.ttl||'')}" placeholder="${esc(ddTitle(V,Object.assign({},it,{ttl:''})))}">`);
  if(k==='sl')h+=well('f','Поле',`<select class="inp" data-dds="f">${o(F,it.f)}</select>`)+fld('Вид среза',`<select class="inp" data-dds="st">${Object.entries(DD_SL).map(([a,n])=>`<option value="${a}" ${it.st===a?'selected':''}>${n}</option>`).join('')}</select>`);
  else if(k==='table')h+=well('rows','Строки',`${(it.rows||[]).map((f,i)=>`<div class="dd-vr"><select class="inp" data-ddr="${i}">${o(F,f)}</select><button type="button" class="icon-btn sm" data-ddrx="${i}" aria-label="Убрать поле">${ic('x','sm')}</button></div>`).join('')}<button type="button" class="linkbtn" data-ddr-add>${ic('plus','sm')}Поле</button>`)+vals(6,'Значения')
    +fld('Цвет по правилу',`<div class="dd-vr"><select class="inp" data-ddrule="v"><option value="">Нет</option>${(it.v||[]).map((x,i)=>`<option value="${i}" ${it.rule&&+it.rule.v===i&&it.rule.gt!=null?'selected':''}>${esc(ddVn(t,x))}</option>`).join('')}</select><input type="number" class="inp" data-ddrule="gt" value="${esc(it.rule&&it.rule.gt!=null?it.rule.gt:'')}" placeholder="больше"></div>`,{hint:'Значение больше числа — ячейка красным'});
  else if(k==='matrix')h+=well('ax','Строки',`<select class="inp" data-dds="ax">${o(dims,it.ax)}</select>`)+well('ax2','Второй уровень строк',`<select class="inp" data-dds="ax2">${o(dims,it.ax2,'Нет')}</select>`)+well('lg','Столбцы',`<select class="inp" data-dds="lg">${o(dims,it.lg,'Нет')}</select>`)+vals(1,'Значение');
  else if(['card','multi','kpi'].includes(k))h+=vals(k==='card'?1:k==='kpi'?2:6,k==='kpi'?'Значение и цель (второе значение)':'Значения')+(k==='kpi'?fld('Цель числом',`<input type="number" class="inp" data-dds="goal" value="${esc(it.goal??'')}">`,{hint:'Пусто — цель берётся из второго значения'}):'');
  else{h+=well('ax',k==='scatter'?'Точки (категория)':'Ось',`<select class="inp" data-dds="ax">${o(dims,it.ax,'Нет')}</select>`)+vals(k==='scatter'?2:['col','bar','line','area','combo'].includes(k)?(it.lg?1:6):1,k==='scatter'?'Значения: X и Y':k==='combo'?'Значения: столбцы, линии':'Значения');
    if(['col','bar','line','area'].includes(k))h+=well('lg','Легенда',`<select class="inp" data-dds="lg">${o(dims,it.lg,'Нет')}</select>`);
    if(k==='col'||k==='bar')h+=fld('Вид',`<select class="inp" data-dds="mode">${Object.entries(DD_MODE).map(([a,n])=>`<option value="${a}" ${(it.mode||'')===a?'selected':''}>${n}</option>`).join('')}</select>`)}
  if(!['sl','card','multi','kpi'].includes(k))h+=fld('Сортировка',`<select class="inp" data-dds="sort"><option value="">По умолчанию</option><option value="vd" ${it.sort==='vd'?'selected':''}>По значению, по убыванию</option><option value="va" ${it.sort==='va'?'selected':''}>По значению, по возрастанию</option><option value="n" ${it.sort==='n'?'selected':''}>По названию</option></select>`);
  return `<div class="dd-sec dd-wells"><h3>${ic('columns','sm')}Поля · ${esc(DD_KN[k])}</h3>${h}<span class="hint">Поле можно перетащить из «Поля шаблона» прямо в «Ось», «Значения» или «Легенда».</span></div>`}

/* События */
function ddBind(V){const root=$('.dd-root',V.host),t=V.t;if(!root)return;const pg=ddPg(V),it=id=>pg.items.find(x=>x.id===id);
  const ch=()=>{if(V.o.onChange&&V.mode!=='link'&&V.mode!=='cp')V.o.onChange(V.dash)};
  const saveSl=()=>{if(V.o.slKey)store.set(V.o.slKey,V.sl)};
  root.onclick=e=>{let b;
    if(b=e.target.closest('[data-dda]')){const a=b.dataset.dda;
      if(a==='refresh'){V.load();if(V.o.onRefresh)V.o.onRefresh();ddDraw(V);toast('Данные обновлены','refresh');return}
      if(a==='side'){V.side=!V.side;ddDraw(V);return}if(a==='edit'){V.edit=true;V.side=true;V.dash0=structuredClone(V.dash);ddDraw(V);return}
      if(a==='cancel'){V.dash=V.dash0||V.dash;V.edit=false;V.cur=null;ddDraw(V);return}
      if(a==='done'){V.edit=false;V.cur=null;if(V.o.onDone)V.o.onDone(V.dash);else ddDraw(V);return}
      if(a==='fs'){V.fs=!V.fs;document.body.classList.toggle('dd-fs-on',V.fs);ddDraw(V);return}
      if(a==='print'){ddPrint(V);return}
      if(a==='page'){V.dash.pages.push({id:'p'+ddId(),n:'Страница '+(V.dash.pages.length+1),items:[]});V.pg=V.dash.pages.length-1;V.cur=null;ch();ddDraw(V);return}}
    if(b=e.target.closest('[data-ddpx]')){e.stopPropagation();const i=+b.dataset.ddpx,p=V.dash.pages[i];confirmDlg({title:'Удалить страницу?',text:`Страница «${esc(p.n)}» и её элементы (${p.items.length}) пропадут из дашборда.`,ok:'Удалить',danger:true,run:()=>{V.dash.pages.splice(i,1);V.dash.flt=V.dash.flt.filter(f=>f.pg!==p.id);V.pg=0;ch();ddDraw(V)}});return}
    if(b=e.target.closest('[data-ddp]')){const i=+b.dataset.ddp;if(i!==V.pg){V.pg=i;V.sel=null;V.cur=null;ddDraw(V)}return}
    if(b=e.target.closest('[data-ddm]')){ddItemMenu(V,it(b.dataset.ddm),b);return}
    if(b=e.target.closest('[data-ddx]')){const i=pg.items.findIndex(x=>x.id===b.dataset.ddx);if(i>=0){pg.items.splice(i,1);V.dash.flt=V.dash.flt.filter(f=>f.it!==b.dataset.ddx);if(V.cur===b.dataset.ddx)V.cur=null;ch();ddDraw(V)}return}
    if(b=e.target.closest('[data-ddk]')){ddAddKind(V,b.dataset.ddk);ch();ddDraw(V);return}
    if(b=e.target.closest('[data-dmx-all]')){const el=b.closest('.dd-it'),x=it(el.dataset.it),ra=ddC(t,x.ax),s=V.mx[x.id]||(V.mx[x.id]=new Set());if(s.size)s.clear();else ddRows(V,x).forEach(r=>s.add(ddKey(r,ra,ddIsT(ra)?x.lv||'m':null)));ddPaint(V,x,$('.dd-b',el));return}
    if(b=e.target.closest('[data-dmx]')){e.stopPropagation();const el=b.closest('.dd-it'),x=it(el.dataset.it),s=V.mx[x.id]||(V.mx[x.id]=new Set()),k=b.dataset.dmx;s.has(k)?s.delete(k):s.add(k);ddPaint(V,x,$('.dd-b',el));return}
    if(b=e.target.closest('[data-dts]')){const el=b.closest('.dd-it'),x=it(el.dataset.it),c=b.dataset.dts,so=V.tso[x.id];V.tso[x.id]={c,d:so&&so.c===c?-so.d:c[0]==='v'?-1:1};ddPaint(V,x,$('.dd-b',el));return}
    if(b=e.target.closest('[data-dsv]')){if(b.tagName==='BUTTON'){const v=V.sl[b.dataset.dsl]||(V.sl[b.dataset.dsl]={}),s=new Set(v.in||[]),k=b.dataset.dsv;s.has(k)?s.delete(k):s.add(k);v.in=[...s];saveSl();V.sel=null;ddDraw(V)}return}
    if(b=e.target.closest('[data-ddfa]')){const f=$(`[data-ddff="${b.dataset.ddfa}"]`,root);f.hidden=!f.hidden;if(!f.hidden)ddFltForm(V,f,b.dataset.ddfa);return}
    if(b=e.target.closest('[data-ddfx]')){V.dash.flt=V.dash.flt.filter(f=>f.id!==b.dataset.ddfx);ch();ddDraw(V);return}
    if(b=e.target.closest('[data-ddva-add]')){const x=it(V.cur),m=ddF(t).find(ddIsM);x.v=[...(x.v||[]),m?{f:m.k,a:'sum'}:{f:'',a:'count'}];ch();ddDraw(V);return}
    if(b=e.target.closest('[data-ddvx]')){const x=it(V.cur);x.v.splice(+b.dataset.ddvx,1);ch();ddDraw(V);return}
    if(b=e.target.closest('[data-ddr-add]')){const x=it(V.cur),d=ddF(t).find(c=>!(x.rows||[]).includes(c.k));if(d)x.rows=[...(x.rows||[]),d.k];ch();ddDraw(V);return}
    if(b=e.target.closest('[data-ddrx]')){const x=it(V.cur);x.rows.splice(+b.dataset.ddrx,1);ch();ddDraw(V);return}
    const el=e.target.closest('.dd-it');
    if(V.edit){if(el){if(V.cur!==el.dataset.it){V.cur=el.dataset.it;ddDraw(V)}}else if(e.target.closest('.dd-cv')&&V.cur){V.cur=null;ddDraw(V)}return}
    // Связь элементов: нажатие на часть диаграммы отбирает остальные элементы страницы, повторное — снимает
    const m=e.target.closest('[data-dk]');if(m&&!m.closest('.dd-isl')){const x=it(m.dataset.di),c=ddC(t,x.k==='table'?(x.rows||[])[0]:x.ax);if(!c)return;const lv=ddIsT(c)?x.k==='table'?'d':x.lv||'m':null,k=m.dataset.dk;
      V.sel=V.sel&&V.sel.it===x.id&&V.sel.k===k?null:{it:x.id,f:c.k,lv,k};V.cur=x.id;ddPaintAll(V);$$('.dd-it',root).forEach(q=>q.classList.toggle('cur',q.dataset.it===V.cur));if(V.side)$('.dd-side',root).innerHTML=ddSide(V);return}
    if(el&&el.dataset.it!==V.cur&&!e.target.closest('button,select,input,label')){V.cur=el.dataset.it;$$('.dd-it',root).forEach(q=>q.classList.toggle('cur',q.dataset.it===V.cur));if(V.side){$('.dd-side',root).innerHTML=ddSide(V);ddPaintAll(V)}}
    else if(!el&&V.sel&&e.target.closest('.dd-cv')){V.sel=null;ddPaintAll(V)}};
  // Двойное нажатие — строки шаблона, из которых сложилась цифра
  root.ondblclick=e=>{const m=e.target.closest('[data-dk],[data-drow]');if(!m||V.edit)return;const el=m.closest('.dd-it'),x=it(el.dataset.it);if(!x)return;let rs=ddRows(V,x,true);
    if(x.k==='table'){const ds=(x.rows||[]).map(k=>ddC(t,k)).filter(Boolean),key=m.dataset.drow;rs=rs.filter(r=>ds.map(c=>ddKey(r,c,ddIsT(c)?'d':null)).join('\u0001')===key)}
    else{const c=ddC(t,x.ax);if(c){const k=m.dataset.dk??m.dataset.drow;rs=rs.filter(r=>ddKey(r,c,ddIsT(c)?x.lv||'m':null)===k)}}
    ddRowsDlg(V,x,rs)};
  root.onchange=e=>{const a=e.target;let x;
    if(a.dataset.ddlv){x=it(a.dataset.ddlv);x.lv=a.value;if(V.sel&&V.sel.it===x.id)V.sel=null;ch();ddDraw(V);return}
    if(a.dataset.dsl&&a.dataset.dsv!=null){const v=V.sl[a.dataset.dsl]||(V.sl[a.dataset.dsl]={}),s=new Set(v.in||[]);a.checked?s.add(a.dataset.dsv):s.delete(a.dataset.dsv);v.in=[...s];saveSl();V.sel=null;ddDraw(V);return}
    if(a.dataset.dsl&&a.dataset.dsk){const v=V.sl[a.dataset.dsl]||(V.sl[a.dataset.dsl]={});if(a.dataset.dsk==='one')v.in=a.value?[a.value]:[];else v[a.dataset.dsk]=a.value;saveSl();V.sel=null;ddDraw(V);return}
    if(!V.edit)return;x=it(V.cur);if(!x)return;
    if(a.dataset.ddt!=null){x.ttl=a.value.trim();ch();ddDraw(V);return}
    if(a.dataset.dds){const k=a.dataset.dds;x[k]=a.value===''?null:k==='goal'?+a.value:a.value;if(k==='ax'){const c=ddC(t,x.ax);x.lv=c&&ddIsT(c)?'m':null}if(k==='lg'&&x.lg&&x.v&&x.v.length>1)x.v=x.v.slice(0,1);ch();ddDraw(V);return}
    if(a.dataset.ddvf!=null){const v=x.v[+a.dataset.ddvf];v.f=a.value;if(!v.f)v.a='count';else if(v.a==='count')v.a=ddIsM(ddC(t,v.f))?'sum':'dcount';else if(!ddIsM(ddC(t,v.f))&&['sum','avg','min','max','share'].includes(v.a))v.a='dcount';ch();ddDraw(V);return}
    if(a.dataset.ddva!=null){const v=x.v[+a.dataset.ddva];v.a=a.value;if(!ddIsM(ddC(t,v.f))&&['sum','avg','min','max','share'].includes(v.a)){v.a='dcount';toast('Сумма и среднее считаются только у чисел и денег','alert')}ch();ddDraw(V);return}
    if(a.dataset.ddr!=null){x.rows[+a.dataset.ddr]=a.value;ch();ddDraw(V);return}
    if(a.dataset.ddrule){x.rule=Object.assign({v:0,gt:null},x.rule||{});x.rule[a.dataset.ddrule]=a.value===''?null:a.value;if(x.rule.v==null)x.rule=null;ch();ddDraw(V)}};
  root.oninput=e=>{const a=e.target;if(a.dataset.dsl&&a.dataset.dsk==='q'){clearTimeout(V.qt);V.qt=setTimeout(()=>{(V.sl[a.dataset.dsl]||(V.sl[a.dataset.dsl]={})).q=a.value;saveSl();V.sel=null;const p=a.selectionStart;ddPaintAll(V);const n=$(`[data-dsl="${a.dataset.dsl}"][data-dsk="q"]`,root);if(n&&n!==a){n.focus();n.setSelectionRange(p,p)}},250)}};
  // Перетаскивание поля в «Ось», «Значения», «Легенда» и элемента по сетке холста
  root.ondragstart=e=>{const c=e.target.closest&&e.target.closest('[data-ddfc]');if(c)e.dataTransfer.setData('text/dd-field',c.dataset.ddfc)};
  root.ondragover=e=>{if(e.target.closest('[data-ddw]'))e.preventDefault()};
  root.ondrop=e=>{const w=e.target.closest('[data-ddw]'),f=e.dataTransfer.getData('text/dd-field'),x=it(V.cur);if(!w||!f||!x)return;e.preventDefault();const c=ddC(t,f),k=w.dataset.ddw;
    if(k==='v'){const v={f,a:ddIsM(c)?'sum':'dcount'};x.v=x.lg?[v]:[...(x.v||[]),v]}else if(k==='rows')x.rows=[...(x.rows||[]),f];else{if(ddIsM(c)&&k!=='f')return toast('В «'+(k==='lg'?'Легенда':'Ось')+'» ставятся текст, дата или месяц: числа — в «Значения»','alert');x[k]=f;if(k==='ax')x.lv=ddIsT(c)?'m':null}
    ch();ddDraw(V)};
  if(V.edit)$$('.dd-it',root).forEach(el=>{const x=it(el.dataset.it);const drag=(h,rs)=>{h.onpointerdown=e=>{if(e.button||e.target.closest('button,select,input'))return;e.preventDefault();V.cur=x.id;
    const cv=$('.dd-cv',root),cw=(cv.clientWidth+DD_GAP)/12,chh=DD_ROWH+DD_GAP,x0=e.clientX,y0=e.clientY,s={x:x.x,y:x.y,w:x.w,h:x.h};el.classList.add('cur','drag');h.setPointerCapture(e.pointerId);
    h.onpointermove=m=>{const dx=Math.round((m.clientX-x0)/cw),dy=Math.round((m.clientY-y0)/chh);if(rs){x.w=Math.max(2,Math.min(12-x.x,s.w+dx));x.h=Math.max(2,s.h+dy)}else{x.x=Math.max(0,Math.min(12-x.w,s.x+dx));x.y=Math.max(0,s.y+dy)}
      el.style.setProperty('--x',x.x);el.style.setProperty('--y',x.y);el.style.setProperty('--w',x.w);el.style.setProperty('--h',x.h);cv.style.setProperty('--rows',Math.max(6,...pg.items.map(i=>i.y+i.h)))};
    h.onpointerup=()=>{h.onpointermove=h.onpointerup=null;el.classList.remove('drag');ch();ddDraw(V)}}};
    drag($('.dd-ih',el),false);const r=$('.dd-rs',el);if(r)drag(r,true)})}
function ddAddKind(V,k){const pg=ddPg(V),cur=pg.items.find(x=>x.id===V.cur);
  if(cur){const n=ddNew(V.t,k,cur.y);['id','x','y','w','h','ttl'].forEach(p=>n[p]=cur[p]);if(cur.ax&&!ddIsM(ddC(V.t,cur.ax))&&k!=='sl'&&k!=='table')n.ax=cur.ax;if(cur.v&&cur.v.length&&n.v&&k!=='sl')n.v=cur.v.slice(0,k==='card'?1:k==='scatter'||k==='kpi'||k==='combo'?2:6);
    if(['card','multi','kpi','sl'].includes(k)&&!['card','multi','kpi','sl'].includes(cur.k)){n.w=Math.min(n.w,4);n.h=k==='sl'?3:Math.min(cur.h,4)}if(['card','multi','kpi','sl'].includes(cur.k)&&!['card','multi','kpi','sl'].includes(k)){n.w=Math.max(cur.w,6);n.h=Math.max(cur.h,7)}
    pg.items[pg.items.indexOf(cur)]=n;return}
  const y=Math.max(0,...pg.items.map(i=>i.y+i.h)),n=ddNew(V.t,k,y);pg.items.push(n);V.cur=n.id}
function ddNew(t,k,y){const F=ddF(t),ds=F.filter(c=>!ddIsM(c)),ms=F.filter(ddIsM),tm=ds.find(ddIsT),d0=ds.find(c=>!ddIsT(c))||ds[0],v0=ms[0]?{f:ms[0].k,a:'sum'}:{f:'',a:'count'};
  const it={id:ddId(),k,x:0,y,w:6,h:7,v:[v0]};
  switch(k){case 'card':Object.assign(it,{w:3,h:3});break;case 'multi':Object.assign(it,{w:6,h:3});it.v=ms.slice(0,3).map(c=>({f:c.k,a:'sum'}));if(!it.v.length)it.v=[v0];break;
    case 'kpi':Object.assign(it,{w:4,h:4,goal:null});if(ms[1])it.v=[v0,{f:ms[1].k,a:'sum'}];break;
    case 'line':case 'area':case 'combo':it.ax=(tm||d0||{}).k||null;if(k==='combo')it.v=[v0,ms[1]?{f:ms[1].k,a:'sum'}:{f:'',a:'count'}];break;
    case 'scatter':it.ax=(d0||{}).k||null;it.v=[v0,ms[1]?{f:ms[1].k,a:'sum'}:{f:'',a:'count'}];break;
    case 'table':Object.assign(it,{w:12,h:8});it.rows=ds.slice(0,2).map(c=>c.k);it.v=ms.slice(0,3).map(c=>({f:c.k,a:'sum'}));break;
    case 'matrix':Object.assign(it,{w:12,h:8});it.ax=(d0||{}).k||null;it.lg=(ds.find(c=>c!==d0)||{}).k||null;break;
    case 'sl':Object.assign(it,{w:3,h:4,f:(d0||ds[0]||{}).k||null,st:'list'});delete it.v;break;
    default:it.ax=(d0||tm||{}).k||null}
  const c=ddC(t,it.ax);if(c&&ddIsT(c))it.lv='m';return it}
// Форма «Добавить фильтр»: поле → условие → значение
function ddFltForm(V,box,lv){const t=V.t,pg=ddPg(V),F=ddF(t);
  const draw=f=>{const c=ddC(t,f),ops=lv==='i'?['top']:[];if(c)ops.unshift(...(ddIsM(c)?['gt','lt']:ddIsT(c)?['ge','le']:['in']));
    const op=ops[0],vals=c&&!ddIsM(c)&&!ddIsT(c)?[...new Set(V.rows.map(r=>ddKey(r,c)))].sort((a,b)=>a.localeCompare(b,'ru')):[];
    box.innerHTML=`<select class="inp" data-fff>${F.map(x=>`<option value="${x.k}" ${x.k===f?'selected':''}>${esc(x.label)}</option>`).join('')}</select><select class="inp" data-ffo>${ops.map(o=>`<option value="${o}">${DD_OP[o]}</option>`).join('')}</select>
      <span data-ffv>${op==='in'?`<select class="inp">${vals.map(v=>`<option value="${esc(v)}">${esc(ddLbl(v,c))}</option>`).join('')}</select>`:`<input class="inp" type="${ddIsT(c)&&op!=='top'?'date':'number'}" ${op==='top'?'value="10" min="1"':''}>`}</span><button type="button" class="btn sm cta" data-ffok>Применить</button>`;
    $('[data-fff]',box).onchange=e=>draw(e.target.value);
    $('[data-ffo]',box).onchange=e=>{const o=e.target.value;$('[data-ffv]',box).innerHTML=o==='top'?'<input class="inp" type="number" value="10" min="1">':o==='in'?`<select class="inp">${vals.map(v=>`<option value="${esc(v)}">${esc(ddLbl(v,c))}</option>`).join('')}</select>`:`<input class="inp" type="${ddIsT(c)?'date':'number'}">`};
    $('[data-ffok]',box).onclick=()=>{const o=$('[data-ffo]',box).value,v=$('[data-ffv] .inp',box).value;if(v===''||v==null)return toast('Укажите значение','alert');
      const L=V.dash.flt,same=L.find(x=>x.lv===lv&&x.op===o&&x.f===f&&(lv!=='p'||x.pg===pg.id)&&(lv!=='i'||x.it===V.cur));
      if(o==='in'){if(same)same.v=[...new Set([...same.v,v])];else L.push({id:ddId(),lv,pg:lv==='p'?pg.id:undefined,it:lv==='i'?V.cur:undefined,f,op:o,v:[v]})}
      else if(same)same.v=v;else L.push({id:ddId(),lv,pg:lv==='p'?pg.id:undefined,it:lv==='i'?V.cur:undefined,f:o==='top'?null:f,op:o,v});
      V.sel=null;if(V.o.onChange&&V.mode!=='link'&&V.mode!=='cp')V.o.onChange(V.dash);ddDraw(V)}};
  draw((F.find(c=>!ddIsM(c)&&!ddIsT(c))||F[0]||{}).k)}
// Меню «⋯» элемента: на весь экран, как таблицу, в Excel (с правом), сортировка
function ddItemMenu(V,it,b){if(!it)return;const xl=V.mode!=='link'&&V.mode!=='cp'&&(isAdmin()||can('export')),srt=!['card','multi','kpi','table','matrix'].includes(it.k),so=V.srt[it.id]||it.sort||'';
  const S=s=>()=>{V.srt[it.id]=s;const el=$(`.dd-it[data-it="${it.id}"] .dd-b`,V.host);if(el)ddPaint(V,it,el)};
  menu(b,[{label:'На весь экран',icon:'maximize',run:()=>ddFull(V,it)},{label:'Показать как таблицу',icon:'table',run:()=>ddAsTable(V,it)},
    xl?{label:'В Excel',icon:'download',run:()=>ddXls(V,it)}:V.mode==='link'||V.mode==='cp'?null:{label:'В Excel',icon:'download',disabled:true,reason:'Нужно право «Выгружать в Excel»'},
    srt&&{sep:true},srt&&{label:'По значению, по убыванию',icon:'dn',on:so==='vd'||so==='',run:S('vd')},srt&&{label:'По значению, по возрастанию',icon:'up',on:so==='va',run:S('va')},srt&&{label:'По названию',icon:'list',on:so==='n',run:S('n')}])}
function ddFull(V,it){openModal({size:'wide',noMax:true,render:()=>({title:esc(ddTitle(V,it)),sub:esc(V.t.name),body:`<div class="dd-root dd-fsb-r" data-dd="${V.uid}"><div class="dd-fsb"></div></div>`,foot:'<button class="btn ghost" data-close>Закрыть</button>',
  mount(el){el.classList.add('dd-fsm');const h=$('.dd-fsb',el);requestAnimationFrame(()=>ddPaint(V,it,h))}})})}
// Данные элемента таблицей: категории × ряды (у таблицы и матрицы — их строки)
function ddData(V,it){const t=V.t,rs=ddRows(V,it);if(it.k==='sl')return null;
  if(it.k==='table'||it.k==='matrix'){const cs=ddF(t);return {head:cs.map(c=>c.label),rows:rs.map(r=>cs.map(c=>r[c.k])),ty:cs.map(c=>c.type==='money'?'money':c.type==='num'?'n':'t'),cs}}
  const g=ddGroup(V,['card','multi','kpi'].includes(it.k)?Object.assign({},it,{ax:null}):it,rs);
  return {head:[g.ca?g.ca.label:'',...g.ser.map(s=>s.n)],rows:g.ks.map((k,i)=>[g.full[i]||'Итого',...g.ser.map(s=>s.vals[i])]),ty:['t',...g.ser.map(s=>s.ty)]}}
function ddAsTable(V,it){const d=ddData(V,it);if(!d)return;const xl=V.mode!=='link'&&V.mode!=='cp'&&(isAdmin()||can('export'));
  const cell=(v,ty,c)=>ty==='t'?esc(c&&c.type==='date'&&v?fmtD(v):c&&c.type==='month'&&v?ymLabel(v):v==null?'':String(v)):ddFmt(v,ty);
  openModal({size:'wide',render:()=>({title:esc(ddTitle(V,it)),sub:`Строк: ${d.rows.length}${d.rows.length>500?' · показаны первые 500':''}`,body:`<div class="tbl-wrap"><table class="mini dd-tbl"><thead><tr>${d.head.map((h,i)=>`<th class="${d.ty[i]==='t'?'':'num'}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${d.rows.slice(0,500).map(r=>`<tr>${r.map((v,i)=>`<td class="${d.ty[i]==='t'?'':'num'}">${cell(v,d.ty[i],d.cs&&d.cs[i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`,
    foot:`<button class="btn ghost" data-close>Закрыть</button>${xl?`<button class="btn" id="dd-tx">${ic('download','sm')}В Excel</button>`:''}`,mount(el){const b=$('#dd-tx',el);if(b)b.onclick=()=>ddXls(V,it)}})})}
function ddXls(V,it){if(!(isAdmin()||can('export')))return toast('Нужно право «Выгружать в Excel»','alert');const d=ddData(V,it);if(!d)return;
  const sheet=[d.head.map(h=>({v:h,s:XL_ST.head})),...d.rows.map(r=>r.map((v,i)=>d.ty[i]==='t'?(v==null?'':String(v)):v==null||isNaN(v)?'':+(Math.round(v*100)/100)))];
  xlSave(xlWrite([{name:'Данные',rows:sheet,freeze:{y:1},widths:d.head.map((h,i)=>i===0?32:16)}]),`${ddTitle(V,it).replace(/[\\/:*?"<>|]+/g,' ').slice(0,80)} ${fmtD(TODAY)}.xlsx`);ckHit('xls');toast('Файл Excel сохранён','download')}
function ddRowsDlg(V,it,rs){const cs=ddF(V.t);openModal({size:'wide',render:()=>({title:'Из чего сложилась цифра',sub:`${esc(ddTitle(V,it))} · строк: ${rs.length}`,
  body:`<div class="tbl-wrap"><table class="mini dd-tbl"><thead><tr>${cs.map(c=>`<th class="${ddIsM(c)?'num':''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${rs.slice(0,500).map(r=>`<tr>${cs.map(c=>{const v=r[c.k];return `<td class="${ddIsM(c)?'num':''}">${v==null?'':ddIsM(c)?ddFmt(v,c.type==='money'?'money':'n'):c.type==='date'?fmtD(v):c.type==='month'?ymLabel(v):esc(String(v))}</td>`}).join('')}</tr>`).join('')}</tbody></table></div>`,foot:'<button class="btn ghost" data-close>Закрыть</button>'})})}
// Печать / PDF: печать браузера, лист A4 альбомом, только дашборд
function ddPrint(V){const r=$('.dd-root',V.host);if(!r)return;r.classList.add('dd-printing');document.body.classList.add('dd-print');const off=()=>{r.classList.remove('dd-printing');document.body.classList.remove('dd-print');removeEventListener('afterprint',off)};addEventListener('afterprint',off);setTimeout(()=>{window.print();setTimeout(off,500)},50)}

/* Подсказка при наведении: значение, доля; на телефоне — по нажатию */
(function(){let tip=null;const show=(a,x,y)=>{if(!tip){tip=document.createElement('div');tip.className='dd-tip';tip.setAttribute('role','tooltip');document.body.append(tip)}tip.textContent=a.dataset.tip;tip.hidden=false;
  const w=tip.offsetWidth,h=tip.offsetHeight;tip.style.left=Math.max(4,Math.min(innerWidth-w-4,x+14))+'px';tip.style.top=Math.max(4,y-h-12<0?y+16:y-h-12)+'px'};
  document.addEventListener('mousemove',e=>{const a=e.target.closest&&e.target.closest('.dd-root [data-tip]');if(a)show(a,e.clientX,e.clientY);else if(tip)tip.hidden=true});
  document.addEventListener('scroll',()=>{if(tip)tip.hidden=true},true)})();
addEventListener('resize',()=>{clearTimeout(DD_LIVE.t);DD_LIVE.t=setTimeout(()=>DD_LIVE.forEach(V=>{if(!V.host.isConnected){DD_LIVE.delete(V);return}ddPaintAll(V)}),150)});
addEventListener('keydown',e=>{if(e.key!=='Escape')return;DD_LIVE.forEach(V=>{if(!V.host.isConnected)return;if(V.fs&&!MODALS.length){V.fs=false;document.body.classList.remove('dd-fs-on');ddDraw(V)}else if(V.edit&&V.cur&&!MODALS.length){V.cur=null;ddDraw(V)}})});

/* «Вывод» → «Дашборд»: своё представление сотрудника на сервере, плашки и «Сбросить» (вопросы 2 и 11) */
const ddView=t=>DM_VIEWS.find(x=>x.org===ORG.id&&x.uid===S.me&&x.tpl===t.code)||null;
function ddSaveView(t,d){let v=ddView(t);if(JSON.stringify(d)===JSON.stringify(t.dash)){if(v)DM_VIEWS.splice(DM_VIEWS.indexOf(v),1);dbSoon();return false}
  if(!v)DM_VIEWS.push(v={id:'dv'+Date.now().toString(36),org:ORG.id,uid:S.me,tpl:t.code});Object.assign(v,{base:t.dashVer||1,dash:structuredClone(d),at:nowStamp()});dbSoon();return true}
function ddOut(host,t,p,orgId){const adm=isAdmin(),vw=adm?null:ddView(t),upd=vw&&vw.base<(t.dashVer||1);
  const plq=vw?`<div class="note dd-plq${upd?' warn':''}">${ic(upd?'alert':'user')}<span>${upd?'Администратор обновил дашборд. Посмотреть новый вид — «Сбросить»: ваше представление заменится видом по умолчанию.':`Ваше представление: изменено ${fmtDT(vw.at)}. Другие сотрудники его не видят.`}</span><button type="button" class="btn sm" id="dd-reset">${ic('refresh','sm')}Сбросить к виду по умолчанию</button></div>`
    :adm&&t.dashDraft?`<div class="note">${ic('info')}<span>У дашборда есть неопубликованный черновик: здесь — опубликованная версия ${t.dashVer||1}.</span></div>`:'';
  host.innerHTML=`${plq}<div class="dd-h"></div>`;
  const V=ddMount($('.dd-h',host),{t,mode:adm?'view':'user',dash:vw?vw.dash:t.dash,p,run:q=>dmRun(t,q,orgId),canEdit:!adm,slKey:adm?null:'dm.ds.'+S.me+'.'+t.code,
    onChange:d=>{if(!V.edit){ddSaveView(t,d);ddOut(host,t,p,orgId)}},onDone:d=>{const ch=ddSaveView(t,d);ddOut(host,t,p,orgId);toast(ch?'Своё представление сохранено: его видите только вы':'Представление совпадает с видом по умолчанию','check')}});
  const r=$('#dd-reset',host);if(r)r.onclick=()=>confirmDlg({title:'Сбросить к виду по умолчанию?',text:'Ваши элементы, поля и фильтры пропадут, вернуть их нельзя. Значения срезов останутся.',ok:'Сбросить',danger:true,run:()=>{const v=ddView(t);if(v)DM_VIEWS.splice(DM_VIEWS.indexOf(v),1);dbSoon();ddOut(host,t,p,orgId);toast('Показан вид по умолчанию','refresh')}})}

/* Админка: окно шаблона → «Дашборд» — конструктор вида по умолчанию; черновик → «Опубликовать» (новая версия в историю шаблона); «Предпросмотр как организация» */
function ddDesign(t){if(isMobile())return toast('Дашборд строится на компьютере: на телефоне его можно только смотреть','alert');
  const st={org:ORG.id};let V=null;const draft=()=>structuredClone(t.dashDraft||t.dash||ddEmpty());
  const ov=document.createElement('div');ov.className='dd-ov';ov.setAttribute('role','dialog');ov.setAttribute('aria-modal','true');ov.setAttribute('aria-label','Дашборд шаблона');document.body.append(ov);document.body.classList.add('dd-ov-on');
  const close=()=>{ov.remove();document.body.classList.remove('dd-ov-on');DD_LIVE.delete(V);renderPage()};
  const head=()=>{const ver=t.dashVer||0,dr=!!t.dashDraft;return `<div class="dd-ovh"><div class="grow"><h2>Дашборд: ${esc(t.name)}</h2><span class="hint">${ver?`Опубликована версия ${ver}${t.dashAt?` · ${fmtDT(t.dashAt)}`:''}`:'Ещё не опубликован'}${dr?' · <span class="tag">есть черновик</span>':''} · организации видят только опубликованный</span></div>
    ${t.kind==='org'?fld('Предпросмотр как организация',sel('dd-org',ORGS.slice().sort((a,b)=>(b.id===ORG.id)-(a.id===ORG.id)).map(o=>[o.id,o.name+(o.id===ORG.id?' (демо)':'')]),st.org),{id:'dd-org'}):''}
    ${t.dashDraft&&t.dash?`<button type="button" class="btn" id="dd-undo">Отменить черновик</button>`:''}<button type="button" class="btn" id="dd-save">Сохранить черновик</button><button type="button" class="btn cta" id="dd-pub">${ic('check','sm')}Опубликовать</button><button type="button" class="icon-btn" id="dd-cl" aria-label="Закрыть" title="Закрыть">${ic('x')}</button></div>`};
  const p={};t.params.forEach(x=>{p[x.k]=dmDef(x.def)});
  const draw=keep=>{const d=keep&&V?V.dash:draft();ov.innerHTML=`${head()}<div class="dd-ovb">${t.params.length?`<div class="box dm-q"><div class="dm-pars">${dmParHtml(t,p)}<button class="btn" id="dd-go">${ic('play','sm')}Показать</button></div></div>`:''}<div class="dd-h"></div></div>`;
    if(V)DD_LIVE.delete(V);V=ddMount($('.dd-h',ov),{t,mode:'adm',edit:true,canEdit:true,dash:d,p,run:q=>dmRun(t,q,t.kind==='adm'?null:st.org)});
    const q=s=>$(s,ov);q('#dd-cl').onclick=()=>{if(JSON.stringify(V.dash)!==JSON.stringify(draft()))confirmDlg({title:'Закрыть без сохранения?',text:'Изменения дашборда пропадут.',ok:'Закрыть',cancel:'Остаться',danger:true,run:close});else close()};
    if(q('#dd-org'))q('#dd-org').onchange=e=>{st.org=e.target.value;if(st.org!==ORG.id)log('porg',st.org,`Предпросмотр дашборда шаблона витрины данных «${t.name}» глазами организации`);draw(true)};
    if(q('#dd-go'))q('#dd-go').onclick=()=>{const v=dmParRead(ov,t);if(!v)return;Object.assign(p,v);draw(true)};
    if(q('#dd-undo'))q('#dd-undo').onclick=()=>confirmDlg({title:'Отменить черновик?',text:'Вернётся опубликованная версия, правки черновика пропадут.',ok:'Отменить черновик',danger:true,run:()=>{delete t.dashDraft;dmHist(t,'Дашборд: черновик отменён');dbSoon();draw()}});
    q('#dd-save').onclick=()=>{t.dashDraft=structuredClone(V.dash);dmHist(t,'Дашборд: черновик сохранён');dbSoon();draw(true);toast('Черновик дашборда сохранён: организации его не видят','edit')};
    q('#dd-pub').onclick=()=>{const n=V.dash.pages.reduce((a,x)=>a+x.items.length,0);if(!n)return toast('Добавьте хотя бы один элемент','alert');
      const nv=V.mode&&DM_VIEWS.filter(x=>x.tpl===t.code).length;
      confirmDlg({title:`Опубликовать версию ${(t.dashVer||0)+1}?`,text:`Организации из доступа шаблона сразу увидят новый вид. ${nv?`Сотрудники со своим представлением (${nv}) увидят плашку «Администратор обновил дашборд» — их вид сам не сбрасывается.`:''}`,ok:'Опубликовать',
        run:()=>{t.dash=structuredClone(V.dash);t.dashVer=(t.dashVer||0)+1;t.dashAt=nowStamp();t.dashBy=S.me;delete t.dashDraft;dmHist(t,`Дашборд опубликован: версия ${t.dashVer}`);dbSoon();draw();toast(`Дашборд опубликован: версия ${t.dashVer}`,'check')}})}};
  draw()}

/* Каталог и «Вывод»: переключатель «Таблица / Дашборд» (идея 1) */
const DDV=store.get('dm.vw',{})||{};
const ddMode=t=>ddHas(t)&&(DDV[t.code]||'dash')==='dash';
function ddSwitch(t){return ddHas(t)?`<div class="seg dd-sw" role="tablist" aria-label="Как показать"><button type="button" role="tab" data-ddsw="table" aria-selected="${!ddMode(t)}" class="${ddMode(t)?'':'on'}">${ic('table','sm')}Таблица</button><button type="button" role="tab" data-ddsw="dash" aria-selected="${ddMode(t)}" class="${ddMode(t)?'on':''}">${ic('chart','sm')}Дашборд</button></div>`:''}
function ddSwitchBind(body,t){$$('[data-ddsw]',body).forEach(b=>b.onclick=()=>{DDV[t.code]=b.dataset.ddsw;store.set('dm.vw',DDV);renderPage()})}
