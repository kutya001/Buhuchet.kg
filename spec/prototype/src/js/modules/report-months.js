'use strict';
// «К сдаче и к оплате по месяцам» (решение заказчика 13.11.2026): одно правило для вкладки «Отчёты к сдаче» карточки контрагента,
// вкладки «По месяцам» модуля «Отчеты для сдачи», страницы контрагента по ссылке и сообщения «К оплате» клиенту в Telegram
/* ═════════════ Отчёты и налоги по месяцам ═════════════ */
// Месяц отчёта — месяц, которым заканчивается его период: НДС за 10.2026 — октябрь, ЕН за III кв. 2026 — сентябрь, годовой отчёт — декабрь.
// Так всё, что собрано «за месяц», сдаётся и оплачивается после его конца, а квартальные и годовые отчёты стоят рядом с последним месяцем своего периода
const RM_ADD={M:0,Q:2,H:5,Y:11};
// Длина периода — по самому периоду отчёта (квартал, полугодие, месяц): у годового вида, который контрагент сдаёт поквартально, срок 15.07 — за июнь, а не за март следующего года (П22 аудита 06.12.2026)
function rmYm(r){const p=r.p||{};if(p.ev&&p.y&&p.m)return `${p.y}-${String(p.m).padStart(2,'0')}`;const per=p.q?'Q':p.h?'H':p.m?'M':T[r.t].per;return addMonths(r.pkey.slice(0,7),RM_ADD[per]||0)}
const rmTitle=m=>`За ${MONTHS[+m.slice(5,7)-1]} ${m.slice(0,4)}`;
// Строка плана: что по отчёту нужно сделать и что уже сделано. «Сдать» — у всех, кроме видов «только уплата»; «уплатить» — у видов с суммой,
// если сумма не нулевая (не указана — тоже «уплатить»: её ещё нужно рассчитать). Без «Учёта оплаты налогов» оплата не отмечается, поэтому месяц закрывает одна сдача
function rmItem(r){const t=tR(r),tp=feat('taxpay'),sub=!t.payOnly,pay=!!t.sum&&r.sum!==0;
  const subDone=!sub||r.status==='Сдан',payDone=!pay||!tp||(r.sum>0&&r.paid>=r.sum);
  const sum=pay&&r.sum>0?r.sum:0,paid=sum?Math.min(r.paid||0,sum):0;
  const open=[sub&&!subDone?r.due:null,pay&&!payDone?r.payDue:null].filter(Boolean).sort();
  return {r,sub,pay,subDone,payDone,noSum:pay&&r.sum==null,sum,paid,left:Math.round((sum-paid)*100)/100,late:!!(r.overdue||r.payOverdue),when:open[0]||r.due}}
// План по месяцам: прежние версии отчётов и «Не требуется» в него не входят. Внутри месяца — от ближайшего срока
function rmPlan(rs){const by={};rs.forEach(r=>{if(r.superseded||r.status==='Не требуется')return;const m=rmYm(r);(by[m]=by[m]||[]).push(rmItem(r))});
  return Object.keys(by).sort().map(m=>rmGroup(m,by[m]))}
function rmGroup(m,items){const it=items.slice().sort((a,b)=>a.when<b.when?-1:a.when>b.when?1:RT.indexOf(T[a.r.t])-RT.indexOf(T[b.r.t])||a.r.id-b.r.id);
  const n=f=>it.filter(f).length,s=k=>Math.round(it.reduce((a,x)=>a+x[k],0)*100)/100;
  const ds=it.flatMap(x=>[x.sub?x.r.due:null,x.pay?x.r.payDue:null]).filter(Boolean).sort();
  return {m,items:it,subN:n(x=>x.sub),subDone:n(x=>x.sub&&x.subDone),payN:n(x=>x.pay),payDone:n(x=>x.pay&&x.payDone),noSum:n(x=>x.noSum),sum:s('sum'),paid:s('paid'),left:s('left'),
    late:n(x=>x.late),done:it.every(x=>x.subDone&&x.payDone),from:ds[0]||'',to:ds[ds.length-1]||''}}
