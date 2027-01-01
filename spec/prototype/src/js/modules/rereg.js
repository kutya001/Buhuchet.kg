'use strict';
/* Доработки 26.12.2026, П6: «Перерегистрация (новый ИНН)» — новая карточка вместо старой.
   c.newId / c.oldId — ссылки карточек друг на друга; c.rrTill — последний месяц обслуживания старой карточки, пока она ждёт архива: в это время пара занимает одно место.
   «Что изменится» и запись закрытия старой карточки — svcPerPlan и cpArchDo (svc-period.js) */
const reregWhy=c=>!can('createCp')||!can('cpArchive')?`Нужны права «${permName('createCp')}» и «${permName('cpArchive')}»`:c.newId&&CPM[c.newId]?`Уже перерегистрирован: ${CPM[c.newId].name}`:'';
// Старая карточка ждёт архива, новая работает: место в пакете одно на двоих
const reregHold=c=>!c.archived&&!!c.rrTill&&!!CPM[c.newId]&&!CPM[c.newId].archived;
function reregDlg(c){const w=reregWhy(c);if(w)return toast(w,'lock',true);addCpDlg(c.kind==='oneoff'?'oneoff':'regular',{rereg:{old:c.id}})}
// Что переносится в форму: контакты, ответственный, тариф, вид деятельности; ИНН, название, форму, УГНС и режим вводят заново
function reregPrefill(st,rr,rd){const c=CPM[rr.old],cur=ym(TODAY),t=typeof curTariff==='function'&&c.kind!=='oneoff'?curTariff(c):null,m=cplMain(c),nm=addMonths(cur,1),d=st.d||{};
  rr.from=rr.from||nm;rr.till=rr.till||addMonths(rr.from,-1);if(rr.tg==null)rr.tg=true;
  if(!rd)Object.assign(st,{form:'',regime:'',regime2:'',gked:c.gked||'',gked2:[...(c.gked2||[])],bases:[...(c.bases||[])],size:c.size||'small'});else if(!st.gked){st.gked=c.gked||'';st.gked2=[...(c.gked2||[])]}
  st.per=t?t.per:'M';st.d=Object.assign({},d,{ph:d.ph||m&&m.phone||c.phone||null,contact:d.contact||(m?m.name:c.contact||''),head:d.head||c.head||'',resp:c.resp,start:rr.from+'-01',fee:t?String(t.amount):'',first:'full',needf:!!c.needInFile,needpf:!!c.needPayFile})}
const reregChats=c=>(c.tgs||[]).filter(x=>x.st==='on');
const reregMin=c=>svcPastOk()?maxIso(svcStartM(c)||ym(TODAY),mcMin('cp')):ym(TODAY);
const reregErrF=(c,f)=>!f?'Укажите месяц':f<reregMin(c)?(svcPastOk()?`Не раньше начала обслуживания старой карточки: ${ymLabel(reregMin(c))}`:svcPastWhy()):f>addMonths(ym(TODAY),12)?'Не дальше года вперёд':'';
const reregErrT=(c,t)=>!t?'Укажите месяц':t<ym(TODAY)&&!svcPastOk()?svcPastWhy():c.kind!=='oneoff'&&t<svcStartM(c)?`Не раньше начала обслуживания: ${ymLabel(svcStartM(c))}`:t>addMonths(ym(TODAY),12)?'Не дальше года вперёд':'';
// Блок «Старая карточка» в форме нового контрагента
function reregBox(rr,oneoff){const c=CPM[rr.old],ch=reregChats(c),past=svcIsPast(rr.till);
  return `<div class="box flat rr-box"><h3>Старая карточка: ${esc(c.name)}<span class="grow"></span>${rr.rd?'':`<button type="button" class="btn sm" id="rr-doc">${ic('upload','sm')}Заполнить из свидетельства</button>`}</h3><div class="form">
    ${fld(oneoff?'Новая карточка с месяца':'Обслуживать с месяца',inp('rr-from',rr.from,`type="month" min="${reregMin(c)}"`),{req:true,id:'rr-from',hint:'С этого месяца ведётся новая карточка'})}
    ${fld('Старая карточка обслуживается по месяц',inp('rr-till',rr.till,'type="month"'),{req:true,id:'rr-till',hint:rr.till>ym(TODAY)?'После этого месяца уйдёт в архив сама':'Уйдёт в архив сразу после сохранения'})}
    ${past&&c.kind!=='oneoff'?fld('Причина',inp('rr-why',rr.why||'','maxlength="300" placeholder="Например: клиент сообщил о новом ИНН позже"'),{req:true,full:true,id:'rr-why',hint:'Обязательна: выбран прошлый месяц'}):''}</div>
    ${rr.from&&rr.till&&rr.from<=rr.till?`<div class="note warn">${ic('alert')}<span>Месяцы пересекаются: за ${rr.from===rr.till?ymLabel(rr.from):`${ymLabel(rr.from)} – ${ymLabel(rr.till)}`} плата начислится на обеих карточках.</span></div>`:''}
    ${ch.length?`<label class="check-row"><input type="checkbox" class="sw" id="rr-tg" ${rr.tg?'checked':''}><span class="grow">Перенести чат Telegram на новую карточку<div class="hint">${esc(ch.map(x=>x.name).join(', '))}. В чат придёт сообщение с новой ссылкой</div></span></label>`:''}
    <details class="rc-det" open><summary>Что изменится у старой карточки</summary>${reregPlanHtml(c,rr.till)}</details></div>`}
