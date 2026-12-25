'use strict';
// Подключение ИИ сотрудника (доработки 25.12.2026, П1–П4, П7): выключатель и доступы, право «Подключать свой ИИ», «Мой ИИ», журнал обращений.
// Настоящего входа для ИИ в прототипе нет: разговор с Claude — пример (ai-chat.js), а доступы, предложения и журнал работают на демо-данных.
// Всё, что ИИ получает и предлагает, проходит одну проверку — aiWhy() и aiSecWhy(): права сотрудника и доступы владельца смотрятся при каждом обращении.
/* ═════════════ Подключение ИИ ═════════════ */
const AI_CONNS=DB.aiConns,AI_LOG=DB.aiLog,AI_PROPS=DB.aiProps,AI_PLAT=DB.aiPlat;
// Демо-записи хранят возраст в минутах (ago, lastAgo): даты считаются от сегодняшней при первом запуске и дальше не меняются
const aiAgo=m=>new Date(Date.parse(nowStamp().replace(' ','T')+'Z')-m*6e4).toISOString().slice(0,16).replace('T',' ');
function aiDates(){[...AI_CONNS,...AI_LOG,...AI_PROPS].forEach(x=>{if(x.ago!=null){x.at=aiAgo(x.ago);delete x.ago}if(x.lastAgo!=null){x.last=aiAgo(x.lastAgo);delete x.lastAgo}if(x.off&&x.off.ago!=null){x.off.at=aiAgo(x.off.ago);delete x.off.ago}});
  for(let i=AI_LOG.length-1;i>=0;i--)if(AI_LOG[i].at.slice(0,10)<addDays(TODAY,-365))AI_LOG.splice(i,1);AI_LOG.sort((a,b)=>a.at<b.at?1:a.at>b.at?-1:0)}
aiDates();
const AI_URL='https://buhuchet.kg/api/mcp',AI_NAME='Claude',AI_IDLE=90,AI_IDLE_ADM=30,AI_PROP_DAYS=7,AI_RATE=30;
// Разделы таблицы «Читать»: код, название, право на чтение, значок, что ИИ увидит. Что ИИ меняет — отдельный список действий, AI_ACTS (ai-acts.js)
const AI_SECS=[
  {id:'rep',t:'Отчёты',i:'file',perm:'repView',x:'Сроки, статусы, суммы и чего не хватает до сдачи'},
  {id:'cps',t:'Контрагенты',i:'building',perm:'cpView',x:'Поиск по названию и ИНН, режим, льготы, ответственный'},
  {id:'pay',t:'К оплате клиенту',i:'wallet',perm:'repView',x:'Какие налоги и сколько клиенту заплатить за месяц'},
  {id:'tasks',t:'Задачи',i:'task',perm:null,feat:'tasks',x:'Задачи, которые вы видите'},
  {id:'fin',t:'Деньги на налоги',i:'coins',perm:'finView',feat:'taxpay',x:'Остатки денег клиентов на налоги'},
  {id:'fee',t:'Плата за обслуживание и долги',i:'cc',perm:'fee',feat:'fee',x:'Кто и сколько должен за обслуживание'},
  {id:'kpi',t:'Показатели',i:'gauge',perm:'kpiView',feat:'indicators',x:'Значения за месяц и что не заполнено'},
  {id:'msg',t:'Сообщения клиентам',i:'tg',perm:'cpPage',feat:'cppage',x:'У кого из клиентов подключён Telegram'}];
const AI_SM=Object.fromEntries(AI_SECS.map(s=>[s.id,s]));
const AI_RES={'Ответ':['green','check'],'Отказ':['red','ban'],'Ошибка':['red','alert'],'Предложение':['yellow','hourglass'],'Принято':['green','check'],'Отклонено':['gray','x'],'Отменено':['orange','history'],'Сделано сразу':['green','spark'],'Отправлено':['blue','tg'],'Подключён':['blue','link'],'Отключён':['gray','ban']};
const aiPermName=p=>(PERMS.find(x=>x[0]===p)||[])[1]||p;
const aiAskSee=(u,p)=>u.role==='owner'||((ROLES.find(r=>r.id===u.role)||{}).perms||[]).includes(p);

/* Доступы: ORG.aiAcc = {all:{раздел:{r}}, <роль>:{…}}; нет записи — открыто. Своя настройка роли важнее общей */
function aiAccOf(role,sec){const a=ORG.aiAcc||{},x=(a[role]||a.all||{})[sec]||{};return {r:x.r!==0}}
function aiAccSet(key,sec,on){const a=ORG.aiAcc=ORG.aiAcc||{};
  // Первая правка для одной роли начинается с копии общей настройки
  if(key!=='all'&&!a[key])a[key]=structuredClone(a.all||{});const t=a[key]=a[key]||{},x=t[sec]=Object.assign({},t[sec]);
  x.r=on?1:0;const s=AI_SM[sec],who=key==='all'?'все роли':`роль «${(ROLES.find(r=>r.id===key)||{}).name}»`;
  log('org','ai',`Доступы для ИИ, ${who}: «${s.t}» — читать: ${on?'да':'нет'}`)}

