'use strict';
// Модуль «Главная»
/* ═════════════ Главная ═════════════ */
// Доработки 29.11.2026, п. 1: на ПК число — в одном ряду с названием, описание (sub) — подсказкой при наведении (#pl-tip, shell.js); wide — плашка на две колонки (длинная сумма)
function plate({icon,color,label,value,unit,sub,on,id,wide}){return `<button class="plate ${on?'on':''} ${wide?'pl-w':''}" data-plate="${id}"><span class="pl-top"><span class="pl-dot ${color}">${ic(icon)}</span>${esc(label)}</span><span class="pl-val">${value}${unit?`<small>${unit}</small>`:''}</span>${sub?`<span class="pl-sub">${sub}</span>`:''}</button>`}
function homeTabs(){return [{id:'today',label:'Сводка',icon:'home'},feat('fee')&&can('fee')?{id:'analytics',label:'Аналитика',icon:'chart'}:null,can('staffStats')?{id:'act',label:'Активность',icon:'users'}:null]}
function renderHome(body,tab){
  if(tab==='analytics')return renderAnalytics(body);
  if(tab==='act')return renderHomeAct(body);
  const u=me();const vr=visReports();const[w0,w1]=weekRange();
  // Как в плашке «На этой неделе» вкладки «В этом месяце»: у приостановленных контрагентов сроков нет, у отчётов «Уплата» сдавать нечего, оплатить можно только указанную сумму
  const live=r=>!CPM[r.cp].paused;
  const ovRep=vr.filter(r=>r.overdue),ovPay=vr.filter(r=>r.payOverdue);
  const wkSub=vr.filter(r=>live(r)&&!tR(r).payOnly&&OPEN.has(r.status)&&r.due>=w0&&r.due<=w1),wkPay=vr.filter(r=>live(r)&&feat('taxpay')&&['Не оплачено','Оплачено частично'].includes(r.payStatus)&&r.sum>0&&r.payDue>=w0&&r.payDue<=w1);
  const waiting=repWaitList();
  const myTasks=feat('tasks')?allTasks().filter(t=>isMine(t.exec)&&taskOpen(t)&&t.date<=TODAY):[];
  const d=D(TODAY);
  // 17.11.2026 («Меньше текста», ТЗ п. 9): без «Вы видите всю организацию» и дат недели (они в плашке); у сотрудника — метка «Только мои»
  let h=`<div class="hello"><span>Сегодня <b>${d.getUTCDate()} ${MONTHS_G[d.getUTCMonth()]}, ${DOW[d.getUTCDay()]}</b></span>${seeAll('reports')?'':`<span class="tag" title="Вы видите только своих контрагентов и свои отчёты">Только мои</span>`}${isWeekend()?`<span class="faint">выходной ${tipI(`Показана ближайшая рабочая неделя: ${fmtD(w0).slice(0,5)}–${fmtD(w1).slice(0,5)}`)}</span>`:''}</div>`;
  // Организация без контрагентов: та же сводка с нулями и одна строка-подсказка
  if(!CPS.length)h+=`<div class="note fe-note">${ic('building')}<span class="grow">Добавьте контрагентов, чтобы здесь появились сроки и суммы.</span>${can('createCp')||can('cpImport')?`<button class="btn cta sm" data-goto="cps.all">${ic('plus','sm')}Перейти к контрагентам</button>`:''}</div>`;
  // п. 1: «Должники по обслуживанию» — плашкой в общем ряду вместо отдельного блока внизу «Главной»; нажатие — список «Должники»
  const deb=feat('fee')&&can('fee')?visCps(true).filter(c=>c.feeDebt>0):null;
  h+=`<div class="plates">
   ${plate({id:'ovr',icon:'alert',color:ovRep.length?'red':'green',label:'Просрочено отчётов',value:ovRep.length,sub:ovRep.length?'срок прошёл, отчёт не сдан':'всё сдано в срок'})}
   ${feat('taxpay')?plate({id:'ovp',icon:'wallet',color:ovPay.length?'red':'green',label:'Просрочено оплат',value:ovPay.length,sub:ovPay.length?som(ovPay.reduce((a,r)=>a+r.sum-r.paid,0))+' не оплачено':'долгов в бюджет нет'}):''}
   ${plate({id:'wks',icon:'send',color:'yellow',label:'Сдать на этой неделе',value:wkSub.length,sub:'до '+fmtD(w1)})}
   ${feat('taxpay')?plate({id:'wkp',icon:'coins',color:'yellow',label:'Оплатить на этой неделе',value:wkPay.length,sub:som(wkPay.reduce((a,r)=>a+r.sum-r.paid,0))}):''}
   ${repConfOn()?plate({id:'wait',icon:'hourglass',color:'blue',label:'Ожидают подтверждения',value:waiting.length,sub:can('repConfirm')?'сданы, ждут вашего подтверждения':'сданы, ждут старшего бухгалтера'}):''}
   ${feat('tasks')&&can('tasksConfirm')?(()=>{const pd=allTasks().filter(t=>taskPend(t)&&!isMine(t.exec));return plate({id:'tpend',icon:'hourglass',color:pd.length?'purple':'green',label:'Ждут подтверждения',value:pd.length,sub:pd.length?'выполненные задачи сотрудников':'подтверждать нечего'})})():''}
   ${kMissOk()?(()=>{const k=kMissCnt();return plate({id:'kmiss',icon:'gauge',color:k.n?(k.over?'red':'yellow'):'green',label:'Не заполнены показатели',value:k.n,sub:k.n?(k.over?'контрагентов, есть просроченные месяцы':'контрагентов, срок ещё не прошёл'):'всё внесено'})})():''}
   ${feat('tasks')?plate({id:'tsk',icon:'task',color:'purple',label:'Мои задачи на сегодня',value:myTasks.length,sub:myTasks.filter(t=>t.date<TODAY).length?myTasks.filter(t=>t.date<TODAY).length+' просрочено':'включая просроченные'}):''}
   ${deb?plate({id:'deb',icon:'wallet',color:deb.length?'orange':'green',label:'Должники по обслуживанию',value:fmtM(deb.reduce((a,c)=>a+c.feeDebt,0),false),unit:'сом',sub:deb.length?`${deb.length} ${plural(deb.length,'контрагент','контрагента','контрагентов')} с долгом за обслуживание${deb.some(c=>c.archived)?`, в архиве ${deb.filter(c=>c.archived).length}`:''}`:'долгов за обслуживание нет',wide:true}):''}
  </div>`;
  // Доработки 29.11.2026 и замечания к v173: календарь первым; под ним две половины — «Ждут моих действий» и «Статистика» (реагирует на выбранный в календаре день или период)
  h+=`<div class="box home-cal"><h3>Календарь<span class="grow"></span></h3><div id="home-cal"></div></div>`;
  h+=`<div class="home-row">${homeActHtml()||`<div class="box home-act"><h3>Ждут моих действий</h3><div class="cal-empty">${ic('ok')}<span>Сейчас ничего не ждёт ваших действий.</span></div></div>`}<div class="box home-stats" id="home-stats"></div></div>`;
  body.innerHTML=h;
  // ПК: строка «Сегодня …» — в ряд с вкладками, слева (замечания к v174: верх «Главной» компактнее)
  // Замечания 29.11.2026 к v176: на ПК строки «Сегодня …» нет — дата, день недели и время в верхней панели; «Только мои» — строкой под панелью
  if(!isMobile()){const hl=$('.hello',body),tl=$('.tabrow .tr-l');if(hl){const tg=$('.tag',hl);hl.remove();if(tg&&tl){tl.innerHTML='';const w=document.createElement('div');w.className='hello in-tabs';w.appendChild(tg);tl.appendChild(w)}}}
  calRender($('#home-cal',body),'home');
  calStatsRender($('#home-stats',body),'home');
  body.onclick=e=>{let b;if(e.target.closest('.calw,.home-stats'))return;
    if(b=e.target.closest('[data-plate]')){const id=b.dataset.plate;
      if(id==='ovr')go('reports','overdue',{ovk:{type:'enum',vals:['Сдача','Сдача и оплата']}});if(id==='ovp')go('reports','overdue',{ovk:{type:'enum',vals:['Оплата','Сдача и оплата']}});
      if(id==='wks')go('reports','week',{status:{type:'enum',vals:['К сдаче','В работе','Требует исправления']},due:{type:'date',from:w0,to:w1}});if(id==='wkp')go('reports','week',{paystatus:{type:'enum',vals:['Не оплачено','Оплачено частично']},paydue:{type:'date',from:w0,to:w1},sum:{type:'num',from:0.01}});
      if(id==='wait')go('reports','waiting');if(id==='kmiss')go('kpi','missing');if(id==='tpend'){go('tasks',can('tasksAll')?'all':'mine',{status:{type:'enum',vals:['На подтверждении']}});return}if(id==='deb'){go('cps','debtors');return}if(id==='tsk'){S.taskView='day';go('tasks','mine',{date:{type:'date',from:null,to:TODAY},open:{type:'enum',vals:['Да']}})}return}
    if(b=e.target.closest('[data-hact]')){homeActRun(b.dataset.hact);return}
    if(b=e.target.closest('[data-hmore]')){S.homeActAll=!S.homeActAll;renderPage();return}
    if(b=e.target.closest('[data-goto]')){const[a,t]=b.dataset.goto.split('.');go(a,t);return}
    if(b=e.target.closest('[data-rep]')){openReport(REPORTS.find(r=>r.id===+b.dataset.rep));return}
    if(b=e.target.closest('[data-task]')){openTask(allTasks().find(t=>t.id===b.dataset.task));return}
  };
  body.onkeydown=e=>{if(e.key==='Enter'&&e.target.matches('.li'))e.target.click()};
}


