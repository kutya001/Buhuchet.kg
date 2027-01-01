'use strict';
// Модуль «Контрагенты»: список, архивирование, поступления
/* ═════════════ Контрагенты ═════════════ */
function cpsTabs(){const v=visCps(true);const a=v.filter(c=>!c.archived);return [
 {id:'all',label:'Все',icon:'list',count:a.length},
 {id:'mine',label:'Мои контрагенты',icon:'user',count:CPS.filter(c=>!c.archived&&isMine(c.resp)).length},
 feat('fee')&&can('fee')?{id:'debtors',label:'Должники',icon:'coins',count:a.filter(c=>c.feeDebt>0).length,red:true}:null,
 // «Обращения с сайта» (доработки 20.12.2026, П8, П9): заявки и вопросы с сайта, сообщения контрагентов со страницы по ссылке; счётчик — новые
 sapTabOn()?{id:'appeals',label:'Обращения с сайта',icon:'msg',count:sapNew()}:null,
]}
/* Места в пакете подписки (ТЗ «Доработки 20.11.2026», блок 3, пункт 1; пакет 2, этап 0, поток К): новый активный контрагент — только на свободное место.
   Где: «+ Добавить», «Из свидетельства и выписки», загрузка из Excel, «Вернуть из архива» (и откат «В архиве» в «Истории статусов»).
   Занятые места и пакет считает одна функция подписок subSeats (src/js/core/subs.js, поток Т): активные — все, кроме «В архиве», «Приостановлен» и разовые тоже занимают место */
const seatInfo=()=>typeof subSeats==='function'?subSeats(ORG.id):{pack:Infinity,used:0,free:Infinity};
const seatMsg=s=>`В пакете нет свободных мест: занято ${s.used} из ${s.pack}. Расширьте пакет или переведите контрагента в архив`;
// «Расширить пакет» — окно оплаты подписки потока И, открытое сразу на пакете
const seatGrow=()=>typeof subPayDlg==='function'?subPayDlg('grow'):go('org','sub');
// Хватает мест на need новых активных — true; нет — окно с причиной и false. У владельца — «Расширить пакет», у сотрудника — «Обратитесь к владельцу организации»
function seatOk(need=1){const s=seatInfo();if(s.free>=need)return true;seatDlg(s);return false}
function seatDlg(s){const own=me()&&me().role==='owner';
  openModal({noMax:true,render:()=>({title:'В пакете нет свободных мест',body:`<p style="margin:0;color:var(--muted);line-height:1.55">${esc(seatMsg(s))}.</p>${own?'':`<div class="note" style="margin-top:12px">${ic('info')}<span>Обратитесь к владельцу организации: пакет расширяет он.</span></div>`}`,
    foot:own?`<button class="btn ghost" data-close>Закрыть</button><button class="btn cta" id="seat-grow">${ic('plus','sm')}Расширить пакет</button>`:'<button class="btn cta" data-close>Понятно</button>',
    mount(el,m){const b=$('#seat-grow',el);if(b)b.onclick=()=>{m.close();seatGrow()}}})}).el.classList.add('cfm')}
function cpsAdd(){return [can('createCp')&&{label:'Контрагент',icon:'building',run:addCpDlg},can('cpImport')&&{label:'Загрузка из Excel',icon:'paste',run:importDlg},can('createCp')&&{label:'Из свидетельства и выписки',icon:'upload',run:()=>{if(seatOk())regDocsDlg()},beta:true,sub:'PDF Минюста или свидетельство ИП: форма заполнится сама'}].filter(Boolean)}
// Значок «Показатели не заполнены» у контрагента: в подсказке месяцы, красный — есть просроченные
const cpKpiPill=c=>{const x=kMissOk()&&!c.archived&&kMissCnt().by[c.id];return x?` <span class="pill ${x.over?'red':'yellow'} sm" title="${esc(kMissTip(x))}" aria-label="${esc(kMissTip(x))}">${ic('gauge')}${x.ms.length}</span>`:''};
// Счётчики для столбцов аудита полей (П5): отчёты по контрагенту и видимые файлы — считаются один раз за отрисовку списка
let CP_AUD=null;
function cpAud(){if(CP_AUD&&CP_AUD.at===REPORTS.length+':'+FILES.length&&CP_AUD.t>Date.now()-500)return CP_AUD;const by={},m=TODAY.slice(0,7),f={};
  REPORTS.forEach(r=>{if(r.superseded)return;const x=by[r.cp]||(by[r.cp]={all:0,open:0,done:0,next:''});if(r.status!=='Не требуется')x.all++;if(OPEN.has(r.status)){x.open++;if(!x.next||r.due<x.next)x.next=r.due}if(r.subDate&&r.subDate.slice(0,7)===m)x.done++});
  if(feat('files'))allFiles().forEach(x=>{if(x.cp)f[x.cp]=(f[x.cp]||0)+1});
  return CP_AUD={at:REPORTS.length+':'+FILES.length,t:Date.now(),r:id=>by[id]||{all:0,open:0,done:0,next:''},f}}
function cpCols(){const fee=feat('fee')&&can('fee');return [
 {key:'name',label:'Название',type:'text',w:250,val:c=>c.name,html:c=>`${depIc(c.resp)}<span class="strong">${esc(c.name)}</span>${arcTag(c)}${!c.resp&&!c.archived?` <span class="pill orange sm">${ic('alert')}нет ответственного</span>`:''}${cpKpiPill(c)}`},
 {key:'inn',label:'ИНН',type:'text',w:150,val:c=>c.inn,cls:'mono'},
 ...(depWho(S.me).length?[{key:'dep',label:'Замещаю',type:'enum',w:150,val:c=>isDep(c.resp)?empName(c.resp):''}]:[]),
 {key:'phone',label:'Телефон',type:'text',w:190,val:c=>fmtPhone(c.phone),html:c=>phoneHtml(c.phone),hide:true},
 {key:'form',label:'Форма',type:'enum',w:90,val:c=>c.form,hide:true},
 {key:'regime',label:'Режим налогообложения',type:'enum',w:170,val:c=>c.regime,html:c=>{const w=regWarn(c);return `${esc(c.regime||'')}${w?` <span class="rw-ic" title="${esc(w.txt)}" aria-label="${esc(w.txt)}">${ic('alert','sm')}</span>`:''}`}},{key:'rwarn',label:'Режим не подходит импортёру или экспортёру',type:'enum',w:170,hide:true,val:c=>regWarn(c)?'Да':'Нет'},{key:'regime2',label:'Дополнительный режим',type:'enum',w:170,hide:true,val:c=>c.regime2||''},{key:'ben',label:'Льготы и особые статусы',type:'text',w:220,hide:true,val:c=>(c.ben||[]).join(', ')},
 {key:'gked',label:'Основной ГКЭД',type:'text',w:280,val:c=>c.gked?gkT(c.gked):'',html:c=>c.gked?`<span class="mono">${esc(c.gked)}</span> ${esc(gkName(c.gked))}`:`<span class="pill yellow sm">${ic('alert')}Без ГКЭД</span>`,match:gkMatch,hide:true},
 {key:'gked2',label:'Дополнительные ГКЭД',type:'text',w:220,val:c=>(c.gked2||[]).join(', '),cls:'mono',match:gkMatch,hide:true},
 {key:'gkno',label:'ГКЭД указан',type:'enum',w:120,val:c=>c.gked?'Да':'Нет',hide:true},
 {key:'sft',label:'Тариф Соцфонда',type:'enum',w:190,val:c=>sfName(c),html:c=>{const x=sfState(c);return x?sfPill(x.cur,1)+(x.ask&&x.cur?` <span class="pill yellow sm">${ic('alert')}под вопросом</span>`:''):''},hide:true},
 {key:'sfq',label:'Тариф под вопросом',type:'enum',w:150,val:c=>{const x=sfState(c);return x&&x.ask?'Да':'Нет'},hide:true},
 {key:'ugns',label:'Налоговый орган',type:'enum',w:210,val:c=>ugnsLabel(c.ugns),hide:true},
 {key:'kind',label:'Тип обслуживания',type:'enum',w:150,val:c=>c.kind==='oneoff'?'Разовое':'Постоянное',hide:true},
 {key:'svc',label:'Статус обслуживания',type:'enum',w:190,val:c=>c.status,html:c=>scaleMini('svc',c.status,c)},
 {key:'resp',label:'Ответственный',type:'enum',w:140,val:c=>c.resp?empName(c.resp):''},
 {key:'start',label:'Начало обслуживания',type:'date',w:130,val:c=>c.start,hide:true},
 {key:'onesum',label:'Платит одной суммой',type:'enum',w:150,val:c=>c.oneSum?'Да':'Нет',hide:true},
 {key:'needf',label:'Файл к поступлению обязателен',type:'enum',w:200,val:c=>c.needInFile?'Да':'Нет',hide:true},
 {key:'needpf',label:'Файл к оплате налога обязателен',type:'enum',w:220,val:c=>c.needPayFile?'Да':'Нет',hide:true},
 {key:'contract',label:'Договор',type:'text',w:170,val:c=>c.contract&&c.contract!=='—'?c.contract:'',hide:true},
 {key:'ctill',label:'Договор до',type:'date',w:120,val:c=>(cplAct(c)||{}).till||'',html:c=>{const t=(cplAct(c)||{}).till;return t?`<span class="${cplEnds(c)?'red strong':''}">${fmtD(t)}</span>`:'<span class="faint">—</span>'},hide:true},
 {key:'cend',label:'Договор заканчивается',type:'enum',w:150,val:c=>cplEnds(c)?'Да':'Нет',hide:true},
 {key:'cmail',label:'Почта контакта',type:'text',w:180,val:c=>(cplMain(c)||{}).email||'',hide:true},
 {key:'head',label:'Руководитель',type:'text',w:190,val:c=>c.head||'',hide:true},
 {key:'contact',label:'Контактное лицо',type:'text',w:190,val:c=>c.contact||'',hide:true},
 {key:'nrep',label:'Видов отчётов',type:'int',w:112,num:true,val:c=>c.assign.filter(a=>!a.to).length,hide:true},
 // Аудит полей (доработки 20.12.2026, П5): счётчики и признаки по контрагенту; все скрыты по умолчанию, включаются в «Столбцы»
 {key:'size',label:'Размер бизнеса',type:'enum',w:140,val:c=>bizName(c.size||'small'),hide:true},
 {key:'rall',label:'Отчётов всего',type:'int',w:120,num:true,val:c=>cpAud().r(c.id).all,hide:true},
 {key:'rwork',label:'Несданных отчётов',type:'int',w:140,num:true,val:c=>cpAud().r(c.id).open,hide:true},
 {key:'rdone',label:'Сдано в этом месяце',type:'int',w:150,num:true,val:c=>cpAud().r(c.id).done,hide:true},
 {key:'rnext',label:'Ближайший срок сдачи',type:'date',w:160,val:c=>cpAud().r(c.id).next,hide:true},
 ...(feat('tasks')?[{key:'ctask',label:'Задач открыто',type:'int',w:120,num:true,val:c=>TASKS.filter(t=>t.cp===c.id&&taskOpen(t)).length,hide:true}]:[]),
 ...(feat('projects')?[{key:'cproj',label:'Проектов',type:'int',w:100,num:true,val:c=>PROJECTS.filter(p=>p.cp===c.id).length,hide:true}]:[]),
 ...(feat('files')?[{key:'cfile',label:'Файлов',type:'int',w:90,num:true,val:c=>cpAud().f[c.id]||0,hide:true}]:[]),
 ...(feat('cppage')?[{key:'pgon',label:'Страница контрагента',type:'enum',w:170,val:c=>pgOn(c)?'Включена':'Выключена',html:c=>pgOn(c)?`<span class="green">${ic('eye','sm')} Включена</span>`:'<span class="faint">Выключена</span>',hide:true},
   {key:'tgcp',label:'Telegram',type:'enum',w:120,val:c=>(c.tgs||[]).some(x=>x.st==='on')?'Подключён':'Нет',hide:true}]:[]),
 {key:'note',label:'Примечание',type:'text',w:220,val:c=>c.note||'',hide:true},
 ...(kMissOk()?[{key:'kpin',label:'Не заполнены показатели',type:'enum',w:180,hide:true,val:c=>kMissCnt().by[c.id]?'Да':'Нет'}]:[]),
 {key:'over',label:'Просрочено',type:'int',w:110,num:true,val:c=>c.overdue,html:c=>c.overdue?`<span class="pill red sm">${ic('alert')}${c.overdue}</span>`:'<span class="faint">0</span>'},
 ...(feat('taxpay')&&can('money')?[{key:'free',label:'Свободный остаток',type:'money',w:140,num:true,val:c=>c.free,hide:true}]:[]),
 ...(fee?[{key:'fee',label:'Стоимость обслуживания',type:'money',w:185,num:true,hide:true,val:c=>curTariff(c)?curTariff(c).amount:null,html:c=>{const t=curTariff(c)||c.tariffs.slice().sort((a,b)=>a.from<b.from?-1:1)[0],tx=t?fmtM(t.amount)+` <span class="faint">/ ${t.per==='Y'?'год':'мес'}${t.from>ym(TODAY)?' с '+esc(ymG(t.from)):''}</span>`:'';
     // Доработки 10.12.2026, блок 1, пункт 1: без ставки — ссылка «Указать», со ставкой — сама сумма; нажатие открывает «Стоимость обслуживания: <контрагент>»
     return feeSetOk(c)?`<button type="button" class="linkbtn tnum" data-feeset="${c.id}" title="${t?'Изменить стоимость обслуживания':'Указать стоимость обслуживания'}">${t?tx:'Указать'}</button>`:tx||'<span class="faint">—</span>'}},
   {key:'nofee',label:'Ставка указана',type:'enum',w:120,hide:true,val:c=>c.kind==='oneoff'?'Разовый':c.tariffs.length?'Да':'Нет'},
   {key:'debt',label:'Долг за обслуживание',type:'money',w:165,num:true,total:true,hide:true,val:c=>c.archived?cpOwed(c):Math.round((c.feeDebt+(c.feeSoon||0))*100)/100,html:c=>c.archived&&cpOwed(c)>0?`<span class="red strong">${fmtM(cpOwed(c))}</span>`:c.feeDebt>0?`<span class="red strong">${fmtM(c.feeDebt+(c.feeSoon||0))}</span>`:c.feeSoon>0?`<span title="Досчитано задним числом: срок оплаты ещё не наступил">${fmtM(c.feeSoon)} <span class="pill yellow sm">срок не наступил</span></span>`:'<span class="faint">0,00</span>'}]:[])]}
