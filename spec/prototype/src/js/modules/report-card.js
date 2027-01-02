'use strict';
// Карточка отчёта
/* ── Report card ── */
// Строки суммы по ставкам в карточке отчёта: ставка, выручка и налог
function linesKv(r){const ls=(r.lines||[]).filter(l=>l.rev!=null||l.tax!=null);if(!ls.length)return '';
  return `<div class="ln-kv"><span class="k">Строки по ставкам</span><span class="v">${ls.map(l=>`<span class="ln-row"><span>${esc(l.label)}</span><span class="tnum">${l.rev!=null?`выручка ${som(l.rev)} · `:''}налог <b>${som(l.tax||0)}</b></span></span>`).join('')}</span></div>`}
// Файлы контрагента, прикреплённые к отчёту ссылкой (доработки 16.11.2026, блок 2, пункт 9): «также в файлах контрагента» и «Открепить»
function rcLinked(r){const id='rc-'+r.id,lk=(r.lk||[]).filter(n=>!fFeeHid(r.cp,n));return lk.map((f,i)=>`<div class="row" data-fview="${id}" data-fvn="${esc(f)}" title="Открыть просмотр">${ic('link','sm')}<span class="grow">${esc(f)}${gdMark(f)}${fNoteHtml(r.cp,f)}</span>${can('filesUpload')?`<button class="icon-btn sm" data-fed="${id}:l${i}" title="Изменить файл: название, примечание, замена" aria-label="Изменить ${esc(f)}">${ic('edit','sm')}</button>`:''}${can('changeStatus')?`<button class="btn sm ghost" data-funl="${id}:${r.lk.indexOf(f)}" title="Убрать файл из отчёта: в файлах контрагента он останется" aria-label="Открепить ${esc(f)}">${ic('x','sm')}Открепить</button>`:''}</div>`).join('')}
function openReport(r){
  if(!r)return;
  openModal({size:'mid',live:true,render:m=>{
    r=REPORTS.find(x=>x.id===r.id)||r;const t=tR(r),c=CPM[r.cp];const sch=schedule(r);
    const versions=REPORTS.filter(x=>x.cp===r.cp&&x.t===r.t&&x.pkey===r.pkey&&samePl(x,r.pl)).sort((a,b)=>a.ver-b.ver);
    const hist=HIST.filter(h=>h.ent==='r'&&h.id===r.id).sort((a,b)=>a.at<b.at?1:-1);
    const steps=repSteps(r),g=k=>steps.find(s=>s.k===k),hi=steps.find(s=>s.b&&!s.b.why),first=steps.find(s=>!s.done),rb=s=>repStepBtn(r,s,hi,first);
    const sS=g('sub'),sC=g('conf');

    // Блок сумм вверху карточки — в том же порядке, что столбцы списка (решение заказчика 25.10.2026)
    // Доработки 05.12.2026 (замечание заказчика к v195): кнопки «Указать сумму», «Принять», «Оплатить» — в плитках сумм, отдельной линии денежных шагов нет
    const sums=feat('taxpay')&&t.sum&&r.status!=='Не требуется'?`<div class="box sums4"><div class="sm4"><span class="k">К уплате</span><b class="tnum">${g('sum')?g('sum').st:r.sum==null?'<span class="faint">не указана</span>':som(r.sum)}</b>${r.auto?`<span class="tag">${ic('repeat','sm')} повторяющаяся</span>`:''}${rb(g('sum'))}</div><div class="sm4"><span class="k">Получено</span><b class="tnum ${r.sum>0&&r.got>=r.sum?'green':''}">${repOpLink(r,'in',som(r.got||0))}</b>${rb(g('got'))}</div><div class="sm4"><span class="k">Оплачено</span><b class="tnum">${clP(r)&&r.sum==null&&!r.paid?'<span class="green">Оплачено</span>':repOpLink(r,'pay',som(r.paid))}</b>${r.selfPaid?`<span class="faint">оплатил контрагент сам: ${som(r.selfPaid)}</span>`:''}${clP(r)&&(r.sum!=null||r.paid)?`<span class="pill green sm">${ic('check')}Оплачено</span>`:''}${r.sum!=null&&r.paid>r.sum?`<span class="tag yellow">+${fmtM(r.paid-r.sum)} пеня/переплата</span>`:''}${r.overSelf>0?`<span class="faint">Переплата контрагента в бюджет: ${som(r.overSelf)}</span>`:''}${rb(g('pay'))}</div><div class="sm4"><span class="k">Осталось</span><b class="tnum ${r.payOverdue?'red':''}">${som(Math.max(0,Math.round(((r.sum||0)-r.paid)*100)/100))}</b>${r.payOverdue?`<span class="pill red sm">${ic('alert')}срок оплаты прошёл</span>`:''}</div></div>`:'';
    return {title:`${esc(t.name)}${r.pl?` <span class="tag" style="font-size:12px;vertical-align:3px" title="Место учёта">${esc(plArea(repUgns(r)))}</span>`:''} ${actPill(t.act)}${r.ver?` <span class="tag blue" style="font-size:12px;vertical-align:3px">уточнённый ${r.ver}</span>`:''}`,sub:`<button class="linkbtn" id="rc-cp">${esc(c.name)}</button> · ${esc(r.phuman)} · ${esc(t.organ)}${T[r.t]?` <button type="button" class="icon-btn sm tipi-a tip-hv" id="rc-type" data-tip="${esc('Подробнее о виде отчёта'+(t.sum&&(t.pays||[]).length?'\nЧто уплачивается: '+paysTxt(t):''))}" aria-label="Подробнее о виде отчёта">${ic('help','sm')}</button>`:t.sum&&(t.pays||[]).length?` ${tipI('Что уплачивается: '+paysTxt(t))}`:''}`,
    body:`${stLine('r'+r.id,'',[
        t.payOnly?(feat('taxpay')&&r.payDue&&r.payStatus!=='Оплачено'&&r.status!=='Не требуется'&&r.payStatus!=='Не требуется'?dueBit(r.payDue,r.payOverdue,'','оплата до'):''):OPEN.has(r.status)&&sS?`<b class="rc-st ${sS.cls||''}">${esc(stl(r.status))}</b>${dueBit(r.due,r.overdue,r.dueManual?(r.due!==dueLaw(r)?`вручную, по закону ${fmtD(dueLaw(r)).slice(0,5)}`:''):r.due!==r.dueBase?`перенос с ${fmtD(r.dueBase).slice(0,5)}`:'')}${rb(sS)}`:clS(r)?`${ic('check','sm')}<span>Сдан</span>`:r.subDate&&!OPEN.has(r.status)?`${ic(r.status==='Сдан'?'check':'send','sm')}<span>${r.status==='Сдан'?'Сдан':'сдан'} ${fmtD(r.subDate)}</span>`:dueBit(r.due,r.overdue,r.dueManual?(r.due!==dueLaw(r)?`вручную, по закону ${fmtD(dueLaw(r)).slice(0,5)}`:''):r.due!==r.dueBase?`перенос с ${fmtD(r.dueBase).slice(0,5)}`:''),
        sC&&r.status==='Сдан'?`${ic(sC.done?'check':'hourglass','sm')}<span class="${sC.done?'green':''}">${sC.st}</span>${rb(sC)}`:'',
        `${ic('user','sm')}<span>${esc(empName(r.resp)||'—')}${depTag(depRep(r))}</span>${can('assign')&&!r.superseded?`<button type="button" class="linkbtn" id="rc-resp">сменить</button>`:''}`])}${sums}${repOpsBox(r)}${subPayNote(r,false)}${r.cl?`<div class="note">${ic('check')}<span>Закрыл владелец без проверки: ${esc(empName(r.cl.by)||'—')}, ${fmtDT(r.cl.at)}. Причина: ${esc(r.cl.why)}</span></div>`:''}${r.naWhy&&r.status==='Не требуется'?`<div class="note">${ic('info')}<span>${esc(r.naWhy)}</span></div>`:''}${r.status==='Требует исправления'?repConfBox(r):''}${repInfoHtml(r)}
    <div class="box"><div class="kv">
      ${r.pl?(p=>`<div><span class="k">Место учёта${tipI('Отчёт обособленного подразделения: сдаётся в УГНС этого района отдельно от основного места (НК КР ст. 100 ч. 6, ст. 114)')}</span><span class="v">${esc(ugnsLabel(repUgns(r)))}${p&&p.name?` · ${esc(p.name)}`:''}</span></div>`)(plOf(r)):''}
      ${r.p&&r.p.d?dTermKv(r):''}
      ${t.payOnly||OPEN.has(r.status)?'':`<div><span class="k">Срок сдачи</span><span class="v">${fmtD(r.due)}</span></div>`}
      ${t.sum?`${sums?'':`<div><span class="k">Сумма к уплате</span><span class="v strong tnum">${r.sum==null?'<span class="faint">не указана</span>':g('sum')?g('sum').st:som(r.sum)}${r.auto?` <span class="tag">${ic('repeat','sm')} повторяющаяся</span>`:''}${rb(g('sum'))}</span></div>`}${linesKv(r)}
      ${feat('taxpay')&&!(t.payOnly&&r.payStatus!=='Оплачено')?`<div><span class="k">Срок оплаты</span><span class="v ${r.payOverdue?'red strong':''}">${fmtD(r.payDue)}</span></div>
      <div><span class="k">Деньги контрагента</span><span class="v">${moneyHtml0(r)}</span></div>`:''}`:''}
    </div>${sfPeniNote(r)}<details class="rc-det"><summary>Подробности</summary><div class="kv"><div><span class="k">ИНН</span><span class="v mono">${c.inn}</span></div><div><span class="k">Код формы · периодичность</span><span class="v">${esc(t.code)} · ${esc(perTxt(tFor(r)))}</span></div>${rateOf(r)?`<div><span class="k">Ставка</span><span class="v">${esc(rateOf(r))}</span></div>`:''}${sfTypeIds().includes(t.id)&&sfState(c)?`<div><span class="k">Тариф Соцфонда</span><span class="v">${sfPill(sfState(c).cur,1)}${(sfState(c).cur&&sfCapTxt(sfState(c).cur,r.pkey))?` ${tipI(`Взносы не начисляются на часть зарплаты выше предельной базы (${sfCapTxt(sfState(c).cur,r.pkey)}) — предел периода отчёта`)}`:''}</span></div>`:''}${c.ugns?`<div><span class="k">УГНС</span><span class="v">${esc(ugnsLabel(c.ugns))}</span></div>`:''}${auditKv(r)}</div></details></div>
    ${t.sum&&sch.length>1?`<div class="box"><h3>График оплаты · ${sch.length} платежа</h3><table class="mini"><thead><tr><th>Срок</th><th class="num">Сумма</th><th class="num">Оплачено</th><th>Статус</th></tr></thead><tbody>${sch.map(s=>`<tr><td class="${s.paid<s.amount&&s.due<TODAY?'red strong':''}">${fmtD(s.due)}</td><td class="num">${fmtM(s.amount)}</td><td class="num">${fmtM(s.paid)}</td><td>${pill(s.paid>=s.amount?'Оплачено':s.paid>0?'Оплачено частично':'Не оплачено',PST)}</td></tr>`).join('')}</tbody></table></div>`:''}
    ${versions.length>1?`<div class="box"><h3>Версии</h3><table class="mini"><tbody>${versions.map(v=>`<tr class="clk" data-ver="${v.id}"><td>${v.ver?'Уточнённый '+v.ver:'Первичный'}${v.id===r.id?' <span class="tag">открыт</span>':''}</td><td>${pill(repStKey(v),ST)}</td><td class="num">${v.sum==null?'—':fmtM(v.sum)}</td></tr>`).join('')}</tbody></table></div>`:''}
    ${feat('files')?`<div class="box"><h3>Файлы<span class="grow"></span>${can('changeStatus')?`<button class="btn sm" data-fpk="rc-${r.id}" type="button">${ic('folder','sm')}<span class="bl">Из файлов контрагента</span></button>`:''}${can('filesUpload')?`<button class="btn sm" id="rc-file">${ic('clip','sm')}Прикрепить</button>`:''}</h3>${(FBOX['rc-'+r.id]={files:r.files,ent:'r',id:r.id,cp:r.cp,lk:r.lk||(r.lk=[])},'')}${rcLinked(r)}${r.files.length?(r.files.map((f,i)=>`<div class="row" data-fview="rc-${r.id}" data-fvn="${esc(f)}" title="Открыть просмотр">${ic('file','sm')}<span class="grow">${esc(f)}${fNoteHtml(r.cp,f)}</span>${can('filesUpload')?`<button class="icon-btn sm" data-fed="rc-${r.id}:${i}" title="Изменить файл: название, примечание, замена" aria-label="Изменить ${esc(f)}">${ic('edit','sm')}</button>`:''}${pgFileBtn(r.cp,f,'r',r.id)}${can('changeStatus')&&fileDelOk(f)?`<button class="icon-btn sm" data-fdel="rc-${r.id}:${i}" title="Удалить файл" aria-label="Удалить ${esc(f)}">${ic('trash','sm')}</button>`:''}</div>`).join('')):(r.lk||[]).some(n=>!fFeeHid(r.cp,n))?'':'<span class="faint">Файлов нет</span>'}</div>`:''}
    <details class="box rc-hist"><summary><h3>История</h3></summary>${t.payOnly?'':statusHistHtml('rep',r,t.sum&&feat('taxpay')?'Сдача':'')}${t.sum&&feat('taxpay')?statusHistHtml('pay',r,t.payOnly?'':'Оплата'):''}<h4>Изменения</h4>${hist.length?`<ul class="tl">${hist.map(h=>`<li><span class="t">${fmtD(h.at.slice(0,10))}<br>${h.at.slice(11)}</span><span>${esc(h.what)}<br><span class="w">${esc(whoName(h.who))}${histVia(h)}</span></span></li>`).join('')}</ul>`:'<span class="faint">Изменений пока не было</span>'}</details>`,
    // 17.11.2026 («Меньше текста», п. 8): один ряд — «Действия» и следующий шаг; «Принять деньги» и прочее — в «Действиях». Сдача заблокирована оплатой — главное «Отметить оплаченным»
    // Доработки 05.12.2026, П2: главной кнопки внизу нет — действия шагов на линии, остальное в «Действиях»
    foot:`<button class="btn act-more" id="rc-more">${ic('more','sm')}<span class="bl">Действия</span></button>`,
    mount(el,mm){const q=s=>el.querySelector(s);
      q('#rc-more').onclick=e=>menu(e.currentTarget,reportActions(r).filter(x=>!RL_DUP.has(x.label)).filter((x,k,a)=>!(x.sep&&(!k||(a[k-1]||{}).sep||k===a.length-1))));
      
      q('#rc-cp').onclick=()=>openCp(c);if(q('#rc-type'))q('#rc-type').onclick=()=>typeSettingsDlg(T[r.t]);
      if(q('#rc-file'))q('#rc-file').onclick=()=>fileDlg(r);
      if(q('#rc-resp'))q('#rc-resp').onclick=e=>menu(e.currentTarget,EMP.filter(x=>x.active).map(x=>({label:x.short,icon:'user',on:x.id===r.resp,run:()=>{const o=r.resp;r.resp=x.id;log('r',r.id,`Ответственный: ${empName(o)||'—'} → ${x.short}`,r.cp);refreshAll();toast('Ответственный изменён')}})));
      $$('[data-ver]',el).forEach(tr=>tr.onclick=()=>{const v=REPORTS.find(x=>x.id===+tr.dataset.ver);if(v.id!==r.id){mm.close();openReport(v)}});
    }};
  }});
}
/* ═════════════ Шаги отчёта (доработки 05.12.2026, ТЗ П1–П5) ═════════════
   «Сумма» → «Деньги от контрагента» → «Оплата» → «Сдача» → «Подтверждение»: состояние «нет / да» и кнопка, пока шаг не сделан.
   Денежные шаги — кнопки в плитках сумм карточки, сдача и подтверждение — в строке под заголовком (замечание заказчика к v195).
   Одна функция для карточки (repStepBtn) и для быстрых кнопок списка (repQA): кнопка в списке видна, только когда действие можно сделать сейчас */
