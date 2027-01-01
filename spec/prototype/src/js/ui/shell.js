'use strict';
// Оболочка: левая панель, нижняя панель телефона, меню «≡», страница модуля, верхняя панель, демо-панель
/* ═════════════ Shell rendering ═════════════ */
function counts(){const vr=visReports();const[w0,w1]=weekRange();
  const overdue=vr.filter(r=>r.overdue||r.payOverdue).length;
  const week=vr.filter(r=>inWeek(r,w0,w1)).length;
  const month=vr.filter(inMonth).length;
  const waiting=repWaitList().length;
  return {overdue,week,month,waiting}}
function inWeek(r,w0,w1){if(CPM[r.cp].paused)return false;return (OPEN.has(r.status)&&!tR(r).payOnly&&r.due>=w0&&r.due<=w1)||(feat('taxpay')&&['Не оплачено','Оплачено частично'].includes(r.payStatus)&&r.sum>0&&r.payDue>=w0&&r.payDue<=w1)}
// Вкладка «В этом месяце» (доработки 03.12.2026, блок 1): несданное и неоплаченное, если период отчёта закончился (ноябрь — с 1 декабря, IV квартал и год — с 1 января),
// срок сдачи или оплаты в этом месяце или уже прошёл; отчёт идущего месяца ждёт, пока срок не в этом месяце. Приостановленные — нет
function inMonth(r){if(CPM[r.cp].paused||r.superseded)return false;const t=tR(r),m=ym(TODAY);let ended=false;try{ended=!!r.p&&pend(T[r.t],r.p)<TODAY}catch(e){}
  return (OPEN.has(r.status)&&!t.payOnly&&(ended||r.overdue||(r.due&&ym(r.due)===m)))||(feat('taxpay')&&['Не оплачено','Оплачено частично'].includes(r.payStatus)&&r.sum>0&&(ended||r.payOverdue||(r.payDue&&ym(r.payDue)===m)))}
function renderSide(){
  const l=mods();const u=me();
  let h=`<div class="brand">${logoSvg()}<div><div class="brand-name">Buhuchet.kg</div>${isAdmin()?'<div class="mode">Admin</div>':''}</div></div><nav class="tree">`;
  const cn=isAdmin()?{}:counts();
  l.filter(m=>!m.hidden).forEach(m=>{const tabs=modTabs(m);const open=S.open.has(m.id);const on=S.mod===m.id;
    const badge=m.id==='reports'&&cn.overdue?`<span class="badge red" title="Просрочено">${cn.overdue}</span>`:m.id==='kpi'?kMissBadge():m.id==='kb'&&newsUnread()?`<span class="kb-dot gray" title="Непрочитанные новости: ${newsUnread()}"></span>`:m.id==='kb'&&kbDot()?'<span class="kb-dot" title="Начните с Базы знаний"></span>':m.id==='files'&&!isAdmin()&&sntNew()?`<span class="badge" title="Новые файлы от контрагентов">${sntNew()}</span>`:'';
    h+=`<div class="ti ${on?'on':''}"><a href="#${m.id}" data-go="${m.id}" title="${esc(m.title)}" ${on?'aria-current="page"':''}>${ic(m.icon)}<span>${esc(m.short||m.title)}</span>${badge}</a>${tabs.length?`<button class="tog ${open?'open':''}" data-tog="${m.id}" aria-label="${open?'Свернуть':'Раскрыть'} вкладки" aria-expanded="${open}">${ic('right','sm')}</button>`:''}</div>`;
    if(tabs.length&&open)h+=`<div class="subtree">${tabs.map(t=>`<a class="sti ${on&&S.tab===t.id?'on':''}" href="#${m.id}.${t.id}">${ic(t.icon||'right')}<span>${esc(t.label)}</span>${t.count!=null&&t.count!==''?`<span class="badge ${t.count?(t.red?'red':t.yellow?'yellow':''):''}" style="margin-left:auto">${t.count}</span>`:''}</a>`).join('')}</div>`;
  });
  h+=`</nav><div class="side-foot">`;
  if(!isAdmin())h+=`<button class="orgbtn" id="org-open" title="Профиль организации">${orgAv()}<span style="min-width:0"><div class="o-n">${esc(ORG.name)}</div><div class="o-s">ИНН ${ORG.inn}</div></span></button>`;
  h+=`<div class="foot-row"><button class="btn ghost sm" id="me-open" title="Мой профиль">${me()&&me().photo?empAva(me(),18,'me-ava'):ic('user','sm')}Профиль</button>${DEMO.on?'':`<button class="btn ghost sm" id="logout" title="Выйти из аккаунта">${ic('logout','sm')}Выйти</button>`}</div>`;
  h+=demoBox()+`</div>`;
  $('#side').innerHTML=h;
}
const PROTO_VER='v229 · 01.01.2027';
// В демо-режиме — только «Войти как» (без администратора платформы) и «Очистить рабочие данные»
function demoBox(){if(DEMO.on)return `<div class="demo"><div class="row" style="gap:6px"><b>${LE('land.demo.box')}</b></div><label for="demo-user">Войти как:</label>${sel('demo-user',EMP.filter(e=>e.active).map(e=>[e.id,`${e.short} — ${ROLES.find(r=>r.id===e.role).name}`]),S.me)}<div class="demo-db"><button type="button" class="linkbtn" data-db="clear">Очистить рабочие данные</button></div><span>${LE('land.demo.box.sub')}</span></div>`;
  return `<div class="demo"><div class="row" style="gap:6px"><b>Прототип ${PROTO_VER}</b></div><label>Данные:</label>${sel('demo-data-x',[['demo','Демо-данные'],['empty','Пустая организация']],DATA_MODE,'data-demo-data aria-label="Данные макета"')}<label for="demo-user">Войти как:</label>${sel('demo-user',[...EMP.filter(e=>e.active).map(e=>[e.id,`${e.short} — ${ROLES.find(r=>r.id===e.role).name}`]),['admin','Администратор платформы']],S.me)}<button type="button" class="linkbtn" data-demo-fail style="align-self:flex-start">Показать ошибку загрузки списка</button><label>Данные прототипа:</label><div class="demo-db"><button type="button" class="linkbtn" data-db="export">Экспорт TemDB.json</button><button type="button" class="linkbtn" data-db="load">Загрузить TemDB.json</button><button type="button" class="linkbtn" data-db="clear">Очистить рабочие данные</button><button type="button" class="linkbtn" data-db="ref">Экспорт refDB.json</button><button type="button" class="linkbtn" data-db="gked">Экспорт gkedDB.json</button></div><span>${DATA_MODE==='empty'?'Организация как сразу после регистрации.':'Демо-данные из demoDB.json.'} Все изменения сохраняются в этом браузере (TemDB). Файлы данных: ${DBSRC.demo.from}.</span></div>`}