// Ссылка на стоимость обслуживания в списке: права «Видеть плату за обслуживание» и «Менять журнал тарифов», не разовый и не в архиве
const feeSetOk=c=>feat('fee')&&can('fee')&&can('tariff')&&c.kind!=='oneoff'&&!c.archived;
function cpActions(c){const it=[{label:'Открыть карточку',icon:'building',run:()=>openCp(c)}];
  if(!c.archived){
    if(can('createCp'))it.push({label:'Изменить',icon:'edit',run:()=>editCpDlg(c)});
    if(can('assign')||can('createCp'))it.push({label:'Сменить ответственного',icon:'user',run:()=>respDlg([c])});
    if(can('assign')||can('createCp'))it.push({label:'Подобрать отчёты',icon:'matrix',run:()=>pickForCp(c)});
    if(can('cpArchive')){const linked=c.newId||c.oldId?'Карточка связана перерегистрацией — её можно только отправить в архив':REPORTS.some(r=>r.cp===c.id)?'По контрагенту есть отчёты — его можно только отправить в архив':OPS.some(o=>o.cp===c.id)||FEEPAYS.some(f=>f.cp===c.id)?'По контрагенту есть деньги — его можно только отправить в архив':PROJECTS.some(p=>p.cp===c.id)||SERVICES.some(s=>s.cp===c.id)?'По контрагенту есть проекты или услуги — его можно только отправить в архив':'';
      c._del={label:'Удалить',icon:'trash',danger:true,disabled:!!linked,reason:linked,run:()=>confirmDlg({title:`Удалить ${esc(c.name)}?`,text:'По контрагенту нет отчётов, денег и проектов. Он будет удалён вместе с задачами и файлами карточки; вернуть его нельзя.',ok:'Удалить',danger:true,run:()=>{const i=CPS.indexOf(c);if(i>=0)CPS.splice(i,1);delete CPM[c.id];for(let k=TASKS.length-1;k>=0;k--)if(TASKS[k].cp===c.id)TASKS.splice(k,1);log('org','cps',`Удалён контрагент ${c.name} (ИНН ${c.inn})`);refreshAll();toast('Контрагент удалён','trash')}})}}
    if(feat('taxpay')&&can('money'))it.push({label:'Поступление денег',icon:'wallet',run:()=>inDlg(c)});
    if(feeAccOk(c))it.push({label:'Принять оплату за обслуживание',icon:'coins',sub:c.feeDebt?'Долг '+som(c.feeDebt):'',run:()=>feePayDlg(c)});
    if(can('projects')&&feat('finops'))it.push({label:'Разовая услуга',icon:'coins',run:()=>serviceDlg(null,c)});if(can('projects')&&feat('projects'))it.push({label:'Новый проект',icon:'briefcase',run:()=>projectDlg(null,c)});
    if(feat('fee')&&can('fee')&&c.feeDebt>0)it.push({label:'Напомнить о долге в WhatsApp',icon:'chat',run:()=>waDlg({cp:c,fee:true})});
    if(can('createCp')||can('cpPause')||can('cpArchive')){it.push({sep:true});const l=lastPeriod(c);
      if(c.kind==='oneoff'){if(can('createCp'))it.push({label:'Перевести в постоянное обслуживание',icon:'repeat',run:()=>toRegularDlg(c)})}
      else if(can('cpPause')){const pp=planPause(c);
        if(pp)it.push({label:'Отменить приостановку',icon:'refresh',sub:`Запланирована с ${ymG(pp.from)}`,disabled:!can('rollback'),reason:'Нужно право «Откат статусов»',run:()=>unpauseCp(c)});
        if(l&&l.to==null&&l.from>ym(TODAY))it.push({label:`Изменить возобновление: сейчас с ${ymG(l.from)}`,icon:'play',run:()=>resumeDlg(c)});
        else if(l&&l.to==null){if(!pp)it.push({label:'Приостановить обслуживание',icon:'pause',run:()=>pauseDlg(c)})}
        else if(!pp)it.push({label:'Возобновить обслуживание',icon:'play',run:()=>resumeDlg(c)});
        if(!pp&&c.status==='Приостановлен')it.push({label:'Откатить приостановку',icon:'history',disabled:!can('rollback'),reason:'Нужно право «Откат статусов»',run:()=>rollbackDlg('svc',c.id,'Обслуживается')})}
      if(c.kind!=='oneoff'&&can('createCp')&&can('cpPause'))it.push({label:'Перевести в разовые',icon:'repeat',run:()=>toOneoffDlg(c)});
      if(can('createCp')&&can('cpArchive')&&!(c.newId&&CPM[c.newId]))it.push({label:'Перерегистрация (новый ИНН)',icon:'repeat',sub:'Новая карточка вместо старой',run:()=>reregDlg(c)});
      if(can('cpArchive'))it.push({label:'В архив',icon:'archive',danger:true,run:()=>archiveDlg([c])})}
  }else{if(cpInOk(c))it.push({label:'Поступление денег',icon:'wallet',sub:'Неоплаченные налоги '+som(cpTaxOwed(c)),run:()=>inDlg(c)});
    if(feeAccOk(c))it.push({label:'Принять оплату за обслуживание',icon:'coins',sub:'Долг '+som(cpOwed(c)),run:()=>feePayDlg(c)});
    if(feat('fee')&&can('fee')&&c.feeDebt>0)it.push({label:'Напомнить о долге в WhatsApp',icon:'chat',run:()=>waDlg({cp:c,fee:true})});
    if(can('cpArchive'))it.push({label:'Вернуть из архива',icon:'refresh',run:()=>unarchiveCp(c)})}
  if(feeBackOk(c))it.push({label:'Вернуть аванс',icon:'refresh',sub:som(c.feeAdv),run:()=>feeBackDlg(c)});
  if(c._del){it.push({sep:true},c._del);delete c._del}
  return it}
function renderCps(body,tab,fresh){
  if(tab==='appeals')return renderAppeals(body,fresh);
  const all=visCps(true).filter(c=>!c.archived);
  const noResp=all.filter(c=>!c.resp).length,withOver=all.filter(c=>c.overdue>0).length,nEnd=all.filter(cplEnds).length,deb=visCps(true).filter(c=>c.feeDebt>0||c.archived&&cpOwed(c)>0),arcD=feat('fee')&&can('fee')?deb.filter(c=>c.archived):[];
  const gid='cps-'+tab;
  const kM=kMissOk()?kMissCnt():null,nKpi=kM?all.filter(c=>kM.by[c.id]).length:0;
  const nNoFee=all.filter(c=>c.kind!=='oneoff'&&!c.tariffs.length).length,feeV=feat('fee')&&can('fee');
  const vAll=visCps(true),nPau=all.filter(c=>c.paused).length,nOne=all.filter(c=>c.kind==='oneoff').length,nArc=vAll.filter(c=>c.archived).length,nNoGk=all.filter(c=>!c.gked).length,nRw=all.filter(c=>regWarn(c)).length,nSfq=all.filter(c=>{const x=sfState(c);return x&&x.ask}).length;
  body.innerHTML=(tab==='archive'?'':`<div class="plates">
    ${plate({id:'all',icon:'building',color:'blue',label:'На обслуживании',value:all.length,sub:seeAll('cps')?'вся организация':'закреплены за вами'})}
    ${depWho(S.me).length?plate({id:'dep',icon:'users',color:'blue',label:'Замещаю',value:all.filter(c=>isDep(c.resp)).length,sub:depWho(S.me).map(x=>`${empName(x)} до ${fmtD(depFor(x).till).slice(0,5)}`).join(', '),on:!!(GS[gid]&&GS[gid].filters&&GS[gid].filters.dep)}):''}
    ${plate({id:'noresp',icon:'alert',color:noResp?'orange':'green',label:'Без ответственного',value:noResp,sub:noResp?'владелец получил уведомление':'все закреплены'})}
    ${plate({id:'over',icon:'clock',color:withOver?'red':'green',label:'С просроченными отчётами',value:withOver})}
    ${feat('fee')&&can('fee')?plate({id:'deb',icon:'coins',color:deb.length?'red':'green',label:'Должники',value:deb.length,sub:deb.length?som(deb.reduce((a,c)=>a+(c.archived?cpOwed(c):c.feeDebt),0)):'долгов нет',on:tab==='debtors'}):''}
    ${feeV&&nNoFee?plate({id:'nofee',icon:'coins',color:'yellow',label:'Без стоимости обслуживания',value:nNoFee,sub:'ставка не указана',on:!!(GS[gid]&&GS[gid].filters&&GS[gid].filters.nofee)}):''}
    ${plate({id:'nogk',icon:'alert',color:nNoGk?'yellow':'green',label:'Без ГКЭД',value:nNoGk,sub:nNoGk?'укажите вид деятельности':'у всех указан',on:!!(GS[gid]&&GS[gid].filters&&GS[gid].filters.gkno)})}
    ${nRw?plate({id:'rwarn',icon:'alert',color:'yellow',label:'Режим не подходит',value:nRw,sub:'импортёру или экспортёру',on:!!(GS[gid]&&GS[gid].filters&&GS[gid].filters.rwarn)}):''}
    ${plate({id:'sfq',icon:'shield',color:nSfq?'yellow':'green',label:'Тариф под вопросом',value:nSfq,sub:nSfq?'Соцфонд: не определён или выбран вопреки условиям':'у всех определён',on:!!(GS[gid]&&GS[gid].filters&&GS[gid].filters.sfq)})}
    ${kM?plate({id:'kpin',icon:'gauge',color:nKpi?(all.some(c=>kM.by[c.id]&&kM.by[c.id].over)?'red':'yellow'):'green',label:'Не заполнены показатели',value:nKpi,sub:nKpi?'за текущий и прошлые месяцы':'всё внесено',on:!!(GS[gid]&&GS[gid].filters&&GS[gid].filters.kpin)}):''}
    ${nEnd?plate({id:'cend',icon:'file',color:'yellow',label:'Договор заканчивается',value:nEnd,sub:'в ближайшие 30 дней или уже закончился',on:!!(GS[gid]&&GS[gid].filters&&GS[gid].filters.cend)}):''}
    ${plate({id:'pau',icon:'pause',color:'yellow',label:'Приостановлены',value:nPau,on:!!(GS[gid]&&GS[gid].filters&&GS[gid].filters.svc&&GS[gid].filters.svc.vals.includes('Приостановлен'))})}
    ${plate({id:'one',icon:'briefcase',color:'purple',label:'Разовые',value:nOne,on:!!(GS[gid]&&GS[gid].filters&&GS[gid].filters.kind)})}
    ${plate({id:'arc',icon:'archive',color:'gray',label:'В архиве',value:nArc,sub:'показать в списке',on:!!(GS[gid]&&GS[gid].filters&&GS[gid].filters.svc&&GS[gid].filters.svc.vals.includes('В архиве')&&!GS[gid].filters.debt)})}
    ${arcD.length?plate({id:'arcd',icon:'coins',color:'red',label:'В архиве с долгом',value:arcD.length,sub:som(arcD.reduce((a,c)=>a+cpOwed(c),0)),on:!!(GS[gid]&&GS[gid].filters&&GS[gid].filters.svc&&GS[gid].filters.debt)}):''}
  </div>`)+`<div id="cg"></div>`;
  const pl=body.querySelector('.plates');if(pl)pl.onclick=e=>{const b=e.target.closest('[data-plate]');if(!b)return;const id=b.dataset.plate;const g=GS[gid];
    if(id==='deb'){go('cps','debtors');return}
    // Повторное нажатие на включённую плашку снимает фильтр (как на стенде, п. 9 отчёта «Сделано не как в прототипе»)
    if(!g)return;const was=b.classList.contains('on');g.filters={};if(was){g.page=0;renderPage();return}if(id==='noresp')g.filters.resp={type:'enum',vals:['']};if(id==='nogk')g.filters.gkno={type:'enum',vals:['Нет']};if(id==='rwarn')g.filters.rwarn={type:'enum',vals:['Да']};if(id==='dep')g.filters.dep={type:'enum',vals:depWho(S.me).map(x=>empName(x))};if(id==='cend'){g.filters.cend={type:'enum',vals:['Да']};if(g.hidden&&g.hidden.has('ctill')){g.hidden.delete('ctill');gsave(gid)}}if(id==='nofee'){g.filters.nofee={type:'enum',vals:['Нет']};if(g.hidden&&g.hidden.has('fee')){g.hidden.delete('fee');gsave(gid)}}if(id==='sfq')g.filters.sfq={type:'enum',vals:['Да']};if(id==='kpin')g.filters.kpin={type:'enum',vals:['Да']};if(id==='pau')g.filters.svc={type:'enum',vals:['Приостановлен']};if(id==='one')g.filters.kind={type:'enum',vals:['Разовое']};if(id==='arc')g.filters.svc={type:'enum',vals:['В архиве']};if(id==='arcd'){g.filters.svc={type:'enum',vals:['В архиве']};g.filters.debt={type:'num',from:0.01,to:null};if(g.hidden&&g.hidden.has('debt')){g.hidden.delete('debt');gsave(gid)}}if(id==='over')g.filters.over={type:'num',from:1,to:null};g.page=0;renderPage();if(id==='nofee')setTimeout(()=>{const x=document.querySelector('#cg [data-feeset]');if(x)x.scrollIntoView({block:'nearest',inline:'center'})},60)};
  const rows=()=>{const v=visCps(true);const g=GS[gid];const fs=g&&g.filters&&g.filters.svc;if(fs&&fs.vals&&fs.vals.includes('В архиве'))return v;const a=v.filter(c=>!c.archived);if(tab==='mine')return a.filter(c=>isMine(c.resp));if(tab==='debtors')return v.filter(c=>c.feeDebt>0||c.archived&&cpOwed(c)>0);if(tab==='paused')return a.filter(c=>c.paused);if(tab==='oneoff')return a.filter(c=>c.kind==='oneoff');return a};
  $('#cg',body).addEventListener('click',e=>{const b=e.target.closest('[data-feeset]');if(!b)return;e.preventDefault();e.stopPropagation();feeRateDlg(CPM[+b.dataset.feeset],{list:true})},true);
  grid($('#cg',body),{id:gid,cols:cpCols(),rows,title:'name',searchText:c=>(c.contacts||[]).map(x=>[x.name,x.email,fmtPhone(x.phone),x.phone&&x.phone.digits,x.phone&&x.phone.digits&&phLocal(x.phone).replace(/\D/g,'')].filter(Boolean).join(' ')).join(' '),noun:['контрагент','контрагента','контрагентов'],rowClass:c=>!c.resp&&!c.archived?'warn':c.archived||c.paused?'muted':'',
    actions:cpActions,open:openCp,sort:tab==='debtors'?{key:'debt',dir:-1}:{key:'name',dir:1},ordered:tab==='debtors',preset:S.preset,simulateLoad:fresh,kanban:cpKanban(),
    bulk:tab==='archive'||!(can('assign')||can('createCp')||can('cpArchive')||can('cpBulk')||(feat('cppage')&&can('cpPage')))?null:[...(can('cpBulk')?[{label:'Изменить параметры',icon:'sliders',run:(rs,done)=>cpParamsDlg(rs,done)},{label:'Заполнить по списку',icon:'table',run:(rs,done)=>cpFillDlg(rs,done)}]:[]),...(can('assign')||can('createCp')?[{label:'Назначить ответственного',icon:'user',run:(rs,done)=>respDlg(rs,done)}]:[]),...(feat('cppage')&&can('cpPage')?[{label:'Включить страницу',icon:'link',run:(rs,done)=>pgEnable(rs,done)}]:[]),...(can('cpArchive')?[{label:'В архив',icon:'archive',danger:true,run:(rs,done)=>archiveDlg(rs,done)}]:[])],
    empty:{icon:'building',title:tab==='mine'?'За вами пока не закреплены контрагенты':tab==='archive'?'Архив пуст':'Контрагентов пока нет',text:'',add:tab==='all'&&can('createCp')?addCpDlg:null}});
}
/* Доска контрагентов: столбцы — ответственный (по умолчанию), статус обслуживания, режим, тип обслуживания, форма, налоговый орган, тариф Соцфонда.
   Перенос в столбец сотрудника передаёт контрагента этому ответственному (право «Назначать»), остальное меняется в карточке */
function cpKanban(){return {def:'resp',by:['resp','svc','regime','kind','form','ugns','sft'],
  order:{svc:['Обслуживается','Приостановлен','В архиве']},
  show:{resp:()=>EMP.filter(e=>e.active&&visCps(true).some(c=>c.resp===e.id)).map(e=>e.short),svc:['Обслуживается','Приостановлен']},
  drop(c,key,v,label){const bad=m=>toast(m,'alert',true);
    if(key!=='resp')return bad('Перетаскиванием меняется только ответственный. Остальное — в карточке контрагента');
    if(!(can('assign')||can('createCp')))return bad('Нет права назначать ответственного');if(c.archived)return bad('Контрагент в архиве');
    const e=empByName(v);if(!e)return bad('Выберите столбец сотрудника');
    confirmDlg({title:'Сменить ответственного?',text:`«${esc(c.name)}»: ${esc(empName(c.resp)||'без ответственного')} → ${esc(e.short)}. Новый ответственный получит незавершённые отчёты и открытые задачи контрагента.`,ok:'Передать',run:()=>{transferCp(c,e.id);refreshAll();toast('Ответственный изменён','user')}})}}}