const RL_DUP=new Set(['Открыть карточку','Отметить сданным','Подтвердить','На исправление','Указать сумму','Принять деньги','Отметить оплаченным']);
function repSteps(r){const t=tR(r),c=CPM[r.cp],act=actOf(r),tp=feat('taxpay'),na=r.status==='Не требуется',off=r.superseded||na;const S=[];
  const nos=r.sum==null,s0=r.sum===0,mo=can('money')?'':'Нет права на учёт денег';
  if(t.sum&&act!=='sub')S.push({k:'sum',n:'Сумма',done:!nos||clP(r),st:nos&&clP(r)&&!off&&can('changeSum')?`<button type="button" class="linkbtn" data-qa="sum:${r.id}" title="Указать сумму к уплате">не указана</button>`:nos?'<span class="faint">не указана</span>':!off&&can('changeSum')?`<button type="button" class="linkbtn tnum" data-qa="sum:${r.id}" title="Изменить сумму к уплате">${som(r.sum)}</button>`:`<span class="tnum">${som(r.sum)}</span>`,
    b:nos&&!off&&!clP(r)?{l:'Указать сумму',q:'Указать',i:'coins',why:can('changeSum')?'':'Нет права менять сумму'}:null});
  if(tp&&t.sum&&act!=='sub'){
    const gd=s0||na||clP(r)||r.sum>0&&r.got+(r.selfPaid||0)>=r.sum;
    S.push({k:'got',n:'Деньги от контрагента',done:gd&&(!nos||clP(r)),st:na||s0||clP(r)&&!(r.got>0)?'<span class="faint">Не требуется</span>':r.selfPaid>0&&!(r.got>0)?'Оплатил сам':r.got>0?`Получено: ${repOpLink(r,'in',fmtM(r.got,false))}`:'<span class="faint">Не получены</span>',
      b:!off&&!gd&&!(r.paid>=r.sum&&r.sum>0)?{l:'Принять',i:'download',why:nos?SUB_NOSUM:canRecv(r)?'':mo||'Принять деньги сейчас нельзя'}:null});
    const pd=s0||na||clP(r)||r.sum>0&&r.paid>=r.sum,last=repOps(r,'pay').pop();
    S.push({k:'pay',n:'Оплата',done:pd&&(!nos||clP(r)),st:na||s0?'<span class="faint">Не требуется</span>':pd?repOpLink(r,'pay',`Оплачено${last?' '+fmtD(last.date):''}`):r.paid>0?`Оплачено частично: ${repOpLink(r,'pay',`${fmtM(r.paid,false)} из ${fmtM(r.sum,false)}`)}`:'<span class="faint">Не оплачено</span>',
      b:!off&&!pd?{l:'Оплатить',i:'wallet',why:nos?SUB_NOSUM:mo}:null})}
  if(!t.payOnly){const op=OPEN.has(r.status);
    S.push({k:'sub',n:'Сдача',done:r.status==='Сдан',cls:r.status==='Требует исправления'?'red':'',st:na?'<span class="faint">Не требуется</span>':r.status==='Сдан'?`Сдан${r.subDate?' '+fmtD(r.subDate):''}`:r.status==='Требует исправления'?'Требует исправления':r.status==='В работе'?'В работе':'К сдаче',
      b:op&&!off?{l:'Сдать',i:'send',why:can('changeStatus')?subPayWhy(r):'Нет права менять статус'}:null});
    if(repConfOn()){const w=repWait(r),ok=r.status==='Сдан'&&!!r.confAt;const why=w?repConfWhy(r):'';const rc=can('repConfirm');
      S.push({k:'conf',n:'Подтверждение',done:ok,st:na?'<span class="faint">Не требуется</span>':ok&&clS(r)?'Закрыл владелец':ok?`Подтверждено${r.confBy&&EMP.some(e=>e.id===r.confBy)?' · '+esc(empName(r.confBy)):''}`:w?`Ждёт подтверждения · ${repWaitDays(r)} дн.`:'<span class="faint">Не подтверждено</span>',
        b:!off&&rc&&!ok?{l:'Подтвердить',i:'check',why:w?why:'Сначала сдайте отчёт'}:null,b2:!off&&rc&&w&&!why?{l:'На исправление',i:'refresh',q:'fix'}:null})}}
  return S}
