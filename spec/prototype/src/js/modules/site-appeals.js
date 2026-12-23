'use strict';
// Обращения с сайта (доработки 20.12.2026, ТЗ ed359, П8, П9): «Контрагенты» → «Обращения с сайта» — заявки и вопросы посетителей сайта и сообщения контрагентов
// со страницы по ссылке («Написать бухгалтеру»). Отвечает сотрудник сам — по телефону или в мессенджере кнопками карточки; в платформе остаются заметка и итог.
// Три списка не объединяются: «Заявки» в Админке (фирмы пишут платформе), «Мои запросы» (сотрудники — администратору), «Обращения с сайта» (люди — организации)
const SITE_AP=DB.siteAppeals,SITE_CMP=DB.siteComplaints;
const SAP_KIND={lead:'Заявка',q:'Вопрос',cp:'От клиента'};
const SAP_ST={new:'Новое',work:'В работе',done:'Закрыто'},SAP_STC={new:'blue',work:'yellow',done:'gray'};
const SAP_RES={client:'Стал клиентом',answered:'Ответили',refused:'Отказ',spam:'Спам'};
const SAP_KEEP_DAYS=365;
const sapById=id=>SITE_AP.find(a=>a.id===id);
const sapNextId=()=>'a'+(SITE_AP.reduce((m,a)=>Math.max(m,+String(a.id).slice(1)||0),0)+1);
// Сообщения контрагента видит тот, кто видит этого контрагента; остальные обращения — все с правом «Работать с обращениями с сайта»
const sapVis=a=>can('siteAppeals')&&(a.kind!=='cp'||visCps(true).some(c=>c.id===a.cp));
const sapList=()=>SITE_AP.filter(sapVis);
const sapNew=()=>sapList().filter(a=>a.st==='new').length;
const sapTabOn=()=>(feat('site')||feat('cppage'))&&can('siteAppeals');
const sapLast=a=>a.kind==='cp'&&(a.msgs||[]).length?a.msgs[a.msgs.length-1].text:a.text;
const sapWho=a=>a.kind==='cp'?(CPM[a.cp]||{}).name||a.name:a.name;
// Закрытые обращения хранятся 12 месяцев; обращение, из которого создан контрагент, остаётся в его истории
function sapPurge(){const lim=addDays(TODAY,-SAP_KEEP_DAYS);for(let i=SITE_AP.length-1;i>=0;i--){const a=SITE_AP[i];if(a.st==='done'&&(a.doneAt||a.at).slice(0,10)<lim)SITE_AP.splice(i,1)}}
function siteApNew(o){const a={id:sapNextId(),at:nowStamp(),ts:Date.now(),kind:o.kind,name:String(o.name||'').slice(0,80),phone:o.phone||null,tg:o.tg||'',firm:String(o.firm||'').slice(0,120),need:o.need||[],text:String(o.text||'').slice(0,SITE_MSG_MAX),
  st:'new',res:null,resp:null,note:'',cp:o.cp||null,cpNew:null,msgs:o.msgs||[],more:[],hist:[{at:nowStamp(),who:o.kind==='cp'?'client':'guest',what:o.kind==='cp'?'Сообщение со страницы контрагента':'Обращение с сайта'}],rep:null};SITE_AP.unshift(a);dbSoon();return a}
// Получатели уведомлений (П8): «Кому приходят обращения» на вкладке «Сайт», по умолчанию владельцы; заблокированным и без права — нет
function siteApRecips(){const s=ORG.site,own=EMP.filter(e=>e.role==='owner'&&e.active!==false).map(e=>e.id),ids=s&&s.recips||own;
  return ids.map(id=>EM[id]).filter(e=>e&&e.active!==false&&(e.role==='owner'||((ROLES.find(r=>r.id===e.role)||{}).perms||[]).includes('siteAppeals')))}
// «Новое обращение с сайта: <вид>, <имя>» и «Открыть»; телефон и текст — только в программе; одно сообщение на обращение
function siteApNotify(a,rep){const t=tplFill(rep?'tgSiteRepeat':'tgSiteNew',{вид:SAP_KIND[a.kind].toLowerCase(),имя:a.name});
  siteApRecips().forEach(u=>{bellPut(u.id,{kind:'other',ev:rep?'site_appeal_rep':'site_appeal',need:'siteAppeals',open:{k:'appeal',id:a.id},text:t,key:(rep?'site_appeal_rep:':'site_appeal:')+a.id});
    if(u.tg)TG_LOG.unshift({id:TG_LOG.length+1,at:nowStamp(),dir:'out',to:(u.short||u.fio)+' '+u.tg,org:ORG.name,kind:rep?'Обращение с сайта ждёт ответа':'Новое обращение с сайта',txt:t,st:'Ожидает',tries:0,err:''})})}