function respDlg(cs,done){
  openModal({form:true,render:()=>({title:cs.length>1?`Ответственный для ${cs.length} контрагентов`:'Сменить ответственного',sub:cs.length>1?'':esc(cs[0].name),
    body:`${fld('Ответственный бухгалтер',sel('rs-e',EMP.filter(e=>e.active).map(e=>[e.id,e.short]),cs.length===1?cs[0].resp:''),{req:true,id:'rs-e'})}<div class="note">${ic('info')}<span>Перейдут незавершённые отчёты, открытые задачи и остаток денег на налоги. Завершённое останется у прежнего.</span></div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="rs-ok">Назначить</button>',
    mount(el,m){$('#rs-ok',el).onclick=()=>{const to=val(el,'rs-e');cs.forEach(c=>transferCp(c,to));m.close();done&&done();refreshAll();toast(cs.length>1?`Ответственный назначен: ${cs.length} контрагентов`:'Ответственный изменён','user')}}})});
}
// Незавершённый отчёт — ещё не «Сдан» или налог по нему не оплачен: при передаче контрагента переходит к новому ответственному
const repUnfinished=r=>!r.superseded&&r.status!=='Не требуется'&&(r.status!=='Сдан'||(feat('taxpay')&&!!tR(r).sum&&r.sum>0&&r.paid<r.sum));
function transferCp(c,to){const from=c.resp;if(from===to)return;c.resp=to;
  REPORTS.filter(r=>r.cp===c.id&&repUnfinished(r)&&(r.resp===from||!r.resp)).forEach(r=>r.resp=to);
  TASKS.filter(t=>t.cp===c.id&&t.exec===from&&taskOpen(t)).forEach(t=>t.exec=to);TSER.filter(s=>s.tpl.cp===c.id&&s.tpl.exec===from&&s.state!=='Завершена').forEach(s=>{s.tpl.exec=to;touch(s)});
  if(c.paysTo==='emp')OPS.filter(o=>o.cp===c.id&&!o.self).forEach(o=>o.holder=to);
  log('cp',c.id,`Ответственный: ${empName(from)||'—'} → ${empName(to)}`,c.id)}
/* Остаток при архивировании: вернуть контрагенту или списать в бонус. Решает владелец или роль с правом */
function restDlg(cs){
  openModal({live:true,render:m=>{const left=cs.filter(c=>c.free>0);
    return {title:'Остаток денег у архивных контрагентов',sub:'Решите, что сделать с остатком: вернуть контрагенту или списать в бонус сотрудника',
    body:left.length?`<div class="tbl-wrap"><table class="mini"><thead><tr><th>Контрагент</th><th>Где деньги</th><th class="num">Остаток</th><th></th></tr></thead><tbody>${left.map(c=>`<tr><td>${esc(c.name)}</td><td>${c.paysTo==='org'?'счёт организации':esc(empName(c.resp))}</td><td class="num strong">${fmtM(c.free)}</td><td class="num" style="white-space:nowrap"><button class="btn sm" data-rf="${c.id}">${ic('refresh','sm')}Вернуть</button>${c.paysTo==='emp'&&feat('accounts')?` <button class="btn sm" data-bn="${c.id}">${ic('gift','sm')}В бонус</button>`:''}</td></tr>`).join('')}</tbody></table></div><div class="hint">Можно решить позже: кнопки есть во вкладке «Деньги» карточки архивного контрагента.</div>`:`<div class="note">${ic('ok')}<span>Остатков больше нет.</span></div>`,
    foot:`<div class="grow"></div><button class="btn cta" data-close>${left.length?'Решить позже':'Готово'}</button>`,
    mount(el){$$('[data-rf]',el).forEach(b=>b.onclick=()=>moneyOpDlg(CPM[+b.dataset.rf],'refund'));$$('[data-bn]',el).forEach(b=>b.onclick=()=>moneyOpDlg(CPM[+b.dataset.bn],'bonus'))}}}});
}
// pausedOnly — вернуть в «К сдаче» только отчёты, которым «Не требуется» поставила приостановка или архив, а не бухгалтер (решение заказчика 30.10.2026, продукт п. В-9)
function assignTypes(c,ids,from,rates,fixed,quiet,cfgs,pausedOnly){ids.forEach(id=>{let a=c.assign.find(a=>a.t===id&&!a.to);if(!a){a={t:id,from:from||TODAY,to:null,resp:null};if(isEnT(id)){const en=enClean(rates&&Array.isArray(rates[id])?rates[id]:null);a.en=en.length?en:enAuto(c)}else a.rate=(rates&&rates[id])||(T[id].rates&&T[id].rates.length?T[id].rates[Math.min(1,T[id].rates.length-1)]:null);
    {const ad=((rates&&rates['add:'+id])||[]).filter(k=>(T[id].rateAdd||[]).some(x=>x.k===k));if(ad.length)a.add=ad}c.assign.push(a)}if(fixed&&fixed[id]!=null)a.fixed=fixed[id];if(cfgs&&cfgs[id])cfgApply(a,cfgs[id]);const t=tEff(T[id],a,c);
  // Срок в днях (доработки 19.12.2026, П6): первая строка — с «Действует с» из окна, срок — из назначения
  if(t.per==='D'){const d0=(cfgs&&cfgs[id]&&cfgs[id].d0)||TODAY;if(!REPORTS.some(r=>r.cp===c.id&&r.t===id&&r.p&&r.p.d&&!r.superseded&&OPEN.has(r.status)))dLineAdd(c,a,d0,a.days);
    if(!quiet)log('cp',c.id,`Назначен отчёт: ${t.name}, по сроку в днях: ${a.days} ${plural(a.days,'день','дня','дней')}, первая строка с ${fmtD(d0)}`,c.id);return}
  // Разовый вид — отчёты только через «Разовый отчёт»; у отключённого вида новые отчёты не создаются
  if(t.oneOff||t.active===false){if(!quiet)log('cp',c.id,`Назначен отчёт: ${t.name}${t.oneOff?' (разовый: создаётся через «Разовый отчёт»)':''}`,c.id);return}
  // за периоды, когда контрагент не обслуживался ни одного месяца, отчёты не создаются (ТЗ; решение заказчика 30.10.2026, продукт п. В-12)
  periodList(t).filter(p=>pend(t,p)>=TODAY.slice(0,8)+'01'||t.per!=='M').filter(p=>!a.until||ym(pstart(t,p))<=a.until).forEach(p=>{if(t.per==='M'&&pstart(t,p)<TODAY.slice(0,8)+'01')return;const svc=c.kind==='oneoff'||pInService(c,t,p);
    // основное место и каждое место учёта, где вид сдаётся в этом периоде (доработки 11.12.2026): контрагент + вид + период + место = один отчёт
    [null,...plsFor(c,t,p).map(x=>x.id)].forEach(pl=>{{const ex=REPORTS.find(r=>r.cp===c.id&&r.t===id&&r.pkey===pstart(t,p)&&samePl(r,pl)&&!r.superseded);if(ex){if(ex.status==='Не требуется'&&!ex.subDate&&ex.due>=TODAY&&!c.archived&&svc&&(!pausedOnly||ex._paused)){ex.status='К сдаче';delete ex._paused;log('r',ex.id,'Статус: Не требуется → К сдаче (назначение восстановлено)',c.id)}return}}
    if(t.per!=='M'&&dueOf(t,p).due<TODAY)return;if(!svc||mcDate(dueOf(t,p).due,'rep'))return;REPORTS.push(makeReport(c,t,p,a.resp||c.resp,pl))})});
  if(!quiet)log('cp',c.id,`Назначен отчёт: ${t.name}${perOwn(t)?', '+PER_LABEL[t.per].toLowerCase()+', '+ruleText(t):''}`,c.id)})}
// Настройка периода из окна «Ставки и сроки отчётов»: по сроку в днях — per 'D' и days; календарная — per, day, mo только у видов с периодом в назначении
function cfgApply(a,g){if(g.per==='D'){a.per='D';a.days=g.days;delete a.day;delete a.mo;return}delete a.days;if(perOwn(T[a.t]))Object.assign(a,{per:g.per,day:g.day,mo:g.mo});else delete a.per}
function perOfYm(t,k){const[y,mo]=k.split('-').map(Number);if(t.per==='D')return {d:k+'-01',n:t.days||30};return t.per==='M'?{y,m:mo}:t.per==='Q'?{y,q:Math.ceil(mo/3)}:t.per==='H'?{y,h:Math.ceil(mo/6)}:{y}}
/* Срок по статусу (ТЗ «Налоговые льготы и особые статусы» → «Меняет сроки»): при установке или снятии статуса несданные отчёты пересчитываются,
   уточнённые, разовые отчёты и сроки, изменённые вручную, не трогаются (dueFixed). cpRedueList — что изменится при статусах ben и датах dates (для подсказки до сохранения) */
function cpRedueList(c,ben,dates){const f=Object.assign({},c,{ben:ben||c.ben||[],benDates:dates!==undefined?dates:c.benDates});
  return REPORTS.filter(r=>r.cp===c.id&&OPEN.has(r.status)&&!r.superseded&&!dueFixed(r)&&T[r.t]).map(r=>{const t=tEff(T[r.t],assignOfT(c,r.t),ben?f:cpAtRep(r,true));const d=dueOf(t,r.p);return d.due!==r.due||d.base!==r.dueBase?{r,d,ben:t.ovBen||null}:null}).filter(Boolean)}
const redueNote=l=>l.length?`Сроки по статусу изменятся у ${l.length} ${plural(l.length,'несданного отчёта','несданных отчётов','несданных отчётов')}: ${l.slice(0,4).map(x=>`${esc(T[x.r.t].short)} ${esc(x.r.plabel)} — ${fmtD(x.r.due)} → ${fmtD(x.d.due)}`).join('; ')}${l.length>4?'; …':''}`:'';
// Какие несданные отчёты сейчас получают срок по статусу: {id отчёта: название статуса} — снимок до изменения статусов
const cpOvMap=c=>Object.fromEntries(REPORTS.filter(r=>r.cp===c.id&&OPEN.has(r.status)&&T[r.t]).map(r=>[r.id,(tFor(r)||{}).ovBen]).filter(x=>x[1]));
// «Ставится по УГНС»: статусы, которые отмечаются сами при этом УГНС (cx — контрагент или черновик формы); сами не снимаются
function ugAuto(cx,ug){const add=ugBens(ug).filter(b=>!(cx.ben||[]).includes(b.name)).map(b=>b.name);if(add.length)cx.ben=[...(cx.ben||[]),...add];return add}
// Смена УГНС: снять статусы, которые ставит прежнее УГНС, а новое — нет (поставленные вручную при другом УГНС не трогаются)
function ugDrop(cx,old,ug){const keep=new Set(ugBens(ug).map(b=>b.name));const drop=ugBens(old).map(b=>b.name).filter(n=>(cx.ben||[]).includes(n)&&!keep.has(n));
  if(drop.length){cx.ben=cx.ben.filter(n=>!drop.includes(n));const bd=cx.benD||cx.benDates;if(bd)drop.forEach(n=>delete bd[n])}return drop}
const ugMsg=(add,drop)=>[...add.map(n=>`Отмечен статус «${n}» по УГНС`),...(drop||[]).map(n=>`Снят статус «${n}» по УГНС`)].join('; ');
// У сохранённого контрагента: отметить или снять статусы по УГНС, записать в историю, пересчитать сроки
function ugApply(c,old){const was=cpOvMap(c);const add=ugAuto(c,c.ugns),drop=ugDrop(c,old,c.ugns);if(!add.length&&!drop.length)return {add,drop,n:0};
  add.forEach(n=>log('cp',c.id,`Отмечен статус «${n}» по УГНС`,c.id));drop.forEach(n=>log('cp',c.id,`Снят статус «${n}» по УГНС`,c.id));touch(c);return {add,drop,n:cpRedue(c,was)}}
function cpRedue(c,was){const l=cpRedueList(c);l.forEach(({r,d,ben})=>{r.dueBase=d.base;r.due=d.due;const wb=was&&was[r.id];log('r',r.id,ben?`Срок по статусу «${ben}»: ${fmtD(d.due)}`:`Срок по каталогу${wb?` (снят статус «${wb}»)`:''}: ${fmtD(d.due)}`,c.id)});return l.length}
function periodsFrom(t,fromYm){const out=[],seen=new Set();for(let k=fromYm;k<=ym(TODAY);k=addMonths(k,1)){const p=perOfYm(t,k);const ps=pstart(t,p);if(seen.has(ps))continue;seen.add(ps);if(pend(t,p)<TODAY)out.push(p)}return out}
function asgDlg(c,a){const t=T[a.t];const st={from:(a.from||TODAY).slice(0,7),until:a.until||'',resp:a.resp||'',dd:a.dueDay||'',note:a.note||'',mark:true};
  const missing=()=>periodsFrom(tEff(t,a,c),st.from).filter(p=>!REPORTS.some(r=>r.cp===c.id&&r.t===t.id&&r.pkey===pstart(tEff(t,a,c),p)));const noPer=t.kind==='internal'||t.oneOff||t.active===false;
  openModal({form:true,size:'mid',render:m=>{const miss=noPer?[]:missing();return {title:'Назначение: '+esc(t.short),sub:`${esc(c.name)} · ${esc(t.name)}`,body:`<div class="form">
    ${fld('С какого периода',inp('ag-from',st.from,'type="month"'),{req:true,id:'ag-from'})}${fld('До какого периода',inp('ag-until',st.until,'type="month"'),{id:'ag-until',hint:'Пусто — бессрочно'})}
    ${fld('Ответственный',sel('ag-resp',[['','Ответственный контрагента: '+empName(c.resp)],...EMP.filter(e=>e.active).map(e=>[e.id,e.fio])],st.resp),{id:'ag-resp',hint:'Например, Соцфонд ведёт кадровик; деньги остаются на счёте ответственного контрагента'})}
    ${t.kind!=='internal'&&t.per!=='Y'&&!t.oneOff?fld('Вариант срока',sel('ag-dd',[['',(dueBen(t,c)?`По статусу «${dueBen(t,c).name}»: `+ruleText(tOv(t,c)):'Как в каталоге: '+ruleText(t))],...[10,15,20,25].filter(d=>d!==t.day).map(d=>[String(d),'до '+d+'-го числа']),['31','до последнего дня месяца']],String(st.dd)),{id:'ag-dd',full:true,hint:'Если у контрагента срок отличается от каталога, например НДС до 25-го или до последнего дня месяца'}):''}
    ${fld('Примечание',inp('ag-note',st.note),{id:'ag-note',full:true})}</div>
    ${miss.length?`<div class="note warn">${ic('history')}<span>Назначение начинается в прошлом: нет отчётов за ${miss.length} ${plural(miss.length,'прошлый период','прошлых периода','прошлых периодов')} (${miss.map(p=>plabel(tEff(t,a),p)).join(', ')}). Они будут созданы.</span></div><label class="check-row"><input type="checkbox" class="sw" id="ag-mark" ${st.mark?'checked':''}><span class="grow">Сразу отметить прошлые периоды сданными${repConfOn()?' и подтверждёнными':''}</span></label>`:''}`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="ag-ok">Сохранить</button>',
    mount(el){const snap=()=>{st.from=val(el,'ag-from')||st.from;st.until=val(el,'ag-until');st.resp=val(el,'ag-resp');st.dd=$('#ag-dd',el)?val(el,'ag-dd'):'';st.note=val(el,'ag-note');if($('#ag-mark',el))st.mark=$('#ag-mark',el).checked};
      $('#ag-from',el).onchange=()=>{snap();m.draw()};
      $('#ag-ok',el).onclick=()=>{snap();if(!setErr(el,'ag-until',st.until&&st.until<st.from?'Период окончания раньше начала':''))return;const ch=[];const miss=noPer?[]:missing();
        if(st.from!==(a.from||TODAY).slice(0,7))ch.push('с '+ymG(st.from));if((st.until||'')!==(a.until||''))ch.push(st.until?'по '+ymLabel(st.until):'бессрочно');
        if((st.resp||'')!==(a.resp||''))ch.push('ответственный: '+empName(st.resp||c.resp));if(String(st.dd||'')!==String(a.dueDay||''))ch.push('срок: '+(st.dd?(+st.dd>=31?'до последнего дня':'до '+st.dd+'-го'):'как в каталоге'));if((st.note||'')!==(a.note||''))ch.push('примечание');
        a.from=st.from+'-01';a.until=st.until||null;a.resp=st.resp||null;a.dueDay=st.dd?+st.dd:null;a.note=st.note;touch(c);const te=tEff(t,a,c);
        REPORTS.filter(r=>r.cp===c.id&&r.t===t.id&&OPEN.has(r.status)).forEach(r=>{r.resp=a.resp||c.resp;if(!dueFixed(r)){const d=dueOf(te,r.p);r.dueBase=d.base;r.due=d.due}});
        if(a.until)REPORTS.filter(r=>r.cp===c.id&&r.t===t.id&&OPEN.has(r.status)&&ym(r.pkey)>a.until).forEach(r=>{r.status='Не требуется';log('r',r.id,`Статус: ${'К сдаче'} → Не требуется (назначение до ${ymLabel(a.until)})`,c.id)});
        miss.forEach(p=>{if(mcDate(dueOf(te,p).due,'rep'))return;const r=born(makeReport(c,te,p,a.resp||c.resp));if(st.mark){Object.assign(r,{status:'Сдан',subDate:r.dueBase,subAt:nowStamp(),subBy:S.me,confAt:nowStamp(),confBy:S.me,confNote:'Прошлый период отмечен при назначении'});r.sum=r.sum??0;r.paid=r.sum||0}REPORTS.push(r);log('r',r.id,st.mark?`Создан за прошлый период и отмечен сданным${repConfOn()?' и подтверждённым':''} при назначении`:'Создан за прошлый период при назначении',c.id)});
        if(miss.length)ch.push(`отчётов за прошлые периоды: ${miss.length}${st.mark?' (отмечены сданными)':''}`);
        if(ch.length)log('cp',c.id,`${t.short}: назначение изменено — ${ch.join(', ')}`,c.id);m.close();derive();refreshAll();toast(ch.length?'Назначение сохранено':'Без изменений')}}}}})}
/* Отметка в «Кто что сдаёт» (доработки 03.12.2026): окно «С какого периода создавать отчёты?» — с текущего или с одного из прошлых периодов вида.
   Прошлых периодов: у ежемесячного 12, квартального 4, полугодового 2, годового 2, не раньше начала обслуживания. done(true) — назначено, done(false) — отмена */
const MX_BACK={M:12,Q:4,H:2,Y:2};
const perPrev=(t,p)=>t.per==='M'?(p.m>1?{y:p.y,m:p.m-1}:{y:p.y-1,m:12}):t.per==='Q'?(p.q>1?{y:p.y,q:p.q-1}:{y:p.y-1,q:4}):t.per==='H'?(p.h>1?{y:p.y,h:1}:{y:p.y-1,h:2}):{y:p.y-1};
function mxPast(c,t){const out=[];let p=perOfYm(t,ym(TODAY));for(let i=0;i<(MX_BACK[t.per]||0);i++){p=perPrev(t,p);if(c.start&&c.kind!=='oneoff'&&pend(t,p)<c.start)break;if(!(t.skipQ&&t.skipQ.includes(p.q)))out.push(p)}return out}
// Какие отчёты появятся: прошлые (с выбранного по ближайший прошлый, кроме уже созданных и периодов без обслуживания) и те, что назначение создаёт само
function mxWill(c,t,past){const a={t:t.id,from:TODAY,to:null,resp:null},te=tEff(t,a,c),has=p=>REPORTS.some(r=>r.cp===c.id&&r.t===t.id&&r.pkey===pstart(te,p)&&!r.pl&&!r.superseded),svc=p=>c.kind==='oneoff'||pInService(c,te,p);
  const old=past.slice().reverse().filter(p=>!has(p)&&svc(p));const seen=new Set(old.map(p=>pstart(te,p)));
  const now=periodList(te).filter(p=>{const s=pstart(te,p);if(seen.has(s)||has(p)||!svc(p))return false;if(te.per==='M')return s>=TODAY.slice(0,8)+'01';return dueOf(te,p).due>=TODAY});
  return {te,old,now}}
function mxAsgDlg(c,t,done){const past=mxPast(c,t);const st={k:'cur',from:past.length?pstart(t,past[0]):'',mark:false};let ok=false;
  const cur=perOfYm(t,ym(TODAY)),near=past[0],nearDue=near?dueOf(tEff(t,{t:t.id},c),near).due:null;
  const chosen=()=>st.k==='old'?past.filter(p=>pstart(t,p)>=st.from):[];
  openModal({form:true,size:'mid',onClose:()=>done(ok),render:m=>{const w=mxWill(c,t,chosen()),all=[...w.old,...w.now].sort((a,b)=>pstart(w.te,a)<pstart(w.te,b)?-1:1);
    return {title:'Назначение: '+esc(t.short),sub:`${esc(c.name)} · ${esc(t.name)}`,body:`<div class="form"><div class="fld full"><label>С какого периода создавать отчёты?</label>
      <label class="check-row"><input type="radio" name="mx-k" value="cur" ${st.k==='cur'?'checked':''}><span class="grow">С текущего периода (${esc(phuman(t,cur))})</span></label>
      <label class="check-row"><input type="radio" name="mx-k" value="old" ${st.k==='old'?'checked':''} ${past.length?'':'disabled'}><span class="grow">С прошлого периода${past.length?'':`<div class="hint">Прошлых периодов нет: контрагент обслуживается с ${fmtD(c.start)}</div>`}</span></label>
      ${past.length?`<div class="mx-per">${sel('mx-from',past.map(p=>[pstart(t,p),phuman(t,p)]),st.from,`aria-label="Прошлый период" ${st.k==='old'?'':'disabled'}`)}</div>`:''}
      ${near&&nearDue>=TODAY?`<div class="hint">${ic('info','sm')} Срок отчёта за ${esc(phuman(t,near))} ещё не прошёл: ${fmtD(nearDue)}</div>`:''}</div></div>
      <div class="note">${ic('file')}<span>${all.length?`Будут созданы отчёты: ${all.map(p=>`${esc(phuman(w.te,p))} — срок ${fmtD(dueOf(w.te,p).due)}${dueOf(w.te,p).due<TODAY?' (просрочен)':''}`).join(', ')}.`:'Новых отчётов сейчас не будет: они появятся, когда наступит период.'}</span></div>
      ${st.k==='old'&&w.old.length?`<label class="check-row"><input type="checkbox" class="sw" id="mx-mark" ${st.mark?'checked':''}><span class="grow">Сразу отметить прошлые периоды сданными${repConfOn()?' и подтверждёнными':''}<div class="hint">Обычно не нужно: прошлый отчёт создают, чтобы его сдать</div></span></label>`:''}`,
      foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="mx-ok">Назначить</button>',
      mount(el){el.querySelectorAll('[name="mx-k"]').forEach(r=>r.onchange=()=>{st.k=r.value;m.draw()});
        if($('#mx-from',el))$('#mx-from',el).onchange=e=>{st.from=e.target.value;m.draw()};if($('#mx-mark',el))$('#mx-mark',el).onchange=e=>st.mark=e.target.checked;
        // после перерисовки фокус в окне, чтобы Enter нажимал «Назначить»
        if(!isMobile()){const f=st.k==='old'&&$('#mx-from',el)||el.querySelector('[name="mx-k"]:checked');if(f)f.focus({preventScroll:true})}
        el.onkeydown=e=>{if(e.key==='Enter'&&!e.target.closest('textarea,button')){e.preventDefault();$('#mx-ok',el).click()}};
        $('#mx-ok',el).onclick=()=>{const old=chosen(),w=mxWill(c,t,old);const from=st.k==='old'&&old.length?st.from:TODAY;
          assignTypes(c,[t.id],from,null,null,true);const a=c.assign.find(x=>x.t===t.id&&!x.to),te=tEff(t,a,c);let n=0;
          w.old.forEach(p=>{if(REPORTS.some(r=>r.cp===c.id&&r.t===t.id&&r.pkey===pstart(te,p)&&!r.pl&&!r.superseded)||mcDate(dueOf(te,p).due,'rep'))return;const r=born(makeReport(c,te,p,a.resp||c.resp));
            if(st.mark){Object.assign(r,{status:'Сдан',subDate:r.dueBase,subAt:nowStamp(),subBy:S.me,confAt:nowStamp(),confBy:S.me,confNote:'Прошлый период отмечен при назначении'});r.sum=r.sum??0;r.paid=r.sum||0}
            REPORTS.push(r);n++;log('r',r.id,st.mark?`Создан за прошлый период и отмечен сданным${repConfOn()?' и подтверждённым':''} при назначении`:'Создан за прошлый период при назначении',c.id)});
          const since=st.k==='old'&&old.length?(t.per==='M'?ymG(ym(st.from)):`периода «${phuman(t,old[old.length-1])}»`):'';
          log('cp',c.id,`Назначен отчёт: ${t.name}${since?` с ${since}; отчётов за прошлые периоды: ${n}${st.mark&&n?' (отмечены сданными)':''}`:''}`,c.id);touch(c);
          ok=true;m.close();derive();refreshAll();toast(`${t.short} назначен: ${c.name}${n?`; за прошлые периоды — ${n} ${plural(n,'отчёт','отчёта','отчётов')}`:''}`)}}}}})}
function repDueDo(r,d,why){log('r',r.id,`Срок сдачи: ${fmtD(r.due)} → ${fmtD(d)} (${why})`,r.cp);r.due=d;r.dueManual=true;touch(r)}
function dueEditDlg(r){if(mcNo(mcRep(r)))return;const t=tR(r);const rs=DICT.reasons.items.filter(x=>x.active).map(x=>x.name);
  openModal({form:true,render:()=>({title:'Изменить срок сдачи',sub:`${esc(CPM[r.cp].name)} · ${esc(t.short)} ${esc(r.plabel)}`,body:`<div class="form">${fld('Новый срок',inp('de-d',r.due,'type="date"'),{req:true,id:'de-d',hint:'Сейчас: '+fmtD(r.due)+(r.dueBase!==r.due?' · по закону '+fmtD(r.dueBase):'')})}${fld('Причина',sel('de-r',rs,rs[0]),{req:true,id:'de-r'})}${fld('Комментарий',inp('de-c',''),{id:'de-c',full:true})}</div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="de-ok">Сохранить</button>',
    mount(el,m){$('#de-ok',el).onclick=()=>{const d=val(el,'de-d');if(!setErr(el,'de-d',d?mcDate(d,'rep'):'Укажите дату'))return;if(d===r.due){m.close();return}const why=val(el,'de-r'),cm=val(el,'de-c');repDueDo(r,d,why+(cm?', '+cm:''));m.close();derive();refreshAll();toast('Срок сдачи изменён')}}})})}
