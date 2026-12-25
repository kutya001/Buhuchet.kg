'use strict';
// Пауза обслуживания, общие блоки (файлы, история), разовые услуги
/* ═════════════ Разовые услуги, проекты, финансы, файлы, аналитика ═════════════ */
const SVST=DB.ref.statuses.service;
const PRS=DB.ref.statuses.project;
STATUS_GROUPS.push(['Статусы обслуживания',SVST,'svc'],['Статусы проектов',PRS,'proj']);
// Удалённые оплаты (отметка del) не входят в «получено» и статусы
// Возврат по проекту (back, П9 аудита 06.12.2026) уменьшает полученное
const sumPays=a=>(a||[]).reduce((s,x)=>x.del?s:s+(x.back?-x.amount:x.amount),0);
const svcPaid=s=>sumPays(s.pays);
const svcStatus=s=>{const p=svcPaid(s);return p>=s.amount?'Оплачено':p>0?'Оплачено частично':'Не оплачено'};
const projPlan=p=>p.plan||0;
const projPaid=p=>sumPays(p.pays);
const projLeft=p=>p.plan?Math.max(0,p.plan-projPaid(p)):0;
const projOver=p=>p.status==='В работе'&&p.to<TODAY;
const cpByName=n=>CPS.find(c=>c.name.includes(n));
const moneyVis=()=>(feat('fee')&&can('fee'))||can('projects');
const taxVis=()=>feat('taxpay')&&can('money');

/* ── Пауза и возобновление обслуживания ── */
// Периоды обслуживания изменились: отчёты за периоды без обслуживания — «Не требуется» (отметка _paused), вернувшиеся в обслуживание — снова «К сдаче».
// Период обслуживается, если обслуживался хотя бы один его месяц (п. В-11); возвращаются только отчёты, которым «Не требуется» поставила приостановка или архив (п. В-9)
function applyService(c){const ids=c.assign.filter(a=>!a.to).map(a=>a.t);if(ids.length&&c.kind!=='oneoff'&&!c.archived)assignTypes(c,ids,TODAY,null,null,true,null,true);
  let off=0,on=0;REPORTS.filter(r=>r.cp===c.id&&!r.superseded).forEach(r=>{const svc=repInService(c,r);const act=c.assign.some(a=>a.t===r.t&&!a.to);
    if(!svc&&OPEN.has(r.status)&&r.due>=addDays(TODAY,-31)){r.status='Не требуется';r._paused=true;off++}
    else if(svc&&r.status==='Не требуется'&&r._paused&&act&&!r.subDate&&r.due>=TODAY&&!c.archived){r.status='К сдаче';delete r._paused;on++}});return {off,on}}
// Откат действующей приостановки: отмеченные пропущенные месяцы стали месяцами обслуживания — досоздать за них отчёты (и вернуть снятые паузой), даже если срок уже прошёл (п. В-10)
function fillServiceMonths(c,months){if(!months.length||c.kind==='oneoff')return 0;let n=0;
  c.assign.filter(a=>!a.to).forEach(a=>{const t=tEff(T[a.t],a,c);if(!t||t.oneOff||t.active===false||t.per==='D')return;const ps=[];months.forEach(m=>{const p=perOfYm(t,m);if(!(t.skipQ&&t.skipQ.includes(p.q))&&!ps.some(x=>pstart(t,x)===pstart(t,p)))ps.push(p)});ps.forEach(p=>{if((a.from&&pend(t,p)<a.from.slice(0,10))||(a.until&&ym(pstart(t,p))>a.until))return;
    [null,...plsFor(c,t,p).map(x=>x.id)].forEach(pl=>{const ex=REPORTS.find(r=>r.cp===c.id&&r.t===a.t&&r.pkey===pstart(t,p)&&samePl(r,pl)&&!r.superseded);if(ex){if(ex.status==='Не требуется'&&ex._paused&&!ex.subDate){ex.status='К сдаче';delete ex._paused;n++}return}REPORTS.push(born(makeReport(c,t,p,a.resp||c.resp,pl)));n++})})});return n}
// Запись паузы и возобновления — одна для окон и для предложений ИИ (доработки 25.12.2026, П14)
function cpPauseDo(c,f,t,why){const l=lastPeriod(c);if(l){l.to=addMonths(f,-1);if(l.to<l.from)c.periods.pop()}if(t)c.periods.push({from:t,to:null});
  const r=applyService(c);log('cp',c.id,`Обслуживание приостановлено с ${ymG(f)}${t?', возобновление с '+ymG(t):''}${why?'. Причина: '+why:''}`,c.id);return r}
function cpResumeDo(c,f){const l=lastPeriod(c);if(l&&!l.to&&l.from>ym(TODAY)){l.from=f;const pv=c.periods[c.periods.length-2];if(pv&&pv.to&&addMonths(pv.to,1)>=f){c.periods.pop();pv.to=null}}else if(l&&l.to&&addMonths(l.to,1)>=f)l.to=null;else c.periods.push({from:f,to:null});
  const r=applyService(c);log('cp',c.id,`Обслуживание возобновлено с ${ymG(f)}`,c.id);return r}
