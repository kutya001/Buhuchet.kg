'use strict';
// Модуль «Отчеты для сдачи»: список, матрица, календарь, действия
/* ═════════════ Отчеты для сдачи ═════════════ */
function repTabs(){const c=counts();return [
 // Доработки 03.12.2026, блок 1: первая вкладка — отчёты на месяц (адрес #reports.week прежний: на него ведут уроки, колокольчик и «Главная»)
 {id:'week',label:'В этом месяце',icon:'calendar',count:c.month},
 // Доработки 29.11.2026, п. 3: «По месяцам» — второй вкладкой
 {id:'months',label:'По месяцам',icon:'layers'},
 {id:'overdue',label:'Просрочено',icon:'alert',count:c.overdue,red:true},
 repConfOn()?{id:'waiting',label:'Ожидают подтверждения',icon:'hourglass',count:c.waiting}:null,
 {id:'all',label:'Все отчёты',icon:'list'},
 {id:'matrix',label:'Кто что сдаёт',icon:'matrix'},
 feat('calendar')?{id:'calendar',label:'Календарь',icon:'calendar'}:null]}
function repAdd(){return [can('assign')?{label:'Назначить отчёты массово',icon:'matrix',run:massAssignDlg}:null,can('changeStatus')?{label:'Разовый отчёт',icon:'file',run:adhocDlg}:null].filter(Boolean)}
const isDone=r=>DONE.has(r.status);
function moneyTxt(r){if(!r.money)return '';return r.money.s==='paid'?'Оплачено':r.money.s==='ok'?'Достаточно':'Недостача'}
function moneyHtml(r){const rb=canRecv(r)&&(r.recv||0)<r.sum?` <button class="btn xs" data-recv="${r.id}" title="Принять деньги от контрагента под этот отчёт">${ic('plus','sm')}Принять</button>`:'';return rb?`<span class="mwrap">${moneyHtml0(r)}${rb}</span>`:moneyHtml0(r)}
function moneyHtml0(r){if(!r.money)return '<span class="faint">—</span>';if(r.money.s==='paid')return `<span class="pill faint">${ic('check')}Оплачено</span>`;if(r.money.s==='ok')return `<span class="pill green">${ic('ok')}Достаточно</span>`;return `<span class="pill red" title="Не хватает ${som(r.money.n)}">${ic('alert')}Недостача ${fmtM(r.money.n,false)}</span>`}
// Метка «перенос»: срок сдвинут с нерабочего дня или изменён вручную; у ручного срока подсказка со сроком по закону (решение заказчика 30.10.2026, Б-5)
const dueLaw=r=>(tR(r)||{}).shift===false?r.dueBase:shiftWork(r.dueBase);
function dueHtml(r){const man=r.dueManual&&r.due!==dueLaw(r);return `${r.overdue?`<span class="red" title="Просрочен">${ic('alert','sm')}</span> `:''}<span class="${r.overdue?'red strong':''}">${fmtD(r.due)}</span>${man||!r.dueManual&&r.due!==r.dueBase?` <span class="tag" title="${man?`Срок изменён вручную; по закону: ${fmtD(dueLaw(r))}`:`Перенесён с ${fmtD(r.dueBase)}: ${esc(holidayName(r.dueBase)||'выходной день')}`}">перенос</span>`:''}`}
function daysHtml(r){if(isDone(r))return '<span class="faint">—</span>';const d=diffDays(r.due,TODAY);if(d<0)return `<span class="pill red sm">${d}</span>`;if(d===0)return '<span class="pill yellow sm">сегодня</span>';return d<=3?`<span class="yellow strong">${d}</span>`:String(d)}
// Ставка отчёта из назначения: у ЕН — строки ЕНС («ЕНС-04 · 4 % безнал + 6 % нал»; коротко, в столбце — «ЕНС-04 · 4 / 6 %»)
const rateOf=(r,short)=>aRateTxt(assignOfT(CPM[r.cp],r.t),T[r.t],short,r.pkey);
function reportCols(o={}){const tp=feat('taxpay');const cols=[
 {key:'cp',label:'Контрагент',type:'text',w:220,val:r=>CPM[r.cp].name,html:r=>`${depIc(depRep(r))}<span class="strong">${esc(CPM[r.cp].name)}</span>`},
 ...(depWho(S.me).length?[{key:'dep',label:'Замещаю',type:'enum',w:150,val:r=>depRep(r)?empName(depRep(r)):''}]:[]),
 {key:'inn',label:'ИНН',type:'text',w:150,val:r=>CPM[r.cp].inn,cls:'mono',hide:true},
 {key:'ugns',label:'УГНС',type:'enum',w:200,val:r=>ugnsLabel(repUgns(r)),hide:true},
 {key:'type',label:'Вид отчёта',type:'enum',w:140,val:r=>T[r.t].short,html:r=>`<span title="${esc(repTitle(r,true))}">${esc(T[r.t].short)}</span>${r.pl?` <span class="tag" title="Место учёта">${esc(plArea(repUgns(r)))}</span>`:''}${r.ver?` <span class="tag blue">уточн. ${r.ver}</span>`:''}${isMobile()?' '+actPill(actOf(r),1):''}`},
 {key:'act',label:'Что сделать',type:'enum',w:175,deskOnly:true,val:r=>ACT_L[actOf(r)],html:r=>actPill(actOf(r),1)},
 {key:'rate',label:'Ставка',type:'enum',w:130,val:r=>rateOf(r,true),hide:true},
 {key:'organ',label:'Орган',type:'enum',w:110,val:r=>T[r.t].organ,hide:true},
 {key:'period',label:'Период',type:'enum',w:112,val:r=>r.plabel,sortVal:r=>r.pkey},
 {key:'due',label:'Срок сдачи',type:'date',w:176,val:r=>r.due,html:dueHtml},
 {key:'days',label:'Дней до срока',type:'int',w:132,num:true,val:r=>isDone(r)?null:diffDays(r.due,TODAY),html:daysHtml,hide:true},
 {key:'status',label:'Статус сдачи',type:'enum',w:175,val:r=>tR(r).payOnly?'—':r.status,html:r=>tR(r).payOnly?'<span class="faint">—</span>':`<span class="mwrap">${scaleMini('rep',r.status,r)}${repQA(r,'sub')}</span>`},
 ...(o.waiting?[{key:'wait',label:'Ждёт, дней',type:'int',w:100,num:true,val:r=>repWait(r)?repWaitDays(r):null,html:r=>{const d=repWaitDays(r);return d>=(ORG.waitDays||3)?`<span class="pill orange sm" title="Дольше ${ORG.waitDays||3} дн.: старшим бухгалтерам ушло напоминание">${d}</span>`:String(d)}},{key:'subby',label:'Сдал',type:'enum',w:130,val:r=>empName(r.subBy||r.resp)}]:[]),
 {key:'sub',label:'Дата сдачи',type:'date',w:108,val:r=>tR(r).payOnly?null:r.subDate,html:r=>tR(r).payOnly?'<span class="faint">—</span>':r.subDate?fmtD(r.subDate):'',hide:true},
 // Суммы всегда в одном порядке (решение заказчика 25.10.2026): «К уплате» → «Получено от контрагента» → «Оплачено в бюджет» (под суммой — статус оплаты); на телефоне — одной строкой плитки
 {key:'sum',label:'К уплате',cl:'К уплате',cline:true,type:'money',w:130,num:true,total:true,val:r=>tR(r).sum?r.sum:null,cv:r=>r.sum==null?'не указана':fmtM(r.sum,false),html:r=>!tR(r).sum?'<span class="faint">—</span>':r.sum==null?(repQA(r,'sum')?`<span class="mwrap" title="Сумма не указана">${repQA(r,'sum')}</span>`:'<span class="faint">не указана</span>'):fmtM(r.sum)+(r.auto?` <span title="Повторяющаяся сумма из назначения">${ic('repeat','sm')}</span>`:'')},
 ...(tp?[
 {key:'got',label:'Получено от контрагента',cl:'Получено',cline:true,type:'money',w:170,num:true,total:true,val:r=>tR(r).sum&&r.sum>0?r.got:null,cv:r=>fmtM(r.got,false),html:r=>!(tR(r).sum&&r.sum>0)?'<span class="faint">—</span>':`<span class="mwrap">${repQA(r,'got')}<span class="${r.got>=r.sum?'green':''}">${repOpLink(r,'in',fmtM(r.got))}</span></span>`},
 {key:'paid',label:'Оплачено в бюджет',cl:'Оплачено',cline:true,type:'money',w:178,num:true,total:true,val:r=>tR(r).sum?r.paid:null,cv:r=>fmtM(r.paid,false)+(r.payOverdue?` <span class="pill red sm">${ic('alert')}просрочено</span>`:''),html:r=>!tR(r).sum?'<span class="faint">—</span>':`<div class="sum-st"><span class="mwrap">${repQA(r,'pay')}<span class="tnum">${repOpLink(r,'pay',fmtM(r.paid))}</span></span><span class="pst${r.payOverdue?' od':''}">${r.payOverdue?`<span class="pst-od" title="Просрочено: срок оплаты прошёл" aria-label="Просрочено">${ic('alert','sm')}</span>`:''}${scaleMini0('pay',r.payStatus,r)}</span></div>`},
 {key:'left',label:'Осталось оплатить',type:'money',w:140,num:true,total:true,val:r=>tR(r).sum&&r.sum>0?Math.max(0,Math.round((r.sum-r.paid)*100)/100):null,hide:true},
 {key:'paydue',label:'Срок оплаты',type:'date',w:116,val:r=>tR(r).sum?r.payDue:null,html:r=>tR(r).sum?`<span class="${r.payOverdue?'red strong':''}">${fmtD(r.payDue)}</span>`:'<span class="faint">—</span>',hide:true},
 {key:'paystatus',label:'Статус оплаты',type:'enum',w:170,val:r=>tR(r).sum?r.payStatus:'—',html:r=>!tR(r).sum?'<span class="faint">—</span>':scaleMini('pay',r.payStatus,r)+(r.payOverdue?` <span class="pill red sm" title="Срок оплаты прошёл">${ic('alert')}просрочено</span>`:''),hide:true},
 {key:'money',label:'Деньги (сверка)',type:'enum',w:290,val:moneyTxt,html:moneyHtml,hide:true}]:[]),
 {key:'ovk',label:'Просрочка',type:'enum',w:140,val:r=>r.overdue&&r.payOverdue?'Сдача и оплата':r.overdue?'Сдача':r.payOverdue?'Оплата':'',hide:true},
 {key:'pays',label:'Что уплачивается',type:'text',w:220,val:r=>tR(r).sum?paysTxt(T[r.t]):'',hide:true},
 {key:'resp',label:'Ответственный',type:'enum',w:132,val:r=>empName(r.resp),hide:!!o.compact&&!seeAll('reports')},
 {key:'fcode',label:'Код формы',type:'text',w:110,val:r=>T[r.t].code||'',cls:'mono',hide:true},
 {key:'pfull',label:'Период полностью',type:'text',w:170,val:r=>r.phuman,sortVal:r=>r.pkey,hide:true},
 {key:'duebase',label:'Срок по закону',type:'date',w:120,val:r=>r.dueBase,hide:true},
 ...(repConfOn()?[{key:'conf',label:'Подтверждение',type:'enum',w:190,val:r=>repMark(r)===REP_MK.wait?stl(REP_MK.wait):repMark(r)?repConfTxt(r):'',html:r=>{const k=repMark(r);return !k?'<span class="faint">—</span>':k===REP_MK.wait?`<span class="mwrap"><span class="pill yellow sm">${ic('hourglass')}${esc(repConfTxt(r))}</span>${repQA(r,'conf')}</span>`:`<span class="pill green sm">${ic('check')}${esc(repConfTxt(r))}</span>`},hide:true},
 {key:'confd',label:'Дата подтверждения',type:'date',w:130,val:r=>repMark(r)===REP_MK.ok&&r.confAt?r.confAt.slice(0,10):null,hide:true}]:[]),
 {key:'ver',label:'Версия',type:'enum',w:110,val:r=>r.ver?'Уточнённый '+r.ver:'Первичный',hide:true},
 {key:'rfiles',label:'Файлов',type:'int',w:90,num:true,val:r=>r.files.length,hide:true},
 {key:'form',label:'Форма собственности',type:'enum',w:120,val:r=>cpAtRep(r).form,hide:true},
 {key:'regime',label:'Режим',type:'enum',w:150,val:r=>cpAtRep(r).regime||'',hide:true},
 // Аудит полей (доработки 20.12.2026, П5)
 {key:'cpresp',label:'Ответственный за контрагента',type:'enum',w:200,val:r=>CPM[r.cp].resp?empName(CPM[r.cp].resp):'',hide:true},
 {key:'cpsvc',label:'Статус обслуживания контрагента',type:'enum',w:210,val:r=>CPM[r.cp].status||'',hide:true},
 {key:'how',label:'Как создан',type:'enum',w:130,val:r=>r.auto?'Автоматически':'Вручную',hide:true},
 {key:'fixw',label:'Причина исправления',type:'text',w:220,val:r=>r.fixWhy||'',hide:true},
 {key:'subat',label:'Отмечен сданным',type:'text',w:150,val:r=>r.subAt||'',hide:true}];
 return cols}