// Итог месяца одной строкой: просрочка, сдача, суммы, сроки
function rmSumHtml(g){const tp=feat('taxpay'),d=x=>fmtD(x).slice(0,5),out=[];
  if(g.late)out.push(`<span class="pill red sm">${ic('alert')}просрочено ${g.late}</span>`);
  if(g.subN)out.push(`<span class="pill sm ${g.subDone===g.subN?'green':'blue'}">${ic(g.subDone===g.subN?'check':'send')}сдано ${g.subDone} из ${g.subN}</span>`);
  if(g.sum>0)out.push(`<span class="pill sm ${tp&&g.left===0?'green':'purple'}">${ic('coins')}к уплате ${fmtM(g.sum)}${tp?g.left>0?` · осталось ${fmtM(g.left)}`:' · оплачено':''}</span>`);
  if(g.noSum)out.push(`<span class="pill yellow sm" title="Сумма к уплате ещё не указана">${ic('alert')}без суммы ${g.noSum}</span>`);
  if(g.from)out.push(`<span class="hint">${g.from===g.to?`срок ${d(g.from)}`:`сроки ${d(g.from)}–${fmtD(g.to)}`}</span>`);
  return out.join('')}
const RM_NO='<span class="faint">—</span>';
function rmRowHtml(x){const r=x.r,t=T[r.t],tp=feat('taxpay'),per=t.per!=='M'||(r.p&&r.p.ev)?` <span class="faint">${esc(r.plabel)}</span>`:'';
  return `<tr class="clk m-has-act${x.late?' rm-late':''}" data-rep="${r.id}"><td><b title="${esc(t.name)}">${esc(t.short)}</b>${per}${r.ver?` <span class="tag blue">уточн. ${r.ver}</span>`:''}</td>
    <td>${actPill(actOf(r),1)}</td><td>${x.sub?dueHtml(r):RM_NO}</td><td>${x.sub?scaleMini0('rep',r.status,r):RM_NO}</td>
    <td class="num">${!tR(r).sum?RM_NO:r.sum==null?'<span class="faint">не указана</span>':fmtM(r.sum)}</td>
    <td>${x.pay?`<span class="${r.payOverdue?'red strong':''}">${fmtD(r.payDue)}</span>`:RM_NO}</td>
    ${tp?`<td>${x.pay&&r.sum>0?`<div class="sum-st"><span class="tnum">${fmtM(r.paid)}</span>${scaleMini0('pay',r.payStatus,r)}</div>`:x.pay?scaleMini0('pay',r.payStatus,r):RM_NO}</td>`:''}
    <td class="m-act rm-act"><button type="button" class="icon-btn sm" data-rm-menu="${r.id}" aria-label="Действия с отчётом" title="Действия">${ic('more')}</button></td></tr>`}
function rmMonthHtml(g,open,c){const tp=feat('taxpay');
  return `<section class="box rm-m${g.late?' late':g.done?' done':''}${open?' open':''}" data-rm="${g.m}"><h3><button type="button" class="rm-tg" data-rm-tg="${g.m}" aria-expanded="${open}">${ic('down','sm')}<span class="rm-t">${rmTitle(g.m)}</span></button><span class="rm-sum">${rmSumHtml(g)}</span></h3>
    ${open?`<div class="tbl-wrap"><table class="mini m-cards rm-tbl"><thead><tr><th>Отчёт</th><th>Что сделать</th><th>Срок сдачи</th><th>Статус сдачи</th><th class="num">К уплате</th><th>Срок оплаты</th>${tp?'<th>Оплачено в бюджет</th>':''}<th></th></tr></thead>
      <tbody>${g.items.map(rmRowHtml).join('')}${g.sum>0&&g.items.length>1?`<tr class="m-total"><td><b>Итого за месяц</b></td><td></td><td></td><td></td><td class="num"><b>${fmtM(g.sum)}</b></td><td></td>${tp?`<td><b>${fmtM(g.paid)}</b>${g.left>0?` <span class="faint">осталось ${fmtM(g.left)}</span>`:''}</td>`:''}<td></td></tr>`:''}</tbody></table></div>${c?rmPayHtml(c,g):''}`:''}</section>`}