// «Снять назначение» (доработки 05.12.2026): те же две галочки и правило, что в «Подборе отчётов» (pkDropBox, src/js/modules/report-pick.js) — отчёты без движения удаляются, а не получают «Не требуется»
function unassignDlg(c,ids,done){
  const names=ids.map(id=>T[id].short).join(', ');const st={cur:true,past:false};
  const m0=openModal({noMax:true,live:true,render:m=>({title:`Снять назначение: ${esc(names)}?`,body:`<p style="margin:0;color:var(--muted);line-height:1.55">${esc(c.name)} больше не сдаёт ${esc(names)} с сегодняшнего дня. Сданные отчёты останутся.</p>${pkDropBox(c,ids,st)}`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn danger" id="cf-ok">Снять</button>',
    mount(el){pkDropBind(el,st,m);$('#cf-ok',el).onclick=()=>{m.close();let del=0,past=0;
      ids.forEach(id=>{const a=c.assign.find(a=>a.t===id&&!a.to);if(a)a.to=TODAY;const x=pkDrop(c,id,st);del+=x.del;past+=x.past;log('cp',c.id,`Снято назначение: ${T[id].name}${x.del?` (${pkDelTxt(x.del,x.past)})`:''}`,c.id)});
      touch(c);derive();done&&done();refreshAll();toast(`Назначение снято${del?`; ${pkDelTxt(del,past)}`:''}`)}}})});m0.el.classList.add('cfm')
}
function typeChips(id,c,selected){
  return `<div class="chipsel" id="${id}">${RT.filter(t=>ORG.types[t.id]&&ORG.types[t.id].on&&(t.active!==false||selected.has(t.id))).map(t=>{const why=compatible(t,c);const fit=!why&&gkFitType(t,c);return `<button type="button" data-t="${t.id}" class="${selected.has(t.id)?'on':''} ${fit?'gkfit':''}" ${why&&!selected.has(t.id)?'disabled':''} title="${esc(why||(fit?'Подходит по ГКЭД · ':'')+t.name+' · '+t.organ+' · '+ruleText(t))}">${selected.has(t.id)?ic('check','sm'):''}${esc(t.short)}${fit?'<i class="gk-dot" aria-label="Подходит по ГКЭД"></i>':''}</button>`}).join('')}</div>`}
function assignDlg(c){
  const st={sel:new Set(c.assign.filter(a=>!a.to).map(a=>a.t)),rates:{},fixed:{},cfg:{}};const before=new Set(st.sel);c.assign.filter(a=>!a.to).forEach(a=>{if(isEnT(a.t))st.rates[a.t]=(a.en||[]).map(e=>Object.assign({},e));else if(a.rate)st.rates[a.t]=a.rate;if((a.add||[]).length)st.rates['add:'+a.t]=[...a.add];if(a.fixed!=null)st.fixed[a.t]=a.fixed;if(perCfg(T[a.t])){const e=tEff(T[a.t],a);st.cfg[a.t]=e.per==='D'?{per:'D',days:e.days,day:T[a.t].day,mo:T[a.t].after}:{per:e.per,day:e.day,mo:e.per==='Y'?e.ym:e.after}}});
  const cfgOf=id=>st.cfg[id]||(st.cfg[id]={per:T[id].per,day:T[id].day,mo:T[id].per==='Y'?T[id].ym:T[id].after});const before0=JSON.stringify(st.cfg);
  openModal({form:true,size:'mid',render:m=>({title:'Ставки и сроки отчётов',sub:`${esc(c.name)} · ${esc(c.regime||'режим не указан')} · ${esc(c.form)}`,
    body:`<div class="hint">Какие отчёты сдаёт контрагент, меняется кнопкой «Изменить» в блоке «Сдаёт отчёты»: там подбор с описанием каждого отчёта.</div>
    ${st.sel.size?`<div class="box flat"><h3>Ставки</h3>${rateRows(st.sel,st.rates,null,c)||'<span class="faint">Нет видов со ставкой</span>'}</div>`:''}
    ${fixRows(st.sel,st.fixed)}
    ${[...st.sel].some(id=>perCfg(T[id]))?`<div class="box flat"><h3>Периодичность и срок в назначении</h3><span class="hint" style="margin-top:-4px">Внутренняя финансовая отчётность — по требованию контрагента; патент и полис ИП — по сроку в днях или по календарю.</span>${intRows([...st.sel].filter(id=>perCfg(T[id])),cfgOf)}<span class="hint">У каждого контрагента свои периодичность и срок. В каталоге стоят только значения по умолчанию: раз в год, до 1 апреля. При смене периодичности несданные будущие отчёты пересоздаются.</span></div>`:''}
    `,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="as-ok">Сохранить</button>',
    mount(el){bindRates(el,st.rates,st.fixed,{cx:c,redraw:()=>m.draw()});bindInt(el,cfgOf,m);
      $('#as-ok',el).onclick=()=>{const add=[...st.sel].filter(x=>!before.has(x)),rem=[...before].filter(x=>!st.sel.has(x));if(!st.sel.size){toast('Нужен хотя бы один вид отчёта','alert',true);return}
        c.assign.filter(a=>!a.to&&st.sel.has(a.t)).forEach(a=>{const t=T[a.t];const k0=JSON.stringify([a.rate??null,a.en||null,a.add||null]),f0=a.fixed,f1=st.fixed[a.t]??null;
          if(isEnT(t)){const en=enClean(st.rates[a.t]);if(en.length)a.en=en}else{a.rate=st.rates[a.t]||a.rate;const ad=(st.rates['add:'+a.t]||[]).filter(k=>(t.rateAdd||[]).some(x=>x.k===k));if(ad.length)a.add=ad;else delete a.add}
          const chR=JSON.stringify([a.rate??null,a.en||null,a.add||null])!==k0,chF=f1!==(f0??null);
          if(chR||chF){a.fixed=f1;
          if(f1!=null)REPORTS.filter(r=>r.cp===c.id&&r.t===a.t&&OPEN.has(r.status)&&(r.sum==null||r.auto)).forEach(r=>{r.sum=f1;r.auto=true;delete r.lines});
          // История — только названия изменённых полей, без значений (как на стенде, п. 5 отчёта «Сделано не как в прототипе»)
          log('cp',c.id,`Назначение ${t.short}: ${[chR&&'ставка',chF&&'повторяющаяся сумма'].filter(Boolean).join(', ')}`,c.id)}});
        c.assign.filter(a=>!a.to&&st.sel.has(a.t)&&perCfg(T[a.t])&&!add.includes(a.t)).forEach(a=>{const n=cfgOf(a.t);const o=tEff(T[a.t],a);if(n.per===o.per&&(n.per==='D'?n.days===o.days:n.day===o.day&&n.mo===(o.per==='Y'?o.ym:o.after)))return;
          // Смена способа: несданные строки и отчёты с будущим сроком пересоздаются; по сроку в днях → по сроку в днях (другой срок) — меняется только срок следующих строк
          const dd=n.per==='D'&&o.per==='D';if(!dd)for(let i=REPORTS.length-1;i>=0;i--){const r=REPORTS[i];if(r.cp===c.id&&r.t===a.t&&['К сдаче','В работе'].includes(r.status)&&(r.due>=TODAY||r.p&&r.p.d&&!(r.paid>0))&&!r.ver)REPORTS.splice(i,1)}
          cfgApply(a,n);if(dd)REPORTS.filter(r=>r.cp===c.id&&r.t===a.t&&r.p&&r.p.d&&!r.superseded&&!(r.paid>0)&&OPEN.has(r.status)).forEach(r=>{const te=tEff(T[a.t],a,c);r.p={d:r.p.d,n:n.days};r.plabel=plabel(te,r.p);r.phuman=phuman(te,r.p);touch(r)});assignTypes(c,[a.t],null,null,null,true,dd?null:{[a.t]:n});log('cp',c.id,`${T[a.t].short}: ${n.per==='D'?`по сроку в днях: ${n.days} ${plural(n.days,'день','дня','дней')}${dd?' (неоплаченная строка и следующие)':`, первая строка с ${fmtD(n.d0||TODAY)}`}`:`${PER_LABEL[n.per].toLowerCase()}, ${ruleText(tEff(T[a.t],a))}`}`,c.id)});
        if(add.length)assignTypes(c,add,null,st.rates,st.fixed,false,Object.fromEntries(add.filter(id=>perCfg(T[id])).map(id=>[id,cfgOf(id)])));m.close();if(rem.length)unassignDlg(c,rem);else{refreshAll();toast(add.length?`Назначено: ${add.map(x=>T[x].short).join(', ')}`:'Без изменений')}}}})});
}
/* Доработки 03.12.2026, часть Б, блок 1: «С какого периода» при массовом назначении. Период один на всех отмеченных; контрагенту, которого обслуживают позже,
   отчёты создаются с начала обслуживания. Тем, кто вид уже сдаёт, можно поставить более ранний период — создаются недостающие прошлые отчёты, остальное в назначении не меняется */