function reregPlanHtml(c,t){if(reregErrT(c,t))return '<span class="faint">Укажите месяц</span>';const cur=ym(TODAY),op=REPORTS.filter(r=>r.cp===c.id&&!r.superseded&&OPEN.has(r.status)),L=[];
  L.push(`Последний месяц обслуживания: <b>${ymLabel(t)}</b>${t>cur?', до этого карточка работает как обычно':', карточка сразу уйдёт в архив'}`);
  const P=t<=cur&&c.kind!=='oneoff'?svcPerPlan(c,{op:'arch',f:t}):null,left=op.length-(P?P.off:0);
  if(left)L.push(`Несданные отчёты останутся к сдаче на старой карточке: <b>${left}</b>`);
  if(svcFeeSee(c)&&cpOwed(c)>0)L.push(`Долг останется на ней: <b>${som(cpOwed(c))}</b>, принять его можно и из архива`);
  if(svcFeeSee(c)&&c.feeAdv>0)L.push(`Аванс за обслуживание останется на ней: <b>${som(c.feeAdv)}</b>`);
  if(feat('taxpay')&&(can('finView')||can('money'))&&c.avail>0)L.push(`Деньги на налоги останутся на ней: <b>${som(c.avail)}</b>. Ими платят последние налоги, остаток возвращают клиенту`);
  L.push('Места учёта и договоры на новую карточку не переносятся');
  return `<ul class="to-l">${L.map(x=>`<li>${x}</li>`).join('')}</ul>${P&&(P.off||P.sub.length||P.fee&&P.fee.rows.length)?svcPlanHtml(c,P):''}`}
function reregRead(el,rr){const f=$('#rr-from',el);if(!f)return;rr.from=f.value;rr.till=val(el,'rr-till');if($('#rr-why',el))rr.why=val(el,'rr-why');if($('#rr-tg',el))rr.tg=$('#rr-tg',el).checked}
function reregBind(el,m,st,rr,snap){const f=$('#rr-from',el);if(!f)return;const c=CPM[rr.old],go=()=>{snap();m.draw()};
  f.onchange=()=>{const w=rr.from,t=val(el,'rr-till');reregRead(el,rr);if(rr.from&&(!t||t===addMonths(w||rr.from,-1)))rr.till=addMonths(rr.from,-1);if(rr.from)st.d.start=rr.from+'-01';snap();if(rr.from)st.d.start=rr.from+'-01';m.draw()};
  $('#rr-till',el).onchange=()=>{reregRead(el,rr);go()};if($('#rr-tg',el))$('#rr-tg',el).onchange=()=>reregRead(el,rr);
  if($('#rr-doc',el))$('#rr-doc',el).onclick=()=>{reregRead(el,rr);m.close(true);regDocsDlg({old:rr.old,from:rr.from,till:rr.till,tg:rr.tg,why:rr.why})}}
const reregChecks=(el,rr)=>{const c=CPM[rr.old];return [[1,'rr-from',()=>reregErrF(c,val(el,'rr-from'))],[1,'rr-till',()=>reregErrT(c,val(el,'rr-till'))],[1,'rr-why',()=>$('#rr-why',el)&&!val(el,'rr-why')?'Укажите причину: выбран прошлый месяц':'']]};
// Запись: новая карточка уже создана. Возвращает строку для уведомления
function reregDo(c,rr){const o=CPM[rr.old],cur=ym(TODAY);reregFill(c,o);c.oldId=o.id;o.newId=c.id;const why=(rr.why||'').trim();
  log('cp',c.id,`Перерегистрация: раньше ${o.name}, ИНН ${o.inn}`,c.id);log('cp',o.id,`Перерегистрация: теперь ${c.name}, ИНН ${c.inn}. Последний месяц обслуживания: ${ymLabel(rr.till)}`,o.id);
  if(rr.tg&&reregChats(o).length)reregMoveTg(o,c);
  if(rr.till<=cur){cpArchDo(o,rr.till,why||`Перерегистрация: ${c.name}`);derive();return `${o.name} в архиве`}
  o.rrTill=rr.till;touch(o);return `${o.name} уйдёт в архив после ${ymG(rr.till)}`}