/* Вкладка «Отчёты к сдаче» карточки контрагента: «По месяцам» (по умолчанию) или «Списком» — прежний общий список; выбор запоминает браузер */
function rmCardHtml(c,st){const mode=store.get('cp.repmode','months')==='list'?'list':'months';st.rq=st.rq||'all';st.rmTg=st.rmTg||{};
  const sw=`<div class="chipsel" role="group" aria-label="Как показать отчёты">${[['months','По месяцам'],['list','Списком']].map(([k,l])=>`<button type="button" data-rm-mode="${k}" class="${mode===k?'on':''}" aria-pressed="${mode===k}">${l}</button>`).join('')}</div>`;
  if(mode==='list')return `<div class="row rm-bar">${sw}</div><div id="cpr"></div>`;
  const rs=REPORTS.filter(r=>r.cp===c.id&&!r.superseded&&r.status!=='Не требуется'),q=st.rq,n=k=>rs.filter(r=>actQ(r,k)).length;
  const all=rmPlan(rs),closed=all.filter(g=>g.done).length,left=Math.round(all.reduce((a,g)=>a+g.left,0)*100)/100;
  const vis=(q==='all'?all:rmPlan(rs.filter(r=>actQ(r,q)))).filter(g=>q!=='all'||st.rmAll||!g.done);
  const bar=`<div class="row rm-bar">${sw}<div class="chipsel actq" role="group" aria-label="Что нужно сделать">${[['all','Все'],['sub','Сдать'],['pay','Уплатить']].map(([k,l])=>`<button type="button" data-rm-q="${k}" class="${q===k?'on':''}" aria-pressed="${q===k}">${l}<span class="n">${n(k)}</span></button>`).join('')}</div>
    <span class="grow"></span>${feat('taxpay')&&left>0?`<span class="muted rm-left">Осталось оплатить: <b class="tnum">${som(left)}</b></span>`:''}${rmRecvBtn(c,all,'all')}${closed&&q==='all'?`<label class="rm-all"><input type="checkbox" id="rm-all" ${st.rmAll?'checked':''}> Закрытые месяцы · ${closed}</label>`:''}</div>`;
  const body=vis.length?vis.map(g=>rmMonthHtml(g,g.m in st.rmTg?st.rmTg[g.m]:!g.done,c)).join('')
    :`<div class="box rm-empty">${ic('ok')}<span>${!rs.length?'Отчётов у контрагента пока нет: назначьте их на вкладке «Подбор отчётов»':q==='sub'?'Все отчёты сданы':q==='pay'?'Неоплаченных налогов нет':'Всё сдано и оплачено. Прошлые месяцы — по галочке «Закрытые месяцы»'}</span></div>`;
  return `${bar}<div class="rm-list">${body}</div><div class="hint rm-hint">Месяц отчёта — месяц, которым заканчивается его период: квартальные и годовые отчёты стоят в последнем месяце периода. Нажмите на отчёт — откроется его карточка; «⋯», правая кнопка мыши или долгое нажатие на телефоне — действия: статус, сумма, оплата.</div>`}