function renderBnav(){
  const ids=BNAV[isAdmin()?'admin':'business'];const l=mods().filter(m=>ids.includes(m.id)&&!m.hidden);const cn=isAdmin()?{}:counts();
  $('#bnav').innerHTML=l.map(m=>`<a class="bn ${S.mod===m.id?'on':''}" href="#${m.id}" data-go="${m.id}" ${S.mod===m.id?'aria-current="page"':''}>${ic(m.icon)}<span>${esc(m.short)}</span>${m.id==='reports'&&cn.overdue?`<span class="badge red">${cn.overdue}</span>`:m.id==='kpi'?kMissBadge():m.id==='files'&&!isAdmin()&&sntNew()?`<span class="badge">${sntNew()}</span>`:''}</a>`).join('');
  if(typeof renderSheetDot==='function')renderSheetDot();
  const a=$('#bnav .bn.on');if(a&&a.scrollIntoView)a.scrollIntoView({block:'nearest',inline:'nearest'});
}
// Кнопка темы в меню «≡» телефона: нажали — тема сменилась, меню осталось открытым
const sheetThemeHtml=()=>`${ic(effTheme()==='dark'?'sun':'moon')}<span>${effTheme()==='dark'?'Светлая тема':'Тёмная тема'}<small>сейчас ${effTheme()==='dark'?'тёмная':'светлая'}</small></span>`;
function renderSheet(){
  $('#sheet').innerHTML=`<div class="grabber"></div>
  <div class="sheet-top"><button type="button" data-sh="cal">${ic('calendar')}<span>${fmtD(TODAY)}<small>${DOW[D(TODAY).getUTCDay()]}, календарь</small></span></button><button type="button" data-sh="theme" id="sh-theme">${sheetThemeHtml()}</button></div>
  ${(()=>{const ids=BNAV[isAdmin()?'admin':'business'];const rest=mods().filter(m=>!ids.includes(m.id)&&!m.hidden);return rest.length?`<div class="sheet-mods" role="navigation" aria-label="Другие модули">${rest.map(m=>`<button data-shmod="${m.id}" class="${S.mod===m.id?'on':''}">${ic(m.icon)}<span>${esc(m.short||m.title)}</span>${m.id==='kpi'?kMissBadge('margin-left:auto'):m.id==='kb'&&newsUnread()?`<span class="kb-dot gray" title="Непрочитанные новости: ${newsUnread()}"></span>`:m.id==='kb'&&kbDot()?'<span class="kb-dot" title="Начните с Базы знаний"></span>':''}</button>`).join('')}</div>`:''})()}
  ${isAdmin()?'':`<button class="orgbtn" data-sh="org">${orgAv()}<span><div class="o-n">${esc(ORG.name)}</div><div class="o-s">Профиль организации</div></span></button>`}
  <button class="orgbtn" data-sh="me">${empAva(me(),30)}<span><div class="o-n">Мой профиль</div><div class="o-s">${esc(me().fio)}</div></span></button>
  ${DEMO.on?'':`<button class="orgbtn" data-sh="out"><span class="av">${ic('logout','sm')}</span><span><div class="o-n">Выйти из аккаунта</div></span></button>`}${demoBox().replace('id="demo-user"','id="demo-user-m"').replace('for="demo-user"','for="demo-user-m"').replace('id="demo-data-x"','id="demo-data-m"')}`;
}
// «Назад» закрывает панель «Другие модули» (см. ovOpen в popups.js)
let SHEET_T=0;
function openSheet(){renderSheet();clearTimeout(SHEET_T);$('#sheet').classList.add('open');const c=$('#sheet-cover');c.classList.remove('out');c.hidden=false;ovOpen()}
function closeSheet(pop){const was=$('#sheet').classList.contains('open');$('#sheet').classList.remove('open');const c=$('#sheet-cover');if(was&&!RMQ()){c.classList.add('out');clearTimeout(SHEET_T);SHEET_T=setTimeout(()=>{c.hidden=true;c.classList.remove('out')},T_EXIT)}else c.hidden=true;if(was&&!pop)ovClosed()}