const rlAttr=(r,k)=>k==='got'?`data-recv="${r.id}"`:`data-qa="${k}:${r.id}"`;
// Кнопка шага в карточке: выделена у первого шага, который можно сделать сейчас; причина неактивной — только у первого несделанного шага
function repStepBtn(r,s,hi,first){if(!s||!(s.b||s.b2))return '';
  return `<span class="rl-bs">${s.b?`<button type="button" class="btn sm ${s===hi?'cta':''}" id="rl-${s.k}" ${rlAttr(r,s.k)} ${s.b.why?`disabled title="${esc(s.b.why)}"`:''}>${ic(s.b.i,'sm')}${esc(s.b.l)}</button>`:''}${s.b2?`<button type="button" class="btn sm danger-o" id="rl-fix" data-qa="fix:${r.id}">${ic(s.b2.i,'sm')}${esc(s.b2.l)}</button>`:''}</span>${s.b&&s.b.why&&s===first?`<small class="rl-why">${esc(s.b.why)}</small>`:''}`}
// Быстрая кнопка в ячейке списка: только когда действие можно сделать сейчас (П4)
const RL_Q={sum:'Указать',got:'Принять',pay:'Оплатить',sub:'Сдать',conf:'Подтвердить'};
function repQA(r,k){const s=repSteps(r).find(x=>x.k===k);return s&&s.b&&!s.b.why?` <button type="button" class="btn xs" ${rlAttr(r,k)} title="${esc(s.b.l)}">${RL_Q[k]}</button>`:''}
function repQA1(r){const s=repSteps(r).find(x=>x.b&&!x.b.why);return s?` <button type="button" class="btn xs" ${rlAttr(r,s.k)}>${ic(s.b.i,'sm')}${RL_Q[s.k]}</button>`:''}
// Оплаты (kind 'pay') и поступления (kind 'in') по отчёту; удалённые (pay_x, in_x) не входят
function repOps(r,k){return OPS.filter(o=>k==='pay'?o.kind==='pay'&&o.report===r.id:o.kind==='in'&&(o.alloc||[]).some(x=>x.r===r.id)).sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:a.id-b.id)}
const repOpAmt=(r,o)=>o.kind==='in'?((o.alloc||[]).find(x=>x.r===r.id)||{}).a||0:o.amount;
function repOpLink(r,k,txt){const n=repOps(r,k).length;return n?`<button type="button" class="linkbtn" data-opl="${k}:${r.id}" title="${k==='pay'?(n>1?'Оплаты по отчёту':'Открыть оплату'):(n>1?'Поступления по отчёту':'Открыть поступление')}">${txt}</button>`:txt}
function repOpOpen(a,r,k){const os=repOps(r,k);if(!os.length)return;if(os.length===1)return opWin({src:'op',ref:os[0]});
  menu(a,os.map(o=>({label:`${fmtD(o.date)} · ${som(repOpAmt(r,o))}${o.self?' · контрагент сам':''}`,icon:k==='pay'?'wallet':'download',run:()=>opWin({src:'op',ref:o})})))}