// Обращение «Новое» дольше одного рабочего дня — одно повторное сообщение тем же получателям
function sapRepeatTick(){if(!SITE_AP||!SITE_AP.length)return;SITE_AP.forEach(a=>{if(a.kind==='cp'||a.st!=='new'||a.rep)return;if(TODAY>shiftWork(addDays(a.at.slice(0,10),1))){a.rep=nowStamp();siteApNotify(a,true);dbSoon()}})}

/* ═════════════ Вкладка «Обращения с сайта» ═════════════ */
function renderAppeals(body,fresh){sapPurge();const L=sapList(),nNew=L.filter(a=>a.st==='new').length,nWork=L.filter(a=>a.st==='work').length;
  body.innerHTML=`<div class="plates">${plate({id:'sapnew',icon:'msg',color:nNew?'blue':'green',label:'Новые',value:nNew,sub:nNew?'возьмите в работу':'новых нет'})}${plate({id:'sapwork',icon:'clock',color:nWork?'yellow':'green',label:'В работе',value:nWork})}</div>
    ${feat('site')&&!(ORG.site&&ORG.site.pub)?`<div class="note">${ic('info')}<span>Заявки и вопросы придут с сайта организации после публикации: «Моя организация» → «Сайт». Сообщения контрагентов приходят со страницы по ссылке.</span>${can('siteEdit')?`<button class="btn sm" id="sap-site">${ic('globe','sm')}Сайт</button>`:''}</div>`:''}
    <div id="sapg"></div>`;
  const sb=$('#sap-site',body);if(sb)sb.onclick=()=>go('org','site');
  grid($('#sapg',body),{id:'site-appeals',rid:a=>a.id,cols:[{key:'at',label:'Когда',type:'text',w:130,val:a=>a.at,html:a=>`<span class="tnum">${fmtDT(a.at)}</span>`},
    {key:'kind',label:'Вид',type:'enum',w:110,val:a=>SAP_KIND[a.kind],html:a=>`<span class="pill sm ${a.kind==='cp'?'purple':a.kind==='lead'?'blue':'gray'}">${SAP_KIND[a.kind]}</span>`},
    {key:'name',label:'Имя',type:'text',w:200,val:sapWho,html:a=>`<span class="strong">${esc(sapWho(a))}</span>${a.firm?`<div class="hint">${esc(a.firm)}</div>`:''}`},
    {key:'phone',label:'Телефон',type:'text',w:150,val:a=>a.phone?fmtPhone(a.phone):'',html:a=>a.phone?`<span class="mono">${esc(fmtPhone(a.phone))}</span>`:'<span class="faint">—</span>'},
    {key:'text',label:'Текст',type:'text',w:300,val:a=>sapLast(a)||'',html:a=>`<span class="sap-cut">${esc(sapLast(a)||'')}</span>${(a.more||[]).length?` <span class="pill sm">+${a.more.length}</span>`:''}`},
    {key:'st',label:'Статус',type:'enum',w:150,val:a=>SAP_ST[a.st],html:a=>`<span class="pill sm ${SAP_STC[a.st]}">${SAP_ST[a.st]}</span>${a.res?`<div class="hint">${SAP_RES[a.res]}</div>`:''}`},
    {key:'resp',label:'Ответственный',type:'enum',w:150,val:a=>empName(a.resp)||'',html:a=>a.resp?esc(empName(a.resp)):'<span class="faint">—</span>'}],
    rows:sapList,title:'name',noun:['обращение','обращения','обращений'],sort:{key:'at',dir:-1},simulateLoad:fresh,rowClass:a=>a.st==='done'?'muted':a.st==='new'?'strong':'',open:siteApOpen,actions:sapActions});
  body.querySelector('.plates').onclick=e=>{const b=e.target.closest('[data-plate]');if(!b)return;const k=b.dataset.plate,g=GS['site-appeals'];if(g){g.filters=g.filters||{};g.filters.st={type:'enum',vals:[k==='sapnew'?'Новое':'В работе']};renderPage()}}}