function renderPage(fresh){
  const m=curMod();const tabs=modTabs(m);const page=$('#page');const pane=$('#pane');
  const keep=fresh?0:pane.scrollTop;
  ACTIVE=[];closePop();PG_DOCK=null;// кнопки прежней страницы не переносятся на новую (см. pgDock)
  // Смена модуля или вкладки: содержимое проявляется за --t-base (плавность, 17.11.2026)
  if(fresh){page.classList.remove('pg-in');void page.offsetWidth;page.classList.add('pg-in')}
  // Все способы добавления — пункты меню «+ Добавить» (на ПК и телефоне); btn:true — отдельная кнопка на ПК (сейчас не используется)
  const all=m.add?m.add().filter(Boolean):[];const btns=isMobile()?[]:all.filter(a=>a.btn),adds=isMobile()?all:all.filter(a=>!a.btn);
  // Доработки 29.11.2026 «Компактный интерфейс», п. 2: на ПК вкладки модуля — в верхней панели после лупы; на телефоне — как прежде, строкой под ней
  const tabsH=tabs.length?`<div class="tabs" id="tabs" role="tablist">${tabs.map((t,ti)=>`${ti&&t.group&&t.group!==tabs[ti-1].group?`<span class="tab-sep" aria-hidden="true"></span>`:''}<a class="tab ${S.tab===t.id?'on':''}" role="tab" aria-selected="${S.tab===t.id}" href="#${m.id}.${t.id}" title="${esc(t.group?t.group+' · '+t.label:t.label)}">${ic(t.icon||'right')}<span class="lbl">${esc(t.label)}</span>${t.count!=null&&t.count!==''?`<span class="badge ${t.count?(t.red?'red':t.yellow?'yellow':''):''}">${t.count}</span>`:''}</a>`).join('')}</div>`:'';
  const tbt=$('#tb-tabs');if(tbt)tbt.innerHTML=isMobile()?'':tabsH;
  page.innerHTML=`<div class="tabrow"><span class="tr-l"></span>
  ${isMobile()?tabsH:''}<div class="tr-r">${btns.map((a,i)=>`<button class="btn add-x" data-addx="${i}" title="${esc(a.label)}">${ic(a.icon)}<span class="lbl">${esc(a.label)}</span>${a.beta?'<span class="pill yellow sm beta-p">Бета</span>':''}</button>`).join('')}${adds.length?`<button class="btn cta add-btn" id="add-btn" title="Добавить">${ic('plus')}<span class="lbl">Добавить</span>${adds.length>1?ic('down','sm'):''}</button>`:''}</div></div>${typeof subBanHtml==='function'?subBanHtml():''}<div id="mbody" style="display:flex;flex-direction:column;gap:14px;min-width:0"></div>`;
  const runAdd=b=>{if(adds.length===1)adds[0].run();else menu(b,adds.map(a=>a.sep?a:({label:a.label,icon:a.icon,run:a.run,badge:a.beta?'Бета':'',sub:a.sub||''})))};
  $$('[data-addx]',page).forEach(b=>b.onclick=()=>btns[+b.dataset.addx].run());
  const ab=$('#add-btn');if(ab)ab.onclick=()=>runAdd(ab);
  const fab=$('#fab');fab.hidden=!adds.length;fab.innerHTML=ic('plus');fab.onclick=()=>runAdd(fab);fab.classList.remove('away');
  // Телефон: при прокрутке вниз «+» уезжает, при прокрутке вверх и в начале страницы — возвращается (17.11.2026)
  if(!pane.dataset.fabw){pane.dataset.fabw='1';let y0=0;pane.addEventListener('scroll',()=>{const y=pane.scrollTop,f=$('#fab');if(!f)return;if(Math.abs(y-y0)<8)return;f.classList.toggle('away',isMobile()&&y>y0&&y>120);y0=y},{passive:true})}
  m.render($('#mbody'),S.tab,fresh);
  plMob(m);
  {const sb=$('#stat-btn');if(!sb.firstChild)sb.innerHTML=ic('chart');const has=!!$('#mbody .plates');sb.hidden=!has||isMobile();const k='stats.'+m.id;const off=()=>store.get(k,'off')==='off';const ap=()=>{page.classList.toggle('nostats',off());sb.classList.toggle('on',!off());sb.setAttribute('aria-pressed',String(!off()));sb.title=off()?'Показать статистику':'Скрыть статистику'};ap();sb.onclick=()=>{store.set(k,off()?'on':'off');ap();fitTabs();gridFill();ckHit('stats')}}
  S.preset=null;
  pgDockInit();
  // п. 2: пустая строка над содержимым (вкладки ушли наверх, нет «Сегодня …», статистики и «+ Добавить») не занимает место
  {const tr=$('.tabrow',page);if(tr)tr.classList.toggle('tr-empty',!isMobile()&&!$('.tr-l',tr).childElementCount&&![...$('.tr-r',tr).children].some(x=>!x.hidden))}
  tbSearchSync();
  fitTabs();requestAnimationFrame(()=>fitTabs()); // v212: второй замер после раскладки страницы — вкладки не наезжают на часы
  gridFill();
  pane.scrollTop=keep;ckVisit();
  /* Верхняя панель (17.11.2026, «Меньше текста», ТЗ п. 9): короткое название модуля; вкладка подсвечена в строке вкладок и в панели не повторяется.
     Один «?» у названия: что здесь, что можно сделать и ссылки «Показать на экране», «Видео», «Вся инструкция» — вместо «ⓘ», значка видео и «?» справа */
  $('#q-scope').textContent='';
  {const tl=tabs.length?(tabs.find(t=>t.id===S.tab)||{}).label||'':'';$('#tb-mod').textContent=m.short||m.title;$('#tb-tab').textContent='';$('#tb-tab').hidden=true;const tb=$('#tb-title');tb.classList.remove('full');tb.title=m.title+(tl?' · '+tl:'');tb.onclick=null;
   const ti=$('#tb-info');ti.innerHTML=ic('help','sm');ti.title='Что здесь';ti.setAttribute('aria-label','Что здесь: подсказка по модулю');ti.onclick=()=>modHelpPop(ti,m,all)}
}
// Короткая подсказка модуля по «?»: одна строка «что здесь», до четырёх действий «+ Добавить» и три ссылки
function modHelpPop(ti,m,adds){const v=typeof vidOfMod==='function'?vidOfMod(m.id):[],acts=(adds||[]).filter(a=>a&&!a.sep).slice(0,4);
  openPop(ti,`<h4>${esc(m.title)}</h4><div class="mh-d">${esc(m.desc)}</div>${acts.length?`<div class="mh-a">${acts.map((a,i)=>`<button type="button" class="linkbtn" data-mha="${i}">${ic(a.icon||'plus','sm')}${esc(a.label)}</button>`).join('')}</div>`:''}
    <div class="mh-l"><button type="button" class="btn sm" data-mh="scr">${ic('play','sm')}Показать на экране</button>${v.length?`<button type="button" class="btn sm" data-mh="vid">${ic('film','sm')}Видео</button>`:''}<button type="button" class="btn sm" data-mh="kb">${ic('book','sm')}Вся инструкция</button></div>`,
    {cls:'pad mh-pop',mount(el){el.onclick=e=>{const b=e.target.closest('[data-mh],[data-mha]');if(!b)return;closePop();
      if(b.dataset.mha!=null)return acts[+b.dataset.mha].run();const k=b.dataset.mh;if(k==='scr')tourScreen();else if(k==='vid')vidOpen(v[0].id);else kbHelp()}}})}