const mxNoPer=t=>!t||t.oneOff||perOwn(t);
const maFirst=(t,ps)=>ps.reduce((a,p)=>!a||pstart(t,p)<pstart(t,a)?p:a,null);
const maSince=(t,from)=>t.per==='M'?ymG(ym(from)):`периода «${phuman(t,perOfYm(t,ym(from)))}»`;
function maRow(c,t,st){const a=c.assign.find(a=>a.t===t.id&&!a.to),why=compatible(t,c);
  if(!a){if(why)return {k:'off',why};const old=st.k==='old'&&!mxNoPer(t)?mxPast(c,t).filter(p=>pstart(t,p)>=st.from):[];return {k:'new',old,w:mxNoPer(t)?{old:[],now:[]}:mxWill(c,t,old)}}
  const fs=pstart(t,perOfYm(t,ym(a.from||TODAY))),since=maSince(t,a.from||TODAY);
  if(mxNoPer(t)||st.k!=='old'||st.from>=fs)return {k:'has',since,a};
  const w=mxWill(c,t,mxPast(c,t).filter(p=>pstart(t,p)>=st.from&&pstart(t,p)<fs));if(!w.old.length)return {k:'has',since,a,none:true};
  return {k:'chg',since,a,old:w.old,w:{te:w.te,old:w.old,now:[]}}}
// Создать отчёты за прошлые периоды (как в окне сетки); mark — сразу «Сдан» и подтверждён
function maMake(c,t,a,ps,mark){const te=tEff(t,a,c);let n=0;
  ps.forEach(p=>{if(REPORTS.some(r=>r.cp===c.id&&r.t===t.id&&r.pkey===pstart(te,p)&&!r.pl&&!r.superseded)||mcDate(dueOf(te,p).due,'rep'))return;const r=born(makeReport(c,te,p,a.resp||c.resp));
    if(mark){Object.assign(r,{status:'Сдан',subDate:r.dueBase,subAt:nowStamp(),subBy:S.me,confAt:nowStamp(),confBy:S.me,confNote:'Прошлый период отмечен при назначении'});r.sum=r.sum??0;r.paid=r.sum||0}
    REPORTS.push(r);n++;log('r',r.id,mark?`Создан за прошлый период и отмечен сданным${repConfOn()?' и подтверждённым':''} при массовом назначении`:'Создан за прошлый период при массовом назначении',c.id)});return n}
function massAssignDlg(){
  const st={t:(RT.find(x=>x.id==='nds'&&x.active!==false&&ORG.types.nds&&ORG.types.nds.on)||RT.find(x=>x.active!==false&&ORG.types[x.id]&&ORG.types[x.id].on)||{}).id,sel:new Set(),rate:null,k:'cur',from:'',mark:false};
  const pastOf=t=>mxNoPer(t)?[]:mxPast({},t);const fix=t=>{const ps=pastOf(t);if(!ps.some(p=>pstart(t,p)===st.from))st.from=ps.length?pstart(t,ps[0]):''};
  openModal({form:true,size:'mid',render:m=>{const t=T[st.t];const cps=visCps(false,'reports');
    if(!t)return {title:'Назначить отчёт нескольким контрагентам',body:`<div class="note">${ic('info')}<span>В организации не включён ни один вид отчёта. Включите нужные виды в «Справочники → Виды отчётов».</span></div>`,foot:`<div class="grow"></div><button class="btn" data-close>Закрыть</button>`};
    fix(t);const ps=pastOf(t),rows=new Map(cps.map(c=>[c.id,maRow(c,t,st)]));[...st.sel].forEach(id=>{const r=rows.get(id);if(!r||!['new','chg'].includes(r.k))st.sel.delete(id)});
    const picked=[...st.sel].map(id=>[CPM[id],rows.get(id)]),nNew=picked.filter(([,r])=>r.k==='new').length,nChg=picked.length-nNew;
    let nRep=0,nLate=0,nOld=0;picked.forEach(([,r])=>{const all=[...r.w.old,...r.w.now];nRep+=all.length;nOld+=r.w.old.length;all.forEach(p=>{if(dueOf(r.w.te,p).due<TODAY)nLate++})});
    const cur=perOfYm(t,ym(TODAY));
    return {title:'Назначить отчёт нескольким контрагентам',sub:'Выберите вид отчёта, период и отметьте компании',body:`${fld('Вид отчёта',sel('ma-t',RT.filter(x=>ORG.types[x.id]&&ORG.types[x.id].on&&x.active!==false).map(x=>[x.id,`${x.name} · ${x.organ}`]),st.t),{id:'ma-t'})}
    ${isEnT(t)?`<div class="note">${ic('info')}<span>Ставка единого налога подставится каждому контрагенту по его основному и дополнительным ГКЭД и статусам — строками справочника «Ставки единого налога», например «ЕНС-04 · 4 % безнал + 6 % нал». Изменить её можно в карточке контрагента, кнопка «Ставки».</span></div>`:t.rates&&t.rates.length>1?fld(`Ставка для отмеченных ${tipI('Ставку отдельного контрагента потом можно изменить в его карточке')}`,sel('ma-rate',t.rates,st.rate||t.rates[1]),{id:'ma-rate'}):''}
    ${mxNoPer(t)?'':`<div class="form"><div class="fld full"><label>С какого периода</label>
      <label class="check-row"><input type="radio" name="ma-k" value="cur" ${st.k==='cur'?'checked':''}><span class="grow">С текущего периода (${esc(phuman(t,cur))})</span></label>
      <label class="check-row"><input type="radio" name="ma-k" value="old" ${st.k==='old'?'checked':''} ${ps.length?'':'disabled'}><span class="grow">С прошлого периода<div class="hint">Тем, кого обслуживают позже, — с начала обслуживания. Тем, кто вид уже сдаёт, период можно сдвинуть только назад</div></span></label>
      ${ps.length?`<div class="mx-per">${sel('ma-from',ps.map(p=>[pstart(t,p),phuman(t,p)]),st.from,`aria-label="Прошлый период" ${st.k==='old'?'':'disabled'}`)}</div>`:''}</div>
      ${st.k==='old'?`<label class="check-row full" style="grid-column:1/-1"><input type="checkbox" class="sw" id="ma-mark" ${st.mark?'checked':''}><span class="grow">Сразу отметить прошлые периоды сданными${repConfOn()?' и подтверждёнными':''}<div class="hint">Обычно не нужно: прошлый отчёт создают, чтобы его сдать</div></span></label>`:''}</div>`}
    <div class="row"><span class="muted">Срок: ${esc(ruleText(t))}${t.rates&&t.rates.length===1?' · ставка '+esc(t.rates[0]):''}</span><div class="grow"></div><button class="linkbtn" id="ma-all">Отметить все подходящие</button></div>
    <div class="fl-list" style="max-height:340px">${cps.map(c=>{const r=rows.get(c.id),on=r.k==='new'||r.k==='chg';
      const n=r.k==='off'?esc(r.why):r.k==='has'?(r.none?`сдаёт с ${esc(r.since)}; отчёты за прошлые периоды уже есть`:st.k==='old'&&!mxNoPer(t)?`Уже сдаёт с ${esc(r.since)}`:`сдаёт с ${esc(r.since)}`):r.k==='chg'?`сдаёт с ${esc(r.since)} → с ${esc(maSince(t,pstart(t,maFirst(t,r.old))))}`:esc(c.regime||'')+(isEnT(t)?' · '+esc(aRateTxt({t:t.id,en:enAuto(c)},t,true)):'');
      return `<label title="${esc(r.k==='off'?compatTxt(compatHelp(t,c)):'')}" style="${r.k==='off'?'opacity:.5':''}"><input type="checkbox" data-c="${c.id}" ${r.k==='has'||st.sel.has(c.id)?'checked':''} ${on?'':'disabled'}> ${esc(c.name)}<span class="n">${n}</span>${r.k==='new'&&gkFitType(t,c)?'<span class="pill green sm">Подходит по ГКЭД</span>':''}${r.k==='chg'?'<span class="pill blue sm">изменится период</span>':''}</label>`}).join('')}</div>
    ${picked.length&&!mxNoPer(t)?`<div class="note">${ic('file')}<span>Будет создано отчётов: ${nRep} у ${picked.length} ${plural(picked.length,'контрагента','контрагентов','контрагентов')}, из них с прошедшим сроком: ${nLate}</span></div>`:''}`,
    foot:`<span class="muted">Назначить: ${nNew}${nChg?` · изменить период: ${nChg}`:''}</span><div class="grow"></div><button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="ma-ok" ${picked.length?'':'disabled'}>Назначить</button>`,
    mount(el){if(!$('#ma-t',el))return;$('#ma-t',el).onchange=e=>{st.t=e.target.value;st.sel.clear();st.rate=null;st.from='';m.draw()};if($('#ma-rate',el))$('#ma-rate',el).onchange=e=>st.rate=e.target.value;
      el.querySelectorAll('[name="ma-k"]').forEach(r=>r.onchange=()=>{st.k=r.value;m.draw()});if($('#ma-from',el))$('#ma-from',el).onchange=e=>{st.from=e.target.value;m.draw()};if($('#ma-mark',el))$('#ma-mark',el).onchange=e=>st.mark=e.target.checked;
      el.querySelector('.fl-list').onchange=e=>{const x=e.target;x.checked?st.sel.add(+x.dataset.c):st.sel.delete(+x.dataset.c);m.draw()};
      $('#ma-all',el).onclick=()=>{rows.forEach((r,id)=>{if(r.k==='new'||r.k==='chg')st.sel.add(id)});m.draw()};
      $('#ma-ok',el).onclick=()=>{const rt=$('#ma-rate',el)?{[st.t]:val(el,'ma-rate')}:null,mark=st.k==='old'&&st.mark;
        const run=()=>{let a1=0,c1=0,k1=0;
          picked.forEach(([c,r])=>{if(r.k==='new'){const from=r.old.length?pstart(t,maFirst(t,r.old)):TODAY;assignTypes(c,[t.id],from,rt,null,true);const a=c.assign.find(x=>x.t===t.id&&!x.to);
              const n=mxNoPer(t)?0:maMake(c,t,a,r.w.old,mark);k1+=n;a1++;
              log('cp',c.id,`Назначен отчёт: ${t.name}${r.old.length?` с ${maSince(t,from)}; отчётов за прошлые периоды: ${n}${mark&&n?' (отмечены сданными)':''}`:''} · массовое назначение`,c.id)}
            else{const was=maSince(t,r.a.from||TODAY),from=pstart(t,maFirst(t,r.old));r.a.from=from;const n=maMake(c,t,r.a,r.old,mark);k1+=n;c1++;
              log('cp',c.id,`Изменено назначение: ${t.name} — с ${maSince(t,from)} (было: с ${was}); отчётов за прошлые периоды: ${n}${mark&&n?' (отмечены сданными)':''} · массовое назначение`,c.id)}
            touch(c)});
          m.close();derive();refreshAll();toast(`${t.short}: назначен ${a1} ${plural(a1,'контрагенту','контрагентам','контрагентам')}${c1?`, период изменён у ${c1}`:''}${k1?`; отчётов за прошлые периоды — ${k1}`:''}`)};
        if(nChg)confirmDlg({title:'Изменить период назначения?',text:`У ${nChg} ${plural(nChg,'контрагента','контрагентов','контрагентов')} изменится период назначения, будет создано ${nOld} ${plural(nOld,'отчёт','отчёта','отчётов')} за прошлые периоды. Продолжить?`,ok:'Продолжить',run});else run()}}}}});
}
/* Доработки 03.12.2026, часть Б, блок 2: «Изменить параметры» у выбранных контрагентов. Право «Массово изменять параметры контрагентов» (cpBulk) и у каждого параметра — его собственное право,
   как в карточке. Шаг подтверждения перечисляет пропущенных с причиной; в истории — пометка «массовое изменение», общей «Отменить» нет */