/* Почему вход закрыт целиком; пусто — можно. Проверяется при каждом обращении, поэтому блокировка, снятое право и выключатель действуют сразу */
function aiWhy(u){if(!AI_PLAT.on)return 'Вход для ИИ выключен администратором платформы';if(!u)return 'Нет учётной записи';if(u.id==='admin')return '';
  if(u.active===false)return 'Учётная запись заблокирована';if(subClosed(ORG.id))return 'Доступ остановлен: закончилась подписка организации';
  if(!ORG.aiOn)return 'Подключение ИИ выключено владельцем организации';
  return aiAskSee(u,'aiOwn')?'':'Нет права «Подключать свой ИИ»: его выдаёт владелец организации'}
function aiSecWhy(u,sec){const s=AI_SM[sec];if(!s)return '';
  if(s.feat&&!feat(s.feat))return `Раздел «${s.t}» выключен в учётной политике организации`;
  if(s.perm&&!can(s.perm))return `Нет права «${aiPermName(s.perm)}»: его выдаёт владелец организации`;
  return aiAccOf(u.role,sec).r?'':`Раздел закрыт владельцем организации: «${s.t}»`}
const aiMine=()=>!isAdmin()&&!!ORG.aiOn&&AI_PLAT.on&&aiAskSee(me(),'aiOwn');
const aiFastOn=u=>u.id==='admin'?!!AI_PLAT.fast:!!(ORG.aiFast&&u.aiFast);

/* Подключения. Без запросов 90 дней (у администратора 30) подключение закрывается само */
const aiDays=at=>diffDays(TODAY,String(at).slice(0,10));
const aiConnSt=c=>c.off?'Отключён':aiDays(c.last||c.at)>=(c.uid==='admin'?AI_IDLE_ADM:AI_IDLE)?'Закрыт: нет запросов':'Подключён';
const aiLive=c=>aiConnSt(c)==='Подключён';
const AI_CST={'Подключён':['green','check'],'Отключён':['gray','ban'],'Закрыт: нет запросов':['orange','clock'],'Остановлен':['yellow','pause']};
const aiConnShow=c=>aiLive(c)&&c.org===ORG.id&&c.uid!=='admin'&&aiWhy(EM[c.uid])?'Остановлен':aiConnSt(c);
const aiConnOf=uid=>AI_CONNS.find(c=>c.uid===uid&&aiLive(c)&&(uid==='admin'||c.org===ORG.id));
const aiNum=(L,p)=>p+(L.reduce((a,x)=>Math.max(a,+String(x.id).slice(p.length)||0),0)+1);
const aiConnWho=c=>c.uid==='admin'?'Администратор платформы':c.org===ORG.id?empName(c.uid):c.who||c.uid;
function aiConnAdd(uid,name){const c={id:aiNum(AI_CONNS,'ac'),uid,org:uid==='admin'?null:ORG.id,ai:AI_NAME,name:name||AI_NAME,at:nowStamp(),last:nowStamp()};AI_CONNS.unshift(c);
  aiWrite({conn:c.id,sec:'',q:'Подключение ИИ',args:'Нажато «Разрешить»',ans:{t:`Доступ выдан: ${uid==='admin'?'набор функций администратора платформы':'по правам сотрудника'}`},res:'Подключён',uid});if(uid!=='admin')log('emp',uid,`Подключён ИИ: ${c.name}`);return c}
function aiConnOff(c,why){if(c.off)return;c.off={at:nowStamp(),by:S.me,why:why||''};aiWrite({conn:c.id,sec:'',q:'Отключение ИИ',args:why||'Нажато «Отключить»',ans:{t:'Подключение больше не отвечает'},res:'Отключён',uid:c.uid,org:c.org,who:c.who});if(c.uid!=='admin'&&c.org===ORG.id)log('emp',c.uid,`Отключён ИИ: ${c.name}${why?` (${why.toLowerCase()})`:''}`)}
// Смена и сброс пароля закрывают подключения человека; то же делает блокировка — через aiWhy()
function aiPassOff(uid){AI_CONNS.filter(c=>c.uid===uid&&aiLive(c)&&(uid==='admin'||c.org===ORG.id)).forEach(c=>aiConnOff(c,'Сменён пароль'))}
function aiConnOffAsk(c,done){confirmDlg({title:`Отключить ${esc(c.name)}?`,text:`${c.uid===S.me?'Ваш ИИ':`ИИ: ${esc(aiConnWho(c))}`} сразу перестанет получать ответы. Уже присланные предложения останутся. Чтобы вернуть, подключение нужно разрешить заново.`,ok:'Отключить',danger:true,
  run:()=>{aiConnOff(c);refreshAll();done&&done();toast('Подключение отключено','ban')}})}