const repRowClass=r=>r.overdue||r.payOverdue?'overdue':r.status==='Не требуется'?'muted':'';
/* Доска отчётов: столбцы — статус сдачи (по умолчанию), ответственный, контрагент, вид отчёта, период, что сделать, орган, статус оплаты.
   Перенос в столбец статуса — то же, что действие в меню отчёта; перенос в столбец сотрудника меняет ответственного за отчёт (право «Назначать отчёты контрагентам», v87) */
function repKanban(){return {def:'status',by:['status','resp','cp','type','period','act','organ','paystatus','ovk'],
  order:{status:['К сдаче','В работе','Требует исправления','Сдан','Не требуется','—'],paystatus:['Не оплачено','Оплачено частично','Оплачено','Не требуется']},
  show:{status:()=>repWorkOn()?['К сдаче','В работе','Сдан']:['К сдаче','Сдан'],resp:()=>can('assign')?EMP.filter(e=>e.active&&CPS.some(c=>c.resp===e.id&&!c.archived)).map(e=>e.short):[]},
  drop(r,key,v,label){const bad=m=>toast(m,'alert',true);
    if(key==='resp'){if(!can('assign'))return bad('Нужно право «Назначать отчёты контрагентам»');if(r.superseded)return bad('Прежняя версия отчёта не меняется');
      const e=empByName(v);if(!e||!e.active)return bad('Выберите столбец работающего сотрудника');if(e.id===r.resp)return;
      const o=r.resp;r.resp=e.id;log('r',r.id,`Ответственный: ${empName(o)||'—'} → ${e.short}`,r.cp);refreshAll();return toast(`Ответственный за отчёт: ${e.short}, задача перешла к нему`,'user')}
    if(key!=='status')return bad('Перетаскиванием меняются статус сдачи и ответственный. Срок и сумма — в меню отчёта');
    const t=tR(r),st=t.payOnly?'—':r.status;if(r.superseded)return bad('Прежняя версия отчёта не меняется');if(t.payOnly)return bad('Это только оплата: отметьте её в меню «Отметить оплаченным»');
    if(!can('changeStatus'))return bad('Нет права менять статус');
    if(v==='В работе'&&!repWorkOn())return bad('Статус «В работе» выключен в учётной политике');
    if(v==='В работе'&&st==='К сдаче')return setStatus(r,'В работе');
    if(v==='Сдан'&&OPEN.has(st)){const w=subPayWhy(r);if(w)return bad(w);return submitDlg([r])}
    if(v==='Требует исправления'&&st==='Сдан')return setStatus(r,'Требует исправления');
    if(v==='Не требуется'&&!repFin(r)&&r.status!=='Не требуется')return repNaOne(r);
    bad(`Из «${st}» в «${label}» отчёт перевести нельзя${st==='Сдан'?': откат — в меню отчёта':''}`)}}}
