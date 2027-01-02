'use strict';
// «?» у функций, которые включаются в «Моей организации» (просьба заказчика 02.01.2027): что даёт, как подключить по шагам, «Видео» и статья — в одном окошке.
// Функция ещё выключена — владельцу всё равно видны её статья и видео: без них не понять, зачем включать
/* ═════════════ Закрыто только потому, что функция выключена ═════════════ */
const modOffOwn=id=>{if(isAdmin()||S.loggedIn===false||!me()||me().role!=='owner')return false;const m=BIZ.find(x=>x.id===id);return !!(m&&m.feature&&!feat(m.feature))};
const vidSee=v=>!!v&&(vidOk(v)||vidLive(v)&&v.aud!=='adm'&&v.aud!=='client'&&modOffOwn(v.mod));
function artSee(id){const a=kbArts().find(x=>x.id===id);if(a)return a;const b=KB_ARTS.find(x=>x.id===id);return b&&b.active!==false&&b.aud==='all'&&!isAdmin()&&me()&&me().role==='owner'&&(b.feat&&!feat(b.feat)||b.mod&&modOffOwn(b.mod))?b:null}

/* ═════════════ Что написано в окошке ═════════════
   how — шаги после включения; v — видео по порядку предпочтения, a — статья; set — где включается, если это не список «Функции» */
const FHELP={
  tasks:{v:['vd-b-tasks','vd-tasks'],how:['Откройте «Задачи» и нажмите «+ Добавить».','Укажите, что сделать, кому и к какому сроку.']},
  calendar:{v:['vd-reports'],how:['Откройте «Отчёты» → «Календарь».','Нажмите на день: справа появятся отчёты этого дня.']},
  fee:{v:['vd-b-fee'],how:['Откройте контрагента, вкладка «Обслуживание».','Добавьте ставку: сумму, месяц или год и с какого месяца.']},
  taxpay:{v:['vd-b-money','vd-fin'],how:['Клиент прислал деньги на налоги — нажмите «+ Добавить» → «Поступление» в «Финансах».','Платформа покажет, хватает ли их на налоги.']},
  accounts:{v:['vd-b-money'],how:['Сначала включите «Учёт оплаты налогов».','Остаток по счёту виден в карточке сотрудника, вкладка «Счёт».']},
  telegram:{v:['vd-b-me'],how:['Каждый сотрудник открывает «Мой профиль» и подключает свой Telegram.','Дни напоминаний задаются ниже на этой странице.']},
  files:{v:['vd-b-files'],how:['Прикрепляйте файлы в карточках отчёта, оплаты и задачи.','Все файлы вместе — в модуле «Файлы».']},
  finops:{v:['vd-fin','vd-b-money'],how:['Записывайте деньги в модуле «Финансы»: он стоит в меню.','Деньги одного контрагента — в его карточке, вкладка «Деньги».']},
  projects:{v:['vd-b-projects'],how:['Откройте «Проекты» и нажмите «+ Добавить».','Укажите контрагента, сумму и срок.']},
  indicators:{v:['vd-b-kpi','vd-kpi'],how:['Откройте «Показатели», выберите, какие вести и кому.','Вводите значения раз в месяц.']},
  cppage:{v:[],how:['Откройте контрагента: ссылка и код — в блоке «Страница контрагента».','Отправьте их клиенту. Что он увидит, отмечают ниже, под этой функцией.']},
  site:{v:['vd-site'],how:['Откройте вкладку «Сайт» в «Моей организации».','Заполните блоки и нажмите «Опубликовать».']},
  mgmt:{v:['vd-ma-on','vd-b-mgmt'],how:['Откроется настройка из семи шагов, около 10 минут. На каждом есть объяснение и пример.','Держите под рукой остатки в банке и кассе, оклады и тариф взносов.','В меню появится модуль «Учёт».'],on:['Откройте модуль «Учёт» в меню слева, на телефоне — «Другие модули».','Настройку можно продолжить или изменить: ниже на этой странице, блок «Управленческий учёт».'],ex:1},
  ai:{t:'Подключение ИИ',set:1,v:['vd-claude'],a:'a_ai',sw:'Разрешить сотрудникам подключать свой Claude или ChatGPT',d:'Сотрудник спрашивает свой Claude или ChatGPT обычными словами и получает ответ по данным организации в пределах своих прав. За ИИ сотрудник платит сам.',
    how:['В «Сотрудники» → «Роли» отметьте право «Подключать свой ИИ» и что ИИ может читать и менять.','Сотрудник открывает «Мой профиль» → «Мой ИИ» и подключает его по шагам.'],off:'Пока выключено, ни одно подключение не отвечает. После включения снова работают прежние.'},
  api:{t:'Внешний доступ по API',set:1,v:['vd-dm'],a:'a_dm',sw:'Выдавать данные внешним программам по API-токенам',d:'Excel, Power BI или 1С получают по токену результат одного шаблона «Витрины данных», только для чтения.',
    how:['Откройте «Витрина данных» → «API Токены» и выпустите токен для нужного шаблона.','Вставьте адрес и токен в свою программу.'],off:'Пока выключено, выпуск токенов недоступен, а выпущенные не отвечают. После включения они снова работают.'},
  dash:{t:'Дашборды по ссылке',set:1,v:['vd-dm'],a:'a_dm',sw:'Показывать дашборды «Витрины данных» по ссылке с кодом',d:'Человек без входа в программу открывает дашборд по ссылке: вводит код из 2 цифр и 2 букв и своё имя. Каждое открытие пишется в журнал.',
    how:['Дайте сотруднику право «Выдавать ссылки на дашборды».','Ссылку выдают в «Витрина данных» → «Ссылки».'],off:'Пока выключено, выдать ссылку нельзя, а выданные не открываются.'}};