// Несколько оплат (частями, по графику) — список под линией; строка открывает окно оплаты
function repOpsBox(r){const os=repOps(r,'pay');if(os.length<2)return '';
  return `<div class="box"><h3>Оплаты по отчёту · ${os.length}</h3><table class="mini"><thead><tr><th>Дата</th><th class="num">Сумма</th><th>Счёт</th><th>Файл</th></tr></thead><tbody>${os.map(o=>{const fs=[...(o.files||[]),...(o.lk||[])];return `<tr class="clk" data-opw="${o.id}" title="Открыть оплату"><td>${fmtD(o.date)}</td><td class="num">${fmtM(o.amount)}</td><td>${o.self?'Контрагент сам':o.holder==='org'?'Счёт организации':esc(empName(o.holder)||'—')}</td><td>${fs.length?esc(fs[0])+(fs.length>1?` <span class="faint">+${fs.length-1}</span>`:''):'<span class="faint">—</span>'}</td></tr>`}).join('')}</tbody></table></div>`}
document.addEventListener('click',e=>{const t=e.target.closest&&e.target;if(!t)return;let b=t.closest('[data-qa]');
  if(b){e.stopPropagation();e.preventDefault();const [k,id]=b.dataset.qa.split(':');const r=REPORTS.find(x=>x.id===+id);if(!r)return;
    ({sum:()=>sumDlg(r),pay:()=>payDlg(r),sub:()=>{const w=subPayWhy(r);w?toast(w,'lock',true):submitDlg([r])},conf:()=>repConfDlg([r]),fix:()=>repFixDlg(r)})[k]?.();return}
  if(b=t.closest('[data-opl]')){e.stopPropagation();e.preventDefault();const [k,id]=b.dataset.opl.split(':');const r=REPORTS.find(x=>x.id===+id);if(r)repOpOpen(b,r,k);return}
  if(b=t.closest('[data-opw]')){e.stopPropagation();e.preventDefault();const o=OPS.find(x=>x.id===+b.dataset.opw);if(o)opWin({src:'op',ref:o})}},true);