// Телефон: плашки модуля — одной строкой из трёх чисел; «Ещё N» раскрывает остальные (выбор запоминается на сеанс)
const PL_ALL=new Set();
function plMob(m){if(!isMobile())return;const pl=$('#mbody .plates:not(.static)');if(!pl)return;const n=pl.querySelectorAll('.plate').length;if(n<=4){pl.classList.add('pl-all');return}
  const k=m.id+'.'+S.tab,on=()=>PL_ALL.has(k);pl.classList.toggle('pl-all',on());const b=document.createElement('button');b.type='button';b.className='linkbtn pl-more';
  const paint=()=>{b.textContent=on()?'Свернуть':`Ещё ${n-3}`;b.setAttribute('aria-expanded',String(on()))};paint();pl.after(b);
  b.onclick=()=>{on()?PL_ALL.delete(k):PL_ALL.add(k);pl.classList.toggle('pl-all',on());paint()}}
function fitTabs(){const t=$('#tabs');if(!t)return;const ab=$('#add-btn');const ax=$$('.add-x');const over=()=>t.scrollWidth>t.clientWidth+2;t.classList.remove('compact','tight','tight2');if(ab)ab.classList.remove('slim');ax.forEach(x=>x.classList.remove('slim'));
  const top=!!t.closest('.topbar');if(top){t.style.left='';$('#topbar').classList.remove('tb-tight');$$('.tab-ov',t).forEach(x=>x.classList.remove('tab-ov'));const mb=$('#tab-more');if(mb)mb.parentNode.removeChild(mb)}
  if(isMobile()){if(ab&&over())ab.classList.add('slim');if(over())t.classList.add('compact')}else if(top){tabsFitTop(t,over);if(!over())tabsCenter(t)}else{if(over())ax.forEach(x=>x.classList.add('slim'));if(over())t.classList.add('tight');if(over())t.classList.add('tight2')}
  if(isMobile()){if(ab&&over())ab.classList.add('slim');if(over())t.classList.add('compact')}else{if(over())ax.forEach(x=>x.classList.add('slim'));if(over())t.classList.add('tight');if(over())t.classList.add('tight2')}
  // центрируем активную вкладку только по горизонтали: scrollIntoView прокрутил бы и страницу
  const on=$('.tab.on',t);if(on&&over())t.scrollLeft=tabsTarget(t,on)}
