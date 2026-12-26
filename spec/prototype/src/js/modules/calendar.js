'use strict';
// Общий календарь (доработки 29.11.2026): «Главная», «Отчеты для сдачи» → «Календарь», «Задачи» → «Календарь».
// Один компонент: виды «День / Неделя / Месяц / Список», срез выбранного дня сбоку (на телефоне — снизу), фильтры.
// Своего права нет: события — ровно то, что сотрудник видит в списках (visReports, taskScope, серии своих задач).
/* ═════════════ Календарь ═════════════ */
const CAL_K={
  over:{label:'Просрочено',icon:'alert',color:'red'},
  due:{label:'Отчёты к сдаче',short:'к сдаче',icon:'send',color:'yellow'},
  fc:{label:'Прогноз отчётов',short:'прогноз',icon:'file',color:'faint'},
  pay:{label:'Оплаты налогов',short:['оплата','оплаты','оплат'],icon:'coins',color:'purple'},
  task:{label:'Задачи',short:['задача','задачи','задач'],icon:'task',color:'blue'},
  ser:{label:'Повторы',short:['повтор','повтора','повторов'],icon:'repeat',color:'faint'},
  done:{label:'Сданные отчёты',short:'сдано',icon:'check',color:'green'},
  tdone:{label:'Выполненные задачи',short:'выполнено',icon:'ok',color:'green'}};
// Какие виды событий бывают в каждом месте и какие включены сразу
const CAL_P={
  home:{kinds:['due','fc','pay','task','ser','done','tdone'],on:['due','fc','pay','task','ser']},
  rep:{kinds:['due','fc','pay','done'],on:['due','fc','pay','done']},
  task:{kinds:['task','ser','tdone'],on:['task','ser']}};
const CAL_VIEWS=[['day','День'],['week','Неделя'],['month','Месяц'],['list','Список']];
const CAL_AHEAD=12; // будущие повторы и прогноз отчётов — не дальше 12 месяцев вперёд
if(!S.calv)S.calv={};
function calState(place){
  if(S.calv[place])return S.calv[place];
  const sv=store.get('g5.cal.'+place,null)||{};const P=CAL_P[place];
  const st={view:CAL_VIEWS.some(v=>v[0]===sv.view)?sv.view:'month',anchor:TODAY,sel:null,
    grp:place==='home'&&['task','rep'].includes(sv.grp)?sv.grp:'all',hol:sv.hol!==false,
    f:Object.assign({kinds:P.on.slice(),who:'all',emp:'',cp:'',rt:'',cat:'',over:false},sv.f||{})};
  st.f.kinds=st.f.kinds.filter(k=>P.kinds.includes(k));
  return S.calv[place]=st}
const calSave=(place,st)=>store.set('g5.cal.'+place,{view:st.view,f:st.f,grp:st.grp,hol:st.hol});
// Мини-кнопки «Все / Задачи / Отчёты» на «Главной» (замечания 29.11): сужают показ поверх «Фильтров»
const CAL_G={task:['task','ser','tdone'],rep:['due','fc','pay','done']};
const calGrpOk=(st,k)=>st.grp==='all'||CAL_G[st.grp].includes(k);
const calFReset=place=>({kinds:CAL_P[place].on.slice(),who:'all',emp:'',cp:'',rt:'',cat:'',over:false});
// Первоначальный вид: месяц на текущем месяце, без среза, фильтров и «На весь экран», «Все», праздники видны
const calIsInit=place=>{const st=calState(place);return st.view==='month'&&ym(st.anchor)===ym(TODAY)&&!st.sel&&!st.full&&!st.noDef&&calFDef(place)&&st.grp==='all'&&st.hol};
const calFDef=place=>{const st=calState(place),P=CAL_P[place],f=st.f;return f.who==='all'&&!f.emp&&!f.cp&&!f.rt&&!f.cat&&!f.over&&f.kinds.length===P.on.length&&P.on.every(k=>f.kinds.includes(k))};
// Видит ли сотрудник чужое (тогда есть «Только моё / Вся организация» и «Сотрудник»)
const calSeeOthers=place=>place==='task'?can('tasksAll'):place==='rep'?seeAll('reports'):seeAll('reports')||can('tasksAll');
const calHorizon=()=>lastDay(addMonths(ym(TODAY),CAL_AHEAD));
const calWeekStart=d=>addDays(d,-((D(d).getUTCDay()+6)%7));
// Номер недели по ISO 8601: неделя с четвергом; П22 аудита 06.12.2026 — прежняя формула давала на одну меньше
const calIsoWeek=d=>{const t=D(addDays(d,3-((D(d).getUTCDay()+6)%7)));const y=t.getUTCFullYear();return 1+Math.floor((t-Date.UTC(y,0,1))/864e5/7)};
const calDayTitle=d=>{const x=D(d);return `${DOW[x.getUTCDay()].replace(/^./,c=>c.toUpperCase())}, ${x.getUTCDate()} ${MONTHS_G[x.getUTCMonth()]}`};
function calRangeLabel(a,b){if(a===b)return calDayTitle(a);const A=D(a),B=D(b);
  if(a.slice(0,7)===b.slice(0,7)&&a.slice(8)==='01'&&b===lastDay(a.slice(0,7)))return ymLabel(a.slice(0,7)).replace(/^./,c=>c.toUpperCase());
  return `${A.getUTCDate()} ${MONTHS_G[A.getUTCMonth()]} — ${B.getUTCDate()} ${MONTHS_G[B.getUTCMonth()]}`}

/* ── События за период ── */
// Отчёты: как в списке «Отчеты для сдачи» (visReports), без «Не требуется», прежних версий и приостановленных контрагентов
function calReps(st){const f=st.f;return visReports().filter(r=>r.status!=='Не требуется'&&!r.superseded&&CPM[r.cp]&&!CPM[r.cp].paused&&
  (f.who!=='mine'||isMine(r.resp))&&(!f.emp||r.resp===f.emp)&&(!f.cp||String(r.cp)===f.cp)&&(!f.rt||r.t===f.rt))}
function calTasks(place,st){if(!feat('tasks'))return [];const f=st.f;let l=taskScope();
  if(f.who==='mine')l=l.filter(t=>isMine(t.exec));else if(f.who==='byme')l=l.filter(t=>t.by===S.me);
  return l.filter(t=>t.status!=='Отменена'&&(!f.emp||t.exec===f.emp)&&(!f.cp||(f.cp==='gen'?!t.cp:String(t.cp)===f.cp))&&(!f.cat||t.cat===f.cat))}
// Серии повторов, которые сотрудник видит: свои (исполнитель или постановщик) или все — с правом «Видеть задачи всех»
function calSeries(st){if(!feat('tasks')||typeof TSER==='undefined')return [];const f=st.f;
  return TSER.filter(s=>s.state==='Действует'&&(can('tasksAll')||me().role==='owner'||s.by===S.me||isMine(s.tpl.exec))&&
    (f.who!=='mine'||isMine(s.tpl.exec))&&(f.who!=='byme'||s.by===S.me)&&(!f.emp||s.tpl.exec===f.emp)&&(!f.cp||(f.cp==='gen'?!s.tpl.cp:String(s.tpl.cp)===f.cp))&&(!f.cat||s.tpl.cat===f.cat))}