const sapOwner=()=>me()&&me().role==='owner';
const sapStaff=()=>EMP.filter(e=>e.active!==false&&(e.role==='owner'||((ROLES.find(r=>r.id===e.role)||{}).perms||[]).includes('siteAppeals')));
function sapActions(a){return [{label:'Открыть',icon:'eye',run:()=>siteApOpen(a)},a.st==='new'&&{label:'Взять в работу',icon:'user',run:()=>sapTake(a)},a.st!=='done'&&{label:'Закрыть',icon:'check',run:()=>sapCloseDlg(a)},a.st==='done'&&{label:'Вернуть в работу',icon:'refresh',run:()=>sapReopen(a)}].filter(Boolean)}
function sapH(a,what){a.hist.push({at:nowStamp(),who:S.me,what});touch(a);dbSoon()}
function sapTake(a,re){a.st='work';a.resp=S.me;sapH(a,'Взято в работу');toast('Обращение в работе','user');refreshAll();re&&re()}
function sapReopen(a,re){a.st='work';a.res=null;a.doneAt=null;sapH(a,'Возвращено в работу');refreshAll();re&&re()}
// Закрыть с итогом (П8): «Стал клиентом», «Ответили», «Отказ», «Спам» — спам закрывает этому телефону форму на сайте организации
function sapCloseDlg(a,re){let pick=a.kind==='cp'?'answered':'';const opts=a.kind==='cp'?['answered','refused']:['client','answered','refused','spam'];
  openModal({form:true,noMax:true,render:m=>({title:'Закрыть обращение',sub:esc(sapWho(a)),body:`<div class="form">${fld('Итог',`<div>${opts.map(k=>`<label class="check-row sm"><input type="radio" name="sc-r" value="${k}" ${pick===k?'checked':''}><span>${SAP_RES[k]}${k==='spam'?'<div class="hint">Этот телефон больше не сможет отправить обращение с вашего сайта</div>':k==='client'?'<div class="hint">Лучше — «Создать контрагента» в карточке: обращение закроется само со ссылкой на контрагента</div>':''}</span></label>`).join('')}</div>`,{req:true,full:true,id:'sc-r'})}</div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="sc-ok">Закрыть</button>`,
    mount(el){$('#sc-ok',el).onclick=()=>{const r=$('input[name="sc-r"]:checked',el);if(!setErr(el,'sc-r',r?'':'Выберите итог'))return;a.st='done';a.res=r.value;a.doneAt=nowStamp();if(!a.resp)a.resp=S.me;
      if(a.res==='spam'&&a.phone&&ORG.site){const sp=ORG.site.spam||(ORG.site.spam=[]);if(!sp.includes(a.phone.digits))sp.push(a.phone.digits)}
      sapH(a,`Закрыто: ${SAP_RES[a.res]}`);m.close();toast('Обращение закрыто','check');refreshAll();re&&re()}}})})}