/* Доработки 29.11.2026, п. 2: вкладки в верхней панели ПК. Не помещаются — сначала часы без даты и вкладки плотнее, потом без значков,
   потом последние вкладки (кроме открытой) уходят в «Ещё N ▾» со счётчиками */
function tabsFitTop(t,over){const tb=$('#topbar');if(over())tb.classList.add('tb-tight');if(over())t.classList.add('tight');if(over())t.classList.add('tight2');if(!over())return;
  const all=$$('.tab',t),hid=[];const mb=document.createElement('button');mb.type='button';mb.className='tab tab-more';mb.id='tab-more';mb.setAttribute('aria-haspopup','menu');t.appendChild(mb);
  const paint=()=>{const n=hid.reduce((a,x)=>{const b=$('.badge.red',x);return a+(b?+b.textContent||0:0)},0);mb.innerHTML=`<span class="lbl">Ещё ${hid.length}</span>${n?`<span class="badge red">${n}</span>`:''}${ic('down','sm')}`;mb.title='Другие вкладки: '+hid.map(x=>$('.lbl',x).textContent).join(', ')};
  for(let i=all.length-1;i>=0&&over();i--){if(all[i].classList.contains('on'))continue;all[i].classList.add('tab-ov');hid.unshift(all[i]);paint()}
  if(!hid.length){mb.parentNode.removeChild(mb);return}
  $$('.tab-sep',t).forEach(x=>{let n=x.nextElementSibling;while(n&&n.classList.contains('tab-ov'))n=n.nextElementSibling;if(!n||!n.matches('.tab:not(.tab-more)'))x.classList.add('tab-ov')});
  mb.onclick=()=>menu(mb,hid.map(x=>{const b=$('.badge',x);return {label:$('.lbl',x).textContent+(b&&b.textContent?' · '+b.textContent:''),icon:'right',run:()=>{location.hash=x.getAttribute('href').slice(1)}}}))}
/* Замечания 29.11.2026 к v176 (v177): на ПК «+ Добавить» и соседние кнопки («Ввод из Excel») — в конце панели над первым списком страницы,
   в одном ряду с «Таблица / Карточки / Доска», «Группировка», «Столбцы», «В Excel»; элементы .pg-dock над списком («Показать удалённые», период) — в её начале.
   Своя строка инструментов модуля (.pg-bar: период «Показателей», шапка календаря) — кнопки в её конце, а не над списком.
   Кнопки переносятся вместе с обработчиками; список или шапка перерисовались — возвращаются на место. Некуда — остаются строкой под панелью. Телефон — без изменений */