function pauseDlg(c){const nm=addMonths(ym(TODAY),1);
  openModal({form:true,render:()=>({title:'Приостановить обслуживание',sub:esc(c.name),body:`<div class="form">${fld('Приостановить с месяца',inp('pz-from',nm,`type="month" min="${ym(TODAY)}"`),{req:true,id:'pz-from',hint:'С этого месяца отчёты не создаются, плата не начисляется, напоминаний нет'})}${fld('Возобновить с месяца',inp('pz-to','','type="month"'),{id:'pz-to'})}${fld('Причина',inp('pz-why','','placeholder="Например: сезонная деятельность"'),{full:true,id:'pz-why'})}</div>
    <div class="note">${ic('info')}<span>Пример: приостановить с ноября 2026, возобновить с мая 2027. Несданные отчёты за месяцы паузы получат статус «Не требуется», сданные останутся; квартальные и годовые остаются к сдаче, если контрагент обслуживался хотя бы один месяц периода. Ответственный и назначенные отчёты сохраняются, просрочки по приостановленному контрагенту не считаются.</span></div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="pz-ok">Приостановить</button>',
    mount(el,m){$('#pz-ok',el).onclick=()=>{const f=val(el,'pz-from'),t=val(el,'pz-to'),why=val(el,'pz-why');
      if(!setErr(el,'pz-from',!f?'Укажите месяц':f<ym(TODAY)?'Прошлые месяцы не меняются':''))return;if(!setErr(el,'pz-to',t&&t<=f?'Месяц возобновления должен быть позже месяца паузы':''))return;
      const r=cpPauseDo(c,f,t,why);m.close();refreshAll();
      toast(`Приостановлено с ${ymG(f)}${r.off?`, отчётов «Не требуется»: ${r.off}`:''}`,'pause')}}})});
}
// Месяц возобновления — позже начала паузы: убрать паузу целиком можно только «Отменить приостановку» с правом «Откат статусов» (ТЗ; решение заказчика 30.10.2026, продукт п. В-13)
function resumeDlg(c){const l=lastPeriod(c);const plan=l&&!l.to&&l.from>ym(TODAY);const pv=plan?c.periods[c.periods.length-2]:l;const p0=pv&&pv.to?addMonths(pv.to,1):null;const mn=maxIso(ym(TODAY),p0?addMonths(p0,1):ym(TODAY));const def=plan?l.from:maxIso(ym(TODAY),mn);
  openModal({form:true,render:()=>({title:'Возобновить обслуживание',sub:`${esc(c.name)} · ${esc(periodsText(c))}`,body:`<div class="form">${fld('Возобновить с месяца',inp('rs-from',def,`type="month" min="${mn}"`),{req:true,id:'rs-from',hint:p0?`Пауза с ${ymG(p0)}; отчёты за месяц возобновления и следующие периоды создадутся сами`:'Отчёты за этот и следующие периоды создадутся сами'})}</div>${feat('fee')&&can('fee')&&curTariff(c)?`<div class="note">${ic('info')}<span>Плата начнёт начисляться по текущей ставке ${som(curTariff(c).amount)} ${curTariff(c).per==='Y'?'в год':'в месяц'}. Новую ставку можно внести во вкладке «Обслуживание».</span></div>`:''}`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="rs-ok">Возобновить</button>',
    mount(el,m){$('#rs-ok',el).onclick=()=>{const f=val(el,'rs-from');if(!setErr(el,'rs-from',!f?'Укажите месяц':f<ym(TODAY)?'Прошлые месяцы не меняются':p0&&f<=p0?`Не раньше ${ymG(addMonths(p0,1))}: пауза начинается с ${ymG(p0)}. Убрать паузу целиком можно кнопкой «Отменить приостановку» (нужно право «Откат статусов»)`:''))return;
      const r=cpResumeDo(c,f);m.close();refreshAll();toast(`Обслуживание возобновится с ${ymG(f)}${r.on?`, отчётов вернулось в работу: ${r.on}`:''}`,'play')}}})});
}
function unpauseCp(c){const pp=planPause(c);if(!pp)return;if(!can('rollback'))return toast('Нет права «Откат статусов»','alert',true);confirmDlg({title:'Отменить приостановку?',text:`Запланированная пауза с ${ymG(pp.from)}${pp.resume?` и возобновление с ${ymG(pp.resume)}`:''} отменятся, обслуживание продолжится без перерыва.`,ok:'Отменить приостановку',run:()=>{if(pp.fut)c.periods.pop();pp.prev.to=null;applyService(c);log('cp',c.id,'Приостановка отменена',c.id);refreshAll();toast('Приостановка отменена')}})}
// Разовый → постоянный. Бывшему постоянному периоды и дата начала не переписываются: начисления, долг и отчёты прежних месяцев остаются
function toRegularDo(c,f,o={}){const was=c.onceFrom,l=lastPeriod(c),b0=feeSnap(c);
  if(was){const u=addMonths(was,-1);c.assign.forEach(a=>{if(!a.to&&a.until===u)delete a.until});if(l&&l.to&&l.to>=addMonths(f,-1))l.to=null;else c.periods.push({from:f,to:null});delete c.onceFrom}
  else{if(l&&!l.to){if(l.from<f)l.to=addMonths(f,-1);else c.periods.pop()}c.periods.push({from:f,to:null});if(c.start.slice(0,7)<f)c.start=f+'-01'}
  c.kind='regular';if(o.regime!=null)c.regime=o.regime;
  if(o.fee!=null){const e=c.tariffs.find(t=>t.from===f),ct=tariffAt(c,f);if(e){if(e.amount!==o.fee||(e.per||'M')!==o.per)Object.assign(e,{amount:o.fee,per:o.per,edited:{by:S.me,at:nowStamp(),why:'Переход на постоянное обслуживание'}})}else if(!ct||ct.amount!==o.fee||(ct.per||'M')!==o.per)c.tariffs.push({amount:o.fee,per:o.per,from:f,by:S.me,at:TODAY,note:'Переход на постоянное обслуживание'})}
  feeMarkLate(c,b0);touch(c);const r=was?applyService(c):{on:0};log('cp',c.id,`Переведён в постоянное обслуживание с ${ymG(f)}`,c.id);return r}
function toRegularDlg(c){const fee=feat('fee')&&can('fee'),ct=c.onceFrom&&curTariff(c),st={per:ct?ct.per||'M':'M'};
  openModal({form:true,render:m=>({title:'Перевести в постоянное обслуживание',sub:esc(c.name),body:`<div class="form">${fld('Начало обслуживания',inp('tr-from',ym(TODAY),`type="month" min="${ym(TODAY)}"`),{req:true,id:'tr-from'})}${fld('Режим налогообложения',sel('tr-reg',[['','— не указан —'],...DICT.regimes.items.filter(x=>x.active).map(x=>[x.name,REGIME_FULL[x.name]||x.name])],c.regime||''),{id:'tr-reg'})}
    ${fee?fld('Стоимость обслуживания, сом',`<div class="row" style="flex-wrap:nowrap">${inp('tr-fee',ct?String(ct.amount):'','inputmode="decimal" class="inp tnum"')}${sel('tr-per',[['M','в месяц'],['Y','в год']],st.per,'style="width:auto"')}</div>`,{req:true,id:'tr-fee',hint:ct?'Подставлена прежняя ставка':''}):''}</div>
    <div class="note">${ic('info')}<span>${c.onceFrom?'Прежние начисления, оплаты и отчёты остаются, месяцы без обслуживания не начисляются. ':''}После сохранения откроется выбор отчётов, которые сдаёт контрагент. Разовые услуги и проекты останутся в его карточке.</span></div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="tr-ok">Дальше: выбрать отчёты</button>',
    mount(el){$('#tr-ok',el).onclick=()=>{const f=val(el,'tr-from');if(!setErr(el,'tr-from',!f?'Укажите месяц':f<ym(TODAY)?'Прошлые месяцы не меняются':''))return;let n=null;if(fee){n=parseNum(val(el,'tr-fee'));if(!setErr(el,'tr-fee',isNaN(n)||n<0?'Введите сумму, 0 — допустимо':''))return}
      toRegularDo(c,f,{regime:val(el,'tr-reg'),fee:n,per:fee?val(el,'tr-per'):'M'});m.close();refreshAll();pickForCp(c)}}})});
}
/* Постоянный → разовый (доработки 25.12.2026, ч. 2, П2): с этого или со следующего месяца. Обслуживание заканчивается месяцем раньше:
   начисления, долг, оплаты и отчёты за месяцы обслуживания остаются, отчёты за следующие периоды — «Не требуется», новые не создаются */