// Повтор с того же телефона подписан иначе: контакты первого обращения не меняются, другие видны строкой (О-216)
const sapDiff=(a,x)=>{const n=[x.name&&x.name!==a.name?x.name:'',x.firm&&x.firm!==a.firm?x.firm:'',x.tg&&x.tg!==a.tg?x.tg:''].filter(Boolean);return n.length?`<div class="hint">Подписано иначе: ${esc(n.join(', '))}</div>`:''};
// Карточка обращения: контакты с кнопками «Позвонить», «WhatsApp» (с приветствием), «Telegram»; текст как обычный текст; заметка «Что ответили»; история
function siteApOpen(a){if(!sapVis(a)){toast('Нет доступа к этому обращению','lock',true);return}
  openModal({size:'mid',render:m=>{const c=a.kind==='cp'?CPM[a.cp]:null,nc=a.cpNew&&CPM[a.cpNew],ph=a.phone&&a.phone.digits?a.phone:null,tg=siteTgName(a.tg),own=sapOwner();
    const hello=tplFill('waSiteHello',{имя:a.name.split(' ')[0],организация:ORG.name});
    const msgs=a.kind==='cp'?`<h4>Переписка</h4><div class="sap-msgs">${(a.msgs||[]).map(x=>`<div class="sap-m ${x.who==='cp'?'in':'out'}"><span class="hint">${x.who==='cp'?esc(c?c.name:a.name):esc(empName(x.who)||'Бухгалтер')} · ${fmtDT(x.at)}</span><div class="sap-txt">${esc(x.text)}</div></div>`).join('')}</div>
      ${a.st==='done'?'':`<div class="fld full" data-f="sap-rep"><label for="sap-rep">Ответить</label><textarea class="inp" id="sap-rep" rows="3" maxlength="1100" placeholder="Контрагент увидит ответ на своей странице в «Сообщениях» и в Telegram, если он подключён"></textarea><div class="err" hidden></div></div><button class="btn sm cta" id="sap-send">${ic('send','sm')}Ответить</button>`}`:'';
    return {title:esc(sapWho(a)),sub:`${SAP_KIND[a.kind]} · ${fmtDT(a.at)}`,head:`<span class="pill ${SAP_STC[a.st]}">${SAP_ST[a.st]}${a.res?': '+SAP_RES[a.res]:''}</span>`,
    body:`<div class="sap-card"><div class="kv">${a.kind==='cp'?`<div><span class="k">Контрагент</span><span class="v">${c?`<button class="linkbtn" id="sap-cp">${esc(c.name)}</button>`:esc(a.name)}</span></div>`:`<div><span class="k">Имя</span><span class="v">${esc(a.name)}</span></div>${a.firm?`<div><span class="k">Фирма или ИП</span><span class="v">${esc(a.firm)}</span></div>`:''}`}
      <div><span class="k">Телефон</span><span class="v mono">${ph?esc(fmtPhone(ph)):'—'}</span></div>${a.tg?`<div><span class="k">Telegram</span><span class="v mono">${esc(a.tg)}</span></div>`:''}
      <div><span class="k">Ответственный</span><span class="v">${a.resp?esc(empName(a.resp)):'<span class="faint">не назначен</span>'}${own&&a.st!=='done'?` <button class="linkbtn" id="sap-as">Назначить</button>`:''}</span></div>${nc?`<div><span class="k">Контрагент создан</span><span class="v"><button class="linkbtn" id="sap-nc">${esc(nc.name)}</button></span></div>`:''}</div>
      <div class="row sap-cbtn">${ph?`<a class="btn sm" href="tel:+${ph.digits}">${ic('phone','sm')}Позвонить</a><a class="btn sm" href="${waLink(ph,a.kind==='cp'?'':hello)}" target="_blank" rel="noopener noreferrer">${ic('chat','sm')}WhatsApp</a>`:''}${tg?`<a class="btn sm" href="https://t.me/${tg}" target="_blank" rel="noopener noreferrer">${ic('tg','sm')}Telegram</a>`:''}</div>
      ${a.need&&a.need.length?`<h4>Что нужно</h4><div class="row" style="gap:6px;flex-wrap:wrap">${a.need.map(n=>`<span class="pill sm">${esc(n)}</span>`).join('')}</div>`:''}
      ${a.kind!=='cp'&&a.text?`<h4>${a.kind==='q'?'Вопрос':'Комментарий'}</h4><div class="sap-txt">${esc(a.text)}</div>`:''}
      ${(a.more||[]).map(x=>`<h4>Ещё ${x.kind==='q'?'вопрос':'заявка'} · ${fmtDT(x.at)}</h4><div class="sap-txt">${esc(x.text||'(без текста)')}</div>${sapDiff(a,x)}${x.need&&x.need.length?`<div class="hint">Что нужно: ${esc(x.need.join(', '))}</div>`:''}`).join('')}
      ${msgs}
      <div class="fld full"><label for="sap-note">Что ответили</label><textarea class="inp" id="sap-note" rows="2" maxlength="1000" placeholder="Заметка для коллег: о чём договорились">${esc(a.note||'')}</textarea></div>
      <details class="sap-hist"><summary>История</summary>${a.hist.slice().reverse().map(h=>`<div><span class="tnum hint">${fmtDT(h.at)}</span> ${esc(h.what)}${h.who&&!['guest','client'].includes(h.who)?` <span class="hint">· ${esc(empName(h.who))}</span>`:''}</div>`).join('')}</details></div>`,
    foot:`${a.st==='new'?`<button class="btn" id="sap-take">${ic('user','sm')}Взять в работу</button>`:''}${a.kind!=='cp'&&a.st!=='done'&&can('createCp')?`<button class="btn" id="sap-mk">${ic('building','sm')}Создать контрагента</button>`:''}${a.st!=='done'?`<button class="btn cta" id="sap-close">${ic('check','sm')}Закрыть</button>`:`<button class="btn" id="sap-re">${ic('refresh','sm')}Вернуть в работу</button>`}`,
    mount(el){const on=(id,f)=>{const x=$('#'+id,el);if(x)x.onclick=f},re=()=>m.draw();
      on('sap-take',()=>sapTake(a,re));on('sap-close',()=>sapCloseDlg(a,re));on('sap-re',()=>sapReopen(a,re));on('sap-cp',()=>{m.close(true);openCp(c)});on('sap-nc',()=>{m.close(true);openCp(nc)});
      on('sap-as',e=>menu(e.currentTarget,sapStaff().map(x=>({label:x.fio,icon:'user',on:a.resp===x.id,run:()=>{a.resp=x.id;if(a.st==='new')a.st='work';sapH(a,`Ответственный: ${x.short||x.fio}`);if(x.id!==S.me)bellPut(x.id,{kind:'other',ev:'site_appeal_as',need:'siteAppeals',open:{k:'appeal',id:a.id},text:`Вам передано обращение с сайта: ${SAP_KIND[a.kind].toLowerCase()}, ${sapWho(a)}`,key:'site_appeal_as:'+a.id+':'+x.id+':'+a.hist.length});refreshAll();re()}}))));
      on('sap-mk',()=>{m.close(true);addCpDlg('regular',{site:{ap:a.id,name:a.firm||a.name,ph:a.phone,contact:a.name,note:[a.tg?'Telegram: '+a.tg:'','Из обращения с сайта от '+fmtDT(a.at)].filter(Boolean).join('. ')}})});
      const n=$('#sap-note',el);n.onchange=()=>{const v=n.value.trim();if(v!==(a.note||'')){a.note=v;sapH(a,'Заметка «Что ответили» изменена');toast('Заметка сохранена','check')}};
      on('sap-send',()=>{const t=val(el,'sap-rep').trim();if(!setErr(el,'sap-rep',!t?'Напишите ответ':t.length>SITE_MSG_MAX?'Не длиннее 1 000 знаков':''))return;sapReply(a,t);re()})}}}})}