// Будущие даты серии после уже поставленной задачи: только картинка, задач в базе не прибавляется (одна ближайшая задача на серию — решение 28.11)
function calSerDates(s,from,to){const out=[];const hz=calHorizon();if(to>hz)to=hz;const e=s.rule.end||{};let left=e.k==='count'?e.count-tsTasks(s).length:1e9;
  let d=tsUpcoming(s);let guard=0;while(d&&d<=to&&left>0&&guard++<800){if(d>=from)out.push(d);left--;d=tsNext(s,addDays(d,1))}
  return out}
// Прогноз отчётов по назначениям «Кто что сдаёт» за месяцы, где отчёты ещё не созданы: бледно, «предварительно», без действий
function calForecast(st,from,to){const f=st.f,hz=calHorizon();if(to>hz)to=hz;if(from<=TODAY)from=addDays(TODAY,1);if(from>to)return [];
  const have=new Set(REPORTS.filter(r=>!r.superseded).map(r=>r.cp+'|'+r.t+'|'+r.pkey));const out=[];
  const y0=+from.slice(0,4)-1,y1=+to.slice(0,4)+1;
  visCps(false,'reports').forEach(c=>{if(c.paused||c.archived)return;if(f.who==='mine'&&!isMine(c.resp))return;if(f.emp&&c.resp!==f.emp)return;if(f.cp&&String(c.id)!==f.cp)return;
    (c.assign||[]).forEach(a=>{if(a.to&&a.to<ym(from))return;const T0=T[a.t];if(!T0||T0.oneOff||(f.rt&&a.t!==f.rt))return;const t=tEff(T0,a,c);if(!t||t.oneOff)return;
      const ps=[];for(let y=y0;y<=y1;y++){if(t.per==='M')for(let m=1;m<=12;m++)ps.push({y,m});else if(t.per==='Q')for(let q=1;q<=4;q++){if(!(t.skipQ&&t.skipQ.includes(q)))ps.push({y,q})}else if(t.per==='H')ps.push({y,h:1},{y,h:2});else ps.push({y})}
      ps.forEach(p=>{const due=dueOf(t,p).due;if(due<from||due>to)return;const pk=pstart(t,p);if(have.has(c.id+'|'+a.t+'|'+pk))return;
        if(a.until&&ym(pk)>a.until)return;if(typeof pInService==='function'&&c.kind!=='oneoff'&&!pInService(c,t,p))return;
        out.push({k:'fc',date:due,cp:c.id,t:a.t,resp:c.resp,phuman:phuman(t,p)})})})});
  return out}
// Все события места за период [from, to]; «В течение месяца» — задачи «На месяц» и их повторы, по месяцу
function calEvents(place,from,to){const st=calState(place),f=st.f,P=CAL_P[place],on=k=>P.kinds.includes(k)&&f.kinds.includes(k)&&calGrpOk(st,k);const ev=[];
  if(P.kinds.includes('due')){calReps(st).forEach(r=>{const t=tR(r),open=OPEN.has(r.status);
    if(!t.payOnly&&r.due>=from&&r.due<=to){if(open&&on('due')&&(!f.over||r.overdue))ev.push({k:'due',date:r.due,r,over:r.overdue});if(!open&&on('done')&&!f.over)ev.push({k:'done',date:r.due,r})}
    if(on('pay')&&feat('taxpay')&&t.sum&&r.sum>0&&r.paid<r.sum&&r.payDue>=from&&r.payDue<=to&&(!f.over||r.payOverdue))ev.push({k:'pay',date:r.payDue,r,over:r.payOverdue})});
    if(on('fc')&&!f.over)calForecast(st,from,to).forEach(x=>ev.push(x))}
  if(P.kinds.includes('task')){calTasks(place,st).forEach(t=>{const open=taskOpen(t)||taskPend(t),mk=t.kind==='month';
      const inR=mk?ym(t.date)>=ym(from)&&ym(t.date)<=ym(to):t.date>=from&&t.date<=to;if(!inR)return;
      if(open&&on('task')&&(!f.over||taskOver(t)))ev.push({k:'task',date:t.date,t,month:mk,over:taskOver(t)});
      else if(!open&&on('tdone')&&!f.over)ev.push({k:'tdone',date:t.date,t,month:mk})});
    if(on('ser')&&!f.over)calSeries(st).forEach(s=>{const mk=s.tpl.kind==='month';calSerDates(s,mk?ym(from)+'-01':from,mk?lastDay(ym(to)):to).forEach(d=>ev.push({k:'ser',date:d,s,month:mk}))})}
  return ev}
// Просроченное до начала периода — только у среза, в который входит сегодня
function calOverdue(place,from){const st=calState(place),f=st.f,P=CAL_P[place],ev=[];
  if(P.kinds.includes('due'))calReps(st).forEach(r=>{if(r.overdue&&r.due<from&&f.kinds.includes('due')&&calGrpOk(st,'due'))ev.push({k:'due',date:r.due,r,over:true});if(r.payOverdue&&r.payDue<from&&f.kinds.includes('pay')&&calGrpOk(st,'pay')&&feat('taxpay'))ev.push({k:'pay',date:r.payDue,r,over:true})});
  if(P.kinds.includes('task')&&f.kinds.includes('task')&&calGrpOk(st,'task'))calTasks(place,st).forEach(t=>{if(taskOver(t)&&(t.kind==='month'?lastDay(ym(t.date))<from:t.date<from))ev.push({k:'task',date:t.date,t,over:true})});
  return ev}
const calByDay=ev=>{const m={};ev.forEach(e=>{if(e.month)return;(m[e.date]=m[e.date]||[]).push(e)});return m};
function calCounts(list){const c={};list.forEach(e=>{const k=e.over&&(e.k==='due'||e.k==='pay'||e.k==='task')?e.k+'!':e.k;c[k]=(c[k]||0)+1});return c}
function calPills(list,compact){const c=calCounts(list),ord=['due!','due','pay!','pay','task!','task','ser','fc','done','tdone'];
  if(compact)return `<span class="cal-dots">${ord.filter(k=>c[k]).map(k=>{const K=CAL_K[k.replace('!','')];return `<i class="cdot ${k.endsWith('!')?'red':K.color}" title="${esc(K.label)}: ${c[k]}"></i>`}).join('')}</span>${list.length?`<span class="cal-n">${list.length}</span>`:''}`;
  return ord.filter(k=>c[k]).map(k=>{const K=CAL_K[k.replace('!','')],red=k.endsWith('!');return `<span class="pill sm ${red?'red':K.color} ${k==='fc'||k==='ser'?'cal-fc':''}">${ic(K.icon)}${k==='fc'?'≈ ':''}${c[k]} ${Array.isArray(K.short)?plural(c[k],...K.short):K.short}</span>`}).join('')}