const fhBtn=(k,t)=>`<button type="button" class="icon-btn sm tipi-a" data-fh="${k}" aria-haspopup="dialog" aria-label="Как подключить: ${esc(t)}" title="Что это и как подключить">${ic('help','sm')}</button>`;
const fhVid=x=>(x.v||[]).map(vidById).find(vidSee)||null;
// Окошко по «?»: те же вид и кнопки, что у «?» модуля
function fhPop(btn,k){const x=FHELP[k];if(!x)return;const F=FEATURES.find(f=>f[0]===k),fi=(KBUI.features||{})[k]||{},t=x.t||F[1],own=me()&&me().role==='owner';
  const on=x.set?!!{ai:ORG.aiOn,api:ORG.apiOn,dash:ORG.dashOn}[k]:feat(k),dep=F&&F[3]?F[3].filter(d=>!feat(d)):[],art=artSee(x.a||fi.art),v=fhVid(x);
  const first=on?[]:!own?['Включает владелец организации.']:x.set?[`Включите «${x.sw}».`]:[...(S.orgEd==='policy'?[]:['Нажмите «Изменить» вверху страницы.']),...(dep.length&&k!=='accounts'?[`Сначала включите «${FEATURES.find(f=>f[0]===dep[0])[1]}».`]:[]),`Включите «${t}» и нажмите «Сохранить».`];
  // «Сначала включите …» у виртуальных счетов стоит первым шагом, а не после включения
  const how=on&&x.on?x.on:k==='accounts'?[...(dep.length&&!on&&own?[x.how[0]]:[]),...first,x.how[1]]:[...first,...x.how];
  openPop(btn,`<h4>${esc(t)}${on?' <span class="pill sm green">включено</span>':''}</h4><div class="mh-d">${esc(x.d||fi.benefit||F[2])}</div><div class="fh-h"><b>${on?'Как пользоваться':'Как подключить'}</b><ol>${how.map(s=>`<li>${esc(s)}</li>`).join('')}</ol></div>${x.off&&!on?`<div class="hint">${esc(x.off)}</div>`:''}
    <div class="mh-l">${v?`<button type="button" class="btn sm" data-fhg="vid">${ic('film','sm')}Видео</button>`:''}${x.ex&&!on?`<button type="button" class="btn sm" data-fhg="ex">${ic('eye','sm')}Посмотреть на примере</button>`:''}${art?`<button type="button" class="btn sm" data-fhg="art">${ic('book','sm')}Вся инструкция</button>`:''}</div>`,
    {cls:'pad mh-pop fh-pop',mount(el){el.onclick=e=>{const b=e.target.closest('[data-fhg]');if(!b)return;closePop();const g=b.dataset.fhg;if(g==='vid')vidOpen(v.id);else if(g==='ex')maPreDlg();else kbArtDlg(art)}}})}
