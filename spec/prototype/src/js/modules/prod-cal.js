'use strict';
// Модуль «Производственный календарь» (v215): год по дням, сведения о дне, статистика, рабочие дни между датами, заявка о неточности.
// Одно и то же окно у организации (Справочники → «Производственный календарь», только просмотр) и у администратора платформы
// (Справочники платформы → «Производственный календарь», правка и загрузка файла года — src/js/admin/prod-cal-admin.js).
// Нерабочие дни и рабочие субботы — прежние HOLIDAYS и WORK_SAT (по ним переносятся сроки, reference.js); CAL_YEARS — сведения о годе:
// приказ, сокращённые дни, государственные праздники в рабочий день и норма рабочего времени из приказа
/* ═════════════ Производственный календарь ═════════════ */
const CAL_YEARS=DB.ref.calYears;
const PCAL={y:null,d:null,view:'year',src:'order',hl:'',from:'',to:''};
const calYear=y=>CAL_YEARS.find(x=>x.y===+y)||null;
const calMark=d=>{const c=calYear(d.slice(0,4));return c&&c.marks&&c.marks[d]||null};
const pcalLunar=n=>/айт/i.test(n||'');
// Вид дня: [название, цвет метки, значок]
const PCAL_K={std:['Рабочий день','green','check'],short:['Сокращённый день','yellow','clock'],sth:['Праздник, рабочий день','purple','star'],wk:['Выходной','faint','home'],hol:['Нерабочий праздничный день','red','star'],mov:['Перенесённый выходной','orange','refresh'],off:['Выходной по решению','orange','home'],work:['Рабочая суббота','blue','briefcase']};
const pcalPill=k=>{const [t,c,i]=PCAL_K[k];return pill(t,{[t]:[c,i]})};
function pcalKind(d){if(WORK_SAT.has(d))return 'work';const h=holidayName(d),m=calMark(d);if(h)return m&&m.o?'off':/^Перенос/.test(h)?'mov':'hol';const w=D(d).getUTCDay();if(w===0||w===6)return 'wk';return m&&m.s?'short':m&&m.h?'sth':'std'}
const pcalName=d=>holidayName(d)||(calMark(d)||{}).n||(WORK_SAT.has(d)?'Рабочая суббота':'');
const pcalOff=k=>['wk','hol','mov','off'].includes(k);
const pcalDays=(y,m)=>{const n=new Date(Date.UTC(y,m,0)).getUTCDate();return Array.from({length:n},(_,i)=>mkDate(y,m,i+1))};
// Годы для просмотра: загруженные, текущий и следующий
const pcalYears=()=>[...new Set([...CAL_YEARS.map(x=>x.y),+TODAY.slice(0,4),+TODAY.slice(0,4)+1])].sort((a,b)=>a-b);
/* Подсчёт дней и часов по календарю. src — как смотреть на день: h — нерабочий праздник, o — выходной по решению, w — рабочая суббота, s — сокращённый.
   Правила — как в приказах Министерства труда: праздник считается праздником и в субботу, и в воскресенье; часы 40-часовой недели уменьшаются
   на час за сокращённый день, 36- и 24-часовой — нет */
const pcalLive=noLunar=>({h:d=>{const n=holidayName(d),m=calMark(d);return !!n&&!(m&&m.o)&&!(noLunar&&pcalLunar(n))},o:d=>!!(calMark(d)||{}).o&&!!holidayName(d),w:d=>WORK_SAT.has(d),s:d=>!!(calMark(d)||{}).s});
const PCAL_R=['cal','d5','w5','h','d6','w6','h40','h36','h24','sh'];
function pcalCount(ds,src){const r={cal:ds.length,d5:0,w5:0,h:0,d6:0,w6:0,h40:0,h36:0,h24:0,sh:0};
  ds.forEach(d=>{const w=D(d).getUTCDay();if(src.w(d)){r.d5++;r.d6++;r.h40+=8;r.h36+=7.2;r.h24+=4.8;return}if(src.h(d)){r.h++;return}if(src.o(d)){r.w5++;r.w6++;return}
    if(w===0)r.w6++;else r.d6++;if(w===0||w===6){r.w5++;return}r.d5++;const s=src.s(d);if(s)r.sh++;r.h40+=s?7:8;r.h36+=7.2;r.h24+=4.8});
  ['h36','h24'].forEach(k=>r[k]=Math.round(r[k]*10)/10);return r}