const onceCut=(c,f)=>{const e=addMonths(f,-1);return (c.periods||[]).filter(p=>p.from<=e).map(p=>({from:p.from,to:p.to&&p.to<e?p.to:e}))};
// Что изменится: отчёты, которые останутся к сдаче, и которые станут «Не требуется»
function onceImpact(c,f){const x=Object.assign({},c,{periods:onceCut(c,f)}),L=REPORTS.filter(r=>r.cp===c.id&&!r.superseded&&OPEN.has(r.status)),off=L.filter(r=>!pInService(x,tFor(r),r.p)&&r.due>=addDays(TODAY,-31));
  return {left:L.length-off.length,off:off.length,none:!x.periods.length,paid:Object.entries(c.feePaid||{}).some(([m,v])=>m>=f&&v>0)}}
function toOneoffDo(c,f,why){const e=addMonths(f,-1),b0=feeSnap(c);c.periods=onceCut(c,f);const r=applyService(c);c.assign.forEach(a=>{if(a.to)return;if(!c.periods.length)a.to=TODAY;else if(!a.until||a.until>e)a.until=e});
  c.kind='oneoff';c.oneSum=false;if(c.periods.length)c.onceFrom=f;feeMarkLate(c,b0);touch(c);log('cp',c.id,`Переведён в разовые с ${ymG(f)}${why?`. Причина: ${why}`:''}`,c.id);return r}