/* Журнал: строка на каждое обращение; изменить и удалить нельзя никому. Старше года убирает «Очистка журналов» */
function aiWrite(o){const u=o.uid||S.me,x=Object.assign({id:aiNum(AI_LOG,'al'),at:nowStamp(),uid:u,org:u==='admin'?null:ORG.id,conn:(aiConnOf(u)||{}).id||'',ai:AI_NAME,sec:'',q:'',args:'',rows:null,ans:null,res:'Ответ',open:null},o);
  AI_LOG.unshift(x);const c=AI_CONNS.find(y=>y.id===x.conn);if(c&&!['Подключён','Отключён'].includes(x.res))c.last=x.at;dbSoon();return x}
const aiSecT=s=>s==='dict'?'Справочники':s==='help'?'Помощь по платформе':s==='day'?'План на день':(AI_SM[s]||(typeof AIA_SM!=='undefined'&&AIA_SM[s])||{t:'Подключение'}).t;
const aiLogWho=x=>x.uid==='admin'?'Администратор платформы':x.org===ORG.id?empName(x.uid)||x.uid:x.who||x.uid;
const aiLogOrg=x=>x.org?orgName(x.org):'Платформа';
function aiAnsText(a){if(!a)return '';const L=[a.t||''];if(a.rows)L.push([a.head,...a.rows].map(r=>r.join(' · ')).join('\n'));if(a.x)L.push(a.x);return L.filter(Boolean).join('\n')}
// scope: me — свои, org — вся организация (владелец), all — вся платформа (администратор)
const aiLogRows=scope=>AI_LOG.filter(x=>scope==='all'||(x.org===ORG.id&&x.uid!=='admin'&&(scope==='org'||x.uid===S.me)));
function aiLogGrid(host,scope,o={}){const per=scope!=='me';
  grid(host,{id:'ai-log-'+scope,audit:false,search:scope!=='me',cols:[
    {key:'at',label:'Когда',type:'datetime',w:145,val:x=>x.at,sortVal:x=>x.at+String(1e6+(+x.id.slice(2)||0)),html:x=>`<span class="tnum">${fmtDT(x.at)}</span>`},
    scope==='all'&&{key:'org',label:'Организация',type:'enum',w:200,val:aiLogOrg},
    per&&{key:'who',label:'Сотрудник',type:'enum',w:170,val:aiLogWho},
    {key:'ai',label:'Какой ИИ',type:'enum',w:110,val:x=>x.ai},
    {key:'q',label:'Что запросил',type:'text',w:300,val:x=>x.q,html:x=>`<span class="strong">${esc(x.q)}</span>`},
    {key:'res',label:'Итог',type:'enum',w:150,val:x=>x.res,html:x=>pill(x.res,AI_RES)},
    {key:'sec',label:'Раздел',type:'enum',w:190,val:x=>aiSecT(x.sec)},
    {key:'rows',label:'Строк',type:'int',w:85,num:true,val:x=>x.rows},
    {key:'args',label:'Условия запроса',type:'text',w:260,hide:1,val:x=>x.args},
    {key:'ans',label:'Ответ платформы',type:'text',w:360,hide:1,val:x=>aiAnsText(x.ans)}].filter(Boolean),
    rows:()=>aiLogRows(scope),title:'q',noun:['обращение','обращения','обращений'],sort:{key:'at',dir:-1},open:aiLogDlg,preset:o.preset,simulateLoad:o.fresh,
    empty:{icon:'history',title:'Обращений ещё нет',text:'Каждый запрос ИИ и ответ платформы появятся здесь сами'}})}