// Строки статистики: 12 месяцев; quarter и year складываются. fromOrder — числа из приказа, если они есть
function pcalMonths(y,fromOrder){const c=calYear(y),N=fromOrder&&c&&c.norm;return Array.from({length:12},(_,i)=>{const r=pcalCount(pcalDays(y,i+1),pcalLive(fromOrder));if(N)['d5','w5','d6','w6','h40','h36','h24'].forEach(k=>{if(N[k])r[k]=N[k][i]});return r})}
const pcalSum=a=>{const r={};PCAL_R.forEach(k=>r[k]=Math.round(a.reduce((s,x)=>s+x[k],0)*10)/10);return r};
const pcalUp=s=>s.charAt(0).toUpperCase()+s.slice(1);
const pcalN=v=>String(v).replace('.',',').replace(/^(\d+)(\d{3})(?=,|$)/,'$1 $2');
const pcalLong=d=>`${+d.slice(8)} ${MONTHS_G[+d.slice(5,7)-1]} ${d.slice(0,4)}`;
const pcalSrcTxt=c=>!c?'':c.no?`Приказ Министерства труда, социального обеспечения и миграции № ${c.no}${c.date?` от ${fmtD(c.date)}`:''}`:'Приказ Министерства труда, социального обеспечения и миграции';