let PG_DOCK=null;const PG_MO=typeof MutationObserver==='function'?new MutationObserver(()=>{if(PG_DOCK&&!PG_DOCK.r.isConnected)pgDock()}):null;
function pgDockInit(){PG_DOCK=null;if(PG_MO)PG_MO.disconnect();const mb=$('#mbody');if(isMobile()||!mb)return;
  const mk=c=>{const d=document.createElement('div');d.className='gdock '+c;return d};PG_DOCK={l:mk('gdock-l'),r:mk('gdock-r'),tr:$('#page .tabrow .tr-r')};
  if(PG_DOCK.tr)[...PG_DOCK.tr.children].filter(x=>!x.hidden).forEach(x=>PG_DOCK.r.appendChild(x));
  pgDock();if(PG_MO)PG_MO.observe(mb,{childList:true,subtree:true})}
function pgDock(){const D=PG_DOCK,mb=$('#mbody');if(!D||isMobile()||!mb)return;const out=x=>!x.closest('.grid')&&!x.closest('.gdock');
  const bar=$$('.pg-bar',mb).find(out);const host=bar?null:$$('.grid',mb).find(h=>[...h.children].some(x=>x.classList.contains('gtools')));
  const gt=host&&[...host.children].find(x=>x.classList.contains('gtools'));
  if(gt){const fresh=$$('.pg-dock',mb).filter(out);if(fresh.length){D.l.innerHTML='';fresh.forEach(x=>D.l.appendChild(x))}if(D.l.childElementCount)gt.prepend(D.l)}
  const to=bar||gt||D.tr;if(D.r.childElementCount&&to&&D.r.parentNode!==to)to.appendChild(D.r);if(gt)gtFit(gt)}
/* Замечания 29.11.2026 к v177 (v178): на ПК таблица основного списка страницы тянется вниз почти до края рабочей области —
   строка «1–25 из 30 · На странице» стоит у нижнего края, строки прокручиваются внутри таблицы; строк мало — внутри таблицы пусто.
   Только вид «Таблица» и только если под списком нет другого содержимого; не меньше 320 px (выше — страница прокручивается). Телефон и «Карточки» — без изменений; «Доска» тоже до низа */
function gridFill(){const pane=$('#pane'),mb=$('#mbody'),pg=$('#page');if(!pane||!mb||!pg)return;
  const kid=(h,c)=>[...h.children].find(x=>x.classList.contains(c));const hosts=$$('.grid',mb);
  hosts.forEach(h=>[...h.children].forEach(s=>{if(s.dataset.fill){s.style.height=s.style.maxHeight=s.style.minHeight=s.style.justifyContent='';s.removeAttribute('data-fill')}}));pg.classList.remove('pg-fill');
  if(isMobile())return;const host=hosts.find(h=>kid(h,'gtools'));if(!host||!['table','kanban'].includes(host.dataset.gv))return;
  // таблица (на «Доске» — столбцы доски, длинный столбец прокручивается внутри), а если записей нет — блок «Здесь пока пусто» / «Ничего не найдено»
  const gs=kid(host,'gscroll')||kid(host,'kan')||kid(host,'state');if(!gs||!gs.offsetHeight)return;const tb=!gs.classList.contains('state');
  pg.classList.add('pg-fill');const pb=parseFloat(getComputedStyle(pg).paddingBottom)||0;
  if(pg.getBoundingClientRect().bottom-pb-host.getBoundingClientRect().bottom>140){pg.classList.remove('pg-fill');return}
  const h0=gs.offsetHeight,t=Math.floor(h0+pane.clientHeight-pg.offsetHeight);
  // над списком так много, что страница всё равно прокручивается, — таблица прежней высоты
  if(t<Math.max(320,tb?0:h0)){pg.classList.remove('pg-fill');return}
  gs.dataset.fill='1';if(tb){gs.style.maxHeight='none';gs.style.height=t+'px'}else{gs.style.minHeight=t+'px';gs.style.justifyContent='center'}}
// Панель над списком не помещается в ряд — сначала кнопки только значками (подпись — в подсказке), потом и вид списка значками, потом «+» без подписи
function gtFit(gt){if(!gt||!gt.isConnected||isMobile())return;gt.classList.remove('gt-t1','gt-t2','gt-t3');
  const wr=()=>{const k=[...gt.children].filter(x=>x.offsetWidth&&!x.classList.contains('grow')).map(x=>x.getBoundingClientRect());return k.length>1&&Math.max(...k.map(r=>r.top))>=Math.min(...k.map(r=>r.bottom))-1};
  if(wr())gt.classList.add('gt-t1');if(wr())gt.classList.add('gt-t2');if(wr())gt.classList.add('gt-t3')}