// Перехват до подписи переключателя: «?» стоит внутри <label>, нажатие не должно его переключать
document.addEventListener('click',e=>{const b=e.target.closest('[data-fh]');if(!b)return;e.preventDefault();e.stopPropagation();fhPop(b,b.dataset.fh)},true);

/* ═════════════ Ссылка на место настройки: #feat:<функция> ═════════════ */
function featGo(k){const x=FHELP[k];if(!x)return toast('Такой настройки нет','alert',true);if(isAdmin())return toast('Настройка есть в организации, а не в Админке','info');if(!mods().some(m=>m.id==='org'))return toast('«Моя организация» вам недоступна: функцию включает владелец','lock');
  MODALS.slice().forEach(m=>m.close());if(!x.set)return polFocus(k);go('org','settings');setTimeout(()=>ckFlash('#'+{ai:'org-ai',api:'org-api',dash:'org-dl'}[k]),320)}
document.addEventListener('click',e=>{const a=e.target.closest('[data-mdfeat],a[href^="#feat:"]');if(!a)return;e.preventDefault();if(a.closest('.md-edit'))return toast('Ссылка сработает у пользователя после публикации','info');featGo(a.dataset.mdfeat||a.getAttribute('href').slice(6))});

/* ═════════════ Видео модуля по вкладкам ═════════════
   У ролика может быть вкладка (tab): первым — ролик открытой вкладки, за ним общий, дальше по порядку вкладок. Один ролик открывается сразу */
function vidTabs(mod){const m=mods().find(x=>x.id===mod),T=m?modTabs(m):[],o=v=>!v.tab?0:v.tab==='on'?.5:v.tab===S.tab&&S.mod===mod?-1:1+(i=>i<0?99:i)(T.findIndex(t=>t.id===v.tab));
  return vidOfMod(mod).filter(v=>!v.tab||v.tab==='on'||T.some(t=>t.id===v.tab)).sort((a,b)=>o(a)-o(b)||(a.ord||0)-(b.ord||0)).map(v=>({v,l:!v.tab?'Весь модуль':v.tab==='on'?'Включение и настройка':T.find(t=>t.id===v.tab).label,cur:v.tab===S.tab&&S.mod===mod}))}
function vidModGo(mod){const L=vidTabs(mod),l=vidOfMod(mod);if(!l.length)return;if(!l.some(v=>v.tab)||L.length<2)return vidOpen((L[0]?L[0].v:l[0]).id);
  openModal({size:'mid',noMax:true,render:()=>({title:`Видео: ${esc(kbModT(mod))}`,sub:'Первым — ролик вкладки, которая открыта',body:`<div class="vh-l fh-vl">${L.map(x=>`<button type="button" class="vh-c" data-vopen="${esc(x.v.id)}">${vidCover(x.v,{cls:'sm',isNew:vidNew(x.v)})}<span class="vh-t"><span class="muted">${esc(x.l)}${x.cur?' · эта вкладка':''}</span><b>${esc(x.v.t)}</b>${vidProg(x.v)}</span></button>`).join('')}</div>`,foot:'<div class="grow"></div><button class="btn cta" data-close>Закрыть</button>'})})}