function toOneoffDlg(c){const cur=ym(TODAY),st={f:addMonths(cur,1),why:''};
  openModal({form:true,render:m=>{const I=onceImpact(c,st.f),bad=I.none&&I.paid,feeV=feat('fee')&&can('fee');return {title:'Перевести в разовые',sub:esc(c.name),body:`<div class="form">${fld('Разовый с месяца',sel('to-from',[[addMonths(cur,1),`${ymLabel(addMonths(cur,1))}, со следующего месяца`],[cur,`${ymLabel(cur)}, с начала этого месяца`]],st.f),{req:true,full:true,id:'to-from'})}${fld('Причина',inp('to-why',st.why,'placeholder="Например: клиент перешёл на разовые консультации" maxlength="300"'),{full:true,id:'to-why'})}</div>
    <div class="box flat"><h3>Что изменится с ${ymG(st.f)}</h3><ul class="to-l"><li>Плата за обслуживание больше не начисляется, регулярные отчёты и показатели не создаются.</li><li>Отчётов «К сдаче» за месяцы обслуживания останется: <b>${I.left}</b>. Их нужно сдать; за последний месяц обслуживания отчёты создадутся, если их ещё нет.</li>${I.off?`<li>Отчётов за следующие периоды станет «Не требуется»: <b>${I.off}</b>.</li>`:''}<li>Прошлые отчёты и оплаты остаются.${feeV&&c.feeDebt?` Долг за обслуживание ${som(c.feeDebt)} тоже остаётся.`:''}</li></ul></div>
    ${bad?`<div class="note warn">${ic('alert')}<span>За этот месяц уже есть оплата за обслуживание: выберите следующий месяц.</span></div>`:`<div class="note">${ic('info')}<span>Разовые услуги и проекты вести можно. Вернуть на постоянное обслуживание можно в любой момент: «Действия» → «Перевести в постоянное обслуживание».</span></div>`}`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="to-ok" ${bad?'disabled':''}>Перевести в разовые</button>`,
    mount(el){$('#to-from',el).onchange=e=>{st.f=e.target.value;m.draw()};$('#to-why',el).oninput=e=>{st.why=e.target.value};$('#to-ok',el).onclick=()=>{const r=toOneoffDo(c,st.f,st.why.trim());m.close();refreshAll();toast(`Контрагент разовый с ${ymG(st.f)}${r.off?`, отчётов «Не требуется»: ${r.off}`:''}`,'repeat')}}}}})}

/* ── Общие блоки: файлы, история, оплата частями ── */
const FBOX={};
// Свои файлы сотрудник удаляет без права «Удалять файлы» в течение суток после загрузки (в прототипе — загруженные в этом сеансе)
const FUP=new Set();const fileDelOk=f=>can('filesDelete')||FUP.has(f);
// Блок «Файлы» записи: свои файлы записи и файлы контрагента, прикреплённые ссылкой (meta.lk, доработки 16.11.2026, блок 2) — с подписью «также в файлах контрагента» и «Открепить»
function filesBox(files,id,canAdd=true,title='Файлы',meta){FBOX[id]=Object.assign({files},meta||{});const cp=meta&&meta.cp,lk=meta&&meta.lk?meta.lk.filter(n=>!fFeeHid(cp,n)):[];const lkOk=canAdd&&feat('files')&&!!(meta&&meta.lk&&cp);
  const row=(f,linked,i)=>`<div class="li" data-fview="${id}" data-fvn="${esc(f)}" title="Открыть просмотр">${ic(linked?'link':'file')}<div class="grow"><div class="t1">${esc(f)}${gdMark(f)}</div><div class="t2">${esc(fext(f))} · ${fmtSize(fmGet(cp,f).size??fsize(f))}${linked?' · также в файлах контрагента':''}</div>${fNoteHtml(cp,f)}</div><button class="icon-btn sm" data-dl="${esc(f)}" aria-label="Скачать ${esc(f)}">${ic('download','sm')}</button>${feat('files')&&can('filesUpload')?`<button class="icon-btn sm" data-fed="${id}:${linked?'l':''}${i}" title="Изменить файл: название, примечание, замена" aria-label="Изменить ${esc(f)}">${ic('edit','sm')}</button>`:''}${cp&&meta.ent!=='t'?pgFileBtn(cp,f,meta.ent,meta.id):''}${linked?(lkOk?`<button class="btn sm ghost" data-funl="${id}:${meta.lk.indexOf(f)}" title="Убрать файл из этой записи: в файлах контрагента он останется" aria-label="Открепить ${esc(f)}">${ic('x','sm')}Открепить</button>`:''):canAdd&&feat('files')&&fileDelOk(f)?`<button class="icon-btn sm" data-fdel="${id}:${i}" title="Удалить файл" aria-label="Удалить ${esc(f)}">${ic('trash','sm')}</button>`:''}</div>`;
  const n=files.length+lk.length;
  return `<div class="box"><h3>${title} · ${n}<span class="grow"></span><span style="display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px">${lkOk?`<button class="btn sm" data-fpk="${id}" type="button">${ic('folder','sm')}<span class="bl">Из файлов контрагента</span></button>`:''}${canAdd&&feat('files')&&can('filesUpload')?`<label class="btn sm" style="cursor:pointer">${ic('clip','sm')}Прикрепить<input type="file" id="${id}" multiple hidden></label>`:''}</span></h3>${n?`<div class="list">${files.map((f,i)=>row(f,false,i)).join('')}${lk.map((f,i)=>row(f,true,i)).join('')}</div>`:'<span class="faint">Файлов пока нет</span>'}</div>`}
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-fdel]');if(!b)return;e.stopPropagation();const[id,i]=b.dataset.fdel.split(':');const fb=FBOX[id];if(!fb)return;const n=fb.files[+i];if(n==null)return;
  confirmDlg({title:`Удалить файл «${esc(n)}»?`,text:'Файл пропадёт из записи и из файлового менеджера. Удаление записывается в историю.',ok:'Удалить',danger:true,run:()=>{ftPush({arr:fb.files,name:n,cp:fb.cp});fb.files.splice(+i,1);if(fb.ent)log(fb.ent,fb.id,'Удалён файл: '+n,fb.cp);const m=MODALS[MODALS.length-1];if(m&&m.draw)m.draw();refreshAll();toast('Файл удалён','trash')}})},true);
// Кнопка «Изменить» у файла записи: открывает общее окно «Изменить файл» для этой строки Файлового менеджера
// Нажатие на строку блока «Файлы» (не на её кнопки) — окно просмотра; «‹ ›» — по файлам этого блока (доработки 16.11.2026, блок 5)
document.addEventListener('click',e=>{const r=e.target.closest&&e.target.closest('[data-fview]');if(!r||e.target.closest('button,a,label,input'))return;const fb=FBOX[r.dataset.fview]||{};
  const rows=$$('[data-fview]',r.closest('.box')||r.parentElement).filter(x=>x.dataset.fview===r.dataset.fview);fileView(rows.map(x=>({name:x.dataset.fvn,size:fmGet(fb.cp,x.dataset.fvn).size??fsize(x.dataset.fvn)})),rows.indexOf(r))});
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-fed]');if(!b)return;e.stopPropagation();const[id,i]=b.dataset.fed.split(':');const fb=FBOX[id];if(!fb)return;const n=i[0]==='l'?(fb.lk||[]).filter(x=>!fFeeHid(fb.cp,x))[+i.slice(1)]:fb.files[+i];if(n==null)return;
  const f=allFiles().find(x=>(x.cp||null)===(fb.cp||null)&&x.name===n);if(f)fileEditDlg(f)},true);
// «Открепить» и «Из файлов контрагента» в карточке записи: сразу, с записью в историю этой записи (блок 2, пункты 4 и 9)
const fbLink=fb=>({lk:fb.lk,ent:fb.ent,id:fb.id,sub:fb.sub});
const fbRedraw=()=>{const m=MODALS[MODALS.length-1];if(m&&m.draw)m.draw();refreshAll()};
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-funl]');if(!b)return;e.stopPropagation();const[id,i]=b.dataset.funl.split(':');const fb=FBOX[id];if(!fb||!fb.lk)return;const n=fb.lk[+i];if(n==null)return;
  fUnlink(fbLink(fb),n,fb.cp);fbRedraw();toast('Файл откреплён: он остался в файлах контрагента','link')},true);
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-fpk]');if(!b)return;e.stopPropagation();const fb=FBOX[b.dataset.fpk];if(!fb||!fb.lk)return;
  fPickDlg(fb.cp,[...fb.lk,...fb.files],ns=>{const a=fLinkAdd(fbLink(fb),ns,fb.cp);fbRedraw();if(a.length)toast(a.length>1?`Прикреплено из файлов контрагента: ${a.length}`:'Файл прикреплён из файлов контрагента','link')})},true);
function bindFiles(el,id,arr,after){const x=el.querySelector('#'+id);if(x)x.onchange=e=>{const fs=[...e.target.files];e.target.value='';attachDlg(fs,note=>{const f=fs.map(x=>x.name);f.forEach(n=>FUP.add(n));arr.push(...f);fNoteAdd((FBOX[id]||{}).cp,fs,note);after&&after(f,note);toast('Файлы прикреплены','clip')},'',(FBOX[id]||{}).cp)};$$('[data-dl]',el).forEach(b=>b.onclick=()=>toast(`Скачивание: ${b.dataset.dl}`,'download'))}
function histBox(ent,id){const hs=HIST.filter(h=>h.ent===ent&&h.id===id&&histFeed(h)).sort((a,b)=>a.at<b.at?1:-1);return hs.length?`<div class="box"><h3>История</h3><ul class="tl">${hs.map(h=>`<li><span class="t">${fmtD(h.at.slice(0,10))}<br>${h.at.slice(11)}</span><span>${esc(h.what)}<br><span class="w">${esc(whoName(h.who))}</span></span></li>`).join('')}</ul></div>`:''}
// cp — контрагент записи: «Из файлов контрагента» (доработки 16.11.2026, блок 2, пункт 9); выбранные приходят в run полем lk
function tranchDlg({title,sub,left,run,note,cp}){const lim=left!=null;const lk=[];
  openModal({form:true,render:()=>({title,sub,body:`<div class="form">${fld('Сумма, сом',inp('tp-sum',lim&&left>0?left:'','inputmode="decimal" class="inp tnum"'),{req:true,id:'tp-sum',hint:lim?`Осталось получить ${som(left)}`:'Стоимость не задана — любая сумма'})}${fld('Дата',inp('tp-date',TODAY,`type="date" max="${TODAY}"`),{req:true,id:'tp-date'})}${note?fld('Комментарий',inp('tp-note','','placeholder="Например: аванс, второй транш"'),{full:true,id:'tp-note'}):''}${fld('Файлы: платёжка, чек',`${cp&&feat('files')?fPickRow(lk,'tp-lk'):''}<input class="inp" type="file" id="tp-f" multiple>`,{full:true,id:'tp-f'})}</div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="tp-ok">Записать оплату</button>',
    mount(el,m){if(cp)fPickBind(el,'tp-lk',cp,lk);$('#tp-ok',el).onclick=()=>{const n=parseNum(val(el,'tp-sum'));if(!setErr(el,'tp-sum',isNaN(n)||n<=0?'Введите сумму больше нуля':lim&&n>left?`Больше остатка: осталось ${som(left)}`:''))return;
      run({amount:n,date:val(el,'tp-date')||TODAY,by:S.me,note:note?val(el,'tp-note'):'',files:[...$('#tp-f',el).files].map(x=>x.name)},lk);m.close();refreshAll();toast('Оплата записана','wallet')}}})});
}