function rmCardMount(el,c,st,mm){const q=s=>el.querySelector(s);
  $$('[data-rm-mode]',el).forEach(b=>b.onclick=()=>{store.set('cp.repmode',b.dataset.rmMode);mm.draw()});
  if(q('#cpr')){repGrid(q('#cpr'),'cp-rep',()=>REPORTS.filter(r=>r.cp===c.id&&!r.superseded),{compact:true,cfg:{search:false,preset:null,sort:{key:'due',dir:-1},simulateLoad:false}});return}
  $$('[data-rm-q]',el).forEach(b=>b.onclick=()=>{st.rq=b.dataset.rmQ;mm.draw()});
  $$('[data-rm-tg]',el).forEach(b=>b.onclick=()=>{st.rmTg[b.dataset.rmTg]=b.getAttribute('aria-expanded')!=='true';mm.draw()});
  if(q('#rm-all'))q('#rm-all').onchange=e=>{st.rmAll=e.target.checked;mm.draw()};
  // «⋯» — те же действия, что в меню отчёта общего списка; после действия карточка перерисовывается сама (refreshAll)
  $$('[data-rm-menu]',el).forEach(b=>b.onclick=e=>{e.stopPropagation();const r=REPORTS.find(x=>x.id===+b.dataset.rmMenu);if(r)menu(b,reportActions(r))});
  $$('.rm-tbl [data-recv]',el).forEach(b=>b.onclick=e=>e.stopPropagation());
  // Правая кнопка мыши по строке отчёта — то же меню, что «⋯»; на телефоне — долгое нажатие, как в общих списках (доработки 14.11.2026, блок 5)
  const lst=q('.rm-list');if(lst){const rowOf=e=>e.target.closest('a,button,input')?null:e.target.closest('tr[data-rep]'),
    open=(tr,pt)=>{const r=REPORTS.find(x=>x.id===+tr.dataset.rep);if(r)menu(tr,reportActions(r),pt)};
    lst.oncontextmenu=e=>{const tr=rowOf(e);if(!tr)return;e.preventDefault();open(tr,{x:e.clientX,y:e.clientY})};
    let lp=null,lx=0,ly=0;const stop=()=>clearTimeout(lp);
    lst.onpointerdown=e=>{if(e.pointerType!=='touch')return;const tr=rowOf(e);if(!tr)return;lx=e.clientX;ly=e.clientY;
      lp=setTimeout(()=>{tr.dataset.lp='1';open(tr,{x:lx,y:ly});if(navigator.vibrate)try{navigator.vibrate(15)}catch(_){}},550)};
    lst.onpointerup=stop;lst.onpointercancel=stop;lst.onpointermove=e=>{if(e.pointerType==='touch'&&Math.hypot(e.clientX-lx,e.clientY-ly)>8)stop()}}
  // «Принять деньги» за месяц (блок «К оплате клиенту») и «Принять деньги за весь период» (над месяцами)
  $$('[data-rm-recv]',el).forEach(b=>b.onclick=e=>{e.stopPropagation();if(b.dataset.why){toast(b.dataset.why,'lock',true);return}
    const k=b.dataset.rmRecv,gs=rmRecvMonths(c,k),p=rmRecvPlan(gs);if(!p.list.length)return;
    inDlg(c,null,{list:p.list,total:p.total,note:k==='all'?`Деньги за весь период: ${gs.map(g=>rmMonthTxt(g.m)).join(', ')}`:`Деньги за ${rmMonthTxt(k)}`})});
  // Блок «К оплате клиенту» под таблицей месяца: «Скопировать для клиента» и «Отправить в Telegram» (cp-telegram.js)
  rmPayMount(el,c)}

/* «Принять деньги» за месяц и за весь период (доработки 14.11.2026, блок 5): та же форма поступления, что «Принять деньги» у отчёта (inDlg),
   сразу со всеми отчётами месяцев с суммой; деньги распределяются по отчётам от старых месяцев к новым, излишек остаётся авансом — «Поступило и не потрачено».
   Кнопки есть при «Учёте оплаты налогов» и с правом «Принять деньги» (money), у контрагента не в архиве; без права кнопок нет */