/* Замечания 29.11.2026 к v178 (v179): вкладки модуля — по центру верхней панели. Свободное место между лупой и часами не посередине панели,
   поэтому вкладки сдвигаются к её середине, насколько позволяет это место; не помещаются — как раньше, слева с «Ещё N ▾» */
function tabsCenter(t){const box=t.parentNode,tb=$('#topbar');if(!box||!tb)return;const b=box.getBoundingClientRect(),r=t.getBoundingClientRect(),p=tb.getBoundingClientRect();
  const d=(p.left+p.width/2)-(r.left+r.width/2);const s=Math.max(r.left-b.left,0),e=Math.max(b.right-r.right,0);t.style.left=Math.round(Math.max(-s,Math.min(e,d)))+'px'}
// Поиск (п. 2): на ПК — кнопка-лупа после названия модуля; поле раскрывается по нажатию и остаётся открытым, пока в нём есть текст
function tbSearchSync(){const tb=$('#topbar'),q=$('#q');if(!tb||!q)return;tb.classList.toggle('searching',!!S.search||document.activeElement===q)}
// Положение вкладки внутри строки вкладок (не зависит от прокрутки) и прокрутка, при которой вкладка по центру — её же берёт листание вкладок свайпом
const tabRelL=(t,b)=>b.getBoundingClientRect().left-t.getBoundingClientRect().left-t.clientLeft+t.scrollLeft;
function tabsTarget(t,on){on=on||$('.tab.on',t);if(!on||t.scrollWidth<=t.clientWidth+2)return 0;return Math.max(0,Math.min(t.scrollWidth-t.clientWidth,tabRelL(t,on)-(t.clientWidth-on.offsetWidth)/2))}
// «На всю ширину»: страница модуля без ограничения ширины (на телефоне не действует); выбор запоминается
function paintWide(){const b=$('#wide'),on=!!S.wide;$('#app').classList.toggle('wide',on);if(!b)return;b.innerHTML=ic(on?'minimize':'maximize');b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));b.title=on?'Обычная ширина: содержимое по центру':'На всю ширину экрана';b.setAttribute('aria-label',b.title)}
function paintBurger(){const b=$('#burger');if(!b)return;const t=isMobile()?'Меню':S.navHidden?'Развернуть панель модулей':'Свернуть панель до значков';b.title=t;b.setAttribute('aria-label',t);b.setAttribute('aria-expanded',String(!S.navHidden))}
function renderShell(fresh){$('#app').classList.toggle('nav-hidden',S.navHidden&&!isMobile());paintBurger();renderSide();renderBnav();renderPage(fresh);vidTopSync();bellSoon()}
function refreshAll(){gkIndex();derive();maRespTrack();const openForms=MODALS.filter(m=>m.o.live);renderShell();openForms.forEach(m=>m.draw())}

/* ═════════════ Top bar ═════════════ */
function tick(){const n=bishkekNow();if(n.iso!==TODAY){TODAY=n.iso;derive()}const wd=D(n.iso).getUTCDay(),cl0=$('#clock').textContent.length;$('#clock').innerHTML=`<span class="wd">${DOW_S[(wd+6)%7]}</span><span class="d">${fmtD(n.iso)}</span>${n.hm}`;$('#clock').title=`${DOW[wd][0].toUpperCase()+DOW[wd].slice(1)}, ${fmtD(n.iso)} ${n.hm}, Бишкек${isWorking(n.iso)?'':' · '+(holidayName(n.iso)||'выходной')}. Открыть производственный календарь`;$('#clock').setAttribute('aria-label',$('#clock').title);
  // часы впервые заполнились или стали другой длины — место под вкладки изменилось (v179)
  if($('#clock').textContent.length!==cl0&&$('#tabs'))fitTabs()}