function repGrid(host,id,rows,extra={}){
  return grid(host,Object.assign({id,kanban:repKanban(),cols:reportCols(extra),rows,title:'cp',noun:['отчёт','отчёта','отчётов'],rowClass:repRowClass,actions:reportActions,open:openReport,
    sort:{key:'due',dir:1},preset:S.preset,simulateLoad:extra.load,
    // Телефон: короткая карточка — 4 отчёта на экране вместо полутора (17.11.2026, «Меньше текста», ТЗ п. 9)
    mcard:(r,v)=>{const p=tR(r).payOnly,d=p?r.payDue:r.due,ov=p?r.payOverdue:r.overdue;
      return {keys:['cp','type','act','period','due','status','resp',...(p?['paydue','paystatus']:[])],
        sub:[v.has('type')?esc(repTitle(r)):'',v.has('period')?esc(r.plabel||''):'',v.has('due')&&d?`<span class="${ov?'red strong':''}">до ${fmtD(d).slice(0,5)}</span>`:'',v.has('resp')&&r.resp?esc(empName(r.resp)):''].filter(Boolean).join(' · '),
        right:(v.has('status')?(p?(tR(r).sum?scaleMini0('pay',r.payStatus,r):''):scaleMini0('rep',r.status,r)):'')+repQA1(r)}},
    bulk:(()=>{const a=can('changeStatus')?[{label:'Отметить сданными',icon:'send',run:(rs,done)=>{const ok=rs.filter(r=>OPEN.has(r.status)&&!tR(r).payOnly);if(!ok.length){toast('Среди выбранных нет отчётов, которые можно сдать','alert',true);return}if(ok.length===1&&subPayWhy(ok[0])){toast(subPayWhy(ok[0]),'lock',true);return}submitDlg(ok,done)}},{label:'Не требуется',icon:'ban',run:(rs,done)=>repNaDlg(rs,done)}]:[];
      // Доработки 05.12.2026: массовая смена ответственного — тем, кто может сменить его у одного отчёта
      if(can('assign'))a.push({label:'Сменить ответственного',icon:'user',run:(rs,done)=>repRespDlg(rs,done)});return a.length?a:null})(),
    empty:{icon:'ok',title:extra.emptyTitle||'Отчётов нет',text:extra.emptyText||''}},extra.cfg||{}));
}
// «Сдать» — not yet submitted reports that need submitting; «Уплатить» — not yet paid reports that need paying.
function actQ(r,q){if(q==='all')return true;const t=tR(r);if(r.status==='Не требуется'||r.superseded)return false;
  if(q==='sub')return !t.payOnly&&OPEN.has(r.status);return t.sum&&!clP(r)&&(r.sum==null||r.sum>0&&r.paid<r.sum)}