const rmRecvOn=c=>feat('taxpay')&&can('money')&&!c.archived;
// Сколько ещё принять по отчёту — как у «Принять деньги» отчёта (recvDlg): к уплате минус уже полученное от контрагента или уже оплаченное
const rmRecvLeft=r=>Math.max(0,Math.round((r.sum-Math.max(r.paid||0,r.recv||0))*100)/100);
// Месяцы, за которые принимают деньги: один месяц или весь период — все месяцы вкладки с неоплаченной суммой («осталось» больше нуля).
// Будущие месяцы, где суммы ещё не рассчитаны и неоплаченного нет, в период не входят и кнопку не запирают
const rmRecvOpen=g=>g.left>0;
// Пока сумма за месяц не введена — принять нельзя (решение заказчика 14.11.2026): кнопку запирает месяц с неоплаченным остатком и отчётом без суммы,
// а «за весь период» — ещё и прошедший месяц (до «Прошлого месяца» включительно), где сумм нет вовсе: неоплаченного у него нет, но пропустить его нельзя
const rmRecvNoSum=(g,k)=>g.noSum>0&&(rmRecvOpen(g)||k==='all'&&g.m<=rmNow());
function rmRecvMonths(c,k){const rs=REPORTS.filter(r=>r.cp===c.id&&!r.superseded&&r.status!=='Не требуется');
  return rmPlan(rs).filter(g=>(k==='all'||g.m===k)&&rmRecvOpen(g))}
// Распределение: месяцы от старых к новым, внутри месяца — по сроку оплаты
const rmRecvByDue=(a,b)=>(a.r.payDue||'')<(b.r.payDue||'')?-1:(a.r.payDue||'')>(b.r.payDue||'')?1:a.r.id-b.r.id;
function rmRecvPlan(gs){const list=[];gs.forEach(g=>g.items.filter(x=>x.pay&&x.sum>0).sort(rmRecvByDue).forEach(x=>{const a=rmRecvLeft(x.r);if(a>0)list.push({r:x.r.id,amt:a})}));
  return {list,total:Math.round(list.reduce((s,x)=>s+x.amt,0)*100)/100}}
// Почему нельзя: у отчёта месяца не указана сумма (за период — перечень таких месяцев) или деньги на налоги уже получены
function rmRecvWhy(gs,k,all){const ns=(all||gs).filter(g=>rmRecvNoSum(g,k));
  if(ns.length)return k==='all'?`Сначала введите сумму за ${ns.map(g=>rmMonthTxt(g.m)).join(', ')}`:`Сначала введите сумму: ${ns[0].items.filter(x=>x.noSum).map(x=>T[x.r.t].short).join(', ')}`;
  return rmRecvPlan(gs).list.length?'':k==='all'?'Деньги на налоги всех месяцев уже получены от контрагента':'Деньги на налоги этого месяца уже получены от контрагента'}
function rmRecvBtn(c,all,k){if(!rmRecvOn(c))return '';const gs=all.filter(g=>(k==='all'||g.m===k)&&rmRecvOpen(g));if(!gs.length)return '';const w=rmRecvWhy(gs,k,k==='all'?all:null);
  return `<button type="button" class="btn sm ${w?'dis':''}" data-rm-recv="${k}" ${w?`aria-disabled="true" data-why="${esc(w)}" title="${esc(w)}"`:''}>${ic('download','sm')}<span class="bl">${k==='all'?'Принять деньги за весь период':'Принять деньги'}</span></button>`}

/* Вкладка «По месяцам» модуля «Отчеты для сдачи»: один месяц по всем контрагентам. С 03.12.2026 список по умолчанию без группировки,
   первым столбцом «Контрагент»; группировку пользователь включает сам (доработки 03.12.2026, блок 2). У каждого видно, что сдать и что оплатить за месяц, суммы и сроки. По умолчанию — прошлый месяц: отчёты за него сдаются сейчас */