function aiAnsHtml(a){if(!a)return '<span class="faint">—</span>';
  return `${a.t?`<p class="ai-p">${esc(a.t)}</p>`:''}${a.rows&&a.rows.length?`<div class="tbl-wrap"><table class="mini"><thead><tr>${a.head.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${a.rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`:''}${a.x?`<p class="ai-p">${esc(a.x)}</p>`:''}`}
function aiLogDlg(x){const un=()=>aiUndoOf(x),op=x.open&&(x.org===ORG.id||x.uid==='admin')&&aiCanOpen(x.open);
  openModal({size:'mid',kb:'aiLog',live:true,render:()=>({title:'Обращение через ИИ',sub:esc(`${fmtDT(x.at)} · ${aiLogWho(x)}${isAdmin()?' · '+aiLogOrg(x):''}`),body:`
    <div class="box"><h3>Запрос</h3><div class="kv"><div><span class="k">Что запросил</span><span class="v">${esc(x.q)}</span></div><div><span class="k">Раздел</span><span class="v">${esc(aiSecT(x.sec))}</span></div><div><span class="k">Какой ИИ</span><span class="v">${esc(x.ai)}</span></div><div><span class="k">Итог</span><span class="v">${pill(x.res,AI_RES)}</span></div><div><span class="k">Условия</span><span class="v">${esc(x.args||'без условий')}</span></div><div><span class="k">Строк в ответе</span><span class="v">${x.rows==null?'—':x.rows}</span></div></div></div>
    <div class="box"><h3>Ответ платформы</h3>${aiAnsHtml(x.ans)}</div>
    ${(u=>u&&u.why?`<div class="note">${ic('history')}<span>Отменить это изменение нельзя. ${esc(u.why)}.</span></div>`:'')(un())}<div class="note">${ic('lock')}<span>Запись нельзя изменить или удалить. Хранится 1 год. Самого разговора в Claude здесь нет: платформа видит только запросы, которые он прислал.</span></div>`,
    foot:`${op?`<button class="btn" id="al-go">${ic('link','sm')}Открыть запись</button>`:''}${(u=>u?`<button class="btn" id="al-un" ${u.why?`disabled title="${esc(u.why)}"`:''}>${ic('history','sm')}Отменить изменение</button>`:'')(un())}<div class="grow"></div><button class="btn cta" data-close>Готово</button>`,
    mount(el,m){const b=$('#al-go',el);if(b)b.onclick=()=>{m.close();aiOpen(x.open)};const n=$('#al-un',el);if(n)n.onclick=()=>aiUndoDlg(x,()=>{if(!m.closed)m.draw()})}})})}

/* Куда ведут ссылки в ответах: {k:'report'|'task'|'cp'|'prop'|'nav'|'art'|'ask', …} */
function aiCanOpen(o){const id=o.id;return o.k==='report'?!isAdmin()&&visReports().some(r=>r.id===id):o.k==='task'?!isAdmin()&&taskScope().some(t=>t.id===id):o.k==='cp'?!isAdmin()&&visCps(true).some(c=>c.id===id):o.k==='prop'?AI_PROPS.some(p=>p.id===id&&p.uid===S.me):true}
function aiOpen(o){if(!aiCanOpen(o))return toast('Запись удалена или больше вам не доступна','alert',true);
  if(o.k==='report')return openReport(REPORTS.find(r=>r.id===o.id));if(o.k==='task')return openTask(TASKS.find(t=>t.id===o.id));if(o.k==='cp')return openCp(CPM[o.id],o.tab);
  if(o.k==='prop')return aiPropOpen(AI_PROPS.find(p=>p.id===o.id));
  if(o.k==='art'){const a=KB_ARTS.find(x=>x.id===o.id);return a&&kbArtDlg(a)}
  if(o.k==='ask')return reqForm('q',{v:{topic:reqClip(o.q,120),text:o.q}});
  if(o.k==='req')return reqCard(reqById(o.id));if(o.k==='lead')return openLead(LEADS.find(l=>l.id===o.id));
  MODALS.slice().forEach(m=>m.close());if(o.f==='ai')return setTimeout(()=>aiMyDlg(),60);if(o.f==='ailog')return setTimeout(()=>aiMyDlg('log'),60);if(o.f==='profile')return setTimeout(profileDlg,60);if(o.f==='reqs')return setTimeout(()=>reqMyDlg(),60);go(o.mod,o.tab||null)}

/* ── П1. «Моя организация» → «Настройки» → «Подключение ИИ» ── */
const AIO={role:'all'};
function aiOrgBox(){const own=me()&&me().role==='owner',cs=AI_CONNS.filter(c=>c.org===ORG.id&&aiLive(c)),on=!!ORG.aiOn;
  return `<div class="box${own&&on?' ai-org':''}" id="org-ai"><h3>Подключение ИИ</h3><label class="check-row"><input type="checkbox" class="sw" id="st-ai" ${on?'checked':''} ${own?'':'disabled'}><span class="grow"><b>Разрешить сотрудникам подключать свой Claude</b> ${tipI('Сотрудник с правом «Подключать свой ИИ» спрашивает Claude обычными словами и получает ответ по данным организации в пределах своих прав. За Claude сотрудник платит сам. Пока выключено, ни одно подключение не отвечает; после включения снова работают прежние.')}<div class="hint">${own?'Включает и выключает только владелец':'Включает и выключает владелец организации'}${cs.length?` · подключений: ${cs.length}`:''}</div></span></label>
    ${!AI_PLAT.on?`<div class="note warn">${ic('alert')}<span>Администратор платформы временно выключил вход для ИИ: подключения не отвечают.</span></div>`:''}${own&&on?aiAccHtml()+aiConnsHtml(cs):''}</div>`}
function aiAccHtml(){const k=AIO.role,own=k!=='all'&&(ORG.aiAcc||{})[k];
  return `<div class="ai-acc"><div class="row ai-acc-h"><b class="grow">Что ИИ может читать</b><label class="row" for="ai-role"><span class="hint">Для кого</span>${sel('ai-role',[['all','Все роли'],...ROLES.filter(r=>r.id!=='owner').map(r=>[r.id,r.name+((ORG.aiAcc||{})[r.id]?' · своя настройка':'')]),['owner','Владелец организации'+((ORG.aiAcc||{}).owner?' · своя настройка':'')]],k)}</label></div>
    ${own?`<div class="row"><span class="hint grow">У этой роли своя настройка</span><button type="button" class="linkbtn" id="ai-same">Вернуть как у всех ролей</button></div>`:''}
    <div class="ai-tbl ai-t2" role="table" aria-label="Что ИИ может читать"><div class="ai-tr ai-th" role="row"><span role="columnheader">Раздел</span><span role="columnheader">Читать</span></div>${AI_SECS.map(s=>{const a=aiAccOf(k,s.id);
      return `<div class="ai-tr" role="row"><span role="cell"><b>${esc(s.t)}</b><span class="hint">${esc(s.x)}</span></span><span role="cell"><input type="checkbox" class="sw" data-aia="${s.id}" aria-label="${esc(s.t)}: читать" ${a.r?'checked':''}><i>Читать</i></span></div>`}).join('')}</div>
    <div class="hint">Настройка только сужает права: чего сотрудник не видит на экране, ИИ ему не покажет. Закрыли «Читать» — в этом разделе ИИ ничего и не меняет.</div></div>${aiActsHtml()}<div class="ai-acc">
    <label class="check-row"><input type="checkbox" class="sw" id="ai-fast" ${ORG.aiFast?'checked':''}><span class="grow"><b>Разрешить режим «Делать сразу»</b><div class="hint">Сотрудник сможет включить его себе в «Мой ИИ», и ИИ будет вносить изменения без «Принять». Выключено — всегда «Просить подтверждение». Важные действия с пометкой «всегда «Принять»» и сообщения клиентам подтверждаются в любом режиме</div></span></label></div>`}
const aiConnRow=(c,who)=>`<div class="li ai-cn"><span class="pl-dot ${aiLive(c)?'green':'gray'}">${ic('spark')}</span><div class="grow"><div class="t1">${who?esc(aiConnWho(c))+' · ':''}${esc(c.name)}</div><div class="t2">Подключён ${fmtD(c.at.slice(0,10))} · последний запрос ${fmtDT(c.last)}</div></div>${aiConnShow(c)==='Подключён'?'':pill(aiConnShow(c),AI_CST)}${aiLive(c)?`<button type="button" class="btn sm ghost" data-aioff="${c.id}">Отключить</button>`:''}</div>`;
const aiConnsHtml=cs=>`<div class="ai-cns"><b>Подключения сотрудников</b>${cs.length?`<div class="list">${cs.map(c=>aiConnRow(c,true)).join('')}</div>`:'<div class="hint">Пока никто не подключил ИИ. Право «Подключать свой ИИ» дают в «Сотрудники» → «Роли», группа «Общие права».</div>'}<div class="hint">Все обращения — на вкладке <a class="linkbtn" href="#org.ailog">«Журнал ИИ»</a></div></div>`;
const aiOffBind=(el,done)=>$$('[data-aioff]',el).forEach(b=>b.onclick=()=>aiConnOffAsk(AI_CONNS.find(c=>c.id===b.dataset.aioff),done));
function aiOrgMount(body){const x=$('#st-ai',body);if(!x)return;const own=()=>me()&&me().role==='owner';
  x.onchange=()=>{if(!own()){x.checked=!!ORG.aiOn;return}const set=on=>{ORG.aiOn=on;log('org','ai',`Подключение ИИ: ${on?'включено':'выключено'}`);renderPage();toast(on?'Подключение ИИ включено':'Подключение ИИ выключено: подключения не отвечают','spark')};
    if(x.checked){x.checked=false;return aiOnDlg(()=>set(true))}
    const n=AI_CONNS.filter(c=>c.org===ORG.id&&aiLive(c)).length;if(!n)return set(false);x.checked=true;
    confirmDlg({title:'Выключить подключение ИИ?',text:`Подключений: ${n}. Все они сразу перестанут отвечать. Включите снова, и прежние подключения заработают без повторного разрешения.`,ok:'Выключить',danger:true,run:()=>set(false)})};
  const r=$('#ai-role',body);if(!r)return aiOffBind(body);r.onchange=()=>{AIO.role=r.value;renderPage()};
  if($('#ai-same',body))$('#ai-same',body).onclick=()=>{delete ORG.aiAcc[AIO.role];log('org','ai',`Доступы для ИИ: роль «${(ROLES.find(q=>q.id===AIO.role)||{}).name}» — как у всех ролей`);renderPage();toast('Доступы — как у всех ролей')};
  $$('[data-aia]',body).forEach(b=>b.onchange=()=>{aiAccSet(AIO.role,b.dataset.aia,b.checked);renderPage();toast('Доступы для ИИ сохранены')});
  aiActsMount(body);$('#ai-fast',body).onchange=e=>{ORG.aiFast=e.target.checked;
    // Владелец запретил — у всех снова «Просить подтверждение», и после нового разрешения каждый включает режим сам
    if(!ORG.aiFast)EMP.forEach(u=>{delete u.aiFast});log('org','ai',`Режим «Делать сразу»: ${ORG.aiFast?'разрешён':'запрещён'}`);renderPage();toast(ORG.aiFast?'Режим «Делать сразу» разрешён':'У всех сотрудников — «Просить подтверждение»')};
  aiOffBind(body)}
function aiOnDlg(run){openModal({size:'mid',kb:'aiOn',render:()=>({title:'Включить подключение ИИ?',sub:'Что увидит Claude сотрудников',body:`<div class="ai-two"><div class="box flat"><h3>${ic('check','sm')} ИИ сможет</h3><ul><li>Отвечать по данным организации в пределах прав сотрудника: сроки, суммы, контрагенты, долги, задачи, показатели</li><li>Создавать и изменять контрагентов, отчёты, задачи, показатели и тексты клиентам. Сначала всё это выключено: после включения откройте нужные действия ролям в блоке «Что ИИ может менять»</li></ul></div><div class="box flat"><h3>${ic('ban','sm')} ИИ не сможет</h3><ul><li>Принять или провести деньги, изменить тариф, права и настройки, удалить, убрать в архив, подтвердить сдачу за другого</li><li>Получить пароли, коды страниц контрагентов, файлы и переписку</li></ul></div></div>
    <div class="note warn">${ic('alert')}<span><b>Ответы платформы попадают в разговор сотрудника на серверах Anthropic</b>, компании, которая делает Claude. В них есть названия, ИНН и суммы ваших клиентов. Решение включить принимаете вы.</span></div>
    <div class="note">${ic('info')}<span>ИИ администратора платформы видит о ваших клиентах то же, что видно в Админке. Каждое обращение пишется в журнал.</span></div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="ai-on">Включить</button>',mount(el,m){$('#ai-on',el).onclick=()=>{m.close();run()}}})})}
// Вкладка владельца «Журнал ИИ»
function renderOrgAiLog(body,fresh){body.innerHTML=`<div class="note">${ic('info')}<span>Обращения ИИ всех сотрудников: что запросили и что ответила платформа. Нажмите на строку, чтобы увидеть запрос и ответ целиком. Записи хранятся 1 год, изменить или удалить их нельзя.</span></div><div id="ailg"></div>`;aiLogGrid($('#ailg',body),'org',{fresh})}

/* ── П3. «Мой профиль» → «Мой ИИ» ── */
function aiMyBox(){if(!aiMine())return '';const c=aiConnOf(S.me),w=aiWaitList().length;
  return `<div class="box" id="pf-ai"><h3>Мой ИИ</h3><div class="row"><span class="grow">${c?`${pill('Подключён',AI_CST)} <span class="hint">${esc(c.name)} · последний запрос ${fmtDT(c.last)}</span>`:'<span class="hint">Подключите свой Claude и спрашивайте о сроках, суммах и клиентах обычными словами</span>'}${w?` <span class="pill yellow">${ic('hourglass')}Ждут вас: ${w}</span>`:''}</span><button type="button" class="btn sm${c?'':' cta'}" id="pf-aigo">${ic('spark','sm')}${c?'Открыть «Мой ИИ»':'Подключить Claude'}</button></div></div>`}
const aiPic=(a,b,c)=>`<div class="ai-pic" aria-hidden="true"><i>${a}</i><span>${b}</span>${c?`<em>${c}</em>`:''}</div>`;
const AI_STEPS=[['Откройте Claude и войдите','На компьютере удобнее. Подключённый Claude потом работает и в приложении на телефоне.',aiPic('claude.ai','Customize')],
  ['«Customize» → «Connectors»','Нажмите «Add custom connector».',aiPic('Connectors','','Add custom connector')],
  ['Вставьте адрес и нажмите «Add»','Название — Buhuchet.kg, адрес — из строки выше.',aiPic('Buhuchet.kg','buhuchet.kg/api/mcp','Add')],
  ['Нажмите «Разрешить»','Откроется Buhuchet.kg. После «Разрешить» здесь появится строка подключения.',aiPic('Разрешить Claude доступ?','','Разрешить')]];
const aiYn=(no,l)=>`<span role="cell" class="ai-yn">${pill(no?'Нет':'Да',{Да:['green','check'],Нет:['red','ban']})}<i>${l}</i></span>`;
function aiMyDlg(tab){if(!aiMine())return toast(aiWhy(me())||'Подключение ИИ выключено','lock',true);const st={tab:tab||'conn'};
  openModal({size:'wide',kb:'aiMy',live:true,render:m=>{const u=me(),cs=AI_CONNS.filter(c=>c.uid===S.me&&c.org===ORG.id),c=aiConnOf(S.me),w=aiWaitList();
    const conn=()=>`<div class="box"><h3>Мои подключения</h3>${cs.length?`<div class="list">${cs.map(x=>aiConnRow(x)).join('')}</div>`:'<div class="hint">Claude ещё не подключён: пройдите четыре шага ниже</div>'}<div class="hint">Можно подключить и рабочий Claude, и личный. Подключение без запросов ${AI_IDLE} дней закрывается, его нужно разрешить заново.</div></div>
      ${w.length?`<div class="box"><h3>Ждут вас<span class="pill sm">${w.length}</span></h3><div class="list">${w.map(p=>`<button type="button" class="li" data-aip="${p.id}"><span class="pl-dot yellow">${ic(AI_KIND[p.kind].i)}</span><span class="grow"><span class="t1">${esc(p.title)}</span><span class="t2">${esc(aiWaitTxt(p))}</span></span></button>`).join('')}</div></div>`:''}
      <div class="box" id="ai-how"><h3>Как подключить</h3><div class="ai-url"><span class="mono">${AI_URL}</span><button type="button" class="btn sm" id="ai-copy">${ic('copy','sm')}Скопировать адрес</button></div>
      <ol class="ai-steps">${AI_STEPS.map(([t,x,p],i)=>`<li>${p}<b>${i+1}. ${t}</b><span class="hint">${x}</span></li>`).join('')}</ol>
      <div class="note">${ic('info')}<span>В настройках Claude, раздел «Privacy», выключите обучение на своих разговорах: в ответах есть данные клиентов.</span></div>
      <div class="row"><button type="button" class="btn cta" id="ai-demo">${ic('spark','sm')}${c?'Пример разговора с Claude':'Пройти подключение на примере'}</button><span class="hint grow">Прототип: Claude показан примером, а окна, предложения и журнал работают</span></div></div>
      <div class="box" id="ai-ask"><h3>С чего начать</h3><div class="ai-chips">${AI_ASKS.map(a=>`<button type="button" class="ai-chip" data-aiask="${a.k}"><b>${esc(a.t)}</b><span>${esc(a.q)}</span></button>`).join('')}</div></div>`;
    const acc=()=>`<div class="box" id="ai-mode"><h3>Режим изменений</h3><div class="ai-modes" role="radiogroup" aria-label="Режим изменений">${[[0,'Просить подтверждение','ИИ присылает «Было / Станет», записываете вы кнопкой «Принять»'],[1,'Делать сразу','ИИ записывает без «Принять», кроме важных действий. В истории — «через ИИ»']].map(([v,t,x])=>`<label class="ai-mode${(+!!aiFastOn(u))===v?' on':''}${v&&!ORG.aiFast?' dis':''}"><input type="radio" name="ai-mode" value="${v}" ${(+!!aiFastOn(u))===v?'checked':''} ${v&&!ORG.aiFast?'disabled':''}><span><b>${t}</b><span class="hint">${v&&!ORG.aiFast?'Владелец организации не разрешил этот режим':x}</span></span></label>`).join('')}</div><div class="hint">Важные действия с пометкой «всегда «Принять»» ждут вас в любом режиме. Сообщение клиенту тоже: сначала текст, потом отправка. Деньги, тарифы, права, архив и удаление ИИ не делает. Ошиблись — в «Журнале» откройте запись и нажмите «Отменить изменение».</div></div>
      <div class="box" id="ai-myacc"><h3>Что мой ИИ может читать</h3><div class="ai-tbl ai-t2" role="table" aria-label="Что мой ИИ может читать"><div class="ai-tr ai-th" role="row"><span role="columnheader">Раздел</span><span role="columnheader">Читать</span></div>${AI_SECS.map(s=>{const r=aiSecWhy(u,s.id);
        return `<div class="ai-tr" role="row"><span role="cell"><b>${esc(s.t)}</b><span class="hint">${esc(r||s.x)}</span></span>${aiYn(r,'Читать')}</div>`}).join('')}</div><div class="hint">Справочники и помощь по платформе доступны всегда.</div></div>
      <div class="box" id="ai-myact"><h3>Что мой ИИ может менять</h3><div class="ai-tbl ai-t2" role="table" aria-label="Что мой ИИ может менять"><div class="ai-tr ai-th" role="row"><span role="columnheader">Действие</span><span role="columnheader">Можно</span></div>${AI_ACTS.map(a=>{const w=aiActWhy(u,a.id);return `<div class="ai-tr" role="row"><span role="cell"><b>${esc(a.t)}</b>${aiActTag(a)}${w?`<span class="hint">${esc(w.startsWith('Действие не включено')?'Не включено владельцем организации':w)}</span>`:''}</span>${aiYn(w,'Можно')}</div>`}).join('')}</div><div class="hint">Действия открывает ролям владелец: «Моя организация» → «Настройки» → «Подключение ИИ». Сегодня записано строк: ${aiTodayN(S.me)} из ${aiLim()}.</div></div>`;
    return {title:'Мой ИИ',sub:esc(`${u.short||u.fio} · ${ORG.name}`),body:`${cardTabs([['conn','Подключение','link'],['acc','Доступы','shield'],['log','Журнал','history']],st.tab,'ait')}<div class="ai-my">${st.tab==='conn'?conn():st.tab==='acc'?acc():'<div class="hint">Здесь только ваши обращения. Владелец видит обращения всей организации.</div><div id="aimlg"></div>'}</div>`,
      foot:'<button class="btn cta" data-close>Готово</button>',
      mount(el){bindCardTabs(el,'ait',t=>{st.tab=t;m.draw()});aiOffBind(el,()=>0);
        if($('#ai-copy',el))$('#ai-copy',el).onclick=()=>copyText(AI_URL,'Адрес скопирован',true);
        if($('#ai-demo',el))$('#ai-demo',el).onclick=()=>aiClaudeDlg();
        $$('[data-aiask]',el).forEach(b=>b.onclick=()=>aiClaudeDlg(b.dataset.aiask));$$('[data-aip]',el).forEach(b=>b.onclick=()=>aiPropOpen(AI_PROPS.find(p=>p.id===b.dataset.aip)));
        $$('[name=ai-mode]',el).forEach(r=>r.onchange=()=>{if(+r.value)u.aiFast=true;else delete u.aiFast;log('emp',u.id,`Режим ИИ: «${+r.value?'Делать сразу':'Просить подтверждение'}»`);refreshAll();toast(+r.value?'ИИ будет делать изменения сразу':'ИИ будет просить подтверждение')});
        if(st.tab==='log')aiLogGrid($('#aimlg',el),'me')}}}})}

/* ── П4. Окно «Разрешить Claude доступ?» — открывается из Claude ── */
function aiConsentDlg(done){const adm=isAdmin(),u=me();let fin=false;
  openModal({size:'mid',kb:'aiConsent',noMax:true,onClose(){if(!fin){fin=true;aiWrite({conn:'',sec:'',q:'Подключение ИИ',args:'Окно закрыто без ответа',ans:{t:'Доступ не выдан'},res:'Отказ'});done(false)}},render:()=>({title:'Разрешить Claude доступ?',sub:'Запрос пришёл из Claude',body:`
    <div class="ai-who"><span class="ai-lg">${ic('spark')}</span><span class="ai-arr">${ic('right')}</span><span class="ai-lg bu">B</span><div class="grow"><b>${esc(u.fio)}</b><span class="hint">${adm?'Платформа Buhuchet.kg, режим администратора':esc(ORG.name)}</span></div></div>
    <div class="ai-two"><div class="box flat"><h3>${ic('check','sm')} ИИ сможет</h3><ul>${(adm?['Читать организации, заявки, запросы, подписки, запуски и ошибки бота','Предлагать ответы, заметки, черновики и правки справочников: записываете их вы']:['Читать то, что видите вы, в пределах разрешённых разделов',(L=>L.length?`Предлагать и записывать, что открыл владелец: ${L.map(a=>a.t[0].toLowerCase()+a.t.slice(1)).join('; ')}`:'Изменять пока ничего: действия открывает владелец организации')(aiActsOf(u))]).map(x=>`<li>${x}</li>`).join('')}</ul></div>
    <div class="box flat"><h3>${ic('ban','sm')} ИИ не сможет</h3><ul>${(adm?['Подтвердить оплату подписки, изменить цены, создать или заблокировать организацию','Сбросить пароль, завершить сеанс, разослать сообщение всем, опубликовать новость']:['Провести деньги, изменить тариф, права и настройки, удалить, убрать в архив','Получить пароли, коды, файлы и переписку']).map(x=>`<li>${x}</li>`).join('')}</ul></div></div>
    <div class="note warn">${ic('alert')}<span>Если к этому Claude подключены почта или другие сервисы, Buhuchet.kg не видит, куда уйдёт ответ из чата.</span></div>
    <div class="hint">Отключить можно в любой момент: ${adm?'«ИИ» → «Подключения»':'«Мой профиль» → «Мой ИИ»'}. Без запросов ${adm?AI_IDLE_ADM:AI_IDLE} дней доступ закроется сам.</div>`,
    foot:'<button class="btn ghost" id="ac-no">Отказать</button><button class="btn cta" id="ac-ok">Разрешить</button>',
    mount(el,m){$('#ac-no',el).onclick=()=>{fin=true;aiWrite({conn:'',sec:'',q:'Подключение ИИ',args:'Нажато «Отказать»',ans:{t:'Доступ не выдан'},res:'Отказ'});m.close();refreshAll();done(false)};
      $('#ac-ok',el).onclick=()=>{const w=aiWhy(me());if(w)return toast(w,'lock',true);fin=true;const c=aiConnAdd(S.me,adm?'Claude':AI_CONNS.some(x=>x.uid===S.me&&aiLive(x))?'Claude, второй':'Claude');if(adm)aiAdmTell(c);m.close();refreshAll();toast('Claude подключён','spark');done(true)}}})})}