/* ── Отрисовка ── */
function calRender(body,place){const st=calState(place);const mob=isMobile();
  const view=st.view;const a=st.anchor;
  let from,to,title;
  if(view==='month'){const m=ym(a);from=m+'-01';to=lastDay(m);title=ymLabel(m).replace(/^./,c=>c.toUpperCase())}
  else if(view==='week'){from=calWeekStart(a);to=addDays(from,6);title=calRangeLabel(from,to)+' '+to.slice(0,4)}
  else if(view==='day'){from=to=a;title=calDayTitle(a)+' '+a.slice(0,4)}
  else{const m=ym(a);from=m+'-01';to=lastDay(m);title=ymLabel(m).replace(/^./,c=>c.toUpperCase())}
  const split=!!st.sel&&(view==='month'||view==='week');
  if(!split)st.full=false;
  // Без выбранного дня на «Главной» сбоку — «Сегодня и просроченное» (вопрос 2 А); «Весь календарь» его убирает до «Сбросить»
  const homeDef=place==='home'&&!st.sel&&view==='month'&&!mob&&!st.noDef;
  const nf=calFDef(place)?0:1;
  const head=`<div class="calhead cal-tb pg-bar"><button class="icon-btn raised" data-cm="-1" aria-label="Назад">${ic('left')}</button><h3>${esc(title)}</h3><button class="icon-btn raised" data-cm="1" aria-label="Вперёд">${ic('right')}</button><button class="btn sm ghost" data-cm="0">Сегодня</button>${split||homeDef?`<button class="btn sm cal-back" data-cx title="Закрыть срез и показать весь календарь" aria-label="Весь календарь">${ic('calendar','sm')}<span class="cl">Весь календарь</span></button>`:''}${calMiniHtml(place)}
    <div class="grow" style="flex:1"></div><button type="button" class="btn sm cal-vsel" data-cvm aria-haspopup="menu" aria-label="Вид календаря: ${CAL_VIEWS.find(v=>v[0]===view)[1]}" title="Вид календаря">${CAL_VIEWS.find(v=>v[0]===view)[1]}${ic('down','sm')}</button>
    <button class="btn sm ${nf?'':'ghost'} ${nf?'cal-fon':''}" data-cf aria-haspopup="dialog" aria-label="Фильтры${nf?': есть':''}">${ic('filter','sm')}<span class="cl">Фильтры${nf?' · есть':''}</span></button>${calResetHtml(place)}</div>${calChips(place)}`;
  let cal='',side='';
  if(view==='month')cal=calMonthHtml(place,from,to,split,mob);
  else if(view==='week')cal=calWeekHtml(place,from,to,split,mob);
  else if(view==='day')side=calSliceHtml(place,{from:a,to:a},false);
  else cal=calListHtml(place,from,to);
  if(split||homeDef)side=calSliceHtml(place,st.sel||{from:TODAY,to:TODAY,def:true},!homeDef);
  const hint=place==='rep'?`<div class="hint">Сроки уже сдвинуты по производственному календарю КР</div>`:'';
  body.innerHTML=`<div class="calw" data-place="${place}">${head}<div class="cal-body ${split?'split':''} ${split&&st.full&&!mob?'sfull':''} ${homeDef?'home-def':''} v-${view}">${cal?`<div class="cal-main">${cal}</div>`:''}${side?`<div class="cal-side" id="cal-side-${place}">${side}</div>`:''}</div>${hint}</div>`;
  calMount(body,place,{from,to});
}
function calResetHtml(place){const init=calIsInit(place);return `<button type="button" class="btn sm cal-reset" data-creset aria-label="Сбросить" ${init?'disabled title="Уже первоначальный вид"':'title="Вернуть первоначальный вид: месяц, без среза и фильтров"'}>${ic('refresh','sm')}<span class="cl">Сбросить</span></button>`}
function calMiniHtml(place){const st=calState(place);
  const grp=place==='home'?`<div class="seg cal-grp" role="radiogroup" aria-label="Что показывать">${[['all','Все'],feat('tasks')?['task','Задачи']:null,['rep','Отчёты']].filter(Boolean).map(([k,l])=>`<button type="button" role="radio" aria-checked="${st.grp===k}" class="${st.grp===k?'on':''}" data-cg="${k}">${l}</button>`).join('')}</div>`:'';
  return `<div class="cal-mini">${grp}<button type="button" class="btn sm cal-holb" data-chol aria-pressed="${st.hol}" title="${st.hol?'Скрыть':'Показать'} праздники и перенесённые рабочие дни по производственному календарю КР"><i class="cdot ${st.hol?'red':'faint'}"></i>Праздники</button></div>`}
function calChips(place){const st=calState(place),f=st.f,P=CAL_P[place];if(calFDef(place))return '';const ch=[];
  const off=P.on.filter(k=>!f.kinds.includes(k)),add=f.kinds.filter(k=>!P.on.includes(k));
  if(off.length)ch.push('Скрыто: '+off.map(k=>CAL_K[k].label.toLowerCase()).join(', '));if(add.length)ch.push('Показаны: '+add.map(k=>CAL_K[k].label.toLowerCase()).join(', '));
  if(f.who==='mine')ch.push(place==='task'?'Мои':'Только моё');if(f.who==='byme')ch.push('Поставленные мной');if(f.emp)ch.push((place==='task'?'Исполнитель: ':'Сотрудник: ')+empName(f.emp));
  if(f.cp)ch.push('Контрагент: '+(f.cp==='gen'?'Общие задачи':(CPM[f.cp]||{}).name||''));if(f.rt&&T[f.rt])ch.push('Вид отчёта: '+T[f.rt].short);if(f.cat)ch.push('Категория: '+f.cat);if(f.over)ch.push('Только просроченное');
  return `<div class="cal-chips">${ch.map(c=>`<span class="tag">${esc(c)}</span>`).join('')}<button class="linkbtn" data-cfr>Сбросить</button></div>`}