/* ── Сведения о дне ── */
function pcalDayHtml(d){const k=pcalKind(d),nm=pcalName(d),y=+d.slice(0,4),c=calYear(y),L=pcalLive(false),w=D(d).getUTCDay(),mark=calMark(d)||{};
  const ms=pcalDays(y,+d.slice(5,7)),wd=ms.filter(isWorking),pos=wd.indexOf(d)+1,doy=diffDays(d,y+'-01-01')+1,last=y+'-12-31';
  const left=pcalCount(Array.from({length:diffDays(last,d)},(_,i)=>addDays(d,i+1)),L).d5,off=pcalOff(k),to=off?shiftWork(d):'';
  const hrs=off?'—':k==='short'?'7 часов вместо 8':'8 часов';
  const kv=(a,b)=>`<div><span class="k">${a}</span><span class="v">${b}</span></div>`;
  const nx=(()=>{let x=d;for(let i=0;i<200;i++){x=addDays(x,1);if(holidayName(x)&&holidayName(x)!==nm)return x}return ''})();
  let rep='';if(!isAdmin()&&can('repView')){const R=visReports(),due=R.filter(r=>OPEN.has(r.status)&&!tR(r).payOnly&&r.due===d),pay=feat('taxpay')?R.filter(r=>['Не оплачено','Оплачено частично'].includes(r.payStatus)&&r.sum>0&&r.payDue===d&&!due.includes(r)):[],mv=due.filter(r=>r.dueBase&&r.dueBase!==d&&!r.dueManual).length,all=[...due,...pay];
    rep=`<div class="pcal-sec"><h4>Ваши сроки в этот день</h4>${all.length?`<div class="pcal-reps">${all.slice(0,5).map(r=>`<button type="button" class="pcal-rep" data-pcr="${r.id}"><b>${esc(T[r.t].short)}</b><span>${esc((CPM[r.cp]||{}).name||'')}</span><small>${due.includes(r)?'сдать':'оплатить'}</small></button>`).join('')}</div>
      <div class="hint">Сдать: ${due.length}, оплатить: ${pay.length}${mv?`. Перенесено сюда с нерабочих дней: ${mv}`:''}</div>${feat('calendar')!==false?`<button type="button" class="linkbtn" data-pcgo>Открыть этот день в календаре отчётов</button>`:''}`:'<span class="faint">Несданных отчётов и неоплаченных налогов на этот день нет.</span>'}</div>`}
  const aud=HOL_AUD[d];
  return `<div class="pcal-day" data-pcday="${d}"><div class="pcal-dh"><div class="pcal-dn ${k}">${+d.slice(8)}</div><div><b>${esc(pcalUp(DOW[w]))}</b><span class="muted">${esc(pcalLong(d))}${d===TODAY?' · сегодня':''}</span></div></div>
    <div class="row" style="gap:6px">${pcalPill(k)}${mark.h&&k==='short'?pill('Государственный праздник',{'Государственный праздник':['purple','star']}):''}${k==='wk'&&mark.h?pill('Государственный праздник',{'Государственный праздник':['purple','star']}):''}${/предварительн/.test(nm)?pill('Дата предварительная',{'Дата предварительная':['yellow','alert']}):''}</div>
    ${nm&&nm!==PCAL_K[k][0]?`<div class="pcal-nm">${esc(nm)}</div>`:''}
    ${k==='wk'&&mark.s?'<div class="hint">При шестидневной неделе это сокращённый рабочий день.</div>':''}
    <div class="pcal-sec kv pcal-kv">${kv('Рабочее время, 40 часов в неделю',hrs)}${kv('Рабочий день месяца',pos?`${pos}-й из ${wd.length}`:'не рабочий')}${kv('День года',`${doy}-й, неделя ${calIsoWeek(d)}, ${Math.ceil(+d.slice(5,7)/3)}-й квартал`)}${kv('Рабочих дней до конца года',left)}${nx?kv('Следующий праздник',`<button type="button" class="linkbtn" data-pcd="${nx}">${fmtD(nx)}</button> ${esc(holidayName(nx).replace(/\s*\(.*$/,''))}, через ${diffDays(nx,d)} дн.`):''}</div>
    <div class="pcal-sec"><h4>Сроки отчётов и налогов</h4><span>${off?`Срок, который попал на этот день, переносится на <button type="button" class="linkbtn" data-pcd="${to}">${pcalLong(to)}</button>.`:'День рабочий: срок, который попал на этот день, не переносится.'}</span></div>
    ${rep}
    <div class="pcal-sec"><span class="hint">Источник: ${c?esc(pcalSrcTxt(c)):'файл на этот год не загружен, день посчитан по ежегодным праздникам'}${aud&&aud._ub&&aud._ub!=='admin'||isAdmin()&&aud&&aud._ua?`. Изменил(а): ${esc(whoName(aud._ub||aud._cb))}, ${fmtD((aud._ua||aud._ca).slice(0,10))}`:''}</span></div>
    <div class="row pcal-act">${isAdmin()?`<button type="button" class="btn cta" data-pced="${d}" ${y<+TODAY.slice(0,4)?'disabled title="Прошлый год не меняется: по нему уже посчитаны сроки"':''}>${ic('edit','sm')}Изменить день</button>`:`<button type="button" class="btn" data-pcrq="${d}">${ic('send','sm')}Сообщить о неточности</button>`}</div></div>`}
function pcalDayBind(el,close){el.onclick=e=>{const t=e.target;let b;
  if(b=t.closest('[data-pcd]')){close();pcalPick(b.dataset.pcd);return}
  if(b=t.closest('[data-pced]')){const d=b.dataset.pced;close();pcalEditDlg(d);return}
  if(b=t.closest('[data-pcrq]')){const d=b.dataset.pcrq;close();pcalReq(d);return}
  if(b=t.closest('[data-pcr]')){const r=REPORTS.find(x=>String(x.id)===b.dataset.pcr);close();if(r)openReport(r);return}
  if(t.closest('[data-pcgo]')){const d=$('[data-pcday]',el).dataset.pcday,st=calState('rep');st.anchor=d;st.sel={from:d,to:d};close();go('reports','calendar')}}}
// Выбор дня: на ПК — панель справа, на телефоне и из вида «Список» — окно
function pcalPick(d){PCAL.d=d;const y=+d.slice(0,4),need=PCAL.y!==y;PCAL.y=y;if(need)renderPage();else pcalPaint();if(isMobile()||PCAL.view==='list')pcalDayDlg(d)}
function pcalDayDlg(d){openModal({size:'mid',render:m=>({title:'День календаря',sub:'Производственный календарь Кыргызской Республики',body:pcalDayHtml(d),foot:'<button class="btn ghost" data-close>Закрыть</button>',mount(el){pcalDayBind($('.mb',el),()=>m.close())}})})}
function pcalPaint(){const b=$('.pcal');if(!b)return;$$('[data-pd]',b).forEach(x=>{const on=x.dataset.pd===PCAL.d;x.classList.toggle('sel',on);x.setAttribute('aria-pressed',String(on))});const s=$('#pcal-side');if(s){s.innerHTML=pcalDayHtml(PCAL.d);s.scrollTop=0}}
// Заявка администратору — обычный запрос в справочник (requests.js) с днём внутри
function pcalReq(d){const nm=pcalName(d);reqForm('dict',{fid:'cal',v:{day:d||TODAY,now:d?PCAL_K[pcalKind(d)][0]+(nm&&nm!==PCAL_K[pcalKind(d)][0]?`: ${nm}`:''):''}})}
// Переход по дате и времени в верхней панели (на телефоне — из меню «≡»): сегодняшний день в календаре
function pcalOpen(){closeSheet();const m=isAdmin()?'pdicts':'dicts';if(!mods().some(x=>x.id===m)){pcalDayDlg(TODAY);return}PCAL.y=+TODAY.slice(0,4);PCAL.d=TODAY;PCAL.view='year';PCAL.jump=true;go(m,isAdmin()?'calendar':'cal')}

/* ── Год ── */
function pcalMonHtml(y,m,row){const ds=pcalDays(y,m),pad=(D(ds[0]).getUTCDay()+6)%7,cur=`${y}-${String(m).padStart(2,'0')}`===ym(TODAY);
  return `<section class="pcal-m ${cur?'cur':''}" data-pm="${m}"><h3>${pcalUp(MONTHS[m-1])}<span title="Рабочих дней и часов при 40-часовой неделе — с учётом Орозо айт, Курман айт и сокращённых дней">${row.d5} дн. · ${pcalN(row.h40)} ч</span></h3><div class="pcal-g">${DOW_S.map((x,i)=>`<span class="pcal-w ${i>4?'we':''}">${x}</span>`).join('')}${'<span></span>'.repeat(pad)}${ds.map(d=>{const k=pcalKind(d),n=pcalName(d),mk=calMark(d)||{};
    return `<button type="button" class="pcal-d ${k} ${mk.h&&k!=='hol'?'gh':''} ${d===TODAY?'today':''} ${PCAL.d===d?'sel':''}" data-pd="${d}" tabindex="${PCAL.d===d?0:-1}" aria-pressed="${PCAL.d===d}" title="${esc((n&&n!==PCAL_K[k][0]?n+' · ':'')+PCAL_K[k][0])}" aria-label="${esc(pcalLong(d)+', '+PCAL_K[k][0]+(n?', '+n:''))}">${+d.slice(8)}</button>`}).join('')}</div></section>`}
function pcalStatHtml(y){const c=calYear(y),hasN=!!(c&&c.norm),ord=PCAL.src==='order',M=pcalMonths(y,ord),Y=pcalSum(M),ln=[...new Set(Array.from({length:12},(_,i)=>pcalDays(y,i+1)).flat().filter(d=>pcalLunar(holidayName(d))))];
  const cols=[['cal','Дней всего'],['d5','Рабочих'],['w5','Выходных'],['h','Праздничных'],['d6','Рабочих, 6 дней'],['w6','Выходных, 6 дней'],['h40','40 часов'],['h36','36 часов'],['h24','24 часа']];
  const tr=(t,r,cl)=>`<tr class="${cl}"><th scope="row">${t}</th>${cols.map(([k])=>`<td class="num">${pcalN(r[k])}</td>`).join('')}</tr>`;let b='';
  M.forEach((r,i)=>{b+=tr(pcalUp(MONTHS[i]),r,'');if(i%3===2)b+=tr(['I','II','III','IV'][(i-2)/3]+' квартал',pcalSum(M.slice(i-2,i+1)),'q')});b+=tr(y+' год',Y,'y');
  const avg=k=>pcalN(c&&c.avg&&ord&&c.avg[k]||Math.round(Y[k]/12*10)/10);
  return `<section class="box pcal-stat"><div class="row"><h3 class="grow">Норма рабочего времени, ${y} год</h3><div class="seg" role="group" aria-label="Как считать"><button type="button" data-pcs="order" class="${ord?'on':''}">${hasN?'По приказу':'Без Орозо и Курман айт'}</button><button type="button" data-pcs="calc" class="${ord?'':'on'}">С Орозо и Курман айт</button></div></div>
    <div class="tbl-wrap"><table class="mini pcal-t"><thead><tr><th rowspan="2">Месяц</th><th rowspan="2" class="num">Дней всего</th><th colspan="3">Пятидневная неделя, дни</th><th colspan="2">Шестидневная неделя</th><th colspan="3">Рабочие часы при неделе</th></tr><tr>${cols.slice(1).map(([k,l])=>`<th class="num">${l.replace(', 6 дней','')}</th>`).join('')}</tr></thead><tbody>${b}</tbody></table></div>
    <div class="row pcal-avg"><span>В среднем за месяц:</span><b>${avg('h40')} ч</b><span class="muted">при 40 часах</span><b>${avg('h36')} ч</b><span class="muted">при 36</span><b>${avg('h24')} ч</b><span class="muted">при 24</span></div>
    <div class="hint">${ord?`${hasN?'Числа из приказа. ':''}В них не учтены Орозо айт и Курман айт: их даты определяются по лунному календарю.`:`Посчитано по календарю вместе с Орозо айт и Курман айт${ln.length?`: ${ln.map(fmtD).join(', ')}`:' (на этот год даты не внесены)'}.`}${c&&c.note?' '+esc(c.note):''}</div></section>`}
function pcalRangeHtml(){const a=PCAL.from,b=PCAL.to;let r='<span class="faint">Укажите обе даты.</span>';if(a&&b){const n=diffDays(b,a)+1;r=n<1?'<span class="red">Вторая дата раньше первой.</span>':n>1500?'<span class="red">Не больше четырёх лет.</span>':(()=>{const x=pcalCount(Array.from({length:n},(_,i)=>addDays(a,i)),pcalLive(false));return `<b>${x.d5} ${plural(x.d5,'рабочий день','рабочих дня','рабочих дней')}</b> и ${pcalN(x.h40)} ч при 40-часовой неделе. Всего дней ${x.cal}, выходных ${x.w5}, праздничных ${x.h}, сокращённых ${x.sh}.`})()}return r}
// Особые дни года: всё, что отличается от обычной недели
function pcalSpecial(y){const o=[];for(let m=1;m<=12;m++)pcalDays(y,m).forEach(d=>{const k=pcalKind(d),mk=calMark(d);if(k==='std'||k==='wk'&&!mk)return;o.push({d,k,name:pcalName(d)||PCAL_K[k][0],aud:HOL_AUD[d]||HOL_AUD[d.slice(5)]||null})});return o}

function renderProdCal(body,fresh){const cy=+TODAY.slice(0,4),adm=isAdmin(),ys=pcalYears();if(!ys.includes(PCAL.y))PCAL.y=cy;const y=PCAL.y;if(!PCAL.d||+PCAL.d.slice(0,4)!==y)PCAL.d=y===cy?TODAY:y+'-01-01';
  if(!PCAL.from){PCAL.from=TODAY;PCAL.to=pcalDays(cy,+TODAY.slice(5,7)).pop()}
  const c=calYear(y),M=pcalMonths(y,false),Y=pcalSum(pcalMonths(y,true)),F=pcalSum(M),i=ys.indexOf(y),left=y===cy?pcalCount(Array.from({length:diffDays(y+'-12-31',TODAY)+1},(_,j)=>addDays(TODAY,j)),pcalLive(false)).d5:null;
  const need=[cy,cy+1].filter(x=>!calYear(x)),pre=pcalSpecial(y).filter(x=>/предварительн/.test(x.name)),hl=PCAL.hl;
  const pl=(id,icon,color,label,value,sub)=>plate({id,icon,color,label,value,sub,on:hl===id});
  body.innerHTML=`<div class="pcal ${hl?'hl-'+hl:''}">
    <div class="row pg-bar pcal-bar"><div class="row pcal-y"><button type="button" class="icon-btn raised" data-pcy="${ys[i-1]||''}" ${i?'':'disabled'} aria-label="Предыдущий год">${ic('left')}</button><h2>${y}</h2><button type="button" class="icon-btn raised" data-pcy="${ys[i+1]||''}" ${i<ys.length-1?'':'disabled'} aria-label="Следующий год">${ic('right')}</button></div>
      <div class="seg" role="group" aria-label="Вид календаря"><button type="button" data-pcv="year" class="${PCAL.view==='year'?'on':''}">${ic('calendar','sm')}Год</button><button type="button" data-pcv="list" class="${PCAL.view==='list'?'on':''}">${ic('list','sm')}Список</button></div>
      <button type="button" class="btn sm" data-pct>Сегодня</button><div class="grow"></div>
      ${adm?`<button type="button" class="btn sm" data-pcload>${ic('upload','sm')}Загрузить файл года</button>`:`<button type="button" class="btn sm" data-pcrq0>${ic('send','sm')}Сообщить о неточности</button>`}</div>
    <div class="pcal-src">${ic('file','sm')}<span>${c?`${esc(pcalSrcTxt(c))}${c.no?'':'. Номер и дата в файле не указаны'}${c.rep?`. Отменяет приказ ${esc(c.rep)}`:''}`:`Файл на ${y} год ещё не загружен: показаны выходные и праздники, которые повторяются каждый год`}</span></div>
    ${adm&&need.length?`<div class="note warn">${ic('alert')}<span class="grow">Не загружен календарь на ${need.join(' и ')} год. Без него не учитываются переносы, сокращённые дни и норма часов.</span></div>`:''}
    ${pre.length?`<div class="note">${ic('info')}<span>${pre.map(x=>`${esc(x.name.replace(/\s*\(.*$/,''))}, ${pcalLong(x.d)}`).join('; ')}: ${pre.length>1?'даты предварительные':'дата предварительная'}, ${adm?'поправьте после официального решения':'администратор поправит после официального решения'}.</span></div>`:''}
    <div class="plates">${pl('work','briefcase','green','Рабочих дней',Y.d5,F.d5!==Y.d5?`С Орозо айт и Курман айт: ${F.d5}`:'Пятидневная неделя')}${pl('off','home','red','Выходных и праздников',Y.w5+Y.h,`Выходных ${Y.w5}, праздничных ${Y.h}`)}${pl('short','clock','yellow','Сокращённых дней',F.sh,'На один час короче при пятидневной неделе')}${pl('hours','gauge','blue','Рабочих часов',pcalN(Y.h40),'При 40-часовой неделе')}${left!=null?pl('left','hourglass','blue','Осталось рабочих дней',left,'До конца года, считая сегодня'):''}</div>
    ${PCAL.view==='year'?`<div class="pcal-body"><div class="pcal-main"><div class="pcal-ms">${M.map((r,j)=>pcalMonHtml(y,j+1,r)).join('')}</div>
      <div class="pcal-leg">${['std','short','sth','wk','hol','off','work'].filter(k=>['std','wk','hol'].includes(k)||pcalSpecial(y).some(x=>x.k===k||k==='sth'&&(calMark(x.d)||{}).h)).map(k=>`<span><i class="pcal-d ${k==='sth'?'std gh':k}">${k==='wk'?'6':'1'}</i>${k==='sth'?'Государственный праздник, день рабочий':k==='hol'?'Нерабочий праздник':PCAL_K[k][0]}</span>`).join('')}</div></div>
      ${isMobile()?'':`<aside class="pcal-side" id="pcal-side" aria-live="polite" aria-label="Сведения о дне">${pcalDayHtml(PCAL.d)}</aside>`}</div>`:'<div id="pg"></div>'}
    ${pcalStatHtml(y)}
    <section class="box pcal-rng"><h3>Рабочие дни между датами</h3><div class="row"><input type="date" class="inp" id="pc-a" value="${PCAL.from}" aria-label="С даты"><span class="muted">по</span><input type="date" class="inp" id="pc-b" value="${PCAL.to}" aria-label="По дату"></div><div id="pc-r" aria-live="polite">${pcalRangeHtml()}</div></section></div>`;
  const root=$('.pcal',body);
  root.onclick=e=>{const t=e.target;let b;if(t.closest('.pcal-side'))return;
    if(b=t.closest('[data-pd]')){pcalPick(b.dataset.pd);return}
    if(b=t.closest('[data-pcy]')){if(b.dataset.pcy){PCAL.y=+b.dataset.pcy;renderPage()}return}
    if(b=t.closest('[data-pcv]')){PCAL.view=b.dataset.pcv;renderPage();return}
    if(b=t.closest('[data-pcs]')){PCAL.src=b.dataset.pcs;const s=$('.pcal-stat',root);s.outerHTML=pcalStatHtml(PCAL.y);return}
    if(t.closest('[data-pct]')){PCAL.view='year';PCAL.y=cy;PCAL.d=TODAY;PCAL.jump=true;renderPage();return}
    if(t.closest('[data-pcrq0]')){pcalReq(PCAL.view==='year'&&!isMobile()?PCAL.d:'');return}
    if(t.closest('[data-pcload]')){pcalFileDlg();return}
    if(b=t.closest('[data-plate]')){const id=b.dataset.plate;if(id==='hours'){$('.pcal-stat',root).scrollIntoView({block:'start',behavior:RMQ()?'auto':'smooth'});return}if(PCAL.view!=='year')return;const k=id==='left'?'work':id;PCAL.hl=PCAL.hl===k?'':k;root.className='pcal '+(PCAL.hl?'hl-'+PCAL.hl:'');$$('[data-plate]',root).forEach(x=>x.classList.toggle('on',x.dataset.plate===PCAL.hl))}};
  // Стрелки ходят по дням, Enter и пробел выбирают
  root.onkeydown=e=>{const b=e.target.closest&&e.target.closest('[data-pd]'),n={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[e.key];if(!b||!n)return;e.preventDefault();const x=$(`[data-pd="${addDays(b.dataset.pd,n)}"]`,root);if(x){x.focus();if(!isMobile()){PCAL.d=x.dataset.pd;pcalPaint();$$('[data-pd]',root).forEach(z=>z.tabIndex=z===x?0:-1)}}};
  const sd=$('#pcal-side',body);if(sd)pcalDayBind(sd,()=>{});
  ['a','b'].forEach(k=>$('#pc-'+k,body).onchange=e=>{PCAL[k==='a'?'from':'to']=e.target.value;$('#pc-r',body).innerHTML=pcalRangeHtml()});
  if(PCAL.view==='list')grid($('#pg',body),{id:'pcal-days',rid:h=>h.d,audit:h=>h.aud,cols:[{key:'d',label:'Дата',type:'date',w:120,val:h=>h.d},{key:'dow',label:'День недели',type:'enum',w:140,val:h=>DOW[D(h.d).getUTCDay()]},{key:'name',label:'Название',type:'text',w:320,val:h=>h.name,html:h=>`<span class="strong">${esc(h.name)}</span>`},{key:'k',label:'Вид дня',type:'enum',w:220,val:h=>PCAL_K[h.k][0],html:h=>pcalPill(h.k)},{key:'mv',label:'Срок переносится на',type:'date',w:170,val:h=>pcalOff(h.k)?shiftWork(h.d):''}],
    rows:()=>pcalSpecial(y),title:'name',noun:['день','дня','дней'],sort:{key:'d',dir:1},simulateLoad:fresh,open:h=>{PCAL.d=h.d;pcalDayDlg(h.d)},
    actions:adm&&y>=cy?h=>[{label:'Изменить',icon:'edit',run:()=>pcalEditDlg(h.d)},{label:'Сделать обычным днём',icon:'refresh',run:()=>pcalEditDlg(h.d,{k:'std'})}]:undefined});
  if(PCAL.jump){PCAL.jump=false;if(isMobile())setTimeout(()=>{const s=$(`[data-pm="${+PCAL.d.slice(5,7)}"]`,body);if(s)s.scrollIntoView({block:'center'})},60)}}