// «Создать контрагента» сохранён: обращение закрыто с итогом «Стал клиентом» и ссылкой; в истории контрагента — «Создан из обращения с сайта»
function siteApCpMade(id,c){const a=sapById(id);if(!a)return;a.st='done';a.res='client';a.doneAt=nowStamp();a.cpNew=c.id;if(!a.resp)a.resp=S.me;sapH(a,`Закрыто: Стал клиентом — ${c.name}`);log('cp',c.id,'Создан из обращения с сайта',c.id);dbSoon()}
// Ответ контрагенту: на его странице в «Сообщениях» и в Telegram, если он подключён к Telegram страницы
function sapReply(a,t){const c=CPM[a.cp];a.msgs.push({at:nowStamp(),who:S.me,text:t});if(a.st==='new'){a.st='work';if(!a.resp)a.resp=S.me}sapH(a,'Ответ контрагенту');
  if(c){HIST.push({at:nowStamp(),who:S.me,ent:'cp',id:c.id,cp:c.id,what:'Ответ на сообщение со страницы контрагента'});const txt=tplFill('tgCpMsgAnswer',{организация:ORG.name,текст:t});
    (c.tgs||[]).filter(x=>x.st==='on').forEach(x=>TG_LOG.unshift({id:TG_LOG.length+1,at:nowStamp(),dir:'out',to:x.name+(x.tg?' '+x.tg:''),org:ORG.name,kind:'Ответ бухгалтера контрагенту',txt,st:'Ожидает',tries:0,err:''}))}
  toast(c&&(c.tgs||[]).some(x=>x.st==='on')?'Ответ отправлен: на странице контрагента и в Telegram':'Ответ отправлен: контрагент увидит его на своей странице','send');refreshAll()}