function calMonthHtml(place,from,to,split,mob){const st=calState(place);const m=ym(from);
  const wd=(D(from).getUTCDay()+6)%7;let start=addDays(from,-wd);
  // На телефоне со срезом месяц сворачивается в полосу одной недели — той, где выбранный день
  let weeks=6;if(mob&&st.sel){start=calWeekStart(st.sel.from);weeks=1}
  const end=addDays(start,7*weeks-1);const ev=calEvents(place,start<from?start:from,end>to?end:to);const by=calByDay(ev);
  const mon=ev.filter(e=>e.month&&ym(e.date)===m);
  const compact=split||mob;
  let cells='';for(let w=0;w<weeks;w++){const ws=addDays(start,7*w);
    cells+=`<button class="cweek" data-wk="${ws}" title="Срез за неделю ${calIsoWeek(ws)}" aria-label="Неделя ${calIsoWeek(ws)}">${calIsoWeek(ws)}</button>`;
    for(let i=0;i<7;i++){const d=addDays(ws,i);const inM=d.slice(0,7)===m;const list=by[d]||[];const hol=st.hol&&holidayName(d);const wsat=st.hol&&WORK_SAT.has(d);const sel=st.sel&&d>=st.sel.from&&d<=st.sel.to;
      cells+=`<button class="cday ${isWorking(d)?'':'off'} ${hol?'hol-d':''} ${wsat?'wsat':''} ${inM||weeks===1?'':'other'} ${d===TODAY?'today':''} ${sel?'sel':''}" data-day="${d}" aria-pressed="${!!sel}" ${hol||wsat?`title="${esc(hol||'Перенесённый рабочий день')}"`:''} aria-label="${fmtD(d)}${hol?', '+esc(hol):''}: событий ${list.length}"><span class="dn"><span>${+d.slice(8)}</span>${wsat?'<span class="hol-w">раб.</span>':!isWorking(d)&&inM&&!compact?'<span class="faint" style="font-weight:450;font-size:11px">вых.</span>':''}</span>${hol&&inM&&!compact?`<span class="hol" title="${esc(hol)}">${esc(hol)}</span>`:''}<span class="cnts">${calPills(list,compact)}</span></button>`}}
  const strip=mon.length?`<button class="cal-strip" data-mon="${m}">${ic('task','sm')}<b>В течение месяца:</b> ${calPills(mon,false)}</button>`:'';
  return `${strip}<div class="cal cal-m ${compact?'compact':''}"><div class="dow"></div>${DOW_S.map(d=>`<div class="dow">${d}</div>`).join('')}${cells}</div>${weeks===1?'<div class="hint">Листайте полосу пальцем влево и вправо — соседняя неделя.</div>':''}${!st.sel&&place!=='home'?'<div class="hint">Нажмите на день, чтобы увидеть его срез: что сдать, оплатить и выполнить.</div>':''}`}
// Неделя: семь столбцов; отчёты сгруппированы по виду («ЕН · 14»), задачи и повторы — по одной строке
function calGroupRows(list){const g={},rows=[];list.forEach(e=>{if(e.k==='due'||e.k==='pay'||e.k==='fc'||e.k==='done'){const key=e.k+(e.over?'!':'')+'|'+(e.r?e.r.t:e.t);(g[key]=g[key]||{k:e.k,over:e.over,t:e.r?e.r.t:e.t,n:0,date:e.date}).n++}else rows.push(e)});
  return Object.values(g).sort((a,b)=>(b.over?1:0)-(a.over?1:0)||b.n-a.n).concat(rows)}
function calChip(x){const K=CAL_K[x.k];const col=x.over?'red':K.color;
  if(x.n!=null)return `<button class="cchip ${col} ${x.k==='fc'?'cal-fc':''}" data-day="${x.date}">${ic(K.icon,'sm')}<span>${x.k==='fc'?'≈ ':''}${esc((T[x.t]||{}).short||'')}${x.k==='pay'?' оплата':''} · ${x.n}</span></button>`;
  if(x.k==='ser')return `<button class="cchip faint cal-fc" data-ser="${x.s.id}" title="Будет поставлена по повтору">${ic('repeat','sm')}<span>${esc(x.s.tpl.title)}</span></button>`;
  return `<button class="cchip ${col}" data-task="${x.t.id}">${ic(x.k==='tdone'?'ok':'task','sm')}<span>${tsIc(x.t)}${esc(x.t.title)}</span></button>`}
function calWeekHtml(place,from,to,split,mob){const st=calState(place);const ev=calEvents(place,from,to);const by=calByDay(ev);const mon=ev.filter(e=>e.month);
  const strip=mon.length?`<button class="cal-strip" data-mon="${ym(from)}">${ic('task','sm')}<b>В течение месяца:</b> ${calPills(mon,false)}</button>`:'';
  let cols='';for(let i=0;i<7;i++){const d=addDays(from,i);const list=by[d]||[];const sel=st.sel&&d>=st.sel.from&&d<=st.sel.to;const x=D(d);const hol=st.hol&&holidayName(d);const ws=st.hol&&WORK_SAT.has(d);
    const rows=calGroupRows(list);const lim=split?3:8;
    cols+=`<div class="cwd ${isWorking(d)?'':'off'} ${hol?'hol-d':''} ${d===TODAY?'today':''} ${sel?'sel':''}"><button class="cwd-h" data-day="${d}" aria-pressed="${!!sel}"><span>${DOW_S[i]}</span><b>${x.getUTCDate()}</b>${hol?`<span class="hol">${esc(hol)}</span>`:ws?'<span class="hol-w">рабочий день</span>':''}</button><div class="cwd-l">${rows.slice(0,lim).map(calChip).join('')}${rows.length>lim?`<button class="linkbtn" data-day="${d}">ещё ${rows.length-lim}</button>`:''}${!rows.length?'<span class="faint cwd-e">—</span>':''}</div></div>`}
  return `${strip}<div class="cal-w ${split?'compact':''}">${cols}</div>`}
// Список: события по дням подряд за месяц, только дни, где что-то есть
function calListHtml(place,from,to){const st=calState(place);const ev=calEvents(place,from,to);const by=calByDay(ev);const days=Object.keys(by).sort();const mon=ev.filter(e=>e.month);
  const strip=mon.length?`<button class="cal-strip" data-mon="${ym(from)}">${ic('task','sm')}<b>В течение месяца:</b> ${calPills(mon,false)}</button>`:'';
  if(!days.length)return strip+'<div class="muted" style="padding:12px 2px">В этом месяце событий нет.</div>';
  return strip+`<div class="cal-list">${days.map(d=>`<div class="cal-ld ${d===TODAY?'today':''}"><button class="cal-ldh" data-day="${d}"><b>${+d.slice(8)}</b><span>${DOW_S[(D(d).getUTCDay()+6)%7]}${st.hol&&holidayName(d)?' · <span class="red">'+esc(holidayName(d))+'</span>':''}</span></button><div class="cal-ldl">${calGroupRows(by[d]).map(calChip).join('')}</div></div>`).join('')}</div>`}