const permNm=id=>(PERM_REF.find(x=>x.id===id)||{}).name||id;
function cpParamDefs(){const on=a=>!a.archived&&a.kind!=='oneoff',lp=c=>lastPeriod(c),paused=c=>{const l=lp(c);return !!(l&&l.to)},active=c=>{const l=lp(c);return !!(l&&l.to==null&&l.from<=ym(TODAY))&&!planPause(c)};
  return [
  feat('taxpay')&&{k:'pays',l:'Деньги на налоги переводит',perm:['createCp'],opts:[['emp','На кошелёк ответственного сотрудника'],['org','На счёт организации']],cur:c=>c.paysTo==='org'?'org':'emp',skip:c=>c.archived?'в архиве':'',
    run:(c,v)=>{c.paysTo=v;OPS.filter(o=>o.cp===c.id&&!o.self).forEach(o=>o.holder=v==='org'?'org':c.resp);return 'Деньги на налоги: '+(v==='org'?'на счёт организации':'на кошелёк ответственного')}},
  feat('taxpay')&&feat('fee')&&{k:'one',l:'Платит одной суммой: налоги и обслуживание вместе',perm:['createCp','fee'],opts:[['1','Да'],['0','Нет']],cur:c=>c.oneSum?'1':'0',skip:c=>c.archived?'в архиве':c.kind==='oneoff'?'разовый контрагент':'',
    run:(c,v)=>{c.oneSum=v==='1';return c.oneSum?'Отмечено: платит одной суммой (налоги и обслуживание)':'Снята отметка «Платит одной суммой»'}},
  feat('taxpay')&&{k:'needf',l:'Обязательно требовать прикрепления при поступлении',perm:['createCp'],opts:[['1','Да'],['0','Нет']],cur:c=>c.needInFile?'1':'0',skip:c=>c.archived?'в архиве':'',
    run:(c,v)=>{c.needInFile=v==='1';return c.needInFile?'Включено: обязательно требовать прикрепления при поступлении от контрагента':'Выключено требование файла при поступлении'}},
  feat('taxpay')&&feat('files')&&{k:'needpf',l:'Обязательно требовать файл при оплате налога',perm:['createCp'],opts:[['1','Да'],['0','Нет']],cur:c=>c.needPayFile?'1':'0',skip:c=>c.archived?'в архиве':'',
    run:(c,v)=>{c.needPayFile=v==='1';return c.needPayFile?'Включено: обязательно требовать файл при оплате налога':'Выключено требование файла при оплате налога'}},
  feat('cppage')&&{k:'page',l:'Страница контрагента',perm:['cpPage'],opts:[['on','Включить'],['off','Выключить']],cur:c=>c.page&&c.page.on?'on':'off',skip:(c,v)=>v==='on'&&c.archived?'в архиве':'',
    run:(c,v)=>{if(v==='off'){pgOff(c,'массовое изменение');return ''}const p=c.page||{};c.page={on:true,code:pgNewCode(),at:nowStamp(),by:S.me,codeAt:nowStamp(),hide:p.hide||[],...(p.noUp?{noUp:true}:{}),last:null,lastDev:'',fails:0,lock:0};return 'Страница контрагента включена: создан код доступа'}},
  {k:'svc',l:'Обслуживание',perm:['cpPause'],opts:[['pause','Приостановить с месяца'],['resume','Возобновить']],cur:()=>'',skip:(c,v)=>!on(c)?(c.archived?'в архиве':'разовый контрагент'):v==='pause'?(active(c)?'':planPause(c)?'приостановка уже запланирована':'обслуживание уже приостановлено'):(paused(c)&&!planPause(c)?'':'обслуживается'),
    run:(c,v,x)=>{if(v==='pause'){const f=x.month,l=lp(c);if(l){l.to=addMonths(f,-1);if(l.to<l.from)c.periods.pop()}applyService(c);return `Обслуживание приостановлено с ${ymG(f)}`}
      const l=lp(c),f=maxIso(ym(TODAY),addMonths(l.to,2));if(addMonths(l.to,1)>=f)l.to=null;else c.periods.push({from:f,to:null});applyService(c);return `Обслуживание возобновлено с ${ymG(f)}`}},
  {k:'resp',l:'Ответственный бухгалтер',perm:['assign','createCp'],any:true,opts:EMP.filter(e=>e.active).map(e=>[String(e.id),e.short]),cur:c=>String(c.resp),skip:()=>'',
    run:(c,v)=>{const to=EMP.find(e=>String(e.id)===v).id;transferCp(c,to);return 'Ответственный: '+empName(to)}}].filter(Boolean)}
/* Доработки 10.12.2026 (параметры оплаты), блок 1, пункт 4: параметры оплаты одним значением всем выбранным.
   ex — дополнительные поля под выбором, read — прочитать их в x, bad — ошибка ввода, same — «значение уже такое», why — нужна ли причина,
   mut — то же изменение на копии контрагента для «Что изменится», run — применить и вернуть строку истории */
function cpFeeDefs(cs){if(!feat('fee'))return [];const cur=ym(TODAY),no=c=>c.archived?'в архиве':c.kind==='oneoff'?'разовый контрагент':'';
  const mon=(id,v,lab)=>inp(id,v,`type="month" aria-label="${lab}" style="margin-top:6px"`),early=cs.some(c=>feeEarly(c)&&!c.feeFromStart);
  const ck=(id,on,txt)=>`<label class="check-row fee-mb"><input type="checkbox" id="${id}" ${on?'checked':''}><span class="grow">${txt}</span></label>`;
  const FL={full:'Полный месяц',prorate:'Пропорционально дням',next:'Со следующего месяца'};
  return [
  {k:'start',l:'Дата начала обслуживания',perm:['createCp'],opts:[['set','Указать дату']],money:true,why:()=>true,
    ex:x=>inp('cb-startd',x.start||'',`type="date" max="${TODAY}" aria-label="Дата начала обслуживания" style="margin-top:6px"`),read:(el,x)=>{x.start=val(el,'cb-startd')},
    bad:x=>!x.start?['cb-startd','Укажите дату']:x.start>TODAY?['cb-startd','Дата не может быть позже сегодняшней']:null,
    same:(c,v,x)=>c.start===x.start,skip:(c,v,x)=>no(c)||cpStartWhy(c,x.start),txt:(c,v,x)=>`${fmtD(c.start)} → ${fmtD(x.start)}`,vTxt:x=>fmtD(x.start),
    mut:(y,v,x)=>feeStartMut(y,x.start),run:(c,v,x)=>{const was=c.start;feeStartMut(c,x.start);return `Дата начала обслуживания: ${fmtD(was)} → ${fmtD(x.start)}`}},
  {k:'fee',l:'Стоимость обслуживания',perm:['fee','tariff'],opts:[['set','Указать ставку']],money:true,why:(v,x)=>!x.fonly||x.ffrom<=cur,
    ex:x=>`<div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap">${inp('cb-fsum',x.fsum||'','inputmode="decimal" class="inp tnum" placeholder="Сумма, сом" aria-label="Сумма, сом" style="width:140px"')}${sel('cb-fper',[['M','В месяц'],['Y','В год (одна оплата)']],x.fper||'M','aria-label="Периодичность" style="width:auto"')}${inp('cb-ffrom',x.ffrom||'','type="month" aria-label="Действует с месяца" style="width:auto"')}</div><span class="hint">Действует с месяца — прошлого, текущего или будущего</span>
      ${ck('cb-fonly',x.fonly!==false,'Только тем, у кого ставки нет')}${early?ck('cb-fpre',!!x.fpre,'Начислить и за месяцы до заведения в программе — всем, у кого начало обслуживания раньше'):''}`,
    read:(el,x)=>{x.fsum=val(el,'cb-fsum');x.fper=val(el,'cb-fper')||'M';x.ffrom=val(el,'cb-ffrom');x.fonly=$('#cb-fonly',el).checked;x.fpre=!!($('#cb-fpre',el)&&$('#cb-fpre',el).checked)},
    bad:x=>{const n=parseNum(x.fsum);return isNaN(n)||n<0?['cb-fsum','Введите сумму: 0 или больше']:!x.ffrom?['cb-ffrom','Укажите месяц']:null},
    same:(c,v,x)=>{const e=c.tariffs.find(t=>t.from===x.ffrom);return !!e&&Math.abs(e.amount-parseNum(x.fsum))<0.001&&(e.per||'M')===x.fper},
    skip:(c,v,x)=>no(c)||(x.fonly&&c.tariffs.length?'ставка уже есть':'')||(x.ffrom<feeMin(c,x.fpre)?`месяц раньше допустимого: начисления с ${ymG(feeMin(c,x.fpre))}`:mcFrom(x.ffrom,'fee')),
    vTxt:x=>`${som(parseNum(x.fsum))} ${x.fper==='Y'?'в год':'в месяц'} с ${ymG(x.ffrom)}${x.ffrom<=cur?' (задним числом)':''}`,
    txt:(c,v,x)=>{const e=c.tariffs.find(t=>t.from===x.ffrom);return `${e?som(e.amount):'—'} → ${som(parseNum(x.fsum))} ${x.fper==='Y'?'в год':'в месяц'} с ${ymG(x.ffrom)}`},
    mut:(y,v,x)=>{if(x.fpre&&feeEarly(y))y.feeFromStart=true;const n=parseNum(x.fsum),e=y.tariffs.find(t=>t.from===x.ffrom);if(e){e.amount=n;e.per=x.fper}else y.tariffs.push({amount:n,per:x.fper,from:x.ffrom})},
    run:(c,v,x)=>{const n=parseNum(x.fsum),e=c.tariffs.find(t=>t.from===x.ffrom),was=e?`${som(e.amount)} ${feePer(e)}`:'';if(x.fpre&&feeEarly(c))c.feeFromStart=true;
      if(e)Object.assign(e,{amount:n,per:x.fper,edited:{by:S.me,at:nowStamp(),why:x.why||'массовое изменение'}});else c.tariffs.push({amount:n,per:x.fper,from:x.ffrom,by:S.me,at:TODAY,note:x.why||'Массовое изменение'});
      return `${e?`Изменена ставка с ${ymG(x.ffrom)}: ${was} → ${som(n)} ${feePer({per:x.fper})}`:`Новая ставка ${som(n)} ${feePer({per:x.fper})} с ${ymG(x.ffrom)}`}${x.ffrom<=cur?' (задним числом)':''}`}},
  {k:'first',l:'Первый неполный месяц',perm:['fee','tariff'],opts:Object.entries(FL),money:true,why:()=>false,cur:c=>c.first||'full',
    skip:c=>no(c)||(!c.start||c.start.slice(8)==='01'?'обслуживание начато с 1-го числа':'')||((t=>t&&t.per==='Y')(tariffAt(c,c.start.slice(0,7)))?'ставка в год':''),
    mut:(y,v)=>{y.first=v},run:(c,v)=>{const w=c.first||'full';c.first=v;return `Первый неполный месяц: ${FL[w]} → ${FL[v]}`}},
  {k:'fday',l:'День оплаты обслуживания',perm:['createCp','fee'],opts:Array.from({length:28},(_,i)=>[String(i+1),`${i+1}-е число`]),why:()=>false,cur:c=>String(c.feeDay||1),
    skip:c=>no(c),run:(c,v)=>{const w=c.feeDay;c.feeDay=+v;return `День оплаты обслуживания: ${w} → ${v}`}},
  {k:'off',l:'Месяц без обслуживания',perm:['cpPause','tariff','fee'],opts:[['on','Поставить'],['off','Снять']],money:true,why:()=>true,
    // Галочки «Отчёты этого месяца» — одни на всех выбранных контрагентов (доработки 11.12.2026, отчёты месяца без обслуживания, П7)
    ex:(x,v)=>mon('cb-om',x.om||cur,'Месяц')+(v==='on'?`<label class="check-row"><input type="checkbox" id="cb-orep" ${x.orep!==false?'checked':''}><span class="grow">Не создавать отчёты за этот месяц</span></label><label class="check-row"><input type="checkbox" id="cb-odel" ${x.orep!==false&&x.odel?'checked':''} ${x.orep!==false?'':'disabled'}><span class="grow">Удалить уже созданные отчёты без движения<div class="hint">Удалённые отчёты вернуть нельзя; остальные несданные получат «Не требуется»</div></span></label>`:''),
    read:(el,x)=>{x.om=val(el,'cb-om');if($('#cb-orep',el)){x.orep=$('#cb-orep',el).checked;x.odel=x.orep&&$('#cb-odel',el).checked}},bad:x=>!x.om?['cb-om','Укажите месяц']:null,
    same:(c,v,x)=>v==='on'?feeOffM(c,x.om):!feeOffM(c,x.om),
    skip:(c,v,x)=>no(c)||(v==='on'&&!inService(c,x.om)?(x.om<c.start.slice(0,7)?'месяц до начала обслуживания':'месяц вне обслуживания (приостановка)'):mcFrom(x.om,'fee')),
    vTxt:x=>ymLabel(x.om||cur)+(x.orep===false?', отчёты создаются':x.odel?', созданные отчёты без движения удаляются':''),txt:(c,v,x)=>v==='on'?`${ymLabel(x.om)}: без обслуживания${x.orep===false?', отчёты создаются':(s=>`${s.del.length?`, удалится отчётов: ${s.del.length}`:''}${s.na.length?`, «Не требуется»: ${s.na.length}`:''}`)(feeOffSplit(c,x.om,{rep:x.orep,del:x.odel}))}`:`${ymLabel(x.om)}: обслуживание возвращено`,
    mut:(y,v,x)=>{y.feeOff=y.feeOff||{};y.feeOwn=y.feeOwn||{};if(v==='on'){y.feeOff[x.om]={};delete y.feeOwn[x.om]}else delete y.feeOff[x.om]},
    run:(c,v,x)=>{const r=feeOffApply(c,x.om,v==='on',x.why,true,{rep:x.orep,del:x.odel});return `${v==='on'?`${ymLabel(x.om)} — без обслуживания`:`${ymLabel(x.om)} — обслуживание возвращено`}${feeOffRTxt(r)}${r.tasks?`; задач отменено: ${r.tasks}`:''}${r.back?`; отчётов снова к сдаче: ${r.back}`:''}`}},
  {k:'own',l:'Своя сумма за месяц',perm:['tariff','fee'],opts:[['set','Указать сумму'],['rate','Вернуть сумму по ставке']],money:true,why:()=>true,
    ex:(x,v)=>`<div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap">${inp('cb-wm',x.wm||cur,'type="month" aria-label="Месяц" style="width:auto"')}${v==='set'?inp('cb-wsum',x.wsum||'','inputmode="decimal" class="inp tnum" placeholder="Сумма, сом" aria-label="Сумма, сом" style="width:140px"'):''}</div>${v==='set'?'<span class="hint">0 — за месяц не платит, а отчёты сдаём</span>':''}`,
    read:(el,x)=>{x.wm=val(el,'cb-wm');if($('#cb-wsum',el))x.wsum=val(el,'cb-wsum')},
    bad:(x,v)=>!x.wm?['cb-wm','Укажите месяц']:v==='set'&&(isNaN(parseNum(x.wsum))||parseNum(x.wsum)<0)?['cb-wsum','Введите сумму: 0 или больше']:null,
    same:(c,v,x)=>v==='set'?!!feeOwnM(c,x.wm)&&Math.abs(feeOwnM(c,x.wm).a-parseNum(x.wsum))<0.001:!feeOwnM(c,x.wm),
    skip:(c,v,x)=>no(c)||(v==='set'?(feeOffM(c,x.wm)?'месяц без обслуживания':!inService(c,x.wm)?'месяц вне обслуживания':((t=>!t||(t.per||'M')!=='M')(tariffAt(c,x.wm))?'нет ставки «в месяц» на этот месяц':'')):''),
    vTxt:(x,v)=>v==='set'?`${ymLabel(x.wm||cur)} — ${som(parseNum(x.wsum))}`:`${ymLabel(x.wm||cur)} — по ставке`,
    txt:(c,v,x)=>v==='set'?`${ymLabel(x.wm)}: ${som(feeCharge(c,x.wm))} → ${som(parseNum(x.wsum))}`:`${ymLabel(x.wm)}: снова по ставке`,
    mut:(y,v,x)=>{y.feeOwn=y.feeOwn||{};if(v==='set')y.feeOwn[x.wm]={a:parseNum(x.wsum)};else delete y.feeOwn[x.wm]},
    run:(c,v,x)=>{const z=feeClone(c);delete z.feeOwn[x.wm];const byRate=feeCharge(z,x.wm);
      if(v==='set'){(c.feeOwn=c.feeOwn||{})[x.wm]={a:parseNum(x.wsum),by:S.me,at:nowStamp(),why:x.why,rate:byRate};return `Своя сумма за ${ymLabel(x.wm)}: ${som(parseNum(x.wsum))} (по ставке ${som(byRate)})`}
      if(c.feeOwn){delete c.feeOwn[x.wm];if(!Object.keys(c.feeOwn).length)delete c.feeOwn}return `${ymLabel(x.wm)}: сумма снова по ставке (${som(byRate)})`}}]}