// Массовое «Не требуется» (П5): отмечаются те, кому «Не требуется» можно поставить из меню строки; остальные — в окне с причиной
// П4 (аудит 06.12.2026): у отчёта есть деньги — оплата по нему или разнесённое на него поступление
const repNaMoney=r=>Math.max(r.paid||0,r.recv||0);
function repNaOne(r){if(mcNo(mcRep(r)))return;const n=repNaMoney(r);confirmDlg({title:'Отметить «Не требуется»?',text:n>0?`У отчёта есть оплата ${som(n)}. Деньги останутся свободным остатком. Продолжить?`:'Отчёт не нужно сдавать за этот период. Напоминания по нему прекратятся.',ok:n>0?'Продолжить':'Отметить',run:()=>setStatus(r,'Не требуется')})}
function repNaDlg(rs,done){const why=r=>r.superseded?'прежняя версия':r.status==='Не требуется'?'уже «Не требуется»':repFin(r)?'сдан':repNaMoney(r)>0?'есть оплата':'';const ok=rs.filter(r=>!why(r)),sk=rs.filter(r=>why(r));const n=ok.length;
  if(!n)return toast('Среди выбранных нет отчётов, которым можно поставить «Не требуется»','alert',true);const nm=r=>`${esc(CPM[r.cp].name)} · ${esc(T[r.t].short)} · ${esc(r.plabel)}`;
  openModal({render:m=>({title:`Отметить «Не требуется»: ${n} ${plural(n,'отчёт','отчёта','отчётов')}?`,body:`<p style="margin:0 0 8px">Отчёты не нужно сдавать за эти периоды. Напоминания по ним прекратятся.</p>${sk.length?`<div class="box flat"><h3>Пропускаются · ${sk.length}</h3><ul>${sk.slice(0,40).map(r=>`<li>${nm(r)} — ${why(r)}</li>`).join('')}${sk.length>40?`<li class="faint">и ещё ${sk.length-40}</li>`:''}</ul></div>`:''}`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="na-ok">Отметить</button>',
    mount(el){$('#na-ok',el).onclick=()=>{ok.forEach(r=>{const o=r.status;r.status='Не требуется';log('r',r.id,`Статус: ${o} → Не требуется · массовое изменение`,r.cp)});m.close();done&&done();refreshAll();toast(`Не требуется: ${n} ${plural(n,'отчёт','отчёта','отчётов')}${sk.length?`; пропущено: ${sk.length}`:''}`,'ban')}}})})}