/* ── Срез дня, недели или месяца ── */
function calSliceHtml(place,sel,closable){const {from,to}=sel;const st=calState(place);
  const ev=calEvents(place,from,to);const withToday=from<=TODAY&&TODAY<=to;const ov=withToday?calOverdue(place,from):[];
  const lbl=sel.def?'Сегодня и просроченное':calRangeLabel(from,to);
  const quick=`<div class="seg cal-q" role="group" aria-label="Быстрый срез">${[['d','Сегодня','Срез за сегодня'],['w','Неделя','Срез за эту неделю'],['m','Месяц','Срез за этот месяц']].map(([k,l,t])=>{const r=calQuick(k);const on=!sel.def&&r.from===from&&r.to===to||sel.def&&k==='d';return `<button type="button" class="${on?'on':''}" data-cq="${k}" title="${t}">${l}</button>`}).join('')}</div>`;
  const hol=st.hol&&from===to&&holidayName(from)?` · <span class="red">${esc(holidayName(from))}</span>`:'';
  const total=ev.length+ov.length;
  const canAdd=feat('tasks')&&can('tasksCreate')&&from===to&&place!=='rep';
  const add=canAdd?`<button class="btn sm cal-add" data-cadd="${from}" title="Поставить задачу на этот день" aria-label="Поставить задачу на этот день">${ic('plus','sm')}Задача</button>`:'';
  let h=`<div class="cal-sh"><div class="cal-sht"><h3>${esc(lbl)}${hol}</h3><div class="muted sm">${total?`${total} ${plural(total,'событие','события','событий')}`:'Событий нет'}</div></div>${quick}${add}${closable&&place!=='home'&&!isMobile()?`<button class="icon-btn" data-cfull aria-pressed="${!!st.full}" aria-label="${st.full?'Свернуть срез':'На весь экран'}" title="${st.full?'Свернуть срез: снова показать календарь':'На весь экран: таблица среза во всю ширину'}">${ic(st.full?'minimize':'maximize')}</button>`:''}${closable?`<button class="icon-btn" data-cx aria-label="Закрыть срез" title="Закрыть срез">${ic('x')}</button>`:''}</div>`;
  return h+`<div class="cal-sbody">${calSliceBody(place,sel,ev,ov,from,to,total)}</div>`}
function calSliceBody(place,sel,ev,ov,from,to,total){let h='';
  if(place==='rep')return calSecRepGrid(place,ev,ov,from,to);
  if(place==='task')return calSecTaskGrid(place,ev,ov,from,to);
  const day=ev.filter(e=>!e.month);
  const secs=[
    ['over','Просрочено',ov,'red',true],
    ['due','Сдать',day.filter(e=>e.k==='due'),'yellow',true],
    ['pay','Оплатить',day.filter(e=>e.k==='pay'),'purple',true],
    ['task','Задачи',day.filter(e=>e.k==='task'),'blue',true],
    ['ser','Повторы',day.filter(e=>e.k==='ser'),'faint',true],
    ['mon','В течение месяца',ev.filter(e=>e.month),'blue',false],
    ['fc','Прогноз отчётов · предварительно',day.filter(e=>e.k==='fc'),'faint',false],
    ['done','Уже сдано и выполнено',day.filter(e=>e.k==='done'||e.k==='tdone'),'green',false]];
  h+=secs.filter(s=>s[2].length).map(([id,t,l,col,open])=>`<details class="cal-sec" data-sec="${id}" ${open?'open':''}><summary><span class="cdot ${col}"></span><b>${t}</b><span class="pill sm">${l.length}</span><span class="grow"></span>${calListLink(id,from,to)}</summary><div class="list">${calSecRows(id,l)}</div></details>`).join('');
  if(!total)h+=`<div class="cal-empty">${ic('ok')}<span>${sel.def?'На сегодня ничего не горит.':'В этот день ничего не запланировано.'}</span></div>`;
  return h}
function calQuick(k){if(k==='d')return {from:TODAY,to:TODAY};if(k==='w'){const s=calWeekStart(TODAY);return {from:s,to:addDays(s,6)}}const m=ym(TODAY);return {from:m+'-01',to:lastDay(m)}}
// «Открыть списком» — тот же набор в модуле с уже поставленным фильтром
function calListLink(id,from,to){if(!['due','pay','task','done'].includes(id))return '';return `<button class="linkbtn cal-ol" data-cl="${id}" data-from="${from}" data-to="${to}">Открыть списком</button>`}
function calSecRows(id,l){
  if(['due','pay','fc','done','over'].includes(id)&&l.some(e=>e.r||e.k==='fc')){
    const reps=l.filter(e=>e.r||e.k==='fc'),other=l.filter(e=>!(e.r||e.k==='fc'));const g={};reps.forEach(e=>{const t=e.r?e.r.t:e.t;(g[t]=g[t]||[]).push(e)});
    const grp=Object.entries(g).sort((a,b)=>b[1].length-a[1].length).map(([t,es])=>`<details class="cal-g"><summary><span class="strong">${esc((T[t]||{}).short||t)}</span><span class="muted"> · ${es.length} ${plural(es.length,'контрагент','контрагента','контрагентов')}</span>${es.some(e=>e.over)?` <span class="pill sm red">${ic('alert')}просрочено</span>`:''}</summary>${es.map(calRowHtml).join('')}</details>`).join('');
    return grp+other.map(calRowHtml).join('')}
  return l.map(calRowHtml).join('')}
function calRowHtml(e){
  if(e.k==='fc')return `<div class="li cal-fc" title="Отчёт ещё не создан: появится сам, когда подойдёт период"><div class="grow"><div class="t1">${esc(CPM[e.cp].name)}</div><div class="t2">${esc(e.phuman)} · срок ${fmtD(e.date)} · ${esc(empName(e.resp)||'нет ответственного')}</div></div><span class="pill sm faint">предварительно</span></div>`;
  if(e.r){const r=e.r;const pay=e.k==='pay';return `<div class="li" data-rep="${r.id}" tabindex="0"><div class="grow"><div class="t1">${esc(CPM[r.cp].name)}</div><div class="t2">${esc(repTitle(r))} · ${esc(r.phuman)} · ${esc(empName(r.resp)||'нет ответственного')}${e.over?` · <span class="red">${pay?'оплата просрочена':'просрочен'} с ${fmtD(e.date)}</span>`:''}</div></div>${pay?`<span class="tnum strong">${som(r.sum-r.paid)}</span>`:pill(r.status,ST)}</div>`}
  if(e.k==='ser'){const s=e.s;return `<div class="li cal-fc" data-ser="${s.id}" tabindex="0">${ic('repeat')}<div class="grow"><div class="t1">${esc(s.tpl.title)}</div><div class="t2">будет поставлена · ${s.tpl.kind==='month'?'до '+fmtD(e.date)+' (на месяц)':fmtD(e.date)} · ${esc(empName(s.tpl.exec)||'')}</div></div><span class="pill sm faint">повтор</span></div>`}
  const t=e.t;return `<div class="li" data-task="${t.id}" tabindex="0">${ic(e.k==='tdone'?'ok':'task')}<div class="grow"><div class="t1">${tsIc(t)}${esc(t.title)}</div><div class="t2">${t.cp?esc(CPM[t.cp].name)+' · ':''}${esc(empName(t.exec)||'')}${t.kind==='month'?' · до '+fmtD(t.date):e.over?' · <span class="red">просрочена с '+fmtD(t.date)+'</span>':''}</div></div>${pill(t.status,TST)}</div>`}
// «Отчеты для сдачи» → «Календарь»: в срезе та же таблица отчётов, что была под сеткой (столбцы, массовые действия, выгрузка)
function calSecRepGrid(place,ev,ov,from,to){const fc=ev.filter(e=>e.k==='fc');
  return `<div id="cal-grid"></div>${fc.length?`<details class="cal-sec" data-sec="fc"><summary><span class="cdot faint"></span><b>Прогноз отчётов · предварительно</b><span class="pill sm">${fc.length}</span></summary><div class="list">${calSecRows('fc',fc)}</div></details>`:''}`}
