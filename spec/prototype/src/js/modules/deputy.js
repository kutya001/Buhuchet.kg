'use strict';
/* Доработки 26.12.2026, П4: заместитель. Запись DEPS: {id, who — кого замещают, to — кто, from, till (включительно), note, st: wait — предложение, on — назначен, off — завершён, rej — отклонён, by, at, endAt, endBy, endWhy}.
   Доступ проверяется при каждом обращении по датам (depFor, depWho в core/session.js), задача по расписанию нужна только для записи «Срок закончился» */
const depPer=d=>`${fmtD(d.from)} – ${fmtD(d.till)}`;
const depHit=(d,a,b)=>d.from<=b&&d.till>=a;
const depOpen=d=>(d.st==='on'||d.st==='wait')&&d.till>=TODAY;
const depOf=id=>DEPS.filter(d=>d.who===id||d.to===id).sort((a,b)=>a.from<b.from?1:-1);
const DEP_ST={wait:['Ждёт подтверждения','yellow'],on:['Назначен','green'],off:['Завершён','faint'],rej:['Отклонён','red']};
const depStTxt=d=>d.st==='on'&&d.from>TODAY?['Начнётся '+fmtD(d.from).slice(0,5),'blue']:d.st==='on'?['Сейчас','green']:DEP_ST[d.st];
// Строка под именем в списке сотрудников
function depLine(e){const a=depFor(e.id);if(a)return `в отпуске до ${fmtD(a.till).slice(0,5)}, замещает ${empName(a.to)}`;const w=depWho(e.id);return w.length?`замещает: ${w.map(empName).join(', ')}`:DEPS.some(d=>d.who===e.id&&d.st==='wait'&&d.till>=TODAY)?'предлагает заместителя':''}
function depErr(who,to,from,till,skip){const o=x=>x!==skip&&(x.st==='on'||x.st==='wait')&&depHit(x,from,till);
  if(!to)return 'Выберите сотрудника';if(to===who)return 'Заместитель — другой сотрудник';if(!EM[to]||!EM[to].active)return 'Сотрудник заблокирован';
  let x=DEPS.find(d=>o(d)&&d.who===who);if(x)return `На эти дни уже ${x.st==='wait'?'предложен':'назначен'} ${empName(x.to)}: ${depPer(x)}`;
  x=DEPS.find(d=>o(d)&&d.who===to);if(x)return `${empName(to)} сам отсутствует в эти дни: ${depPer(x)}`;
  x=DEPS.find(d=>o(d)&&d.to===who);if(x)return `${empName(who)} в эти дни замещает ${empName(x.who)}: сначала завершите то замещение`;return ''}
const depStaff=()=>EMP.filter(e=>e.active&&(e.role==='owner'||(ROLES.find(r=>r.id===e.role)||{perms:[]}).perms.includes('staff')));
function depSay(ids,k,v,who){const text=dot1(tplFill(k,v));[...new Set(ids)].forEach(id=>{const u=EM[id];if(!u||u.active===false||id===S.me)return;bellPut(id,{kind:'other',ev:k,open:who?{k:'employee',id:who}:{k:'profile'},text,key:bellOnce(k+':'+id)});
  if(tgLive(u))TG_LOG.unshift({id:TG_LOG.length+1,at:nowStamp(),to:u.short+' '+u.tg,org:ORG.name,kind:'Замещение',st:'Ожидает',tries:0,err:'',txt:text})})}
const depVars=d=>({сотрудник:empName(d.who),заместитель:empName(d.to),с:fmtD(d.from),по:fmtD(d.till)});
function depLogB(d,t,who){const x=who?{who}:undefined;log('emp',d.who,t,null,x);log('emp',d.to,t,null,x)}
function depEnd(d,why,sys){if(!depOpen(d)&&d.st!=='on')return;d.st='off';d.endAt=nowStamp();d.endBy=sys?'system':S.me;d.endWhy=why||'';depLogB(d,`Замещение завершено: ${empName(d.to)} вместо ${empName(d.who)}, ${depPer(d)}${why?`. ${why}`:''}`,sys?'system':undefined)}
// Срок вышел — запись в историю обоих; предложение, которое не успели подтвердить, закрывается
function depTick(){if(typeof bellPut!=='function')return;DEPS.forEach(d=>{if(d.till>=TODAY||d.st!=='on'&&d.st!=='wait')return;if(d.st==='wait'){d.st='rej';d.endAt=nowStamp();d.endBy='system';d.endWhy='Не подтвердили до конца срока';return}
  d.st='off';d.endAt=addDays(d.till,1)+' 00:00';d.endBy='system';d.endWhy='Срок закончился';depLogB(d,`Замещение закончилось: ${empName(d.to)} вместо ${empName(d.who)}, ${depPer(d)}`,'system')})}