/* ── Разовые услуги ── */
/* Бонусы сотрудников (v84). Начисления: остаток контрагента, списанный в бонус (операция «bonus» со счёта сотрудника), и бонус за разовую услугу (s.bonus=[{emp,amount}]).
   Бонус за услугу начисляется после её полной оплаты, датой последней оплаты (v87, решение заказчика 12.11.2026); до этого он «Ожидает оплаты услуги» и в остаток не входит.
   Начисленное копится как остаток бонусов сотрудника; выплата — отдельным списанием (BONUSOPS) в Сотрудники → «Бонусы» */
function bonusLog(){const out=[];
  // П7 (аудит 06.12.2026): бонус получает тот, кто отвечал за контрагента в момент списания (bonusTo); смена ответственного и счёта его не меняют
  OPS.forEach(o=>{const to=o.bonusTo||(o.holder!=='org'?o.holder:null);if(o.kind==='bonus'&&!o.del&&to)out.push({id:'o'+o.id,date:o.date,emp:to,kind:'Остаток контрагента',amount:o.amount,cp:o.cp,what:o.note||'',by:o.by,_ca:o._ca,op:o})});
  SERVICES.forEach(s=>{if(s.del)return;const pd=svcBonusOn(s);(s.bonus||[]).forEach((b,i)=>out.push({id:s.id+'-b'+i,date:pd||s.date,emp:b.emp,kind:pd?'Разовая услуга':BWAIT,wait:!pd,amount:b.amount,cp:s.cp,what:s.name+(pd?'':` · оплачено ${som(svcPaid(s))} из ${som(s.amount)}`),by:s._cb,_ca:s._ca,svc:s}))});
  BONUSOPS.forEach(x=>{if(!x.del)out.push({id:x.id,date:x.date,emp:x.emp,kind:'Списание',amount:-x.amount,what:x.note||'',by:x.by,_ca:x._ca,out:x})});
  return out}