function reregFill(c,o){c.contacts=(o.contacts||[]).map(x=>JSON.parse(JSON.stringify(x)));const m=cplMain(c);if(m){if(c.phone)m.phone=c.phone;if(c.contact)m.name=c.contact}else delete c.contacts;Object.assign(c,{feeDay:o.feeDay||1,paysTo:o.paysTo,oneSum:!!o.oneSum});cplIn(c)}
// Чат переходит сразу; у новой карточки своя страница и новый код, старая ссылка работает, пока старая карточка не в архиве
function reregMoveTg(o,c){const l=reregChats(o);if(!(c.page&&c.page.on)&&o.page&&o.page.on)c.page={on:true,code:pgNewCode(),at:nowStamp(),by:S.me,codeAt:nowStamp(),hide:[...(o.page.hide||[])],...(o.page.noUp?{noUp:true}:{}),last:null,lastDev:'',fails:0,lock:0};
  c.tgs=l.map((x,i)=>Object.assign({},x,{id:i+1}));o.tgs=o.tgs.filter(x=>x.st!=='on');const n=l.map(x=>x.name).join(', ');log('cp',o.id,`Чат Telegram перенесён на новую карточку: ${n}`,o.id);log('cp',c.id,`Чат Telegram перенесён со старой карточки: ${n}`,c.id);
  const text=dot1(tplFill('tgReregPage',{организация:ORG.name,контрагент:c.name,ссылка:pgOn(c)?pgUrl(c):'—'}));c.tgs.forEach(x=>{pgTgToClient(c,x);if(TG_LOG[0])TG_LOG[0].txt=text})}
// Последний месяц прошёл — старая карточка уходит в архив сама
function reregTick(){const cur=ym(TODAY);CPS.forEach(c=>{if(!c.rrTill)return;if(c.archived){delete c.rrTill;return}if(cur<=c.rrTill)return;const t=c.rrTill,n=HIST.length;delete c.rrTill;cpArchDo(c,t,`Перерегистрация: ${(CPM[c.newId]||{}).name||'новая карточка'}`);HIST.slice(n).forEach(h=>{h.who='system'})})}
/* Карточки: плашка и ссылки. Ссылку видит тот, кому доступна вторая карточка */
const reregSee=id=>{const x=CPM[id];return x&&visCps(true,'cps').includes(x)?x:null};
function reregHtml(c){const n=reregSee(c.newId),o=reregSee(c.oldId),lk=(l,x)=>`<span>${l}: <button type="button" class="linkbtn" data-rrgo="${x.id}">${esc(x.name)}</button>${x.archived?' <span class="faint">(в архиве)</span>':''}</span>`,L=[];
  if(c.rrTill&&!c.archived)L.push(`<div class="note cps-pl">${ic('repeat')}<span class="grow"><b>Перерегистрация: в архив после ${ymG(c.rrTill)}</b>${n?`<br>${lk('Теперь',n)}`:''}</span>${can('cpArchive')&&can('createCp')?'<span class="cps-b"><button type="button" class="btn sm" data-rrno="1">Оставить в работе</button></span>':''}</div>`);
  else if(n)L.push(`<div class="note cps-pl">${ic('repeat')}${lk('Теперь',n)}</div>`);
  if(o)L.push(`<div class="note cps-pl">${ic('repeat')}${lk('Раньше',o)}</div>`);return L.join('')}
function reregMount(el,c){$$('[data-rrgo]',el).forEach(b=>b.onclick=()=>openCp(CPM[+b.dataset.rrgo]));$$('[data-rrno]',el).forEach(b=>b.onclick=()=>confirmDlg({title:'Оставить старую карточку в работе?',text:`${esc(c.name)} не уйдёт в архив после ${ymG(c.rrTill)} и займёт отдельное место в пакете. Плата будет начисляться на обеих карточках.`,ok:'Оставить в работе',run:()=>{if(!c.rrTill||!seatOk())return;
  delete c.rrTill;log('cp',c.id,'Перерегистрация: уход в архив отменён',c.id);refreshAll();toast('Карточка останется в работе')}}))}