function calSecTaskGrid(place,ev,ov,from,to){const ser=ev.filter(e=>e.k==='ser');
  return `<div id="cal-grid"></div>${ser.length?`<details class="cal-sec" data-sec="ser" open><summary><span class="cdot faint"></span><b>Повторы</b><span class="pill sm">${ser.length}</span></summary><div class="list">${calSecRows('ser',ser)}</div></details>`:''}`}

/* ── События ── */
function calMount(body,place,{from,to}){const st=calState(place);const rer=()=>renderPage();
  const selOf=()=>st.sel||(st.view==='day'?{from:st.anchor,to:st.anchor}:{from:TODAY,to:TODAY});
  // Таблицы в срезе «Отчётов» и «Задач»
  const g=$('#cal-grid',body);if(g){const s=selOf();const id='cal-'+place;
    if(place==='rep'){const ids=new Set([...calEvents(place,s.from,s.to),...(s.from<=TODAY&&TODAY<=s.to?calOverdue(place,s.from):[])].filter(e=>e.r).map(e=>e.r.id));
      repGrid(g,'rep-cal',()=>visReports().filter(r=>ids.has(r.id)),{emptyTitle:'В этот период отчётов нет'})}
    else{const ids=new Set([...calEvents(place,s.from,s.to),...(s.from<=TODAY&&TODAY<=s.to?calOverdue(place,s.from):[])].filter(e=>e.t&&e.t.id).map(e=>e.t.id));
      grid(g,{id:'tasks-cal',cols:taskCols(),rows:()=>taskScope().filter(t=>ids.has(t.id)),title:'title',noun:['задача','задачи','задач'],rowClass:t=>(t.kind==='month'?'k-month ':'k-day ')+(taskOver(t)?'overdue':!taskOpen(t)?'muted':''),actions:taskActions,open:openTask,sort:{key:'date',dir:1},
        empty:{icon:'ok',title:'В этот период задач нет',text:'',add:null}})}}
  // ПК: срез рядом с календарём не длиннее календаря — список внутри прокручивается сам (замечания к v174)
  const side=$('.cal-side',body),main=$('.cal-main',body),cb=$('.cal-body',body);
  if(side&&main&&!isMobile()&&!cb.classList.contains('sfull')&&!cb.classList.contains('v-week')){side.classList.add('fit');const fit=()=>{side.style.maxHeight=Math.max(main.offsetHeight,420)+'px'};fit();
    if(window.ResizeObserver)new ResizeObserver(fit).observe(main)}
  body.querySelector('.calw').onclick=e=>{let b;
    if(b=e.target.closest('[data-cm]')){const k=+b.dataset.cm;const v=st.view;
      st.anchor=!k?TODAY:v==='month'||v==='list'?ym(addMonths(ym(st.anchor),k))+'-'+(ym(addMonths(ym(st.anchor),k))===ym(TODAY)?TODAY.slice(8):'01'):addDays(st.anchor,k*(v==='week'?7:1));
      if(v==='day')st.sel=null;rer();return}
    // Вид — выпадающим списком, как в Google Календаре (компактная шапка, замечания к v174)
    if(b=e.target.closest('[data-cvm]')){menu(b,CAL_VIEWS.map(([k,l])=>({label:l,icon:{day:'calendar',week:'columns',month:'table',list:'list'}[k],on:st.view===k,run:()=>calSetView(place,k)})));return}
    if(b=e.target.closest('[data-cv]')){st.view=b.dataset.cv;if(st.view==='day'&&st.sel)st.anchor=st.sel.from;if(st.view==='day'||st.view==='list')st.sel=null;calSave(place,st);rer();return}
    if(b=e.target.closest('[data-cf]')){calFilterPop(b,place);return}
    if(b=e.target.closest('[data-cfr]')){st.f=Object.assign(st.f,calFReset(place));calSave(place,st);rer();return}
    if(b=e.target.closest('[data-cg]')){st.grp=b.dataset.cg;calSave(place,st);rer();return}
    if(b=e.target.closest('[data-chol]')){st.hol=!st.hol;calSave(place,st);rer();return}
    if(b=e.target.closest('[data-creset]')){Object.assign(st,{view:'month',anchor:TODAY,sel:null,full:false,noDef:false,grp:'all',hol:true});st.f=Object.assign(st.f,calFReset(place));calSave(place,st);rer();toast('Календарь в первоначальном виде');return}
    if(b=e.target.closest('[data-cx]')){if(!st.sel&&place==='home')st.noDef=true;st.sel=null;st.full=false;rer();return}
    if(b=e.target.closest('[data-cfull]')){st.full=!st.full;rer();return}
    if(b=e.target.closest('[data-cq]')){if(st.view==='day'&&b.dataset.cq==='d'){st.anchor=TODAY;rer();return}const r=calQuick(b.dataset.cq);st.sel=r;st.anchor=r.from;if(st.view==='day'||st.view==='list')st.view='month';rer();return}
    if(b=e.target.closest('[data-cadd]')){taskDlg(null,{date:b.dataset.cadd});return}
    if(b=e.target.closest('[data-cl]')){e.preventDefault();e.stopPropagation();calOpenList(b.dataset.cl,b.dataset.from,b.dataset.to);return}
    if(b=e.target.closest('[data-rep]')){openReport(REPORTS.find(r=>r.id===+b.dataset.rep));return}
    if(b=e.target.closest('[data-task]')){openTask(allTasks().find(t=>t.id===b.dataset.task));return}
    if(b=e.target.closest('[data-ser]')){calSerDlg(TSER.find(s=>s.id===b.dataset.ser));return}
    if(b=e.target.closest('[data-wk]')){const s=b.dataset.wk,r={from:s,to:addDays(s,6)};st.sel=st.sel&&st.sel.from===r.from&&st.sel.to===r.to?null:r;rer();calSideFocus(body);return}
    if(b=e.target.closest('[data-mon]')){const m=b.dataset.mon,r={from:m+'-01',to:lastDay(m)};st.sel=st.sel&&st.sel.from===r.from&&st.sel.to===r.to?null:r;if(st.view==='list')st.view='month';rer();calSideFocus(body);return}
    if(b=e.target.closest('[data-day]')){const d=b.dataset.day;
      if(st.view==='day'){return}
      if(st.view==='list'){st.view='month';st.anchor=d;st.sel={from:d,to:d};rer();calSideFocus(body);return}
      st.sel=st.sel&&st.sel.from===d&&st.sel.to===d?null:{from:d,to:d};rer();calSideFocus(body);return}
  };
  // Телефон: листание пальцем — полоса недели со срезом сдвигается на неделю, без среза — месяц или неделя, как стрелки
  const cm=$('.cal-main',body);if(cm&&isMobile()&&(st.view==='month'||st.view==='week')){let x0=null,y0=0;
    cm.addEventListener('touchstart',e=>{if(e.touches.length>1){x0=null;return}x0=e.touches[0].clientX;y0=e.touches[0].clientY},{passive:true});
    cm.addEventListener('touchend',e=>{if(x0==null)return;const t=e.changedTouches[0],dx=t.clientX-x0,dy=t.clientY-y0;x0=null;
      if(Math.abs(dx)<50||Math.abs(dy)>Math.abs(dx)*.7)return;const k=dx<0?1:-1;
      if(st.view==='month'&&st.sel){const one=st.sel.from===st.sel.to;const f=one?addDays(st.sel.from,7*k):addDays(calWeekStart(st.sel.from),7*k);st.sel={from:f,to:one?f:addDays(f,6)};st.anchor=f;rer();return}
      const b=body.querySelector(`[data-cm="${k}"]`);b&&b.click()},{passive:true})}
  body.querySelector('.calw').onkeydown=e=>{if(e.key==='Enter'&&e.target.matches('.li'))e.target.click();if(e.key==='Escape'&&st.sel){st.sel=null;rer()}};
}
function calSetView(place,v){const st=calState(place);st.view=v;if(v==='day'&&st.sel)st.anchor=st.sel.from;if(v==='day'||v==='list')st.sel=null;calSave(place,st);renderPage()}
const calSideFocus=body=>{const s=$('.cal-side',document);if(s&&isMobile())s.scrollIntoView({block:'nearest',behavior:RMQ()?'auto':'smooth'})};
function calOpenList(id,from,to){
  if(id==='due')return go('reports','all',{status:{type:'enum',vals:['К сдаче','В работе','Требует исправления']},due:{type:'date',from,to}});
  if(id==='done')return go('reports','all',{status:{type:'enum',vals:['Сдан']},due:{type:'date',from,to}});
  if(id==='pay')return go('reports','all',{paystatus:{type:'enum',vals:['Не оплачено','Оплачено частично']},paydue:{type:'date',from,to},sum:{type:'num',from:0.01}});
  if(id==='task')return go('tasks',can('tasksAll')?'all':'mine',{date:{type:'date',from,to},open:{type:'enum',vals:['Да']}})}