// Переключатель «Все / Сдать / Уплатить» со счётчиками — для панели над списком (cfg.lead); нажатие ловится на самом списке
function actqHtml(base,q){const rs=base();return `<div class="chipsel actq" id="actq" role="group" aria-label="Что нужно сделать">${[['all','Все'],['sub','Сдать'],['pay','Уплатить']].map(([k,l])=>`<button type="button" data-aq="${k}" class="${q===k?'on':''}" aria-pressed="${q===k}">${l}<span class="n">${rs.filter(r=>actQ(r,k)).length}</span></button>`).join('')}</div>`}
function actqBind(host){if(!host||host.dataset.aqb)return;host.dataset.aqb='1';host.addEventListener('click',e=>{const b=e.target.closest('[data-aq]');if(!b)return;e.stopPropagation();S.repAct=b.dataset.aq;renderPage()})}
function renderReports(body,tab,fresh){
  const vr=visReports();const[w0,w1]=weekRange();const month=ym(TODAY);
  if(tab==='waiting'&&!repConfOn())tab='all';
  if(['week','overdue','waiting','all'].includes(tab)){
    const c=counts();const subm=vr.filter(r=>r.status==='Сдан'&&!tR(r).payOnly&&r.subDate&&ym(r.subDate)===month).length;
    const toPay=vr.filter(r=>tR(r).sum&&r.sum>0&&r.payDue&&ym(r.payDue)===month);
    body.innerHTML=`${txNote()}<div class="plates">
      ${plate({id:'overdue',icon:'alert',color:c.overdue?'red':'green',label:'Просрочено',value:c.overdue,sub:'сдача или оплата',on:tab==='overdue'})}
      ${plate({id:'week',icon:'calendar',color:'yellow',label:'На этой неделе',value:c.week,sub:`${fmtD(w0).slice(0,5)}–${fmtD(w1).slice(0,5)}`,on:tab==='week'&&!!S.repWk})}
      ${repConfOn()?plate({id:'waiting',icon:'hourglass',color:'blue',label:'Ожидают подтверждения',value:c.waiting,sub:'сданы, ждут старшего бухгалтера',on:tab==='waiting'}):''}
      ${plate({id:'subm',icon:'ok',color:'green',label:'Сдано в этом месяце',value:subm,sub:ymLabel(month)})}
      ${plate({id:'sum',icon:'coins',color:'purple',label:'К уплате за '+MONTHS[+month.slice(5)-1],value:fmtM(toPay.reduce((a,r)=>a+r.sum,0),false),unit:'сом',sub:`оплачено ${fmtM(toPay.reduce((a,r)=>a+r.paid,0),false)}`})}
      ${depWho(S.me).length?plate({id:'dep',icon:'users',color:'blue',label:'Замещаю',value:vr.filter(r=>depRep(r)&&OPEN.has(r.status)).length,sub:'отчёты к сдаче',on:tab==='all'&&!!(GS['rep-all']&&GS['rep-all'].filters&&GS['rep-all'].filters.dep)}):''}
    </div>${tab==='overdue'&&rpBtn()?`<div class="row rp-bar"><span class="hint grow">Отчёты уже сданы и оплачены, но в платформе не отмечены?</span>${rpBtn()}</div>`:''}<div id="rg"></div>`;
    body.querySelector('.plates').onclick=e=>{const b=e.target.closest('[data-plate]');if(!b)return;const id=b.dataset.plate;
      // Плашка «На этой неделе» — фильтр вкладки «В этом месяце» по сроку сдачи или оплаты на этой неделе; повторное нажатие снимает его
      if(id==='dep'){const w=depWho(S.me).map(x=>empName(x)),g=GS['rep-all']&&GS['rep-all'].filters;go('reports','all',tab==='all'&&g&&g.dep?{}:{dep:{type:'enum',vals:w},status:{type:'enum',vals:[...OPEN]}});return}
      if(id==='week'){S.repWk=!(tab==='week'&&S.repWk);if(tab==='week')renderPage();else go('reports','week');return}
      if(['overdue','waiting'].includes(id))go('reports',id);
      if(id==='subm')go('reports','all',{status:{type:'enum',vals:['Сдан']},sub:{type:'date',from:month+'-01',to:lastDay(month)}});
      if(id==='sum')go('reports','all',{paydue:{type:'date',from:month+'-01',to:lastDay(month)}})};
    let rows,extra={load:fresh};
    if(tab!=='week')S.repWk=false;
    if(tab==='week'){const wk=!!S.repWk;rows=()=>visReports().filter(r=>inMonth(r)&&(!wk||inWeek(r,w0,w1)));extra.emptyTitle=wk?'На этой неделе всё сдано и оплачено':'В этом месяце всё сдано и оплачено';
      // Сортировка от ближайшего срока, без группировки (сохранённый вид пользователя остаётся)
      extra.cfg={sort:{key:'due',dir:1},ordered:true};
      const ta=$('#tabs a[href="#reports.week"]');if(ta)ta.onclick=()=>{if(S.repWk){S.repWk=false;if(S.tab==='week'){renderPage();return false}}}}
    if(tab==='overdue'){rows=()=>visReports().filter(r=>r.overdue||r.payOverdue);extra.emptyTitle='Просрочек нет';extra.emptyText='Все отчёты сданы и оплачены в срок.'}
    if(tab==='waiting'){rows=()=>repWaitList();extra.waiting=true;extra.emptyTitle='Нет отчётов, ожидающих подтверждения';if(can('repConfirm'))extra.cfg={bulk:[{label:'Подтвердить',icon:'check',run:(rs,done)=>repConfDlg(rs,done)}]}}
    if(tab==='all'){rows=()=>visReports()}
    const base=rows;const q=S.repAct||'all';rows=()=>base().filter(r=>actQ(r,q));
    // Доработки 29.11.2026, п. 3: «Все / Сдать / Уплатить» — в панели над списком, в одном ряду с «Таблица / Карточки / Доска»
    extra.cfg=Object.assign(extra.cfg||{},{lead:()=>actqHtml(base,q)});actqBind($('#rg',body));
    repGrid($('#rg',body),'rep-'+tab,rows,extra);
    return;
  }
  if(tab==='months')return rmRender(body,fresh);
  if(tab==='matrix')return renderMatrix(body);
  if(tab==='calendar')return renderCalendar(body);
}
function renderMatrix(body){
  const types=RT.filter(t=>ORG.types[t.id]&&ORG.types[t.id].on);
  const q=norm(S.search);const cps=visCps(false,'reports').filter(c=>!q||norm(c.name).includes(q)||c.inn.includes(q));
  const ca=can('assign');
  // Доработки 03.12.2026, П5: после окна контрагента и назначения сетка остаётся на том же месте прокрутки
  const sc=S.mxSc;
  body.innerHTML=`<div class="note">${ic('info')}<span>Галочка назначает отчёт контрагенту: окно спросит, с текущего или с прошлого периода создавать отчёты. Снятая — завершает назначение: окно спросит, какие уже созданные отчёты убрать; сданные отчёты остаются. Заштрихованные ячейки не подходят по режиму или форме собственности.${ca?'':' <b>У вас нет права назначать отчёты.</b>'}</span></div>
  <div class="mx"><table><thead><tr><th>Контрагент · режим</th>${types.map(t=>`<th title="${esc(t.name)}">${esc(t.short)}</th>`).join('')}</tr></thead><tbody>${cps.map(c=>`<tr><th><button type="button" class="mx-cp" data-mxcp="${c.id}" title="${esc(c.name)} — открыть контрагента">${esc(c.name)}</button><div class="faint" style="font-weight:450;font-size:11.5px">${esc(c.regime||'режим не указан')}</div></th>${types.map(t=>{const a=c.assign.find(a=>a.t===t.id&&!a.to);const why=compatible(t,c);return `<td class="${why&&!a?'na tip-h':''}" ${why&&!a?`data-mxw="${t.id}" data-mxc="${c.id}"`:`title="${esc(why||t.name)}"`}><input type="checkbox" data-cp="${c.id}" data-t="${t.id}" ${a?'checked':''} ${(!ca||(why&&!a))?'disabled':''} aria-label="${esc(t.short)} — ${esc(c.name)}">${a?mxPlChip(c,t):''}</td>`}).join('')}</tr>`).join('')}</tbody>
  <tfoot><tr><th>Назначено</th>${types.map(t=>`<td>${cps.filter(c=>c.assign.some(a=>a.t===t.id&&!a.to)).length}</td>`).join('')}</tr></tfoot></table></div>`;
  {const mx=$('.mx',body);if(mx){if(sc){mx.scrollLeft=sc[0];mx.scrollTop=sc[1]}mx.onscroll=()=>{S.mxSc=[mx.scrollLeft,mx.scrollTop]}}}
  // П5: название контрагента — окно контрагента на «Основном»; П2: заштрихованная ячейка — развёрнутая причина (наведение на ПК, нажатие на телефоне)
  body.onclick=e=>{const n=e.target.closest('[data-mxcp]');if(n){openCp(CPM[+n.dataset.mxcp],'main');return}
    const pb=e.target.closest('[data-mxpl]');if(pb){mxPlPop(pb,CPM[+pb.dataset.mxc],T[pb.dataset.mxpl]);return}
    const w=e.target.closest('[data-mxw]');if(!w)return;const t=T[w.dataset.mxw],c=CPM[+w.dataset.mxc],h=compatHelp(t,c);if(!h)return;
    openPop(w,`<div class="tip-t mx-tip"><b>Внимание:</b> «${esc(t.short)}» контрагенту «${esc(c.name)}» не назначается.<br>${esc(h.why)}<br><b>Что сделать:</b> ${esc(h.todo)}</div>`)};
  body.onchange=e=>{const x=e.target;if(!x.dataset.cp)return;const c=CPM[+x.dataset.cp],t=T[x.dataset.t];
    if(x.checked&&t.active===false){x.checked=false;return toast('Вид отключён администратором платформы: новые назначения недоступны','alert',true)}
    // Разовый вид и внутренняя отчётность — сразу, как раньше; остальные — окно «С какого периода создавать отчёты?» (доработки 03.12.2026)
    if(x.checked&&(t.oneOff||perOwn(t))){assignTypes(c,[t.id]);toast(`${t.short} назначен: ${c.name}`);refreshAll()}
    else if(x.checked){x.checked=false;mxAsgDlg(c,t,()=>{})}
    else{x.checked=true;unassignDlg(c,[t.id])}};
}
// Вкладка «Календарь» — общий календарь (доработки 29.11.2026): виды, фильтры, срез дня сбоку с той же таблицей отчётов
function renderCalendar(body){return calRender(body,'rep')}