// Сотрудника заблокировали: его замещения заканчиваются; назначивший и отсутствующий узнают
function depBlocked(e){DEPS.filter(d=>(d.who===e.id||d.to===e.id)&&depOpen(d)).forEach(d=>{const w=d.st==='wait';depEnd(d,`${e.short} заблокирован`);if(!w||d.to===e.id)depSay([d.by,d.who,d.to].filter(x=>x!==e.id),'tgDepOff',{...depVars(d),причина:`${e.short} заблокирован`})})}
function depActs(e){if(!e.active)return [];if(can('staff'))return [{label:'Назначить заместителя',icon:'users',sub:'На время отпуска или болезни',run:()=>depDlg(e)}];return []}
// mode: '' — назначить, 'ask' — предложение самого сотрудника; d — изменить срок
function depDlg(e,mode,d){openModal({form:true,render:()=>({title:d?'Изменить замещение':mode==='ask'?'Предложить заместителя':'Назначить заместителя',sub:`${mode==='ask'?'На дни, когда вас не будет':'Вместо кого: '+esc(e.fio)}`,body:`<div class="form">
    ${fld('Заместитель',sel('dp-to',[['','— выберите —'],...EMP.filter(x=>x.active&&x.id!==e.id).map(x=>[x.id,x.short])],d?d.to:'',d?'disabled':''),{req:true,full:true,id:'dp-to'})}
    ${fld('С какого числа',inp('dp-from',d?d.from:TODAY,'type="date"'),{req:true,id:'dp-from'})}${fld('По какое число',inp('dp-till',d?d.till:addDays(TODAY,13),`type="date" min="${TODAY}"`),{req:true,id:'dp-till',hint:'Включительно'})}
    ${fld('Примечание',inp('dp-note',d?d.note:'','maxlength="200" placeholder="Например: отпуск"'),{full:true,id:'dp-note'})}</div>
    <div class="note">${ic('info')}<span>В эти дни заместитель видит и ведёт контрагентов, отчёты и задачи: на них пометка «замещаю». Права — его собственной роли, проекты не входят. Напоминания придут ему. Ответственный не меняется.${mode==='ask'?' Предложение подтвердит сотрудник с правом «Сотрудники и роли».':''}</span></div>`,
  foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="dp-ok">${d?'Сохранить':mode==='ask'?'Предложить':'Назначить'}</button>`,
  mount(el,m){$('#dp-ok',el).onclick=()=>{const to=d?d.to:val(el,'dp-to'),from=val(el,'dp-from'),till=val(el,'dp-till'),note=val(el,'dp-note').trim();
    const okD=[setErr(el,'dp-from',from?'':'Укажите дату'),setErr(el,'dp-till',!till?'Укажите дату':from&&till<from?'Раньше начала':till<TODAY?'Этот день уже прошёл':'')].every(Boolean);if(!okD)return;
    if(!setErr(el,'dp-to',depErr(e.id,to,from,till,d)))return;
    if(d){const was=depPer(d);Object.assign(d,{from,till,note});depLogB(d,`Срок замещения: ${was} → ${depPer(d)} (${empName(d.to)} замещает ${empName(d.who)})`);depSay([d.to,d.who],'tgDepOn',depVars(d));m.close();refreshAll();return toast('Замещение изменено')}
    const n={id:'d'+(DEPS.reduce((a,x)=>Math.max(a,+String(x.id).slice(1)||0),0)+1),who:e.id,to,from,till,note,st:mode==='ask'?'wait':'on',by:S.me,at:nowStamp()};DEPS.push(n);
    if(mode==='ask'){depLogB(n,`Предложен заместитель: ${empName(to)} вместо ${empName(e.id)}, ${depPer(n)}${note?' ('+note+')':''}`);depSay(depStaff().map(x=>x.id),'tgDepAsk',depVars(n),e.id)}
    else{depLogB(n,`Назначен заместитель: ${empName(to)} вместо ${empName(e.id)}, ${depPer(n)}${note?' ('+note+')':''}`);depSay([to,e.id],'tgDepOn',depVars(n))}
    m.close();refreshAll();toast(mode==='ask'?'Предложение отправлено':`Назначен: ${empName(to)}`,'users')}}})})}
function depYes(d){const er=depErr(d.who,d.to,d.from,d.till,d);if(er)return toast(er,'alert',true);d.st='on';d.okBy=S.me;depLogB(d,`Замещение подтверждено: ${empName(d.to)} вместо ${empName(d.who)}, ${depPer(d)}`);depSay([d.to,d.who],'tgDepOn',depVars(d));refreshAll();toast('Заместитель назначен','users')}
function depNo(d){openModal({form:true,render:()=>({title:'Отклонить предложение',sub:`${esc(empName(d.to))} вместо ${esc(empName(d.who))}, ${depPer(d)}`,body:fld('Причина',inp('dn-why','','maxlength="200" placeholder="Например: он сам в отпуске"'),{req:true,full:true,id:'dn-why'}),foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="dn-ok">Отклонить</button>',
  mount(el,m){$('#dn-ok',el).onclick=()=>{const w=val(el,'dn-why').trim();if(!setErr(el,'dn-why',w?'':'Укажите причину'))return;d.st='rej';d.endAt=nowStamp();d.endBy=S.me;d.endWhy=w;depLogB(d,`Замещение отклонено: ${empName(d.to)} вместо ${empName(d.who)}, ${depPer(d)}. Причина: ${w}`);depSay([d.who],'tgDepRej',{...depVars(d),причина:w});m.close();refreshAll();toast('Предложение отклонено')}}})})}
// Блок «Замещение» — в карточке сотрудника и в «Моём профиле»; own — профиль
function depBox(e,own){const L=depOf(e.id),now=L.filter(depOpen),old=L.filter(d=>!depOpen(d)),st=can('staff');if(!L.length&&!own&&!(st&&e.active))return '';
  const row=d=>{const [t,c]=depStTxt(d),mine=d.who===e.id;return `<div class="li dep-li"><div class="grow"><div class="t1">${mine?`Замещает ${esc(empName(d.to))}`:`${own?'Вы замещаете':'Замещает сотрудника'} ${esc(empName(d.who))}`} <span class="pill sm ${c}">${t}</span></div><div class="t2">${depPer(d)}${d.note?' · '+esc(d.note):''}${d.endWhy&&!depOpen(d)?' · '+esc(d.endWhy):''}</div></div>
    ${depOpen(d)?d.st==='wait'?(st?`<button type="button" class="btn sm" data-dep="no:${d.id}">Отклонить</button><button type="button" class="btn sm cta" data-dep="yes:${d.id}">Подтвердить</button>`:own&&d.who===S.me?`<button type="button" class="btn sm" data-dep="end:${d.id}">Отозвать</button>`:''):st?`<button type="button" class="btn sm" data-dep="ed:${d.id}">Изменить срок</button><button type="button" class="btn sm" data-dep="end:${d.id}">Завершить</button>`:'':''}</div>`};
  return `<div class="box dep-box"><h3>Замещение<span class="grow"></span>${own&&!isAdmin()?`<button type="button" class="btn sm" data-dep="ask:0">${ic('users','sm')}Предложить заместителя</button>`:st&&e.active?`<button type="button" class="btn sm" data-dep="new:0">${ic('users','sm')}Назначить заместителя</button>`:''}</h3>
    ${now.length?`<div class="list">${now.map(row).join('')}</div>`:`<span class="faint">${own?'На время отпуска ваших клиентов может вести коллега':'Сейчас замещений нет'}</span>`}${old.length?`<details class="rc-det"><summary>Прошлые замещения · ${old.length}</summary><div class="list">${old.map(row).join('')}</div></details>`:''}</div>`}
function depMount(el,e){$$('[data-dep]',el).forEach(b=>b.onclick=()=>{const [k,id]=b.dataset.dep.split(':'),d=DEPS.find(x=>x.id===id);
  if(k==='new')return depDlg(e);if(k==='ask')return depDlg(e,'ask');if(!d)return;if(k==='yes')return depYes(d);if(k==='no')return depNo(d);if(k==='ed')return depDlg(EM[d.who],'',d);
  if(k==='end')confirmDlg({title:d.st==='wait'?'Отозвать предложение?':'Завершить замещение?',text:d.st==='wait'?'Предложение закроется, заместителем никто не станет.':`${esc(empName(d.to))} сразу перестанет видеть дела ${esc(empName(d.who))}. Сделанное останется за тем, кто сделал.`,ok:d.st==='wait'?'Отозвать':'Завершить',run:()=>{const w=d.st;depEnd(d,'Завершено раньше срока');if(w==='on')depSay([d.to,d.who],'tgDepOff',{...depVars(d),причина:'Завершено раньше срока'});refreshAll();toast(w==='wait'?'Предложение отозвано':'Замещение завершено')}})})}