/* «Ждут моих действий» (доработки 29.11.2026): что вернули мне, что ждёт моего подтверждения, остановленные повторы моих задач. Пусто — блока нет */
function homeActList(){const out=[];
  // Предложения ИИ и принятые тексты клиентам (доработки 25.12.2026, П6 и П11)
  aiWaitList().forEach(p=>out.push({k:'a'+p.id,icon:AI_KIND[p.kind].i,color:'yellow',t1:p.title,t2:aiWaitTxt(p),d:p.at.slice(0,10)}));
  visReports().filter(r=>isMine(r.resp)&&r.status==='Требует исправления'&&!r.superseded).forEach(r=>out.push({k:'r'+r.id,icon:'refresh',color:'red',t1:`${repTitle(r)} · ${CPM[r.cp].name}`,t2:'Отчёт вернули на исправление',d:r.due}));
  if(feat('tasks')){allTasks().filter(t=>isMine(t.exec)&&t.status==='На доработке').forEach(t=>out.push({k:'t'+t.id,icon:'refresh',color:'red',t1:t.title,t2:'Задачу вернули на доработку'+(t.rework?': '+t.rework:''),d:t.date}));
    allTasks().filter(t=>taskPend(t)&&!taskConfWhy(t)).forEach(t=>out.push({k:'t'+t.id,icon:'hourglass',color:'purple',t1:t.title,t2:`Ждёт вашего подтверждения · выполнил ${empName(t.exec)||'—'}`,d:t.doneAt||t.date}));
    if(typeof TSER!=='undefined')TSER.filter(s=>s.state==='Остановлена'&&(s.by===S.me||isMine(s.tpl.exec))).forEach(s=>out.push({k:'s'+s.id,icon:'repeat',color:'orange',t1:s.tpl.title,t2:'Повтор остановлен'+(s.why?': '+s.why:''),d:s._ua||''}))}
  if(repConfOn()&&can('repConfirm'))repWaitList().filter(r=>!(typeof tgConfOwn==='function'&&tgConfOwn(r))&&!CPM[r.cp].archived).forEach(r=>out.push({k:'r'+r.id,icon:'hourglass',color:'blue',t1:`${repTitle(r)} · ${CPM[r.cp].name}`,t2:`Сдан, ждёт вашего подтверждения · ${empName(r.resp)||'—'}`,d:r.subAt||r.due}));
  return out}
function homeActHtml(){const l=homeActList();if(!l.length)return '';const all=!!S.homeActAll,show=all?l:l.slice(0,5);
  return `<div class="box home-act"><h3>Ждут моих действий<span class="pill sm">${l.length}</span><span class="grow"></span>${l.length>5?`<button class="linkbtn" data-hmore style="text-transform:none;letter-spacing:0;font-size:12.5px">${all?'Свернуть':'Показать все'}</button>`:''}</h3><div class="list">${show.map(x=>`<div class="li" data-hact="${x.k}" tabindex="0"><span class="pl-dot ${x.color}">${ic(x.icon)}</span><div class="grow"><div class="t1">${esc(x.t1)}</div><div class="t2">${esc(x.t2)}</div></div></div>`).join('')}</div></div>`}
function homeActRun(k){const id=k.slice(1);if(k[0]==='a')return aiPropOpen(AI_PROPS.find(p=>p.id===id));if(k[0]==='r')return openReport(REPORTS.find(r=>r.id===+id));if(k[0]==='t')return openTask(allTasks().find(t=>t.id===id));if(k[0]==='s')return calSerDlg(TSER.find(s=>s.id===id))}