const rmNow=()=>addMonths(ym(TODAY),-1);
function rmRender(body,fresh){if(!S.rmM)S.rmM=rmNow();const m=S.rmM,q=S.repAct||'all';
  const base=()=>visReports().filter(r=>!r.superseded&&r.status!=='Не требуется'&&rmYm(r)===m);
  const rs=base(),g=rmGroup(m,rs.map(rmItem)),cps=new Set(rs.map(r=>r.cp)).size;
  body.innerHTML=`${txNote()}<div class="calhead rm-head"><button class="icon-btn raised" data-rmm="-1" aria-label="Предыдущий месяц">${ic('left')}</button><h3>${rmTitle(m)}</h3><button class="icon-btn raised" data-rmm="1" aria-label="Следующий месяц">${ic('right')}</button>${m===rmNow()?'':`<button class="btn sm ghost" data-rmm="0" title="Месяц, отчёты за который сдаются сейчас">${ic('calendar','sm')}Прошлый месяц</button>`}<div class="grow" style="flex:1"></div><span class="hint">Что сдать и оплатить за месяц: по каким контрагентам и к какому сроку</span></div>
    ${rmOvHtml(m,q)}
    ${rs.length?`<div class="rm-total"><span class="muted">${cps} ${plural(cps,'контрагент','контрагента','контрагентов')}</span>${rmSumHtml(g)}</div>`:''}
    <div id="rg"></div>`;
  $('.rm-head',body).onclick=e=>{const b=e.target.closest('[data-rmm]');if(!b)return;const k=+b.dataset.rmm;S.rmM=k?addMonths(m,k):rmNow();renderPage()};
  rmOvBind(body);
  actqBind($('#rg',body));
  repGrid($('#rg',body),'rep-months',()=>base().filter(r=>actQ(r,q)),{load:fresh,emptyTitle:`${rmTitle(m)} отчётов нет`,emptyText:q==='all'?'Выберите другой месяц стрелками.':'По выбранной плашке за этот месяц ничего не осталось.',cfg:{lead:()=>actqHtml(base,q),sort:{key:'due',dir:1},ordered:true,searchText:r=>CPM[r.cp].name+' '+CPM[r.cp].inn}})}
/* Доработки 29.11.2026, п. 3: обзор «Какие отчёты в каком месяце» над списком месяца — строки — виды отчётов, столбцы — 12 месяцев,
   в клетке «сдано и оплачено / всего» с цветом: зелёный — всё закрыто, красный — есть просрочка, синий — в работе. Месяц отчёта — как во вкладке (rmYm).
   Нажатие на месяц — список этого месяца ниже; на клетку — тот же месяц с фильтром по виду отчёта. Учитывает «Все / Сдать / Уплатить» */
function rmOvWin(m){let a=addMonths(rmNow(),-9);if(m<a)a=m;if(m>addMonths(a,11))a=addMonths(m,-11);return Array.from({length:12},(_,i)=>addMonths(a,i))}
function rmOvHtml(m,q){const ms=rmOvWin(m),set=new Set(ms),by={};
  visReports().forEach(r=>{if(r.superseded||r.status==='Не требуется'||!actQ(r,q))return;const k=rmYm(r);if(!set.has(k))return;const x=rmItem(r),t=r.t;
    const c=(by[t]=by[t]||{})[k]=by[t][k]||{n:0,d:0,l:0};c.n++;if(x.subDone&&x.payDone)c.d++;if(x.late)c.l++});
  const types=RT.filter(t=>by[t.id]).map(t=>t.id);if(!types.length)return '';
  const tot=ms.map(k=>types.reduce((a,t)=>{const c=by[t][k];if(c){a.n+=c.n;a.d+=c.d;a.l+=c.l}return a},{n:0,d:0,l:0}));
  const ml=k=>`${MONTHS[+k.slice(5,7)-1].slice(0,3)} ${k.slice(2,4)}`,fv=rmTypeF();
  const cell=(c,k,t)=>{if(!c)return `<td class="rm-oc${k===m?' sel':''}"><span class="faint">·</span></td>`;const cl=c.d===c.n?'ok':c.l?'late':'open';
    const tip=`${t?T[t].short+' · ':''}${rmTitle(k).toLowerCase()}: всего ${c.n}, закрыто ${c.d}${c.l?`, просрочено ${c.l}`:''}`;
    return `<td class="rm-oc${k===m?' sel':''}"><button type="button" class="rm-ob ${cl}" data-rmo="${k}" ${t?`data-rmt="${esc(T[t].short)}"`:''} title="${esc(tip)}">${cl==='ok'?ic('check','sm'):''}${c.d===c.n?c.n:`${c.d}/${c.n}`}</button></td>`};
  return `<details class="box rm-ov" ${store.get('rm.ov',isMobile()?'closed':'open')==='open'?'open':''}><summary><b>Какие отчёты в каком месяце</b><span class="hint">закрыто / всего: <span class="rm-lg ok">${ic('check','sm')}всё сдано и оплачено</span><span class="rm-lg open">в работе</span><span class="rm-lg late">есть просрочка</span></span></summary>
    <div class="tbl-wrap rm-ovw"><table class="mini rm-ovt"><thead><tr><th>Вид отчёта</th>${ms.map(k=>`<th class="${k===m?'sel':''}${k===rmNow()?' now':''}"><button type="button" class="linkbtn" data-rmo="${k}" title="${esc(rmTitle(k))}${k===rmNow()?' — сдаётся сейчас':''}">${ml(k)}</button></th>`).join('')}</tr></thead>
    <tbody>${types.map(t=>{const on=fv===T[t].short;return `<tr class="${on?'on':''}"><th><button type="button" class="rm-on" data-rmf="${esc(T[t].short)}" aria-pressed="${on}" title="${esc(T[t].name)} — ${on?'показать все виды':'показать в списке только этот вид'}">${esc(T[t].short)}</button></th>${ms.map(k=>cell(by[t][k],k,t)).join('')}</tr>`}).join('')}</tbody>
    <tfoot><tr><th>Всего</th>${tot.map((c,i)=>cell(c.n?c:null,ms[i],'')).join('')}</tr></tfoot></table></div></details>`}