// Тема: по умолчанию светлая, от темы устройства не зависит (решение заказчика 13.11.2026); выбор запоминается в браузере
function effTheme(){return document.documentElement.getAttribute('data-theme')==='dark'?'dark':'light'}
function paintTheme(){const i=ic(effTheme()==='dark'?'sun':'moon');if($('#theme'))$('#theme').innerHTML=i;$$('[data-lp-theme]').forEach(b=>b.innerHTML=i);const s=$('#pf-theme');if(s)s.value=effTheme();const h=$('#sh-theme');if(h)h.innerHTML=sheetThemeHtml()}
// Смена темы волной от нажатой кнопки: from — кнопка (волна идёт с её стороны экрана). Без View Transitions — плавная смена цветов; при «меньше движения» — сразу
function setTheme(t,from){const R=document.documentElement,was=effTheme(),ap=()=>{R.setAttribute('data-theme',t);paintTheme()};
  store.set('theme',t);try{localStorage.setItem(BU_P+'theme',t)}catch(e){}
  if(t===was||matchMedia('(prefers-reduced-motion: reduce)').matches)return ap();
  if(!document.startViewTransition){R.classList.add('theme-fade');ap();clearTimeout(setTheme.tm);setTheme.tm=setTimeout(()=>R.classList.remove('theme-fade'),450);return}
  // v179: круговая волна от кнопки темы, как круги от капли на воде (центр — середина кнопки; кнопки не видно — правый верхний угол)
  const r=from&&from.getBoundingClientRect&&from.getBoundingClientRect(),ok=r&&r.width,x=ok?r.left+r.width/2:innerWidth-24,y=ok?r.top+r.height/2:24;
  R.style.setProperty('--wx',Math.round(x)+'px');R.style.setProperty('--wy',Math.round(y)+'px');R.style.setProperty('--wmax',Math.ceil(Math.hypot(Math.max(x,innerWidth-x),Math.max(y,innerHeight-y)))+90+'px');R.dataset.wave='c';
  const vt=document.startViewTransition(ap),n=setTheme.n=(setTheme.n||0)+1;vt.finished.catch(()=>{}).then(()=>{if(setTheme.n===n)delete R.dataset.wave})}
function initTop(){
  $('#burger').innerHTML=ic('menu');$('#help').innerHTML=ic('help');$('#help').onclick=()=>kbHelp();$('#search-ic').outerHTML=ic('search');$('#q-open').innerHTML=ic('search');paintTheme();
  $('#burger').onclick=()=>{if(isMobile()){openSheet();return}S.navHidden=!S.navHidden;store.set('nav',S.navHidden);$('#app').classList.toggle('nav-hidden',S.navHidden);paintBurger();fitTabs();setTimeout(fitTabs,260)};
  S.wide=store.get('wide',false);paintWide();$('#wide').onclick=()=>{S.wide=!S.wide;store.set('wide',S.wide);paintWide();fitTabs()};
  // шрифты догрузились — ширина вкладок другая: заново уложить и поставить по центру (v179)
  if(document.fonts&&document.fonts.ready)document.fonts.ready.then(()=>fitTabs());
  $('#clock').onclick=pcalOpen;
  $('#theme').onclick=e=>{ckHit('theme');setTheme(effTheme()==='dark'?'light':'dark',e.currentTarget)};
  let deb;$('#q').addEventListener('input',e=>{clearTimeout(deb);deb=setTimeout(()=>{S.search=e.target.value;if(S.search)ckHit('search');ACTIVE.forEach(g=>{g.s.page=0;g.refresh()});if(S.mod==='reports'&&S.tab==='matrix')renderPage()},120)});
  $('#q-open').onclick=()=>{$('#topbar').classList.add('searching');$('#q').focus();fitTabs()};
  $('#q').addEventListener('blur',()=>{if(!S.search){$('#topbar').classList.remove('searching');fitTabs()}});
  $('#q').addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.target.value)e.target.blur()});
  tick();setInterval(tick,20000);bellInit();
}
/* Доработки 29.11.2026, п. 1: подсказка плашки статистики — её описание при наведении мышью или фокусе с клавиатуры (ПК); окно поверх, не обрезается прокруткой */
(()=>{let tip=null;const hide=()=>{if(tip)tip.hidden=true};
  const show=pl=>{const sb=pl&&pl.querySelector('.pl-sub');if(!sb||isMobile()||!sb.textContent.trim())return hide();
    if(!tip){tip=document.createElement('div');tip.className='pl-tip';tip.id='pl-tip';tip.setAttribute('role','tooltip');document.body.appendChild(tip)}
    tip.innerHTML=sb.innerHTML;tip.hidden=false;const r=pl.getBoundingClientRect(),w=tip.offsetWidth,h=tip.offsetHeight;
    let x=Math.min(Math.max(8,r.left),innerWidth-w-8),y=r.bottom+6;if(y+h>innerHeight-8)y=r.top-h-6;tip.style.left=x+'px';tip.style.top=y+'px'};
  document.addEventListener('mouseover',e=>{const pl=e.target.closest&&e.target.closest('.plate');if(pl)show(pl);else hide()});
  document.addEventListener('focusin',e=>{const pl=e.target.closest&&e.target.closest('.plate');if(pl)show(pl);else hide()});
  document.addEventListener('scroll',hide,true);document.addEventListener('click',hide,true)})();