const BWAIT='Ожидает оплаты услуги';
// Дата начисления бонуса за услугу: день, когда услуга оплачена полностью (последняя оплата); '' — ещё не оплачена
function svcBonusOn(s){const ps=(s.pays||[]).filter(p=>!p.del);if(!(s.amount>0)||sumPays(ps)<s.amount-0.001)return '';return ps.map(p=>p.date).sort().pop()||s.date}
function bonusSum(id){const l=bonusLog().filter(x=>x.emp===id);const s=k=>l.filter(x=>x.kind===k).reduce((a,x)=>a+x.amount,0);const cp=s('Остаток контрагента'),svc=s('Разовая услуга'),out=-s('Списание'),wait=s(BWAIT);return {cp,svc,out,wait,bal:Math.round((cp+svc-out)*100)/100}}
const svcBonus=s=>(s.bonus||[]).reduce((a,b)=>a+b.amount,0);
const svcBonusTxt=l=>l.map(b=>`${empName(b.emp)} — ${som(b.amount)}`).join(', ');
// Списание (выплата) накопленного бонуса: не больше остатка, с основанием
function bonusOutDlg(e){const b=bonusSum(e.id);if(!can('bonus'))return toast('Нужно право «Списывать остаток в бонус»','lock',true);if(b.bal<=0)return toast('У сотрудника нет накопленных бонусов','alert',true);
  openModal({form:true,render:()=>({title:'Списать бонус',sub:`${esc(e.fio)} · накоплено ${som(b.bal)}`,body:`<div class="form">${fld('Сумма, сом',inp('bo-sum',b.bal,'inputmode="decimal" class="inp tnum"'),{req:true,id:'bo-sum',hint:`Не больше остатка: ${som(b.bal)}`})}${fld('Дата',inp('bo-date',TODAY,'type="date"'),{req:true,id:'bo-date'})}${fld('Основание',inp('bo-note','','placeholder="Например: выдано с зарплатой за октябрь"'),{req:true,full:true,id:'bo-note'})}</div><div class="note">${ic('info')}<span>Списание уменьшает накопленный остаток бонусов сотрудника. Деньги контрагентов и счёт сотрудника оно не меняет.</span></div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="bo-ok">Списать</button>',
    mount(el,m){$('#bo-ok',el).onclick=()=>{const n=parseNum(val(el,'bo-sum')),dt=val(el,'bo-date'),note=val(el,'bo-note');
      const ok=[setErr(el,'bo-sum',isNaN(n)||n<=0?'Введите сумму':n>b.bal+0.001?`Не больше остатка: ${som(b.bal)}`:''),setErr(el,'bo-date',!dt?'Укажите дату':dt>TODAY?'Дата не может быть позже сегодняшней':''),setErr(el,'bo-note',note?'':'Укажите основание')].every(Boolean);if(!ok)return;
      BONUSOPS.push(born({id:'b'+(BONUSOPS.length+1)+'n',emp:e.id,amount:n,date:dt,by:S.me,note}));log('emp',e.id,`Списан бонус ${som(n)}: ${note}. Остаток бонусов ${som(b.bal-n)}`);m.close();refreshAll();toast(`Бонус списан: ${som(n)}`,'gift')}}})})}
function bonusUndo(x){confirmDlg({title:'Отменить списание бонуса?',text:`${esc(empName(x.emp))}: ${som(x.amount)} от ${fmtD(x.date)} вернётся в накопленный остаток.`,ok:'Отменить списание',danger:true,run:()=>{x.del={by:S.me,at:nowStamp()};log('emp',x.emp,`Отменено списание бонуса ${som(x.amount)} от ${fmtD(x.date)}`);refreshAll();toast('Списание отменено')}})}
function serviceDlg(s0,c0){const e=s0?Object.assign({},s0):{cp:c0?c0.id:'',name:'',date:TODAY,amount:'',resp:c0&&c0.resp||S.me,desc:''};
  const bon=can('bonus'),bs=(s0&&s0.bonus||[]).map(b=>({emp:b.emp,amount:String(b.amount)}));const emps=EMP.filter(x=>x.active||bs.some(b=>b.emp===x.id)).map(x=>[x.id,x.short]);
  const bRows=()=>bs.map((b,i)=>`<div class="bn-row" data-bi="${i}">${sel('sv-be'+i,[['','— сотрудник —'],...emps],b.emp,'data-be aria-label="Сотрудник"')}${inp('sv-ba'+i,b.amount,'inputmode="decimal" class="inp tnum" placeholder="Сумма, сом" data-ba aria-label="Сумма бонуса, сом"')}<button type="button" class="icon-btn sm" data-bx="${i}" title="Убрать" aria-label="Убрать бонус">${ic('x','sm')}</button></div>`).join('');
  const bRead=el=>$$('.bn-row',el).forEach((x,i)=>{bs[i].emp=$('[data-be]',x).value;bs[i].amount=$('[data-ba]',x).value});
  openModal({form:true,size:'mid',render:()=>({title:s0?'Изменить разовую услугу':'Разовая услуга',sub:c0||s0?esc(CPM[e.cp].name):'',body:`<div class="form">
    ${c0||s0?'':fld('Контрагент',cpSel('sv-cp',visCps(false,'projects'),e.cp,{empty:'— выберите —',label:c=>c.name+(c.kind==='oneoff'?' · разовый':'')}),{req:true,full:true,id:'sv-cp'})}
    ${fld('Услуга',inp('sv-name',e.name,'placeholder="Например: проверка учёта за 2025 год"'),{req:true,full:true,id:'sv-name'})}
    ${fld('Дата',inp('sv-date',e.date,'type="date"'),{req:true,id:'sv-date'})}${fld('Стоимость, сом',inp('sv-sum',e.amount,'inputmode="decimal" class="inp tnum"'),{req:true,id:'sv-sum',hint:s0&&svcPaid(s0)?`Уже получено ${som(svcPaid(s0))}`:''})}
    ${fld('Исполнитель',sel('sv-resp',EMP.filter(x=>x.active).map(x=>[x.id,x.short]),e.resp),{id:'sv-resp'})}<div></div>
    ${fld('Описание',`<textarea class="inp" id="sv-desc" style="min-height:60px">${esc(e.desc)}</textarea>`,{full:true,id:'sv-desc'})}
    ${bon?`<div class="fld full" id="sv-bon-f" style="grid-column:1/-1"><span class="lbl">Бонусы сотрудникам</span><div id="sv-bon" class="bn-list">${bRows()}</div><button type="button" class="btn sm" id="sv-badd" style="align-self:flex-start">${ic('plus','sm')}Добавить бонус</button><div class="hint">В сумме не больше стоимости услуги ${tipI('Бонус начисляется, когда услуга оплачена полностью, и копится у сотрудника как остаток. Списывается отдельно: Сотрудники → «Бонусы».')}</div><div class="err"></div></div>`:s0&&bs.length?`<div class="note full" style="grid-column:1/-1">${ic('gift')}<span>Бонусы сотрудникам: ${esc(svcBonusTxt(s0.bonus))}. Менять их может сотрудник с правом «Списывать остаток в бонус».</span></div>`:''}
    ${s0?'':`<label class="check-row full" style="grid-column:1/-1"><input type="checkbox" class="sw" id="sv-paid"><span class="grow">Оплачено сразу<div class="hint">Запишется оплата на всю сумму сегодняшним днём</div></span></label>`}
    ${fld('Файлы: акт, договор, чек',`<input class="inp" type="file" id="sv-f" multiple>`,{full:true,id:'sv-f'})}
    ${s0?fld('Причина изменения',`<textarea class="inp" id="sv-why" style="min-height:56px" placeholder="Например: стоимость согласовали заново"></textarea>`,{full:true,id:'sv-why',hint:'Обязательна, если меняются стоимость или дата'}):''}</div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="sv-ok">${s0?'Сохранить':'Добавить услугу'}</button>`,
    mount(el,m){if(bon){const L=$('#sv-bon',el);$('#sv-badd',el).onclick=()=>{bRead(el);bs.push({emp:bs.length?'':val(el,'sv-resp')||'',amount:''});L.innerHTML=bRows();const a=$$('[data-ba]',L).pop();a&&a.focus()};
        L.onclick=ev=>{const b=ev.target.closest('[data-bx]');if(!b)return;bRead(el);bs.splice(+b.dataset.bx,1);L.innerHTML=bRows()}}
      $('#sv-ok',el).onclick=()=>{const cp=s0?s0.cp:c0?c0.id:+val(el,'sv-cp');const n=parseNum(val(el,'sv-sum'));
      // бонусы: сотрудник и сумма в каждой строке, сотрудники не повторяются, в сумме не больше стоимости; уже списанное не уходит в минус
      let bl=s0&&s0.bonus?s0.bonus:[],bErr='';if(bon){bRead(el);const rows=bs.filter(b=>b.emp||String(b.amount).trim());bl=rows.map(b=>({emp:b.emp,amount:parseNum(b.amount)}));
        if(bl.some(b=>!b.emp))bErr='Выберите сотрудника в каждой строке';else if(bl.some(b=>isNaN(b.amount)||b.amount<=0))bErr='Введите сумму бонуса в каждой строке';else if(new Set(bl.map(b=>b.emp)).size<bl.length)bErr='Сотрудник указан дважды: сложите суммы в одну строку';
        else if(!isNaN(n)&&bl.reduce((a,b)=>a+b.amount,0)>n+0.001)bErr=`Бонусы в сумме больше стоимости услуги: ${som(bl.reduce((a,b)=>a+b.amount,0))}`;
        else if(s0){const was=!!svcBonusOn(s0),will=!isNaN(n)&&n>0&&svcPaid(s0)>=n-0.001;const bad=(s0.bonus||[]).find(o=>{const ow=was?o.amount:0,nw=will?(bl.find(b=>b.emp===o.emp)||{amount:0}).amount:0;return nw<ow&&bonusSum(o.emp).bal-(ow-nw)<-0.001});if(bad)bErr=`${empName(bad.emp)}: бонус уже списан, остаток бонусов ${som(bonusSum(bad.emp).bal)} — ${will?'уменьшить настолько нельзя':'услуга перестанет быть оплаченной, и бонус уйдёт в ожидание'}`}
        const f=$('#sv-bon-f',el);f.classList.toggle('bad',!!bErr);$('.err',f).textContent=bErr}
      const ch=s0?[Math.abs(n-s0.amount)>0.001?`стоимость ${fmtM(s0.amount)} → ${fmtM(n)} сом`:'',val(el,'sv-date')!==s0.date?`дата ${fmtD(s0.date)} → ${fmtD(val(el,'sv-date'))}`:''].filter(Boolean):[];const why=s0?val(el,'sv-why'):'';
      const ok=[c0||s0?true:setErr(el,'sv-cp',cp?'':'Выберите контрагента'),setErr(el,'sv-name',val(el,'sv-name')?'':'Опишите услугу'),setErr(el,'sv-date',val(el,'sv-date')?'':'Укажите дату'),setErr(el,'sv-sum',isNaN(n)||n<=0?'Введите стоимость':s0&&n<svcPaid(s0)?`Не меньше уже полученного: ${som(svcPaid(s0))}`:''),s0?setErr(el,'sv-why',ch.length&&!why?'Укажите причину: меняются стоимость или дата':''):true,!bErr].every(Boolean);if(!ok)return;
      const bWas=JSON.stringify(s0&&s0.bonus||[]),bCh=bon&&JSON.stringify(bl)!==bWas,bTxt=bl.length?'Бонусы сотрудникам: '+svcBonusTxt(bl):'Бонусы сотрудникам убраны';
      const o={name:val(el,'sv-name'),date:val(el,'sv-date'),amount:n,resp:val(el,'sv-resp'),desc:val(el,'sv-desc')};const files=[...$('#sv-f',el).files].map(x=>x.name);
      if(s0){Object.assign(s0,o);s0.files.push(...files);if(ch.length)s0.edited=true;log('s',s0.id,ch.length?`Изменено: ${ch.join('; ')}. Причина: ${why}`:'Услуга изменена',s0.cp);if(bCh){if(bl.length)s0.bonus=bl;else delete s0.bonus;log('s',s0.id,bTxt,s0.cp)}}
      else{const s=born(Object.assign({id:'s'+(SERVICES.length+1)+'n',cp,pays:[],files},o));if(bl.length)s.bonus=bl;if($('#sv-paid',el).checked)s.pays.push({id:s.id+'p1',date:TODAY,amount:n,by:S.me,files:[]});SERVICES.push(s);log('s',s.id,`Разовая услуга «${o.name}» на ${som(n)}${s.pays.length?', оплачена':''}${bl.length?'. '+bTxt:''}`,cp)}
      m.close();refreshAll();toast(s0?'Услуга сохранена':'Разовая услуга добавлена','coins')}}})});
}
function svcActions(s){const left=s.amount-svcPaid(s);const ed=can('projects');const d={src:'svc',ref:s};if(s.del)return [{label:'Открыть',icon:'coins',run:()=>serviceCard(s)}];const dL=opLock(d,'del');return [{label:'Открыть',icon:'coins',run:()=>serviceCard(s)},{label:'Записать оплату',icon:'wallet',disabled:!ed||left<=0,reason:left<=0?'Услуга оплачена полностью':'Нужно право «Вести проекты и разовые услуги»',run:()=>svcPay(s)},{label:'Изменить',icon:'edit',disabled:!ed,run:()=>serviceDlg(s)},{label:'Карточка контрагента',icon:'building',run:()=>openCp(CPM[s.cp])},{sep:true},
  {label:'Удалить',icon:'trash',danger:true,disabled:!!dL,reason:dL,run:()=>opDelDlg(d)}]}
function svcPay(s){tranchDlg({title:'Оплата разовой услуги',sub:esc(s.name)+' · '+esc(CPM[s.cp].name),left:s.amount-svcPaid(s),cp:s.cp,run:(p,lk)=>{const x=Object.assign({id:s.id+'p'+(s.pays.length+1),_ca:nowStamp()},p);s.pays.push(x);log('s',s.id,`Оплата ${som(p.amount)}`,s.cp,{sub:x.id});fPickSave(x,lk,'s',s.id,s.cp,x.id)}})}
function serviceCard(s){
  openModal({size:'mid',live:true,render:m=>{const paid=svcPaid(s),left=s.amount-paid;const st=svcStatus(s);
    const live=s.pays.filter(p=>!p.del);
    return {title:esc(s.name),sub:`${esc(CPM[s.cp].name)} · разовая услуга от ${fmtD(s.date)}`,body:`<div class="row">${pill(st,PST)}${s.del?`<span class="pill red">${ic('trash')}Удалена</span>`:s.edited?`<span class="pill yellow">${ic('edit')}Изменена</span>`:''}</div>
    ${s.del?`<div class="note bad">${ic('trash')}<span><b>Удалена</b> · ${esc(whoName(s.del.by))}, ${fmtDT(s.del.at)}. Причина: ${esc(s.del.why)}. В суммы и итоги не входит.</span></div>`:''}
    <div class="box"><div class="kv"><div><span class="k">Стоимость</span><span class="v tnum strong">${som(s.amount)}</span></div><div><span class="k">Получено</span><span class="v tnum">${som(paid)}</span></div><div><span class="k">Осталось</span><span class="v tnum ${left>0?'red strong':''}">${som(left)}</span></div><div><span class="k">Исполнитель</span><span class="v">${esc(empName(s.resp))}</span></div>${auditKv(s)}</div>${s.desc?`<p style="margin:0">${esc(s.desc)}</p>`:''}</div>
    ${(s.bonus||[]).length&&(can('bonus')||can('staff')||s.bonus.some(b=>b.emp===S.me))?`<div class="box"><h3>Бонусы сотрудникам · ${som(svcBonus(s))}</h3><div class="kv">${s.bonus.filter(b=>can('bonus')||can('staff')||b.emp===S.me).map(b=>`<div><span class="k">${esc(EM[b.emp]?EM[b.emp].fio:empName(b.emp))}</span><span class="v tnum">${som(b.amount)}</span></div>`).join('')}</div><span class="hint">${s.del?'Услуга удалена: бонусы не начислены.':svcBonusOn(s)?`Начислены ${fmtD(svcBonusOn(s))}, когда услуга оплачена полностью, и копятся как остаток бонусов. Списание — Сотрудники → «Бонусы».`:`Ожидают оплаты услуги: начислятся, когда услуга будет оплачена полностью. Оплачено ${som(svcPaid(s))} из ${som(s.amount)}.`}</span></div>`:''}
    <div class="box"><h3>Оплаты · ${live.length}<span class="grow"></span>${can('projects')&&left>0&&!s.del?`<button class="btn sm cta" id="sc-pay">${ic('wallet','sm')}Записать оплату</button>`:''}</h3>${live.length?`<div class="tbl-wrap"><table class="mini m-cards"><thead><tr><th>Дата</th><th>Записал</th><th>Файлы</th><th class="num">Сумма</th><th style="width:36px"></th></tr></thead><tbody>${live.map(p=>{const d={src:'sp',ref:p,own:s};return `<tr class="clk" data-opw="${esc(opKey(d))}" title="Открыть оплату"><td>${fmtD(p.date)}${p.edited?' <span class="tag yellow">изменена</span>':''}</td><td>${esc(whoName(p.by))}</td><td>${(p.files||[]).map(esc).join(', ')||'<span class="faint">—</span>'}</td><td class="num">${fmtM(p.amount)}</td><td>${opMenuBtn(d)}</td></tr>`}).join('')}</tbody></table></div>`:'<span class="faint">Оплат пока не было</span>'}</div>
    ${filesBox(s.files,'sc-f',can('projects')&&!s.del,'Файлы',{ent:'s',id:s.id,cp:s.cp,lk:s.lk||(s.lk=[])})}${histBox('s',s.id)}`,
    foot:`${s.del?'':`<button class="btn" id="sc-more">${ic('more','sm')}Действия</button>`}<div class="grow"></div><button class="btn cta" data-close>Готово</button>`,
    mount(el,mm){if($('#sc-more',el))$('#sc-more',el).onclick=e=>menu(e.currentTarget,svcActions(s).filter(x=>x.label!=='Открыть'));if($('#sc-pay',el))$('#sc-pay',el).onclick=()=>svcPay(s);bindFiles(el,'sc-f',s.files,(f,note)=>{log('s',s.id,'Прикреплены файлы: '+f.join(', ')+fNoteLog(note),s.cp);mm.draw()})}}}});
}