// Будущий повтор — окно серии: правило, исполнитель, ближайшая задача; отметить выполненным нельзя, пока задача не поставлена
function calSerDlg(s){if(!s)return;const cur=tsCur(s);const acts=tsActions(s);
  openModal({title:'',render:m=>({title:`${ic('repeat')} ${esc(s.tpl.title)}`,sub:'Повтор задачи',
    body:`<div class="note">${ic('info')}<span>Будущие даты повтора показаны в календаре заранее. Задача появится сама: ночью после срока предыдущей. Отметить её выполненной можно, когда она будет поставлена.</span></div>
      <div class="kv" style="margin-top:12px">${[['Повтор',tsTextS(s)],['Исполнитель',empName(s.tpl.exec)||'—'],s.tpl.cp?['Контрагент',CPM[s.tpl.cp].name]:null,['Ближайшая задача',cur?fmtD(cur.date)+' · '+cur.status:'—'],['Следующая будет',tsUpcoming(s)?fmtD(tsUpcoming(s)):'—'],['Окончание',tsEndTxt(s)]].filter(Boolean).map(([k,v])=>`<div><span class="k">${k}</span><span class="v">${esc(v)}</span></div>`).join('')}</div>`,
    foot:`<button class="btn ghost" data-close>Закрыть</button>${acts.map((a,i)=>`<button class="btn ${a.danger?'danger':''}" data-sa="${i}" ${a.disabled?`disabled title="${esc(a.reason||'')}"`:''}>${esc(a.label)}</button>`).join('')}`,
    mount(el){$$('[data-sa]',el).forEach(b=>b.onclick=()=>{m.close();acts[+b.dataset.sa].run()})}})})}
// Фильтры: вид события, «Только моё / Вся организация» и сотрудник — у тех, кто видит чужое; контрагент, вид отчёта, категория, «Только просроченное»
function calFilterPop(anchor,place){const st=calState(place),f=st.f,P=CAL_P[place];const others=calSeeOthers(place);
  const reps=P.kinds.includes('due'),tsk=P.kinds.includes('task');
  const emps=EMP.filter(e=>e.active&&e.role!=='owner'||e.id===S.me);
  const cps=visCps(false,reps?'reports':'cps').slice().sort((a,b)=>a.name.localeCompare(b.name,'ru'));
  const rts=reps?[...new Set(visReports().map(r=>r.t))].filter(t=>T[t]).sort((a,b)=>T[a].short.localeCompare(T[b].short,'ru')):[];
  const cats=tsk?[...new Set(taskScope().map(t=>t.cat).filter(Boolean))].sort():[];
  const whoOpts=place==='task'?[['all',can('tasksAll')?'Все':'Мои и поставленные мной'],['mine','Мои'],can('tasksCreate')?['byme','Поставленные мной']:null].filter(Boolean):[['all','Вся организация'],['mine','Только моё']];
  const html=`<div class="cal-fp"><div class="sec-h">Что показывать</div>${P.kinds.map(k=>`<label class="check-row"><input type="checkbox" data-fk="${k}" ${f.kinds.includes(k)?'checked':''}><i class="cdot ${CAL_K[k].color}"></i>${CAL_K[k].label}${k==='fc'?' <span class="faint">(бледно)</span>':''}</label>`).join('')}
    ${others||place==='task'?`<div class="sec-h">Чьё</div>${sel('cf-who',whoOpts,f.who)}`:''}
    ${others?fld(place==='task'?'Исполнитель':'Сотрудник',sel('cf-emp',[['','Все'],...emps.map(e=>[e.id,e.short])],f.emp)):''}
    ${fld('Контрагент',sel('cf-cp',[['','Все'],...(tsk?[['gen','Общие задачи']]:[]),...cps.map(c=>[String(c.id),c.name])],f.cp))}
    ${reps?fld('Вид отчёта',sel('cf-rt',[['','Все'],...rts.map(t=>[t,T[t].short])],f.rt)):''}
    ${tsk&&cats.length?fld('Категория задачи',sel('cf-cat',[['','Все'],...cats.map(c=>[c,c])],f.cat)):''}
    <label class="check-row"><input type="checkbox" id="cf-over" ${f.over?'checked':''}>Только просроченное</label>
    <div class="row" style="justify-content:space-between;margin-top:6px"><button class="btn sm ghost" id="cf-reset">Сбросить</button><button class="btn sm cta" id="cf-ok">Готово</button></div></div>`;
  openPop(anchor,html,{cls:'cal-pop',mount:el=>{
    const read=()=>{f.kinds=P.kinds.filter(k=>$(`[data-fk="${k}"]`,el).checked);['who','emp','cp','rt','cat'].forEach(k=>{const x=$('#cf-'+k,el);if(x)f[k]=x.value});f.over=$('#cf-over',el).checked;calSave(place,st);renderPage()};
    el.addEventListener('change',()=>{read();const a=$('[data-cf]');if(a&&POP===el)POP_ANCHOR=a});
    $('#cf-ok',el).onclick=()=>closePop();
    $('#cf-reset',el).onclick=()=>{st.f=Object.assign(st.f,calFReset(place));calSave(place,st);closePop();renderPage()}}})}