/* ── Report actions ── */
function reportActions(r){
  const t=tR(r),st=t.payOnly?'—':r.status,cs=can('changeStatus');const no='Нет права менять статус';const it=[];
  it.push({label:'Открыть карточку',icon:'file',run:()=>openReport(r)});
  // Окно вида отчёта из справочника: описание, налоги, «Статья НК» и «Закон» (просьба заказчика 01.12.2026)
  if(T[r.t])it.push({label:'Подробнее о виде отчёта',icon:'info',run:()=>typeSettingsDlg(T[r.t])});
  // Прежняя версия после «Создать уточнённый» не меняется: к ней можно только прикрепить файл (решение заказчика 30.10.2026, Б-7 «А»)
  if(r.superseded){if(feat('files')&&can('filesUpload'))it.push({label:'Прикрепить файл',icon:'clip',run:()=>fileDlg(r)});if(st==='Сдан')it.push({sep:true},repBackItem(r,st));return it}
  if(OPEN.has(st)){const w=subPayWhy(r);it.push({label:'Отметить сданным',icon:'send',disabled:!cs||!!w,reason:!cs?no:w,run:()=>submitDlg([r])})}
  if(st==='К сдаче'&&repWorkOn())it.push({label:'Взять в работу',icon:'clock',disabled:!cs,reason:!cs&&no,run:()=>setStatus(r,'В работе')});
  if(repWait(r)){const why=repConfWhy(r);it.push({label:'Подтвердить',icon:'check',sub:'Сдача проверена старшим бухгалтером',disabled:!!why,reason:why,run:()=>repConfDlg([r])},{label:'На исправление',icon:'refresh',danger:true,sub:'Вернуть ответственному с причиной',disabled:!!why,reason:why,run:()=>repFixDlg(r)})}
  if(st==='Сдан')it.push({label:'Орган не принял',icon:'alert',sub:'Статус «Требует исправления»',disabled:!cs,reason:no,run:()=>setStatus(r,'Требует исправления')});
  if(OPEN.has(r.status)&&!t.payOnly)it.push({label:'Изменить срок',icon:'calendar',disabled:!can('repDue'),reason:'Нужно право «Изменять срок отчёта»',run:()=>dueEditDlg(r)});
  if(t.sum&&r.status!=='Не требуется')it.push({label:'Указать сумму',icon:'coins',disabled:!can('changeSum')||!!mcRep(r),reason:!can('changeSum')?'Нет права менять сумму':mcRep(r),run:()=>sumDlg(r)});
  if(feat('taxpay')&&t.sum&&r.sum>0&&r.paid<r.sum&&r.status!=='Не требуется'){const ok=r.money&&r.money.s==='ok';
    it.push({label:'Принять деньги',icon:'download',sub:'Поступление от контрагента под этот отчёт',disabled:!can('money'),reason:'Нет права на учёт денег',run:()=>recvDlg(r)});
    it.push({label:'Отметить оплаченным',icon:'wallet',sub:ok?'':`Денег контрагента не хватает${r.money&&r.money.n?': '+som(r.money.n):''} — или «Оплатил контрагент сам»`,disabled:!can('money'),reason:'Нет права на учёт денег',run:()=>payDlg(r)});
    it.push({label:'Напомнить в WhatsApp',icon:'chat',run:()=>waDlg({r})})}
  if(feat('files')&&can('filesUpload'))it.push({label:'Прикрепить файл',icon:'clip',run:()=>fileDlg(r)});
  if(st==='Сдан')it.push({label:'Создать уточнённый',icon:'repeat',disabled:!cs,reason:!cs&&no,run:()=>createRevision(r)});
  it.push({sep:true});
  // Доработки 05.12.2026, П2: полной шкалы в карточке нет — откаты в «Действиях»: сдача (любой статус с шагом назад) и последняя оплата
  if(!t.payOnly&&scBack('rep',r.status,r))it.push(repBackItem(r,r.status));
  if(feat('taxpay')&&t.sum){const pb=scBack('pay',r.payStatus,r);if(pb)it.push({label:'Отменить последнюю оплату',icon:'history',sub:'Откат оплаты; или «Удалить» в окне оплаты',disabled:!can('rollback')||!!pb.no,reason:!can('rollback')?'Нужно право «Откат статусов»':pb.no||'',run:()=>rollbackDlg('pay',r.id,pb)})}
  if(r.cl&&maOwner())it.push({label:'Отменить закрытие',icon:'history',sub:'Вернуть прежние статусы сдачи и оплаты',disabled:!!mcRep(r),reason:mcRep(r),run:()=>rpDlg({undo:true,ids:[r.id]})});
  if(r.status!=='Не требуется'&&!repFin(r)&&!clP(r))it.push({label:'Не требуется',icon:'ban',disabled:!cs,run:()=>repNaOne(r)});
  return it;
}
function repBackItem(r,st){const bk=scBack('rep',st,r);return {label:bk===REP_MK.wait?'Снять подтверждение':st==='Не требуется'?'Снять «Не требуется»':`Откатить в «${bk&&!bk.no?bk:'—'}»`,icon:'history',disabled:!can('rollback')||!bk||!!bk.no,reason:!can('rollback')?'Нужно право «Откат статусов»':bk&&bk.no?bk.no:'',run:()=>rollbackDlg('rep',r.id,bk)}}
const canRecv=r=>feat('taxpay')&&can('money')&&tR(r).sum&&r.sum>0&&r.paid<r.sum&&r.status!=='Не требуется'&&!r.superseded&&(!CPM[r.cp].archived||taxLeft(r)>0);
function recvDlg(r){const amt=Math.max(0,r.sum-Math.max(r.paid,r.recv||0));inDlg(CPM[r.cp],null,{r:r.id,amt:amt||r.sum-r.paid})}
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-recv]');if(!b)return;e.stopPropagation();e.preventDefault();recvDlg(REPORTS.find(r=>r.id===+b.dataset.recv))},true);