// Массовая смена ответственного у выбранных отчётов (ТЗ ed311, П9): пропускаются прежние версии, отчёты архивных контрагентов и те, у кого выбранный сотрудник уже ответственный
function repRespDlg(rs,done){const why=r=>r.superseded?'прежняя версия':CPM[r.cp]&&CPM[r.cp].archived?'контрагент в архиве':'';const ok=rs.filter(r=>!why(r)),sk=rs.filter(r=>why(r));const n=ok.length;
  if(!n)return toast('Среди выбранных нет отчётов, которым можно сменить ответственного','alert',true);const nm=r=>`${esc(CPM[r.cp].name)} · ${esc(T[r.t].short)} · ${esc(r.plabel)}`;
  const one=new Set(ok.map(r=>r.resp)).size===1?ok[0].resp:'';
  openModal({form:true,render:m=>({title:`Ответственный для ${n} ${plural(n,'отчёта','отчётов','отчётов')}`,body:`${fld('Ответственный бухгалтер',sel('rr-e',EMP.filter(e=>e.active).map(e=>[e.id,e.short]),one),{req:true,id:'rr-e'})}<div class="note">${ic('info')}<span>Напоминания по отчётам перейдут новому ответственному. Деньги контрагента остаются на счёте ответственного за контрагента.</span></div>${sk.length?`<div class="box flat"><h3>Пропускаются · ${sk.length}</h3><ul>${sk.slice(0,40).map(r=>`<li>${nm(r)} — ${why(r)}</li>`).join('')}${sk.length>40?`<li class="faint">и ещё ${sk.length-40}</li>`:''}</ul></div>`:''}`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="rr-ok">Назначить</button>',
    mount(el){$('#rr-ok',el).onclick=()=>{const to=val(el,'rr-e');const e=EMP.find(x=>String(x.id)===String(to));if(!setErr(el,'rr-e',e?'':'Выберите сотрудника'))return;let c=0;
      ok.forEach(r=>{if(r.resp===e.id)return;const o=r.resp;r.resp=e.id;c++;log('r',r.id,`Ответственный: ${empName(o)||'—'} → ${e.short} · массовое изменение`,r.cp)});
      m.close();done&&done();refreshAll();toast(`Ответственный изменён: ${c} ${plural(c,'отчёт','отчёта','отчётов')}${n-c+sk.length?`; пропущено: ${n-c+sk.length}`:''}`,'user')}}})})}
// Блок «Подтверждение сдачи» в карточке: кто и когда подтвердил, сколько ждёт; причина возврата «На исправление»
function repConfBox(r){const k=repMark(r);
  if(r.status==='Требует исправления'&&r.fixWhy)return `<div class="note warn">${ic('refresh')}<span><b>Возвращён на исправление</b>${r.fixBy?` · ${esc(empName(r.fixBy))}`:''}${r.fixAt?`, ${fmtDT(r.fixAt)}`:''}<br>${esc(r.fixWhy)}</span></div>`;
  if(!k)return '';const ok=k===REP_MK.ok;const why=repConfWhy(r);
  return `<div class="note ${ok?'ok':''}">${ic(ok?'check':'hourglass')}<span class="grow">${ok?`<b>${esc(stl(REP_MK.ok))}</b>${r.confBy&&EMP.some(e=>e.id===r.confBy)?` · ${esc(empName(r.confBy))}`:''}${r.confAt?`, ${fmtDT(r.confAt)}`:''}${r.confNote?`<br>${esc(r.confNote)}`:''}`
    :`<b>${esc(stl(REP_MK.wait))} · ${repWaitDays(r)} дн.</b><br>${why&&why!=='Отчёт не ждёт подтверждения'?esc(why):can('repConfirm')?'Проверьте сдачу и нажмите «Подтвердить» или верните «На исправление» с причиной':'Сдачу проверит и подтвердит старший бухгалтер'}`}</span></div>`}