/* ── «Статистика» на «Главной» (замечания 29.11.2026) ── */
// Период: выбранный в календаре день, неделя или месяц; без выбора — то, что календарь сейчас показывает
function calPeriod(place){const st=calState(place);if(st.sel)return {from:st.sel.from,to:st.sel.to,sel:true};const a=st.anchor;
  if(st.view==='week'){const f=calWeekStart(a);return {from:f,to:addDays(f,6)}}
  if(st.view==='day')return {from:a,to:a};const m=ym(a);return {from:m+'-01',to:lastDay(m)}}
const CAL_RST=['К сдаче','В работе','Требует исправления','Ждёт подтверждения','Сдан','Подтверждено'];
const CAL_TST=['К выполнению','В работе','На доработке','На подтверждении','Выполнена','Подтверждена','Не выполнена'];
const calTDone=t=>['На подтверждении','Выполнена','Подтверждена'].includes(t.status);
// Те же отчёты и задачи, что видит календарь: права (visReports, taskScope), «Фильтры» и мини-кнопки; отчёты — по сроку сдачи, задачи «На месяц» — по месяцу
function calStatData(place){const st=calState(place),p=calPeriod(place);
  const reps=st.grp==='task'?null:calReps(st).filter(r=>!tR(r).payOnly&&r.due>=p.from&&r.due<=p.to);
  const tasks=st.grp==='rep'||!feat('tasks')?null:calTasks(place,st).filter(t=>t.kind==='month'?ym(t.date)>=ym(p.from)&&ym(t.date)<=ym(p.to):t.date>=p.from&&t.date<=p.to);
  return {p,reps,tasks}}
function calStatPart(key,title,list,ord,stm,over){
  const c={};list.forEach(x=>c[x.status]=(c[x.status]||0)+1);const keys=ord.filter(s=>c[s]);
  const head=`<div class="st-h"><b>${title}</b><span class="pill sm">${list.length}</span>${over?`<span class="pill sm red">${ic('alert')}просрочено ${over}</span>`:''}</div>`;
  if(!list.length)return head+'<div class="muted sm">За этот период нет.</div>';
  return head+`<div class="st-bar" role="img" aria-label="${esc(keys.map(s=>s+' '+c[s]).join(', '))}">${keys.map(s=>`<i class="sb-${(stm[s]||['faint'])[0]}" style="flex:${c[s]}" title="${esc(s)}: ${c[s]}"></i>`).join('')}</div>
    <div class="st-chips">${keys.map(s=>`<button type="button" class="st-chip" data-stl="${key}" data-sts="${esc(s)}" title="Открыть списком"><i class="cdot ${(stm[s]||['faint'])[0]}"></i><span>${esc(s)}</span><b>${c[s]}</b></button>`).join('')}</div>`}
function calStatsHtml(place){const st=calState(place);const {p,reps,tasks}=calStatData(place);
  const lbl=calRangeLabel(p.from,p.to);const flt=!calFDef(place)||st.grp!=='all';
  let h=`<h3>Статистика<span class="grow"></span><span class="st-per">${esc(lbl)}</span></h3>
    <div class="muted sm st-note">${p.sel?'По выбранному в календаре.':'По тому, что показывает календарь; нажмите на день, чтобы увидеть его.'}${flt?' С учётом фильтров календаря.':''}</div>`;
  if(reps)h+=`<div class="st-part">${calStatPart('rep','Отчёты по статусам',reps,CAL_RST,ST,reps.filter(r=>r.overdue).length)}</div>`;
  if(tasks)h+=`<div class="st-part">${calStatPart('task','Задачи по статусам',tasks,CAL_TST,TST,tasks.filter(taskOver).length)}</div>`;
  // По сотрудникам — только тем, кто видит чужое: отчёты — с областью «Все», задачи — с правом «Видеть задачи всех»
  const seeR=!!reps&&seeAll('reports'),seeT=!!tasks&&can('tasksAll');
  if(seeR||seeT){const ids=[...new Set([...(seeR?reps.map(r=>r.resp):[]),...(seeT?tasks.map(t=>t.exec):[])].filter(Boolean))].sort((a,b)=>(empName(a)||'').localeCompare(empName(b)||'','ru'));
    if(ids.length){const n=(v,cls)=>v?`<td class="tnum ${cls||''}">${v}</td>`:'<td class="tnum faint">—</td>';
      h+=`<div class="st-part"><div class="st-h"><b>По сотрудникам</b><span class="muted sm">нажмите на строку — календарь покажет только этого сотрудника</span></div><div class="st-tw"><table class="st-emp"><thead><tr><th rowspan="2">Сотрудник</th>${seeR?'<th colspan="3">Отчёты</th>':''}${seeT?'<th colspan="3">Задачи</th>':''}</tr><tr>${seeR?'<th>всего</th><th>сдано</th><th>просроч.</th>':''}${seeT?'<th>всего</th><th>выполн.</th><th>просроч.</th>':''}</tr></thead><tbody>${ids.map(id=>{
        const rr=seeR?reps.filter(r=>r.resp===id):[],tt=seeT?tasks.filter(t=>t.exec===id):[];
        return `<tr data-semp="${id}" tabindex="0" class="${st.f.emp===id?'on':''}" aria-pressed="${st.f.emp===id}"><td>${esc(empName(id)||'—')}</td>${seeR?n(rr.length)+n(rr.filter(r=>!OPEN.has(r.status)).length,'green')+n(rr.filter(r=>r.overdue).length,'red'):''}${seeT?n(tt.length)+n(tt.filter(calTDone).length,'green')+n(tt.filter(taskOver).length,'red'):''}</tr>`}).join('')}</tbody></table></div></div>`}}
  if(!reps&&!tasks)h+='<div class="muted sm">Нечего считать: включите «Все» над календарём.</div>';
  return h}
function calStatsRender(el,place){if(!el)return;const st=calState(place);el.innerHTML=calStatsHtml(place);
  el.onclick=e=>{let b;const p=calPeriod(place);
    if(b=e.target.closest('[data-stl]')){const s=b.dataset.sts;
      if(b.dataset.stl==='rep')return go('reports','all',{status:{type:'enum',vals:[s]},due:{type:'date',from:p.from,to:p.to}});
      return go('tasks',can('tasksAll')?'all':'mine',{status:{type:'enum',vals:[s]},date:{type:'date',from:p.from,to:p.to}})}
    if(b=e.target.closest('[data-semp]')){const id=b.dataset.semp;if(st.f.emp===id)st.f.emp='';else{st.f.emp=id;st.f.who='all'}calSave(place,st);renderPage();return}};
  el.onkeydown=e=>{if(e.key==='Enter'&&e.target.matches('[data-semp]'))e.target.click()}}