// Доработки 03.12.2026 (обзор): вид отчёта, по которому сейчас отобран список месяца, — его строка выделена
function rmTypeF(){const g=GS['rep-months'],f=g&&g.filters&&g.filters.type;return f&&f.vals&&f.vals.length===1?f.vals[0]:''}
function rmOvBind(body){const ov=$('.rm-ov',body);if(!ov)return;
  // выбранный месяц — в поле зрения, если таблица шире экрана (телефон)
  const fit=()=>{const w=$('.rm-ovw',ov),th=$('thead th.sel',ov),f=$('thead th',ov);if(w&&th&&f&&w.scrollWidth>w.clientWidth)w.scrollLeft=Math.max(0,th.offsetLeft-f.offsetWidth-th.offsetWidth*2)};fit();
  ov.ontoggle=()=>{store.set('rm.ov',ov.open?'open':'closed');if(ov.open)fit();gridFill()};
  // Наведение (ПК): строка подсвечивается стилем, столбец месяца под курсором — классом .ch у его клеток
  const tb=$('.rm-ovt',ov);if(tb&&matchMedia('(hover:hover)').matches){let ci=-1;const mark=i=>{if(i===ci)return;tb.querySelectorAll('.ch').forEach(x=>x.classList.toggle('ch',false));ci=i;if(i>0)[...tb.rows].forEach(r=>{const c=r.cells[i];if(c)c.classList.add('ch')})};
    tb.onmouseover=e=>{const c=e.target.closest('td,th');mark(c&&c.cellIndex>0?c.cellIndex:-1)};tb.onmouseleave=()=>mark(-1)}
  ov.onclick=e=>{const f=e.target.closest('[data-rmf]');
    // Название вида: месяц не меняется, список отбирается по виду; повторное нажатие снимает отбор
    if(f){const g=GS['rep-months'];if(g){const v=f.dataset.rmf;g.filters=rmTypeF()===v?{}:{type:{type:'enum',vals:[v]}};g.page=0}renderPage();return}
    const b=e.target.closest('[data-rmo]');if(!b)return;S.rmM=b.dataset.rmo;const g=GS['rep-months'];if(g){g.filters=b.dataset.rmt?{type:{type:'enum',vals:[b.dataset.rmt]}}:{};g.page=0}renderPage()}}