// Разовый вид (поле «Разовый»): вместо месяца периода — дата события («Дата ввоза», «Дата выдачи лицензии»), срок — от неё по правилу вида
function adhocDo(c,t,{p,d,rs,ev,pl}){const r=born(makeReport(c,t,p,c.resp,pl));if(ev){r.ev=ev;if(d!==shiftWork(r.dueBase))r.dueManual=true}else{r.adhoc=true;r.dueBase=d}r.due=shiftWork(d);
  REPORTS.push(r);log('r',r.id,`Создан вручную (${rs})${ev?`; ${evName(t)} ${fmtD(ev)}`:''}${adhocMv(r,d)}`,c.id);return r}
const adhocMv=(r,d)=>r.due!==d?`; срок ${fmtD(d)} — нерабочий день, перенесён на ${fmtD(r.due)}`:'';
function adhocDlg(){
  const cps=visCps(false,'reports');const types=RT.filter(t=>ORG.types[t.id]&&ORG.types[t.id].on&&t.active!==false);
  const st={cp:cps[0]&&cps[0].id,t:types.some(t=>t.id==='nds')?'nds':types[0]&&types[0].id,p:addMonths(ym(TODAY),-1),ev:TODAY,d:addDays(TODAY,7),dTouch:false,rs:'Другое',pl:''};
  // Место учёта (доработки 11.12.2026, места учёта, П3): выбор появляется, если у контрагента есть дополнительные места и вид сдаётся по месту учёта
  const plOpts=()=>{const c=CPM[st.cp],t=T[st.t];return c&&t&&byPlace(t)?plList(c).filter(p=>!plClosed(p)):[]};
  // Срок «Разового отчёта» и отчёта разового вида, выпавший на нерабочий день, сразу переносится на рабочий (ТЗ; решение заказчика 30.10.2026, продукт п. Д-18)
  const evDue=t=>shiftWork(dueOf(t,{y:+st.ev.slice(0,4),m:+st.ev.slice(5,7),ev:st.ev}).base);const offTxt=d=>/^\d{4}-\d\d-\d\d$/.test(d)&&!isWorking(d)?`${fmtD(d)} — нерабочий день: срок будет ${fmtD(shiftWork(d))}`:'';
  openModal({form:true,render:m=>{const t=T[st.t];const one=!!(t&&t.oneOff);if(one&&!st.dTouch&&st.ev)st.d=evDue(t);
    return {title:'Разовый отчёт',sub:one?`${esc(t.short)} — разовый вид: отчёт на каждое событие`:'Пропущенный период или запрос органа',body:`<div class="form">${fld('Контрагент',cpSel('ah-cp',cps,st.cp),{req:true,full:true,id:'ah-cp'})}${fld('Вид отчёта',sel('ah-t',types.map(t=>[t.id,t.name+(t.oneOff?' (разовый)':'')]),st.t),{req:true,full:true,id:'ah-t'})}${plOpts().length?fld('Место учёта',sel('ah-pl',[['','Основное: '+(ugnsLabel(CPM[st.cp].ugns)||'УГНС не указан')],...plOpts().map(p=>[p.id,ugnsLabel(p.ugns)+(p.name?' · '+p.name:'')])],st.pl),{full:true,id:'ah-pl'}):''}
      ${one?fld(esc(t.evLabel||'Дата события'),inp('ah-ev',st.ev,'type="date"'),{req:true,id:'ah-ev',hint:`Срок — ${esc(ruleText(t))}; период отчёта — месяц этой даты`}):fld(`Месяц периода ${tipI('Для квартальных и годовых берётся квартал или год этого месяца')}`,inp('ah-p',st.p,'type="month"'),{req:true,id:'ah-p'})}
      ${fld(one&&t.act==='pay'?'Срок оплаты':'Срок сдачи',inp('ah-d',st.d,'type="date"'),{req:true,id:'ah-d',hint:one?'Посчитан от даты события, можно изменить':''})}<div class="hint full" id="ah-dw" style="grid-column:1/-1;color:var(--orange)" ${offTxt(st.d)?'':'hidden'}>${esc(offTxt(st.d))}</div>${fld('Причина',sel('ah-rs',DICT.reasons.items.filter(x=>x.active).map(x=>x.name),st.rs),{full:true,id:'ah-rs'})}</div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="ah-ok">Создать отчёт</button>',
    mount(el){const snap=()=>{st.cp=+val(el,'ah-cp')||st.cp;st.t=val(el,'ah-t')||st.t;if($('#ah-p',el))st.p=val(el,'ah-p');if($('#ah-ev',el))st.ev=val(el,'ah-ev');st.d=val(el,'ah-d');st.rs=val(el,'ah-rs');st.pl=$('#ah-pl',el)?val(el,'ah-pl'):''};
      $('#ah-t',el).onchange=()=>{snap();st.dTouch=false;m.draw()};$('#ah-cp',el).addEventListener('change',()=>{snap();st.pl='';m.draw()});if($('#ah-ev',el))$('#ah-ev',el).onchange=()=>{snap();if(!st.dTouch&&st.ev)m.draw()};$('#ah-d',el).onchange=()=>{st.dTouch=true};$('#ah-d',el).oninput=e=>{const w=$('#ah-dw',el),x=offTxt(e.target.value);w.textContent=x;w.hidden=!x};
      $('#ah-ok',el).onclick=()=>{snap();const c=CPM[st.cp],t=T[st.t];const one=!!(t&&t.oneOff);if(![setErr(el,'ah-cp',c?'':'Нет контрагентов: сначала добавьте контрагента'),setErr(el,'ah-t',t?'':'Нет подключённых видов отчётов: подключите их в «Справочники» → «Виды отчётов»'),
        one?setErr(el,'ah-ev',/^\d{4}-\d{2}-\d{2}$/.test(st.ev)?'':'Укажите дату события'):setErr(el,'ah-p',/^\d{4}-\d{2}$/.test(st.p)?'':'Укажите месяц'),setErr(el,'ah-d',st.d?mcDate(shiftWork(st.d),'rep'):'Укажите срок')].every(Boolean))return;
        const p=one?{y:+st.ev.slice(0,4),m:+st.ev.slice(5,7),ev:st.ev}:perOfYm(t,st.p);const pl=plOpts().some(x=>x.id===st.pl)?st.pl:null;
        if(REPORTS.some(r=>r.cp===c.id&&r.t===t.id&&r.pkey===pstart(t,p)&&samePl(r,pl)&&!r.superseded)){setErr(el,one?'ah-ev':'ah-p',one?'Отчёт по этому событию уже есть: один контрагент + вид + дата события = один отчёт':'Такой отчёт уже есть: один контрагент + вид + период = один отчёт');return}
        const r=adhocDo(c,t,{p,d:st.d,rs:st.rs,ev:one?st.ev:null,pl}),mv=adhocMv(r,st.d);m.close();refreshAll();toast('Отчёт создан'+mv);openReport(r)}}}}});
}


/* Строка оплаты по сроку в днях (доработки 19.12.2026, П6): «Действует с», «Срок, дней», «Действует по»; у неоплаченной строки — «Изменить срок» */
const dTermOk=r=>!r.superseded&&!(r.paid>0)&&r.status!=='Не требуется'&&can('assign')&&!(CPM[r.cp]||{}).archived;
function dTermKv(r){const e=dEnd(r.p);return `<div><span class="k">Действует с</span><span class="v">${fmtD(r.p.d)}${dTermOk(r)?` <button type="button" class="linkbtn" data-dterm="${r.id}">изменить срок</button>`:''}</span></div><div><span class="k">Срок, дней</span><span class="v">${r.p.n}</span></div><div><span class="k">Действует по</span><span class="v">${fmtD(e)}${r.prevLine?' <span class="hint">· строка создана после оплаты прошлой</span>':''}</span></div>`}
function dTermDlg(r){const t=tR(r),st={d:r.p.d,n:r.p.n};
  openModal({form:true,render:m=>({title:'Срок строки',sub:`${esc(T[r.t].name)} · ${esc((CPM[r.cp]||{}).name||'')}`,
    body:`<div class="form">${fld('Действует с',inp('dt-d',st.d,'type="date"'),{req:true,id:'dt-d',hint:'Это и срок оплаты строки'})}${fld('Срок, дней',`<input class="inp tnum" id="dt-n" value="${st.n}" inputmode="numeric" list="dt-terms"><datalist id="dt-terms">${D_TERMS.map(x=>`<option value="${x}">`).join('')}</datalist>`,{req:true,id:'dt-n',hint:'15, 30, 90, 180, 365 или своё число'})}</div><div class="note">${ic('info')}<span id="dt-end">Действует по ${fmtD(dEnd(st))}. Следующая строка появится после оплаты этой — с ${fmtD(addDays(dEnd(st),1))}, с тем же сроком.</span></div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="dt-ok">Сохранить</button>',
    mount(el){const upd=()=>{const d=val(el,'dt-d'),n=parseInt(val(el,'dt-n'),10);if(d&&n>=1&&n<=D_MAX)$('#dt-end',el).textContent=`Действует по ${fmtD(dEnd({d,n}))}. Следующая строка появится после оплаты этой — с ${fmtD(addDays(dEnd({d,n}),1))}, с тем же сроком.`};
      $('#dt-d',el).oninput=upd;$('#dt-n',el).oninput=upd;
      $('#dt-ok',el).onclick=()=>{const d=val(el,'dt-d'),n=parseInt(val(el,'dt-n'),10);if(!setErr(el,'dt-d',d?'':'Укажите дату'))return;if(!setErr(el,'dt-n',n>=1&&n<=D_MAX?'':`Срок — от 1 до ${D_MAX} дней`))return;
        if(!setErr(el,'dt-d',REPORTS.some(x=>x!==r&&x.cp===r.cp&&x.t===r.t&&!x.superseded&&x.pkey===d)?'Строка с этой датой уже есть':''))return;
        if(d===r.p.d&&n===r.p.n){m.close();return}const was=`с ${fmtD(r.p.d)}, ${r.p.n} дн.`;r.p={d,n};r.pkey=d;r.plabel=plabel(t,r.p);r.phuman=phuman(t,r.p);const q=dueOf(t,r.p);r.dueBase=q.base;r.due=q.due;touch(r);
        log('r',r.id,`Срок строки: ${was} → с ${fmtD(d)}, ${n} дн. (по ${fmtD(dEnd(r.p))})`,r.cp);m.close();refreshAll();toast('Срок строки изменён')}}})})}
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-dterm]');if(!b)return;e.preventDefault();const r=REPORTS.find(x=>x.id===+b.dataset.dterm);if(r&&dTermOk(r))dTermDlg(r)});