function cpParamsDlg(cs0,done){const cs=cs0.filter(c=>seeAll('cps')||isMine(c.resp)),defs=[...cpParamDefs(),...cpFeeDefs(cs),...cpInfoDefs()],st={v:{},since:'now',x:{fonly:true},month:addMonths(ym(TODAY),1),step:1,why:''};
  const miss=d=>d.any?(d.perm.some(can)?'':d.perm.map(permNm).join('» или «')):d.perm.filter(p=>!can(p)).map(permNm).join('», «');
  const X=()=>Object.assign({},st.x,{month:st.month,why:st.why.trim(),imon:sinceM(st)}),infoOn=()=>defs.some(d=>d.info&&st.v[d.k]);
  const same=(d,c,v)=>d.same?d.same(c,v,X()):d.cur(c)===v;
  const plan=()=>{const ch=new Map(),sk=[];defs.forEach(d=>{const v=st.v[d.k];if(!v)return;cs.forEach(c=>{const why=d.skip(c,v,X())||(same(d,c,v)?'значение уже такое':'');if(why)sk.push([c,d,why]);else{if(!ch.has(c.id))ch.set(c.id,[]);ch.get(c.id).push(d)}})});return {ch,sk}};
  const vTxt=d=>{const v=st.v[d.k],o=d.opts.find(x=>x[0]===v);return d.vTxt?(d.opts.length>1?(o?o[1]+': ':''):'')+d.vTxt(X(),v):d.k==='svc'&&v==='pause'?'приостановить с '+ymG(st.month):(o?o[1]:v)};
  const needWhy=()=>defs.some(d=>st.v[d.k]&&d.why&&d.why(st.v[d.k],X()));
  // Деньги: то же изменение на копии каждого контрагента — долг и аванс до и после
  const imp=(c,ds)=>{const M=ds.filter(d=>d.money);if(!M.length)return null;return feeImpact(c,y=>{y.feeOff=y.feeOff||{};y.feeOwn=y.feeOwn||{};M.forEach(d=>d.mut(y,st.v[d.k],X()))})};
  openModal({form:true,size:'mid',render:m=>{const n=cs.length,act=defs.filter(d=>st.v[d.k]);
    if(st.step===2){const P=plan(),sk=P.sk,I=new Map();P.ch.forEach((ds,id)=>{const x=imp(CPM[id],ds);if(x)I.set(id,x)});
      const V=[...I.values()],grow=V.reduce((a,x)=>a+Math.max(0,x.d1-x.d0),0),fall=V.reduce((a,x)=>a+Math.max(0,x.d0-x.d1),0),adv=V.reduce((a,x)=>a+Math.max(0,x.a1-x.a0),0),nd=V.filter(x=>x.d0<0.005&&x.d1>0.004).length;
      const rowsM=[...P.ch.entries()].filter(([id,ds])=>ds.some(d=>d.txt));
      return {title:`Изменить параметры: ${n} ${plural(n,'контрагент','контрагента','контрагентов')}`,sub:'Проверьте, что изменится',body:`<div class="note">${ic('info')}<span>Отменить разом будет нельзя: каждое изменение записывается в историю контрагента с пометкой «массовое изменение».</span></div>
        <div class="box"><h3>Что изменится</h3><ul>${act.map(d=>{const k=[...P.ch.values()].filter(x=>x.includes(d)).length;return `<li><b>${esc(d.l)}</b>: ${esc(vTxt(d))}${d.info&&sinceM(st)?', с '+ymG(sinceM(st)):''} — ${k} ${plural(k,'контрагент','контрагента','контрагентов')}</li>`}).join('')}</ul></div>
        ${I.size?`<div class="box flat fee-imp"><h3>Деньги</h3><div class="row fee-imp-t">${grow?`<span class="pill red">${ic('alert')}долг вырастет на ${som(feeR2(grow))}</span>`:''}${fall?`<span class="pill green">${ic('ok')}долг уменьшится на ${som(feeR2(fall))}</span>`:''}${adv?`<span class="pill blue">${ic('info')}станет авансом ${som(feeR2(adv))}</span>`:''}${!grow&&!fall&&!adv?'<span class="faint">Долг и аванс не меняются</span>':''}<span class="muted">Долг появится у ${nd} ${plural(nd,'контрагента','контрагентов','контрагентов')}</span></div>${V.some(x=>x.due)?'<div class="hint">Срок оплаты сумм, досчитанных за прошлые месяцы, — ближайший день оплаты обслуживания: до него долг не красный, в «Должниках» и напоминаниях его нет.</div>':''}</div>`:''}
        ${rowsM.length?`<div class="box"><h3>По контрагентам · ${rowsM.length}</h3><div class="tbl-wrap"><table class="mini m-cards"><thead><tr><th>Контрагент</th><th>Было → станет</th>${I.size?'<th class="num">Долг за обслуживание</th>':''}</tr></thead><tbody>${rowsM.slice(0,200).map(([id,ds])=>{const c=CPM[id],x=I.get(id);return `<tr><td>${esc(c.name)}</td><td class="wrap">${ds.filter(d=>d.txt).map(d=>esc(d.l+': '+d.txt(c,st.v[d.k],X()))).join('<br>')}</td>${I.size?`<td class="num">${x?`${fmtM(x.d0)} → <b>${fmtM(x.d1)}</b>`:'<span class="faint">не меняется</span>'}</td>`:''}</tr>`}).join('')}</tbody></table></div></div>`:''}
        ${sk.length?`<div class="box"><h3>Пропускаются · ${sk.length}</h3><ul>${sk.slice(0,40).map(([c,d,w])=>`<li>${esc(c.name)} — ${esc(d.l.split(':')[0])}: ${esc(w)}</li>`).join('')}${sk.length>40?`<li class="faint">и ещё ${sk.length-40}</li>`:''}</ul></div>`:''}`,
        foot:`<button class="btn ghost" id="cb-back">Назад</button><div class="grow"></div><button class="btn cta" id="cb-ok" ${P.ch.size?'':'disabled'}>Применить: ${P.ch.size}</button>`,
        mount(el){$('#cb-back',el).onclick=()=>{st.step=1;m.draw()};$('#cb-ok',el).onclick=e=>{if(e.currentTarget.disabled)return;e.currentTarget.disabled=true;const x=X();
          P.ch.forEach((ds,id)=>{const c=CPM[id],b0=feeSnap(c),I0=I.get(id),M=[];ds.forEach(d=>{const t=d.run(c,st.v[d.k],x);if(!t)return;if(d.money)M.push(t);else log('cp',c.id,t+(d.why&&d.why(st.v[d.k],x)&&x.why?'. Причина: '+x.why:'')+' · массовое изменение',c.id)});
            if(I0){feeMarkLate(c,b0);log('cp',c.id,`${M.join('; ')}${x.why?'. Причина: '+x.why:''}. Долг за обслуживание: ${som(I0.d0)} → ${som(I0.d1)} · массовое изменение`,c.id)}else if(M.length)log('cp',c.id,M.join('; ')+' · массовое изменение',c.id);touch(c)});
          const k=P.ch.size,s=cs.length-k;m.close();done&&done();derive();refreshAll();toast(`Изменено: ${k} ${plural(k,'контрагент','контрагента','контрагентов')}; пропущено: ${s}`)}}}}
    const W=needWhy();
    return {title:`Изменить параметры: ${n} ${plural(n,'контрагент','контрагента','контрагентов')}`,sub:cs0.length>n?`Без ${cs0.length-n}: вне вашей области «Свои»`:'Выберите, что изменить; остальное не меняется',
      body:`<div class="form">${defs.map(d=>{const w=miss(d),v=st.v[d.k];return fld(esc(d.l),`${sel('cb-'+d.k,[['','Не менять'],...d.opts],v||'',w?'disabled':'')}${d.k==='svc'&&v==='pause'?inp('cb-month',st.month,`type="month" min="${ym(TODAY)}" aria-label="Приостановить с месяца" style="margin-top:6px"`):''}${v&&d.ex?d.ex(st.x,v):''}`,{id:'cb-'+d.k,full:true,hint:w?`Нужно право «${w}»`:d.k==='svc'?'К разовым контрагентам и контрагентам в архиве не применяется; «В архив» — отдельное действие':d.k==='page'?'При включении у каждого контрагента свой код':d.money?'Разовым контрагентам и контрагентам в архиве не применяется':''})}).join('')}
        ${infoOn()?sinceFld('cb-since',st,{hint:'Для режима, формы, УГНС, размера бизнеса и льгот. Прошлый или будущий месяц; отчёты каждому выбираются в его карточке'}):''}
        ${act.some(d=>d.why)?fld('Причина',inp('cb-why',st.why,'placeholder="Одна на всех выбранных"'),{full:true,id:'cb-why',req:W,hint:W?'Обязательна: меняются деньги за прошлые месяцы или дата начала':'Необязательна'}):''}</div>
        <div class="hint">Реквизиты и ГКЭД меняются только в карточке. Режим, форма, УГНС, размер и льготы здесь меняются без подбора отчётов: в карточке появится плашка «Отчёты не выбраны». Своё значение каждому — «Заполнить по списку».</div>`,
      foot:`<button class="btn ghost" data-close>Отмена</button><div class="grow"></div><button class="btn cta" id="cb-next" ${act.length?'':'disabled'}>Далее</button>`,
      mount(el){const rd=()=>{defs.forEach(d=>{if(st.v[d.k]&&d.read)d.read(el,st.x)});if($('#cb-why',el))st.why=val(el,'cb-why')};
        defs.forEach(d=>{const s=$('#cb-'+d.k,el);if(s)s.onchange=()=>{rd();st.v[d.k]=s.value;if(d.k==='fee'&&s.value&&!st.x.ffrom)st.x.ffrom=ym(TODAY);m.draw()}});
        $$('#cb-fonly,#cb-fpre,#cb-wm,#cb-om,#cb-orep,#cb-odel',el).forEach(e=>e.addEventListener('change',()=>{rd();m.draw()}));
        sinceBind(el,'cb-since',st,()=>{rd();m.draw()});
        const mo=$('#cb-month',el);if(mo)mo.onchange=()=>{if(mo.value>=ym(TODAY))st.month=mo.value};
        $('#cb-next',el).onclick=()=>{rd();let ok=true;defs.forEach(d=>{const v=st.v[d.k];if(!v||!d.bad)return;const b=d.bad(st.x,v);setErr(el,'cb-'+d.k,b?b[1]:'');if(b)ok=false});
          if(needWhy()&&!st.why.trim()){ok=false;setErr(el,'cb-why','Укажите причину')}if(!ok)return;st.step=2;m.draw()}}}}});
}
function allocText(o){const p=(o.alloc||[]).map(x=>{const r=REPORTS.find(y=>y.id===x.r);return r?`${repTitle(r)} ${r.plabel} — ${fmtM(x.a,false)}`:''}).filter(Boolean);(o.feeAlloc||[]).forEach(x=>p.push(`обслуживание ${ymLabel(x.m)} — ${fmtM(x.a,false)}`));const adv=advOf(o);if(adv>0&&p.length)p.push(`аванс — ${fmtM(adv,false)}`);return p.join('; ')}
const advOf=o=>Math.max(0,o.amount-(o.alloc||[]).reduce((a,x)=>a+x.a,0));
/* Поступление от контрагента: одна общая сумма + детализация по отчётам (и, если нужно, за обслуживание) */
function inDlg(c0,edit,pre){
  const st={cp:c0?c0.id:(visCps().find(c=>c.kind!=='oneoff')||{}).id,total:edit?(edit.total??edit.amount):'',date:edit?edit.date:TODAY,alloc:{},fee:{},acc:edit?edit.holder:null,why:'',lk:[]};
  // pre — «Принять деньги» у отчёта {r, amt} или за месяц и за весь период «По месяцам» {list:[{r, amt}] от старых к новым, total, note}
  // Общая сумма разносится по списку от старых к новым: у «Принять деньги» за месяц она равна сумме списка, у чека из Telegram — сумме оплаченного «К оплате» (излишек — аванс)
  // Чек контрагента из «Принять» (v119): уже в поле «Файлы», при сохранении прикрепляется к поступлению; сам чек принимается только при сохранении (16.11, блок 1)
  st.rcpt=pre&&pre.file||null;
  if(pre&&c0){if(pre.list){let t=pre.total;pre.list.forEach(x=>{const a=Math.round(Math.min(t,x.amt)*100)/100;if(a>0){st.alloc[x.r]=a;t-=a}})}else st.alloc[pre.r]=pre.amt;st.total=pre.list?pre.total:pre.amt;st.pre=c0.id}
  const prevFee={},own={};if(edit){(edit.alloc||[]).forEach(x=>{st.alloc[x.r]=x.a;own[x.r]=x.a});(edit.feeAlloc||[]).forEach(x=>{st.fee[x.m]=x.a;prevFee[x.m]=x.a})}
  const fv=v=>v==null||v===''?'':String(v);
  // Уже получено под отчёт без этого поступления: при изменении его собственная часть (и оплата из неё) не считается чужой
  const already=r=>Math.max(0,r.paid-(own[r.id]||0),(r.recv||0)-(own[r.id]||0));
  openModal({form:true,size:'wide',render:m=>{
    const c=CPM[st.cp];
    const reps=c?REPORTS.filter(r=>r.cp===c.id&&!r.superseded&&tR(r).sum&&r.sum>0&&r.status!=='Не требуется'&&(r.sum-already(r)>0||st.alloc[r.id]!=null)).sort((a,b)=>a.payDue<b.payDue?-1:1):[];
    const arc=!!(c&&c.archived),feeOk=c&&feat('fee')&&!noSvc(c)&&can('fee')&&c.paysTo==='org'&&(!arc||!!edit);
    const fGot=mm=>feeGot(c,mm)-(prevFee[mm]||0);const fLeft=mm=>feeCharge(c,mm)-fGot(mm);
    const fms=feeOk?feeMonths(c).filter(mm=>fLeft(mm)>0||st.fee[mm]!=null):[];
    const left=r=>Math.max(0,r.sum-already(r));
    const one=!edit&&c&&c.oneSum&&feeOk;
    if(one&&st.pre!==c.id){st.pre=c.id;st.alloc={};st.fee={};const eom=lastDay(ym(TODAY));let tot=0;
      reps.filter(r=>r.payDue<=eom).forEach(r=>{const x=left(r);if(x>0){st.alloc[r.id]=x;tot+=x}});
      fms.filter(mm=>mm<=ym(TODAY)).forEach(mm=>{const x=fLeft(mm);if(x>0){st.fee[mm]=x;tot+=x}});st.total=tot||''}
    const iStyle='style="max-width:130px;margin-left:auto;text-align:right"';
    return {title:edit?'Изменить поступление':'Поступление от контрагента',sub:c?`${esc(c.name)} · на ${c.paysTo==='org'?'счёт организации':'счёт '+esc(empName(c.resp))}${fms.length?' · плата за обслуживание — на счёт организации':''}`:'',
    body:`${edit?inEditNote(edit):''}${pre&&pre.list?`<div class="note">${ic('coins')}<span><b>${esc(pre.note)}.</b> Сумма разнесена по отчётам от старых месяцев к новым; поправьте общую сумму — распределение пересчитается. Излишек останется авансом контрагента — «Поступило и не потрачено».</span></div>`:''}${one?`<div class="note">${ic('coins')}<span><b>Платит одной суммой: налоги и обслуживание вместе.</b> Деление подставлено само: обслуживание за текущий месяц и налоги со сроком до конца месяца. Поправьте суммы, если контрагент перевёл иначе.</span></div>`:''}<div class="form">${c0||edit?'':fld('Контрагент',cpSel('in-cp',visCps(),st.cp),{req:true,full:true,id:'in-cp'})}
      ${fld('Общая сумма, сом',inp('in-sum',fv(st.total),'inputmode="decimal" class="inp tnum" placeholder="15 000"'),{req:true,id:'in-sum'})}${fld('Дата',inp('in-date',st.date,`type="date" max="${TODAY}"`),{req:true,id:'in-date'})}</div>
    <div class="box flat"><h3>За что эти деньги<span class="grow"></span><button class="btn sm" id="in-auto" type="button">${ic('list','sm')}Распределить по срокам</button></h3>
      ${reps.length||fms.length?`<div class="tbl-wrap"><table class="mini"><thead><tr><th>Отчёт</th><th>Период</th><th>Срок оплаты</th><th class="num">К уплате</th><th class="num" title="Уже получено от контрагента под этот отчёт (или уже оплачено)">Уже получено</th><th class="num" style="width:150px">Распределить сейчас</th><th class="num">Осталось</th></tr></thead><tbody>
      ${reps.map(r=>`<tr><td>${esc(repTitle(r))}</td><td>${esc(r.plabel)}</td><td class="${r.payDue<TODAY?'red strong':''}">${fmtD(r.payDue)}</td><td class="num">${fmtM(r.sum)}</td><td class="num">${fmtM(already(r))}</td><td class="num"><input class="inp tnum" data-al="${r.id}" data-max="${left(r)}" value="${fv(st.alloc[r.id])}" inputmode="decimal" ${iStyle} aria-label="Распределить на ${esc(repTitle(r))}"></td><td class="num strong" data-rest="al${r.id}" data-base="${left(r)}"></td></tr>`).join('')}
      ${fms.map(mm=>`<tr><td>${ic('coins','sm')} Обслуживание</td><td>${esc(ymLabel(mm))}</td><td>${fmtD(feeDue(c,mm))}</td><td class="num">${fmtM(feeCharge(c,mm))}</td><td class="num">${fmtM(fGot(mm))}</td><td class="num"><input class="inp tnum" data-fm="${mm}" data-max="${fLeft(mm)}" value="${fv(st.fee[mm])}" inputmode="decimal" ${iStyle} aria-label="Распределить на обслуживание"></td><td class="num strong" data-rest="fm${mm}" data-base="${fLeft(mm)}"></td></tr>`).join('')}
      </tbody><tfoot><tr><td colspan="3"><b>Итого</b></td><td class="num"><b>${fmtM(reps.reduce((s,r)=>s+r.sum,0)+fms.reduce((s,mm)=>s+feeCharge(c,mm),0))}</b></td><td class="num"><b>${fmtM(reps.reduce((s,r)=>s+already(r),0)+fms.reduce((s,mm)=>s+fGot(mm),0))}</b></td><td class="num"><b id="in-t-now"></b></td><td class="num"><b id="in-t-rest"></b></td></tr></tfoot></table></div>`:(()=>{const un=c?REPORTS.filter(r=>r.cp===c.id&&!r.superseded&&r.status!=='Не требуется'&&r.sum>r.paid).length:0;return `<span class="faint">${un?`Деньги на все неоплаченные налоги (${un} ${plural(un,'отчёт','отчёта','отчётов')}) уже получены — эта сумма станет авансом контрагента.`:'Неоплаченных налогов нет — вся сумма станет авансом контрагента.'}</span>`})()}
      <div id="in-sumline" class="row"></div>
      <span class="hint">${arc?'Контрагент в архиве: принять можно только на неоплаченные налоги, аванс не создаётся.':'Излишек останется авансом.'}${fms.length?' Часть за обслуживание на виртуальный счёт не попадает.':''}</span></div>
    ${fld('Файлы: платёжка, чек, скрин перевода',`${rcptFileRow(st.rcpt,'in-rcpt',!st.rcpt&&pre&&pre.sent?pre.file:null)}${c?fPickRow(st.lk,'in-lk'):''}<input class="inp" type="file" id="in-f" multiple>`,{full:true,id:'in-f',req:!!(c&&c.needInFile),hint:c&&c.needInFile?'Для этого контрагента файл обязателен'+(edit&&(edit.files||[]).length?`: уже приложено ${edit.files.length}`:''):''})}
    ${edit?`<div class="form">${fld('Счёт',sel('in-acc',[['org','Счёт организации'],...EMP.filter(e=>(e.active&&e.role!=='owner')||e.id===edit.holder).map(e=>[e.id,'Счёт '+e.short+(e.id===c.resp?' — ответственный':'')])],st.acc),{id:'in-acc'})}<div></div>${fld('Причина изменения',`<textarea class="inp" id="in-why" style="min-height:56px" placeholder="Например: ошибка в сумме платёжки">${esc(st.why)}</textarea>`,{full:true,id:'in-why',hint:'Обязательна, если меняются сумма, дата, детализация или счёт'})}</div>`:''}`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="in-ok">${edit?'Сохранить':'Записать поступление'}</button>`,
    mount(el,mm){
      const sl=$('#in-sumline',el);
      const calc=()=>{const tot=parseNum(st.total);const a=Object.values(st.alloc).reduce((s,v)=>s+(+v||0),0),f=Object.values(st.fee).reduce((s,v)=>s+(+v||0),0);const d=a+f,T_=isNaN(tot)?0:tot;
        let rest=0;$$('[data-rest]',el).forEach(td=>{const k=td.dataset.rest;const v=k.startsWith('al')?(+st.alloc[k.slice(2)]||0):(+st.fee[k.slice(2)]||0);const x=+td.dataset.base-v;rest+=Math.max(0,x);td.textContent=fmtM(x);td.classList.toggle('red',x<0);td.classList.toggle('faint',x===0)});
        if($('#in-t-now',el)){$('#in-t-now',el).textContent=fmtM(d);$('#in-t-rest',el).textContent=fmtM(rest)}
        sl.innerHTML=`<span>Детализация: <b class="tnum">${fmtM(d)}</b>${f?` <span class="muted">(налоги ${fmtM(a)}, обслуживание ${fmtM(f)})</span>`:''}</span><div class="grow"></div>${d>T_?`<span class="pill red">${ic('alert')}больше общей суммы на ${fmtM(d-T_)}</span>`:T_-d>0?`<span class="pill blue">${ic('info')}аванс ${fmtM(T_-d)}</span>`:T_>0?`<span class="pill green">${ic('ok')}сходится</span>`:''}`;return {tot,a,f,d}};
      calc();
      if($('#in-cp',el))$('#in-cp',el).onchange=e=>{st.cp=+e.target.value;st.alloc={};st.fee={};st.total='';st.lk.length=0;mm.draw()};fPickBind(el,'in-lk',()=>st.cp,st.lk);
      // За месяц и за весь период: при правке общей суммы распределение по отчётам пересчитывается от старых месяцев к новым
      const reAlloc=()=>{let t=parseNum(st.total);t=isNaN(t)||t<0?0:t;pre.list.forEach(x=>{const a=Math.round(Math.min(t,x.amt)*100)/100;if(a>0){st.alloc[x.r]=a;t-=a}else delete st.alloc[x.r]});
        $$('[data-al]',el).forEach(i=>{i.value=fv(st.alloc[i.dataset.al])})};
      $('#in-sum',el).oninput=e=>{st.total=e.target.value;if(pre&&pre.list)reAlloc();calc()};$('#in-date',el).oninput=e=>{st.date=e.target.value};
      if($('#in-why',el)){$('#in-why',el).oninput=e=>{st.why=e.target.value};$('#in-acc',el).onchange=e=>{st.acc=e.target.value}}
      $$('[data-al]',el).forEach(i=>i.oninput=()=>{const n=parseNum(i.value);if(isNaN(n))delete st.alloc[i.dataset.al];else st.alloc[i.dataset.al]=n;calc()});
      $$('[data-fm]',el).forEach(i=>i.oninput=()=>{const n=parseNum(i.value);if(isNaN(n))delete st.fee[i.dataset.fm];else st.fee[i.dataset.fm]=n;calc()});
      if($('#in-rcpt-x',el))$('#in-rcpt-x',el).onclick=()=>{st.rcpt=null;mm.draw()};if($('#in-rcpt-back',el))$('#in-rcpt-back',el).onclick=()=>{st.rcpt=pre.file;mm.draw()};
      $('#in-auto',el).onclick=()=>{let t=parseNum(st.total);if(isNaN(t)){t=reps.reduce((s,r)=>s+left(r),0)+fms.reduce((s,f)=>s+fLeft(f),0);st.total=t}st.alloc={};st.fee={};reps.forEach(r=>{const x=Math.min(t,left(r));if(x>0){st.alloc[r.id]=x;t-=x}});fms.forEach(f=>{const x=Math.min(t,fLeft(f));if(x>0){st.fee[f]=x;t-=x}});mm.draw()};
      $('#in-ok',el).onclick=()=>{const {tot,f,d}=calc();if(!setErr(el,'in-date',!st.date?'Укажите дату':mcDate(st.date,'fin')))return;
        if(!setErr(el,'in-sum',!c?'Выберите контрагента':isNaN(tot)||tot<=0?'Введите сумму больше нуля':d>tot?`Сумма детализации больше общей на ${som(d-tot)}: общая сумма должна быть не меньше`:''))return;
        if(arc){const av0=edit?Math.max(0,advOf(edit)):0,mx=feeR2(reps.reduce((s,r)=>s+left(r),0)+(edit?fms.reduce((s,mm)=>s+fLeft(mm),0):0)+av0);if(!setErr(el,'in-sum',tot>mx+0.001?`Не больше неоплаченных налогов: ${som(mx)}`:tot-d>av0+0.001?'Контрагент в архиве: распределите всю сумму на отчёты':''))return}
        let bad=false;$$('[data-al],[data-fm]',el).forEach(i=>{const n=parseNum(i.value);const b=!isNaN(n)&&(n<0||n>+i.dataset.max+.001);i.style.borderColor=b?'var(--red)':'';if(b)bad=true});
        if(bad){toast('В строке сумма больше, чем нужно оплатить','alert',true);return}
        if(c.needInFile&&!$('#in-f',el).files.length&&!st.rcpt&&!st.lk.length&&!(edit&&((edit.files||[]).length||(edit.lk||[]).length))){setErr(el,'in-f','Прикрепите файл: для этого контрагента поступление без файла не сохраняется');return}
        const alloc=Object.entries(st.alloc).filter(([,v])=>v>0).map(([r,v])=>({r:+r,a:v})),feeAlloc=Object.entries(st.fee).filter(([,v])=>v>0).map(([k,v])=>({m:k,a:v}));
        // Изменение: на налоги должно остаться не меньше уже потраченного; причина — если меняются сумма, дата, детализация или счёт
        let ch=[];if(edit){const minT=inMin(edit);if(tot-f<minT-0.001){setErr(el,'in-sum',`Из этого поступления на налоги уже потрачено ${som(minT)}: столько должно остаться на налоги. Чтобы уменьшить сильнее, сначала измените или удалите оплату налога`);return}
          const t0=edit.total??edit.amount,d0=allocText(edit)||'аванс',d1=allocText({amount:tot-f,alloc,feeAlloc})||'аванс';
          if(Math.abs(tot-t0)>0.001)ch.push(`общая сумма ${fmtM(t0)} → ${fmtM(tot)} сом`);if(st.date!==edit.date)ch.push(`дата ${fmtD(edit.date)} → ${fmtD(st.date)}`);if(d0!==d1)ch.push(`детализация «${d0}» → «${d1}»`);if(st.acc!==edit.holder)ch.push(`счёт: ${accName(edit.holder)} → ${accName(st.acc)}`);
          if(!setErr(el,'in-why',ch.length&&!st.why.trim()?'Укажите причину: меняются '+ch.map(s=>s.split(/[ :]/)[0]==='общая'?'сумма':s.split(/[ :]/)[0]).join(', '):''))return}
        // Чек из «Отправленных файлов» принимается здесь, одним действием с деньгами; его уже принял или отклонил другой — поступление без него
        const rc=edit?{file:null,warn:''}:pgRcptSave(pre,!!st.rcpt,`поступлению от ${fmtD(st.date)}`,'поступление сохранено');
        const files=[...$('#in-f',el).files].map(x=>x.name);const holder=c.paysTo==='org'?'org':c.resp;
        const note=alloc.length?'За '+alloc.map(x=>T[REPORTS.find(y=>y.id===x.r).t].short).join(', '):feeAlloc.length?'За обслуживание':'Аванс';
        let op=edit;
        if(edit){(edit.feeAlloc||[]).forEach(x=>{c.feePaid[x.m]=(c.feePaid[x.m]||0)-x.a});for(let i=FEEPAYS.length-1;i>=0;i--)if(FEEPAYS[i].op===edit.id)FEEPAYS.splice(i,1);
          Object.assign(edit,{amount:tot-f,total:tot,alloc,feeAlloc,date:st.date,note,holder:st.acc});edit.files=(edit.files||[]).concat(files);if(ch.length)edit.edited=true;touch(edit);HIST.push({at:nowStamp(),who:S.me,ent:'in',id:edit.id,cp:c.id,what:ch.length?`Изменено: ${ch.join('; ')}${files.length?'; добавлены файлы: '+files.join(', '):''}. Причина: ${st.why.trim()}`:files.length?'Прикреплены файлы: '+files.join(', '):'Сохранено без изменений'})}
        else{op={id:OPID++,cp:c.id,kind:'in',amount:tot-f,total:tot,alloc,feeAlloc,date:st.date,by:S.me,holder,note,files,_ca:nowStamp(),_ub:S.me,_ua:nowStamp()};OPS.push(op);HIST.push({at:nowStamp(),who:S.me,ent:'in',id:op.id,cp:c.id,what:`Поступление ${som(tot)} записано`})}
        feeAlloc.forEach(x=>{c.feePaid[x.m]=(c.feePaid[x.m]||0)+x.a;FEEPAYS.push({id:fpId(),cp:c.id,month:x.m,amount:x.a,date:st.date,by:S.me,holder:'org',op:op.id,_ca:nowStamp()})});
        // Чек — ссылкой на файл контрагента, без копии (16.11, блок 2, пункт 1); выбранные «Из файлов контрагента» — тоже ссылками (пункт 9)
        if(rc.file){op.lk=op.lk||[];if(!op.lk.includes(rc.file))op.lk.push(rc.file)}fPickSave(op,st.lk,'in',op.id,c.id);
        if(!edit)log('cp',c.id,`Поступление ${som(tot)}${allocText(op)?': '+allocText(op):''}`,c.id);mm.close();refreshAll();if(rc.warn)toast(rc.warn,'alert');else toast(edit?'Поступление изменено':'Поступление записано','wallet')}}};
  }});
}
function moneyOpDlg(c,kind){
  const titles={bonus:['Списать остаток в бонус','Сумма станет бонусом сотрудника.'],refund:['Вернуть остаток контрагенту','Деньги возвращены контрагенту']};
  openModal({form:true,render:()=>({title:titles[kind][0],sub:`${esc(c.name)} · свободный остаток ${som(c.free)}`,body:`<div class="form">${fld('Сумма, сом',inp('mo-sum',c.free,'inputmode="decimal" class="inp tnum"'),{req:true,id:'mo-sum'})}${fld('Дата',inp('mo-date',TODAY,'type="date"'),{req:true,id:'mo-date'})}${fld(kind==='bonus'?'Причина':'Комментарий',inp('mo-note',kind==='bonus'?'Остаток после оплаты налогов':''),{full:true,id:'mo-note'})}</div><div class="note">${ic('lock')}<span>${titles[kind][1]} Изменить потом нельзя, только отменить.</span></div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="mo-ok">${kind==='bonus'?'Списать':'Записать возврат'}</button>`,
    mount(el,m){$('#mo-ok',el).onclick=()=>{const n=parseNum(val(el,'mo-sum'));if(!setErr(el,'mo-sum',isNaN(n)||n<=0?'Введите сумму больше нуля':n>c.free?`Свободно только ${som(c.free)}`:'')||!setErr(el,'mo-date',mcDate(val(el,'mo-date')||TODAY,'fin')))return;
      OPS.push(Object.assign({id:OPID++,cp:c.id,kind,amount:n,date:val(el,'mo-date'),by:S.me,holder:cpPayAcc(c),note:val(el,'mo-note')},kind==='bonus'&&c.resp?{bonusTo:c.resp}:{}));log('cp',c.id,`${kind==='bonus'?'Списано в бонус':'Возврат контрагенту'} ${som(n)}`,c.id);m.close();refreshAll();toast(kind==='bonus'?'Списано в бонус':'Возврат записан')}}})});
}