/* ═════════════ Страница контрагента: «Написать бухгалтеру» и «Сообщения» (П9) ═════════════ */
const SITE_CPMSG_HOUR=10;
const sapCpMsgs=c=>SITE_AP.filter(a=>a.kind==='cp'&&a.cp===c.id).flatMap(a=>a.msgs||[]).sort((x,y)=>x.at<y.at?-1:x.at>y.at?1:0);
function pubMsgSec(c){const ms=sapCpMsgs(c),ans=ms.filter(x=>x.who!=='cp').length;
  return pubSec('msg','Сообщения',ms.length?`${ms.length} ${plural(ms.length,'сообщение','сообщения','сообщений')}${ans?`, ответов: ${ans}`:''}`:'',
    ms.length?`<div class="sap-msgs pub-fade">${ms.slice(-20).map(x=>`<div class="sap-m ${x.who==='cp'?'out':'in'}"><span class="hint">${x.who==='cp'?'Вы':'Бухгалтер'+(EM[x.who]?' · '+esc(EM[x.who].fio.split(' ').slice(0,2).join(' ')):'')} · ${pubDW(x.at.slice(0,10))}, ${x.at.slice(11,16)}</span><div class="sap-txt">${esc(x.text)}</div></div>`).join('')}</div>`:`<span class="faint">Сообщений пока нет. Напишите бухгалтеру — ответ появится здесь.</span>`,
    {act:`<button type="button" class="btn sm" data-pub-msg>${ic('chat','sm')}Написать бухгалтеру</button>`,q:'Ваши сообщения бухгалтеру и ответы на них. Ответ приходит и в Telegram, если он подключён'})}
function siteCpMsgDlg(c){if(pubOrgClosed())return;
  openModal({form:true,render:m=>({title:'Написать бухгалтеру',sub:esc(ORG.name),body:`<div class="form">${fld('Сообщение',`<textarea class="inp" id="pm-t" rows="5" maxlength="1100"></textarea>`,{req:true,full:true,id:'pm-t',hint:'До 1 000 знаков. Файлы — кнопкой «Отправить файл» в «Файлах»'})}<div class="err full" id="pm-err" role="alert" hidden></div></div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="pm-ok">${ic('send','sm')}Отправить</button>`,
    mount(el){$('#pm-ok',el).onclick=()=>{const t=val(el,'pm-t').trim();if(!setErr(el,'pm-t',!t?'Напишите сообщение':t.length>SITE_MSG_MAX?'Не длиннее 1 000 знаков':''))return;
      const p=c.page||(c.page={}),now=Date.now();p.msgT=(p.msgT||[]).filter(x=>now-x<36e5);if(p.msgT.length>=SITE_CPMSG_HOUR){const e=$('#pm-err',el);e.hidden=false;e.textContent=`Не больше ${SITE_CPMSG_HOUR} сообщений в час. Попробуйте позже или позвоните бухгалтеру`;return}
      p.msgT.push(now);siteCpMsg(c,t);m.dirty=false;m.close();toast('Сообщение отправлено бухгалтеру','send');if(typeof pubDraw==='function')pubDraw(true)}}})})}
// Сообщение — в открытое обращение «От клиента» этого контрагента или новое; уведомление — ответственному, нет его или без Telegram — первому владельцу с Telegram
function siteCpMsg(c,t){let a=SITE_AP.find(x=>x.kind==='cp'&&x.cp===c.id&&x.st!=='done');const msg={at:nowStamp(),who:'cp',text:t};
  if(a){a.msgs.push(msg);a.text=t;a.hist.push({at:nowStamp(),who:'client',what:'Новое сообщение со страницы контрагента'});if(a.st==='work')a.st='work'}
  else a=siteApNew({kind:'cp',cp:c.id,name:c.name,phone:c.phone||null,text:t,msgs:[msg]});
  HIST.push({at:nowStamp(),who:'client',ent:'cp',id:c.id,cp:c.id,what:'Сообщение бухгалтеру со страницы контрагента'});
  const txt=tplFill('tgCpMsg',{контрагент:c.name});bellCp(c,{kind:'other',ev:'cp_msg',need:'siteAppeals',open:{k:'appeal',id:a.id},text:txt,key:'cp_msg:'+a.id+':'+a.msgs.length});
  const to=pgTgStaff(c);if(to)TG_LOG.unshift({id:TG_LOG.length+1,at:nowStamp(),dir:'out',to:(to.short||to.fio)+' '+to.tg,org:ORG.name,kind:'Сообщение от контрагента',txt,st:'Ожидает',tries:0,err:''});dbSoon();refreshAll()}
