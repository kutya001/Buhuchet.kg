'use strict';
// Загрузка данных: demoDB.json, TemDB.json, refDB.json (папка data или встроенная копия), даты и деньги
/* ═════════════ Данные прототипа: demoDB.json, TemDB.json, refDB.json ═════════════ */
/* Прототип — каркас: ни одной записи данных в коде. На GitHub Pages файлы читаются из папки data,
   в артефакте и при открытии с диска — из копии, которую сборка встраивает в страницу (блоки db-*). */
const DB_VER=1,DB_KEY=BU_P+'temdb';
const DB_FILES={demo:'demoDB.json',empty:'TemDB.json',ref:'refDB.json',gked:'gkedDB.json'};
const DB_ORG_KEYS=['organization','roles','employees','contractors','reports','moneyOps','history','tasks','taskSeries','feePayments','services','projects','files','indicators','indicatorValues','indicatorMonths','indicatorHistory','indicatorImports','kbProgress','newsRead','platformOrgs','platformUsers','dictRequests','telegramLog','leads','videoViews','videoGuest','sessions','bonusOps','sentFiles','bell','subPays','storage','dmTokens','dmLog','dmViews','dmLinks','dmLinkLog','siteAppeals','siteComplaints','aiConns','aiLog','aiProps','aiPlat'];
const DB_REF_KEYS=['dictionaries','taxes','enRates','propertyRates','bizSize','notes','reportTypes','singleTaxRates','taxRates','defaultRates','phoneCodes','holidays','workingSaturdays','statuses','statusNames','roleTemplates','messageTemplates','localization','kbGroups','kbSteps','kbLevels','kbArticles','news','dictHistory','dictLoads','calendarAudit','calYears','permissions','kbUi','kbShows','onboarding','videos','subKinds','subPrices','dmTemplates','lawActs','avgWages','ipSelfRates','siteTemplates'];
const DB_OBJ=new Set(['aiPlat','storage','notes','organization','kbProgress','newsRead','dictionaries','taxRates','defaultRates','holidays','statuses','statusNames','messageTemplates','kbLevels','calendarAudit','kbUi','onboarding','videoGuest','subPrices']);
const DB_T={aiConns:'Подключения ИИ',aiLog:'Журнал ИИ',aiProps:'Предложения от ИИ',aiPlat:'Вход для ИИ',siteAppeals:'Обращения с сайта',siteComplaints:'Жалобы на сайты организаций',storage:'Хранилище файлов: ждут удаления и сверка',bell:'Колокольчик уведомлений',organization:'Организация',roles:'Роли',employees:'Сотрудники',contractors:'Контрагенты',reports:'Отчёты',moneyOps:'Поступления и оплаты',history:'История',tasks:'Задачи',taskSeries:'Повторы задач',feePayments:'Оплаты за обслуживание',services:'Разовые услуги',projects:'Проекты',files:'Файлы',indicators:'Показатели',indicatorValues:'Значения показателей',indicatorMonths:'Статусы месяцев показателей',indicatorHistory:'История показателей',indicatorImports:'Загрузки показателей из Excel',kbProgress:'Прогресс в Базе знаний',newsRead:'Прочитанные новости',platformOrgs:'Организации платформы',sessions:'Сеансы входа',platformUsers:'Учётные записи',dictRequests:'Запросы на справочники',telegramLog:'Журнал Telegram',leads:'Заявки с сайта',videoViews:'Просмотры видео',videoGuest:'Просмотры видео гостями лендинга',sessions:'Сеансы входа',bonusOps:'Списания бонусов сотрудников',sentFiles:'Файлы от контрагентов',subPays:'Оплаты подписки',dmTokens:'API-токены витрины данных',dmLog:'Журнал запросов витрины данных',dmViews:'Свои представления дашбордов',dmLinks:'Ссылки на дашборды',dmLinkLog:'Журнал открытий дашбордов по ссылке'};
function dbRead(name,id){
  // Демо-версия для сайта к серверу не обращается: данные только из встроенной копии
  if(/^https?:/.test(location.protocol)&&BU_P==='bu.')try{const x=new XMLHttpRequest();x.open('GET','data/'+name+'?v='+Date.now(),false);x.send();
    if(x.status===200){const v=JSON.parse(x.responseText);if(v&&v.meta&&v.meta.file===name)return {db:v,from:'папка data'}}}catch(e){}
  const el=document.getElementById(id);if(el)try{return {db:JSON.parse(el.textContent),from:'встроенная копия'}}catch(e){}
  return {db:{meta:{file:name}},from:'нет файла'}}
const DBSRC={demo:dbRead(DB_FILES.demo,'db-demo'),empty:dbRead(DB_FILES.empty,'db-tem'),ref:dbRead(DB_FILES.ref,'db-ref'),gked:dbRead(DB_FILES.gked,'db-gked')};
// Поле «Виды деятельности (ГКЭД)» появилось в v37: у справочников, сохранённых в браузере раньше, его берём из refDB.json
const DB_GK_REF=[['regimes',r=>r.dictionaries.regimes.items,x=>x.code||x.name],['benefits',r=>r.dictionaries.benefits.items,x=>x.code||x.name],['enRates',r=>r.enRates,x=>x.code],['reportTypes',r=>r.reportTypes,x=>x.id]];
const DB_TXT_REF=[[r=>r.taxes,x=>x.code,['guide']],[r=>r.enRates,x=>x.code,['explain']],[r=>r.dictionaries.forms.items,x=>x.code||x.name,['note']],[r=>r.dictionaries.organs.items,x=>x.code||x.name,['note']],[r=>r.dictionaries.regimes.items,x=>x.code||x.name,['acc']]];
let DATA_MODE=store.get('data','demo'),DBMISS=[];
// Недостающие разделы (старый или чужой файл) берутся из пустого шаблона и refDB.json — прототип не ломается, а показывает, чего не хватило
function dbFill(db){const miss=[],e=DBSRC.empty.db,r=DBSRC.ref.db;db.meta=db.meta||{};
  // Заявки с лендинга (v65): у данных, сохранённых раньше, раздел появляется сам — в демо-режиме с демо-заявками
  if(db.leads==null&&db.meta.file==='TemDB.json'&&!db.meta.v65)db.leads=structuredClone((db.meta.mode!=='empty'&&DBSRC.demo.db.leads)||[]);
  // Видео платформы (v79): у данных, сохранённых раньше, просмотры появляются сами — в демо-режиме с демо-просмотрами
  if(db.meta.file==='TemDB.json'&&!db.meta.v79){const dm=db.meta.mode!=='empty';if(db.videoViews==null)db.videoViews=structuredClone((dm&&DBSRC.demo.db.videoViews)||[]);if(db.videoGuest==null)db.videoGuest=structuredClone((dm&&DBSRC.demo.db.videoGuest)||{})}
  // Карточки пользователя и организации в Админке (v83): у данных, сохранённых раньше, — сеансы входа и сводка других организаций из demoDB.json (в демо-режиме)
  if(db.meta.file==='TemDB.json'&&!db.meta.v83){db.meta.v83=1;const dm=db.meta.mode!=='empty',dd=DBSRC.demo.db;if(db.sessions==null)db.sessions=structuredClone((dm&&dd.sessions)||[]);
    if(dm){const fill=(a,b,key,ks)=>{if(!Array.isArray(a)||!Array.isArray(b))return;b.forEach(x=>{const y=a.find(z=>z[key]===x[key]);if(y)ks.forEach(k=>{if(!(k in y)&&x[k]!==undefined)y[k]=structuredClone(x[k])})})};
      fill(db.platformOrgs,dd.platformOrgs,'id',['req','sum','fee']);fill(db.platformUsers,dd.platformUsers,'login',['short','phone','tg','tgAt','theme','work','kb']);fill(db.employees,dd.employees,'id',['tgAt','theme']);
      if(Array.isArray(db.platformUsers))(dd.platformUsers||[]).forEach(x=>{if(!db.platformUsers.some(z=>z.login===x.login)&&!(db.employees||[]).some(z=>z.login===x.login))db.platformUsers.push(structuredClone(x))})}}
  // v84: списания бонусов сотрудников и бонусы за разовые услуги — у данных, сохранённых раньше, в демо-режиме берутся из demoDB.json
  if(db.meta.file==='TemDB.json'&&!db.meta.v84b){db.meta.v84b=1;const dm=db.meta.mode!=='empty',dd=DBSRC.demo.db;if(db.bonusOps==null)db.bonusOps=structuredClone((dm&&dd.bonusOps)||[]);
    // сеансы входа в v83 не сохранялись вместе с рабочими данными — возвращаются из demoDB.json
    if(db.sessions==null)db.sessions=structuredClone((dm&&dd.sessions)||[]);
    if(dm)(db.services||[]).forEach(s=>{const f=(dd.services||[]).find(x=>x.id===s.id&&x.name===s.name);if(f&&f.bonus&&!s.bonus)s.bonus=structuredClone(f.bonus)})}
  // Файлы от контрагентов (v112, доработки 14.11.2026, блок 2): у данных, сохранённых раньше, в демо-режиме — демо-файлы из demoDB.json
  // Даты демо-файлов сдвигаются от дня выгрузки демо-данных (14.11.2026) к сегодняшнему: иначе через 30 дней они удалятся сами; принятый демо-файл — среди файлов его контрагента
  if(db.meta.file==='TemDB.json'&&!db.meta.v112f){db.meta.v112f=1;const dm=db.meta.mode!=='empty';if(db.sentFiles==null)db.sentFiles=structuredClone((dm&&DBSRC.demo.db.sentFiles)||[]);
    if(dm){const k=Math.max(0,Math.round((Date.parse(TODAY)-Date.parse('2026-11-14'))/864e5));db.sentFiles.forEach(x=>{if(k)['at','dAt'].forEach(f=>{if(x[f])x[f]=new Date(Date.parse(x[f].slice(0,10))+k*864e5).toISOString().slice(0,10)+x[f].slice(10)});
      const c=x.st==='ok'&&(db.contractors||[]).find(y=>y.id===x.cp);if(c&&!(c.files||[]).includes(x.fname)){(c.files=c.files||[]).push(x.fname);c.fromCp=[...(c.fromCp||[]),x.fname]}})}}
  // Колокольчик уведомлений (пакет 16.11.2026, блок 3): у данных, сохранённых раньше, раздел появляется пустым
  if(db.meta.file==='TemDB.json'&&db.bell==null)db.bell=[];
  // Подписки организаций (доработки 20.11.2026): у данных, сохранённых раньше, — подписки и оплаты из demoDB.json (в демо-режиме) или бесплатный период
  // своей организации (пустой шаблон); даты подписок и оплат демо-данных сдвигаются от дня выгрузки (20.11.2026) к сегодняшнему, чтобы демо не истекало
  // v152: оплаты, не попавшие в сохранение v151, возвращаются из того же источника; сдвигается только то, что подставлено сейчас
  if(db.meta.file==='TemDB.json'&&(!db.meta.subs1||db.subPays==null)){const all=!db.meta.subs1;db.meta.subs1=1;const dm=db.meta.mode!=='empty',src=dm?DBSRC.demo.db:DBSRC.empty.db,put=[];
    const fillP=db.subPays==null;if(fillP)db.subPays=structuredClone(src.subPays||[]);
    if(db.organization&&!db.organization.sub&&src.organization&&src.organization.sub){db.organization.sub=structuredClone(src.organization.sub);put.push(db.organization)}
    if(dm&&Array.isArray(db.platformOrgs))db.platformOrgs.forEach(o=>{const f=(src.platformOrgs||[]).find(x=>x.id===o.id);if(f&&f.sub&&!o.sub){o.sub=structuredClone(f.sub);put.push(o)}});
    const k=Math.round((Date.parse(TODAY)-Date.parse('2026-11-20'))/864e5),sh=v=>v?new Date(Date.parse(v.slice(0,10))+k*864e5).toISOString().slice(0,10)+v.slice(10):v;
    if(k){(all?[db.organization,...(db.platformOrgs||[])]:put).forEach(o=>{const s=o&&o.sub;if(!s)return;s.paidTo=sh(s.paidTo);if(s.next)s.next.from=sh(s.next.from)});
      if(all||fillP)db.subPays.forEach(x=>['at','chkAt','paidTo'].forEach(f=>{if(x[f])x[f]=sh(x[f])}))}}
  // Отложенное удаление файлов и сверка хранилища (пакет 2 от 20.11.2026, блоки 3 и 5): у данных, сохранённых раньше, в демо-режиме — демо-записи из demoDB.json
  if(db.meta.file==='TemDB.json'&&db.storage==null)db.storage=structuredClone((db.meta.mode!=='empty'&&DBSRC.demo.db.storage)||{});
  // Витрина данных (доработки 20.11.2026, этап 0, П10): у данных, сохранённых раньше, — API-токены и журнал запросов из demoDB.json (в демо-режиме) или пусто;
  // даты демо-токенов сдвигаются от дня выгрузки (20.11.2026) к сегодняшнему, как у подписок; «Внешний доступ по API» — как в файле данных
  if(db.meta.file==='TemDB.json'&&db.dmTokens==null){const dm=db.meta.mode!=='empty',src=dm?DBSRC.demo.db:DBSRC.empty.db,k=Math.round((Date.parse(TODAY)-Date.parse('2026-11-20'))/864e5),sh=v=>v&&k?new Date(Date.parse(v.slice(0,10))+k*864e5).toISOString().slice(0,10)+v.slice(10):v;
    db.dmTokens=structuredClone(src.dmTokens||[]);db.dmLog=structuredClone(src.dmLog||[]);db.dmTokens.forEach(t=>{t.at=sh(t.at);t.till=sh(t.till);if(t.revoked)t.revoked.at=sh(t.revoked.at);if(t.last)t.last.at=sh(t.last.at)});db.dmLog.forEach(x=>{x.at=sh(x.at)});
    if(db.organization&&db.organization.apiOn==null)db.organization.apiOn=!!(src.organization&&src.organization.apiOn);
    if(dm&&Array.isArray(db.platformOrgs))db.platformOrgs.forEach(o=>{const f=(src.platformOrgs||[]).find(x=>x.id===o.id);if(f&&f.apiOn&&o.apiOn==null)o.apiOn=true})}
  // Дашборды по ссылке (доработки 11.12.2026, идеи 5–7): у данных, сохранённых раньше, — ссылки и журнал открытий из demoDB.json (в демо-режиме) или пусто;
  // даты сдвигаются от дня выгрузки (11.12.2026) к сегодняшнему; «Дашборды по ссылке» и раздел «Дашборды» страницы контрагента — как в файле данных
  if(db.meta.file==='TemDB.json'&&db.dmLinks==null){const dm=db.meta.mode!=='empty',src=dm?DBSRC.demo.db:DBSRC.empty.db,k=Math.round((Date.parse(TODAY)-Date.parse('2026-12-11'))/864e5),sh=v=>v&&k?new Date(Date.parse(v.slice(0,10))+k*864e5).toISOString().slice(0,10)+v.slice(10):v;
    db.dmLinks=structuredClone(src.dmLinks||[]);db.dmLinkLog=structuredClone(src.dmLinkLog||[]);if(db.dmViews==null)db.dmViews=[];
    db.dmLinks.forEach(x=>{x.at=sh(x.at);x.till=sh(x.till);x.codeAt=sh(x.codeAt);if(x.revoked)x.revoked.at=sh(x.revoked.at);if(x.last)x.last.at=sh(x.last.at)});db.dmLinkLog.forEach(x=>{x.at=sh(x.at)});
    const o=db.organization;if(o){if(o.dashOn==null)o.dashOn=!!(src.organization&&src.organization.dashOn);if(Array.isArray(o.pageSec)&&!o.pageSec.includes('dash'))o.pageSec.push('dash')}}
  // Повторяющиеся задачи (доработки 28.11.2026): у данных, сохранённых раньше, — серии из demoDB.json (в демо-режиме) или пусто
  if(db.meta.file==='TemDB.json'&&db.taskSeries==null)db.taskSeries=structuredClone((db.meta.mode!=='empty'&&DBSRC.demo.db.taskSeries)||[]);
  // Сайт организации (доработки 20.12.2026): у данных, сохранённых раньше, — обращения и жалобы из demoDB.json (в демо-режиме) или пусто; шаблоны сайтов — из справочников платформы
  if(db.meta.file==='TemDB.json'&&db.siteAppeals==null){const src=db.meta.mode!=='empty'?DBSRC.demo.db:DBSRC.empty.db;db.siteAppeals=structuredClone(src.siteAppeals||[]);db.siteComplaints=structuredClone(src.siteComplaints||[])}
  if(db.ref&&db.ref.siteTemplates==null&&r.siteTemplates)db.ref.siteTemplates=structuredClone(r.siteTemplates);
  // Подключение ИИ (v221): у данных, сохранённых раньше, — демо-записи (в демо-режиме) или пусто
  if(db.meta.file==='TemDB.json')['aiConns','aiLog','aiProps','aiPlat'].forEach(k=>{if(db[k]==null)db[k]=structuredClone((db.meta.mode!=='empty'?DBSRC.demo.db:e)[k])});
  DB_ORG_KEYS.forEach(k=>{if(db[k]==null){miss.push(DB_T[k]||k);db[k]=structuredClone(e[k]!=null?e[k]:DB_OBJ.has(k)?{}:[])}});
  const hadRef=!!db.ref;db.ref=db.ref||{};if(hadRef&&db.ref.videos==null&&!db.meta.v79)db.ref.videos=structuredClone(r.videos||[]);
  if(hadRef)['subKinds','subPrices'].forEach(k=>{if(db.ref[k]==null)db.ref[k]=structuredClone(r[k]||(k==='subPrices'?{}:[]))});
  if(hadRef&&db.ref.dmTemplates==null)db.ref.dmTemplates=structuredClone(r.dmTemplates||[]);
  if(hadRef&&db.ref.lawActs==null)db.ref.lawActs=structuredClone(r.lawActs||[]);
  // Доработки 04.12.2026 (взнос ИП за себя): среднемесячная зарплата по районам и городам и ставка взноса ИП за себя — из refDB.json
  if(hadRef)['avgWages','ipSelfRates'].forEach(k=>{if(db.ref[k]==null)db.ref[k]=structuredClone(r[k]||[])});
  DB_REF_KEYS.forEach(k=>{if(db.ref[k]==null){if(hadRef)miss.push('справочник '+k);db.ref[k]=structuredClone(r[k]!=null?r[k]:DB_OBJ.has(k)?{}:[])}});
  // Витрина данных: права «Смотреть витрину данных» и «Управлять API-токенами» — после прав «Файлового менеджера», у владельца — обе; состояния шаблонов — из refDB.json
  if(!db.meta.dm1){db.meta.dm1=1;const ps=db.ref.permissions;if(Array.isArray(ps)&&!ps.some(x=>x.id==='dmView')){let i=-1;ps.forEach((x,j)=>{if(x.group==='files')i=j});ps.splice(i<0?ps.length:i+1,0,...(r.permissions||[]).filter(x=>x.group==='dm').map(x=>structuredClone(x)))}
    const ow=(db.roles||[]).find(x=>x.id==='owner');if(ow&&Array.isArray(ow.perms))['dmView','dmTokens'].forEach(p=>{if(!ow.perms.includes(p))ow.perms.push(p)});
    if(db.ref.statuses&&!db.ref.statuses.dmTemplate&&r.statuses&&r.statuses.dmTemplate)db.ref.statuses.dmTemplate=structuredClone(r.statuses.dmTemplate)}
  // Витрина данных: готовый шаблон «Подписки и оплаты» — запрос и столбцы по таблице оплат подписок миграции 0165 (исправление после v155); свои копии не трогаются
  if(!db.meta.dm2){db.meta.dm2=1;const n=(r.dmTemplates||[]).find(x=>x.code==='subscriptions'),o=(db.ref.dmTemplates||[]).find(x=>x.code==='subscriptions'&&x.src==='system');if(n&&o&&o.sql!==n.sql){o.sql=n.sql;o.cols=structuredClone(n.cols);(o.hist=o.hist||[]).push(structuredClone(n.hist[n.hist.length-1]))}}
  // Дашборды «Витрины данных» (доработки 11.12.2026): право «Выдавать ссылки на дашборды» — после «Управлять API-токенами», у владельца; готовым шаблонам — дашборды по умолчанию из refDB.json
  if(!db.meta.dd1){db.meta.dd1=1;const ps=db.ref.permissions;if(Array.isArray(ps)&&!ps.some(x=>x.id==='dmLinks')){const n=(r.permissions||[]).find(x=>x.id==='dmLinks'),i=ps.findIndex(x=>x.id==='dmTokens');if(n)ps.splice(i<0?ps.length:i+1,0,structuredClone(n))}
    const ow=(db.roles||[]).find(x=>x.id==='owner');if(ow&&Array.isArray(ow.perms)&&!ow.perms.includes('dmLinks'))ow.perms.push('dmLinks');
    (db.ref.dmTemplates||[]).forEach(t=>{const n=(r.dmTemplates||[]).find(x=>x.code===t.code&&x.src==='system');if(t.src==='system'&&n&&n.dash&&!t.dash){t.dash=structuredClone(n.dash);t.dashVer=n.dashVer||1;t.dashAt=n.dashAt}});
    const a=db.ref.messageTemplates,nt=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{};['tgDlClosed','tgDlSoon','tgDlOpened'].forEach(k=>{if(a&&a[k]==null&&rm[k]!=null)a[k]=rm[k];if(nt&&nt[k]==null&&rn[k]!=null)nt[k]=rn[k]})}
  // Справочник ГКЭД — отдельный файл gkedDB.json; правки администратора платформы хранятся в TemDB (ref.gked)
  if(db.ref.gked==null)db.ref.gked=structuredClone(DBSRC.gked.db.items||[]);
  DB_GK_REF.forEach(([k,get,key])=>{let a,b;try{a=get(db.ref);b=get(r)}catch(e){return}if(!a||!b)return;const m=Object.fromEntries(b.map(x=>[key(x),x]));a.forEach(x=>{if(!('gked' in x)&&m[key(x)]&&m[key(x)].gked)x.gked=structuredClone(m[key(x)].gked)})});
  // Пояснения справочников (v43) — содержимое платформы: у справочников, сохранённых в браузере раньше, берутся из refDB.json
  DB_TXT_REF.forEach(([get,key,fs])=>{let a,b;try{a=get(db.ref);b=get(r)}catch(e){return}if(!a||!b)return;const m=Object.fromEntries(b.map(x=>[key(x),x]));a.forEach(x=>{const f=m[key(x)];if(f)fs.forEach(k=>{if(!(k in x)&&f[k]!=null)x[k]=structuredClone(f[k])})})});
  // Тарифы Соцфонда (v45): у данных, сохранённых в браузере раньше, ПЛТ-01, вид отчёта soc и орган ОРГ-02 обновляются из refDB.json, пока администратор их не менял
  {const pick=(a,k,v)=>(a||[]).find(x=>x[k]===v);const tx=pick(db.ref.taxes,'code','ПЛТ-01'),ftx=pick(r.taxes,'code','ПЛТ-01');
    if(tx&&ftx&&ftx.guide&&ftx.guide.tariffs&&!(tx.guide&&tx.guide.tariffs)&&tx._ua<='2026-10-18 09:54')['base','rates','art','verify','guide','_ua'].forEach(k=>{if(ftx[k]!==undefined)tx[k]=structuredClone(ftx[k])});
    const rt=pick(db.ref.reportTypes,'id','soc'),frt=pick(r.reportTypes,'id','soc');if(rt&&frt&&/27,25 % от фонда оплаты \(17,25/.test(rt.desc||''))['desc','verifyNote'].forEach(k=>rt[k]=frt[k]);
    const og=db.ref.dictionaries&&pick(db.ref.dictionaries.organs.items,'code','ОРГ-02'),fog=r.dictionaries&&pick(r.dictionaries.organs.items,'code','ОРГ-02');if(og&&fog&&fog.contacts&&!og.contacts&&og._ua<='2026-10-18 09:54')['note','contacts','hours','site','contactsNote'].forEach(k=>{if(fog[k]!==undefined)og[k]=structuredClone(fog[k])})}
  ['dictGroups','statusNotes','templateNotes','gkedGroups'].forEach(k=>{if(db.ref[k]==null)db.ref[k]=structuredClone(r[k]||(k==='dictGroups'?[]:{}))});
  // Общие группы кодов ГКЭД (v53): в refDB.json — объект {id: группа}, в работе — список с полем id
  if(!Array.isArray(db.ref.gkedGroups))db.ref.gkedGroups=Object.entries(db.ref.gkedGroups||{}).map(([id,g])=>Object.assign({id},g));
  {const cs=db.ref.dictionaries&&db.ref.dictionaries.cats;const o=cs&&cs.items.find(x=>x.name==='Другое'&&x.code==='КАТ-005');if(o&&cs.items.some(x=>x!==o&&x.code==='КАТ-005'))o.code='КАТ-007'}
  // Подтверждение задач и права по модулям (v47): у данных, сохранённых в браузере раньше, — новые статусы задач, право «Подтверждать задачи» у главного бухгалтера, шаг урока, справочник «Права ролей» и тексты статей из refDB.json
  if(!db.meta.v47){db.meta.v47=1;const ts=db.ref.statuses&&db.ref.statuses.task;if(ts)Object.entries(r.statuses.task).forEach(([k,v])=>{if(!ts[k])ts[k]=structuredClone(v)});
    (db.roles||[]).forEach(x=>{if((x.id==='chief'||x.id==='owner')&&!x.perms.includes('tasksConfirm'))x.perms.push('tasksConfirm')});(db.ref.roleTemplates||[]).forEach(x=>{if(x.id==='chief'&&!x.perms.includes('tasksConfirm'))x.perms.push('tasksConfirm')});
    const ks=db.ref.kbSteps||[];const nk=(r.kbSteps||[]).find(x=>x.id==='tconf');if(nk&&!ks.some(x=>x.id==='tconf')){const td=ks.find(x=>x.id==='tdone');ks.forEach(x=>{if(td&&x.ord>td.ord)x.ord++});ks.splice(td?ks.indexOf(td)+1:ks.length,0,Object.assign(structuredClone(nk),{ord:td?td.ord+1:nk.ord}))}
    ['roles'].forEach(id=>{const a=ks.find(x=>x.id===id),b=(r.kbSteps||[]).find(x=>x.id===id);if(a&&b)a.w=b.w});
    ['a3','a13'].forEach(id=>{const a=(db.ref.kbArticles||[]).find(x=>x.id===id),b=(r.kbArticles||[]).find(x=>x.id===id);if(a&&b)a.html=b.html});
    const g=(db.ref.dictGroups||[]).find(x=>x.group==='Работа системы'),fg=(r.dictGroups||[]).find(x=>x.group==='Работа системы');const ft=fg&&fg.tabs.find(x=>x.tab==='Права ролей');if(g&&ft&&!g.tabs.some(x=>x.tab==='Права ролей'))g.tabs.push(structuredClone(ft))}
  // Права по действиям и область (37 прав вместо 20): у данных, сохранённых в браузере раньше, — новый справочник «Права ролей», роли сохраняют прежние возможности:
  // просмотр всех модулей, «Создавать…» → ещё загрузка списком, приостановка, архив; «Назначать отчёты» → ещё «Изменять срок»; ввод показателей, загрузка файлов и выгрузка — всем, как было
  if(!db.meta.perms2){db.meta.perms2=1;if(r.permissions)db.ref.permissions=structuredClone(r.permissions);
    const sg=['cps','reports','fin','projects','kpi','files'],mig=x=>{if(!x||x.scope)return;const p=new Set(x.perms||[]);
      ['cpView','repView','finView','projView','kpiView','filesView','kpiEdit','filesUpload','export'].forEach(k=>p.add(k));
      if(p.has('createCp'))['cpImport','cpPause','cpArchive'].forEach(k=>p.add(k));if(p.has('assign'))p.add('repDue');if(p.has('indSetup'))p.add('kpiImport');if(p.has('staff'))['staffView','kbLevels'].forEach(k=>p.add(k));
      x.perms=[...p];x.scope=Object.fromEntries(sg.map(g=>[g,p.has('viewAll')?'all':'own']))};
    (db.roles||[]).forEach(mig);(db.ref.roleTemplates||[]).forEach(mig);const ow=(db.roles||[]).find(x=>x.id==='owner');if(ow)ow.perms=(r.permissions||[]).map(x=>x.id);
    // Шаги «Кому вести» и «Ввод из Excel», права шагов и статьи «Роли и права», «Показатели контрагентов» — из refDB
    const ks=db.ref.kbSteps||[],rk=r.kbSteps||[];['kwho','kxls'].forEach(id=>{const nk=rk.find(x=>x.id===id);if(!nk||ks.some(x=>x.id===id))return;const prev=rk[rk.indexOf(nk)-1];const a=prev&&ks.find(x=>x.id===prev.id);ks.forEach(x=>{if(a&&x.ord>a.ord)x.ord++});ks.splice(a?ks.indexOf(a)+1:ks.length,0,Object.assign(structuredClone(nk),{ord:a?a.ord+1:nk.ord}))});
    ['import','xls','kval','roles'].forEach(id=>{const a=ks.find(x=>x.id===id),b=rk.find(x=>x.id===id);if(a&&b){a.perm=b.perm;a.w=b.w}});
    ['a3','a_kpi'].forEach(id=>{const a=(db.ref.kbArticles||[]).find(x=>x.id===id),b=(r.kbArticles||[]).find(x=>x.id===id);if(a&&b)a.html=b.html});
    const nw=db.ref.news||[];(r.news||[]).forEach(x=>{const i=nw.findIndex(y=>y.id===x.id);if(i<0)nw.push(structuredClone(x));else if(nw[i].status==='Черновик'&&nw[i]._cb==='admin'&&nw[i]._ua<=x._ua)nw[i]=structuredClone(x)})}
  // Обучение и первый запуск (v49): шаги уроков — новые названия, права и признаки из refDB; статьи — пересобранные под текущий прототип, если администратор их не менял;
  // пустая организация, в которой ещё ничего не сделано, получает основной набор модулей и приветствие с опросником, как новая
  if(!db.meta.v49){db.meta.v49=1;const ks=db.ref.kbSteps||[],rk=r.kbSteps||[];
    rk.forEach(b=>{const a=ks.find(x=>x.id===b.id);if(!a)return;['t','w','perm','art','learn'].forEach(k=>{if(b[k]!==undefined)a[k]=b[k]});delete a.mob});
    (r.kbGroups||[]).forEach(b=>{const a=(db.ref.kbGroups||[]).find(x=>x.id===b.id);if(a&&b.scr)a.scr=b.scr});
    const arts=db.ref.kbArticles||[];(r.kbArticles||[]).forEach(b=>{const i=arts.findIndex(x=>x.id===b.id);if(i<0)arts.push(structuredClone(b));else if(!arts[i]._ub||arts[i]._ub==='system')arts[i]=structuredClone(b)});
    const nw=db.ref.news||[];(r.news||[]).forEach(x=>{const i=nw.findIndex(y=>y.id===x.id);if(i<0)nw.push(structuredClone(x));else if(nw[i].status==='Черновик'&&nw[i]._cb==='admin')nw[i]=structuredClone(x)});
    const o=db.organization;if(db.meta.mode==='empty'&&o&&!o.onboard&&!(db.contractors||[]).length&&!(db.history||[]).some(h=>h.who!=='system')){o.onboard={state:'new'};Object.assign(o.features,(r.onboarding||{}).base||{})}}
  // Сверка с прототипом (v51): статьи, облачка показов и подсказки «Базы знаний» с новыми названиями прав и кнопок, недостающие шаблоны сообщений, описания прав «Просматривать финансовые операции» и «Просматривать отчёты» —
  // у данных, сохранённых в браузере раньше, берутся из refDB, если администратор их не менял (статья без его правки, облачко со старым текстом, подсказки, которых ещё не было, в том числе подсказки админки)
  if(!db.meta.v51){db.meta.v51=1;const arts=db.ref.kbArticles||[];
    ['a_kbadm','a14','a12','a7','a_kb','a3','a15'].forEach(id=>{const b=(r.kbArticles||[]).find(x=>x.id===id),i=arts.findIndex(x=>x.id===id);if(b&&i>=0&&(!arts[i]._ub||arts[i]._ub==='system'))arts[i]=structuredClone(b)});
    const old=['Нужно право «Выгрузка в Excel».','Нужно право «Тариф и оплата обслуживания».','прежние тарифы остаются в журнале.'];
    ['sh-xls','sh-feepay','sh-tariff'].forEach(id=>{const a=(db.ref.kbShows||[]).find(x=>x.id===id),b=(r.kbShows||[]).find(x=>x.id===id);if(!a||!b)return;
      b.items.forEach(bi=>{const ai=bi.s&&(a.items||[]).find(x=>x.s===bi.s);if(ai&&old.some(o=>(ai.x||'').includes(o))){ai.t=bi.t;ai.x=bi.x}})});
    const tc=(db.ref.kbShows||[]).find(x=>x.id==='sh-typecfg'),tcb=(r.kbShows||[]).find(x=>x.id==='sh-typecfg');if(tc&&tcb){const i=(tc.items||[]).findIndex(x=>x.t==='Подключённый вид отчёта');if(i>=0)tc.items[i]=structuredClone(tcb.items[0])}
    // «Создать уточнённый», «Отметить оплаченным» и «Принять деньги» есть не у всех отчётов: показ открывает меню и карточку отчёта, у которого это действие есть
    ['sh-ver','sh-pay','sh-in'].forEach(id=>{const a=(db.ref.kbShows||[]).find(x=>x.id===id),b=(r.kbShows||[]).find(x=>x.id===id);if(!a||!b||!a.items||!a.items.length)return;
      if(JSON.stringify(a.items[0].sub)==='["menu"]'){a.items[0].sub=structuredClone(b.items[0].sub);if(a.items[1]&&b.items[1]&&JSON.stringify(a.items[1].pre)==='["row"]')a.items[1].pre=structuredClone(b.items[1].pre);if(id==='sh-ver'&&a.scr==='reports.all')a.scr=b.scr}});
    const u=db.ref.kbUi,ru=r.kbUi;if(u&&ru){['fields','forms','boxes','rows','acts','tabs','add','addItems','plates','plateMode','buttons'].forEach(k=>{u[k]=u[k]||{};Object.entries(ru[k]||{}).forEach(([n,v])=>{if(!(n in u[k]))u[k][n]=structuredClone(v)})});
      if(u.ui&&ru.ui){if(/^Форма новой записи/.test(u.ui.form||''))u.ui.form=ru.ui.form;Object.entries(ru.ui).forEach(([n,v])=>{if(!(n in u.ui))u.ui[n]=v})}const tf=u.fields['Тип обслуживания'];if(tf&&/«Постоянный»/.test(tf.x||''))tf.x=ru.fields['Тип обслуживания'].x;
      if(u.acts['Заблокировать']==='Запрещает вход; данные сотрудника сохраняются.')u.acts['Заблокировать']=ru.acts['Заблокировать']}
    [['finView',/«Финансы»/],['repView',/вкладку «Отчёты» в/]].forEach(([id,re])=>{const a=(db.ref.permissions||[]).find(x=>x.id===id),b=(r.permissions||[]).find(x=>x.id===id);if(a&&b&&re.test(a.desc||''))a.desc=b.desc});
    ['messageTemplates','templateNotes'].forEach(k=>{const a=db.ref[k];if(a&&r[k])Object.entries(r[k]).forEach(([n,v])=>{if(a[n]==null)a[n]=v})})}
  // Без уведомления «Должники по обслуживанию» (v52, решение заказчика 23.10.2026): у данных, сохранённых в браузере раньше, убираются его шаблон Telegram, подсказка и отметка переключателя
  if(!db.meta.v52){db.meta.v52=1;['messageTemplates','templateNotes'].forEach(k=>{if(db.ref[k])delete db.ref[k].tgFee});const u=db.ref.kbUi;if(u&&u.fields)delete u.fields['Должники по обслуживанию'];
    (db.employees||[]).forEach(e=>{if(e.notify&&e.notify.off)delete e.notify.off.fee})}
  // Налоги, статусы и формы Нацстаткома (v53): у данных, сохранённых в браузере раньше, — новые и изменённые записи refDB.json (виды отчётов, налоги, органы, статусы,
  // основания, поле gked по ГКЭД v7), если администратор не менял их после выгрузки v52 (20.10.2026 09:40); новые записи встают на своё место по порядку refDB
  if(!db.meta.v53){db.meta.v53=1;const OLD='2026-10-20 09:40';
    const sync=(a,b,key)=>{if(!a||!b)return;b.forEach((x,i)=>{const k=key(x),j=a.findIndex(y=>key(y)===k);
      if(j<0){const pk=i?key(b[i-1]):null,pj=pk!=null?a.findIndex(y=>key(y)===pk):-1;a.splice(pj+1,0,structuredClone(x));return}
      if(JSON.stringify(a[j])!==JSON.stringify(x)&&(!a[j]._ua||a[j]._ua<=OLD))a[j]=structuredClone(x)})};
    sync(db.ref.reportTypes,r.reportTypes,x=>x.id);sync(db.ref.taxes,r.taxes,x=>x.code);sync(db.ref.enRates,r.enRates,x=>x.code);
    Object.keys(r.dictionaries||{}).forEach(k=>{const d=db.ref.dictionaries&&db.ref.dictionaries[k];if(d)sync(d.items,r.dictionaries[k].items,x=>x.code||x.id||x.name)});
    (db.ref.dictGroups||[]).forEach(g=>{const fg=(r.dictGroups||[]).find(x=>x.group===g.group);(g.tabs||[]).forEach(t=>{const ft=fg&&fg.tabs.find(x=>x.tab===t.tab);if(ft&&/8 платежей вне НК/.test(t.about||''))t.about=ft.about})})}
  // ПВТ и патент (v54): у данных, сохранённых в браузере раньше, — новые тексты и перечни ГКЭД этих записей refDB.json, если администратор их не менял (метка изменения та же, что в v53)
  if(!db.meta.v54){db.meta.v54=1;const V53={'ЛЬГ-02':'2026-10-18 09:54','РЕЖ-02':'2026-10-18 09:54','РЕЖ-05':'2026-10-18 09:54','НАЛ-14':'2026-10-18 09:54','ПЛТ-03':'2026-10-18 09:54',pvtd:'2025-01-15 10:35',pat:'2025-01-15 10:35',patw:'2025-01-15 10:24'};
    const put=(a,b,key)=>{if(a&&b)a.forEach((x,i)=>{const k=key(x),f=V53[k]&&b.find(y=>key(y)===k);if(f&&(x._ua||'')===V53[k])a[i]=structuredClone(f)})};
    put(db.ref.reportTypes,r.reportTypes,x=>x.id);put(db.ref.taxes,r.taxes,x=>x.code);['regimes','benefits'].forEach(k=>{const d=db.ref.dictionaries&&db.ref.dictionaries[k];if(d&&r.dictionaries&&r.dictionaries[k])put(d.items,r.dictionaries[k].items,x=>x.code)})}
  // Патент и ПВТ по ГКЭД v9 (v55): перечни патента для ИП и ИТД без пометки «сверить», ПВТ по основному ГКЭД и тексты «Налогов» — у тех же записей, если администратор их не менял (метка изменения та же, что в v54)
  if(!db.meta.v55){db.meta.v55=1;const V54={'ЛЬГ-02':'2026-10-23 13:05','РЕЖ-02':'2026-10-23 13:05','РЕЖ-05':'2026-10-23 13:05','НАЛ-14':'2026-10-23 13:05','ПЛТ-03':'2026-10-23 13:05',pat:'2026-10-23 13:05',pvtd:'2025-01-15 10:35',patw:'2025-01-15 10:24'};
    const put=(a,b,key)=>{if(a&&b)a.forEach((x,i)=>{const k=key(x),f=V54[k]&&b.find(y=>key(y)===k);if(f&&(x._ua||'')===V54[k])a[i]=structuredClone(f)})};
    put(db.ref.reportTypes,r.reportTypes,x=>x.id);put(db.ref.taxes,r.taxes,x=>x.code);['regimes','benefits'].forEach(k=>{const d=db.ref.dictionaries&&db.ref.dictionaries[k];if(d&&r.dictionaries&&r.dictionaries[k])put(d.items,r.dictionaries[k].items,x=>x.code)})}
  // Подтверждение сдачи вместо «Принят» (v56, решение заказчика 24.10.2026): у данных, сохранённых в браузере раньше, отчёты «Принят» становятся «Сдан» с отметкой «Подтверждено» —
  // дата подтверждения — когда отметили «Принят» (или дата принятия), подтвердил — кто отметил «Принят», файлы остаются; статусы, право «Подтверждать сдачу отчётов» у главного бухгалтера,
  // шаблоны Telegram, шаг урока, облачко показа, подсказки и статьи — из refDB.json, если администратор их не менял; записи «Налогов» 24.10 — если их не меняли после v55
  if(!db.meta.v56){db.meta.v56=1;const hs={};(db.history||[]).forEach(h=>{if(h.ent==='r')(hs[h.id]=hs[h.id]||[]).push(h)});
    (db.reports||[]).forEach(x=>{const h=(hs[x.id]||[]).slice().sort((a,b)=>a.at<b.at?-1:1);const sb=h.filter(e=>/→ Сдан/.test(e.what)).pop();
      if(x.status==='Принят'){const a=h.filter(e=>/→ Принят/.test(e.what)).pop();Object.assign(x,{status:'Сдан',confAt:a?a.at:(x.accDate||x.subDate||x.due)+' 12:00',confBy:a?a.who:x._ub||null,confNote:''})}
      if(sb&&!x.subBy&&['Сдан','Требует исправления'].includes(x.status))Object.assign(x,{subBy:sb.who,subAt:sb.at});delete x.accDate});
    (db.history||[]).forEach(h=>{if(h.ent==='r'&&/^Статус: Сдан → Принят/.test(h.what)){const f=h.what.split(', подтверждение: ')[1];h.what='Сдача подтверждена (раньше — статус «Принят»)'+(f?', файлы: '+f:'')}});
    const sr=db.ref.statuses&&db.ref.statuses.report,fr=r.statuses&&r.statuses.report;if(sr&&fr){const o=Object.assign({},sr);delete o['Принят'];if(String(o['Сдан'])==='yellow,hourglass')o['Сдан']=fr['Сдан'];
      const n={};Object.keys(fr).forEach(k=>{n[k]=o[k]||structuredClone(fr[k])});Object.keys(o).forEach(k=>{if(!n[k])n[k]=o[k]});db.ref.statuses.report=n}
    if(db.ref.statusNames)delete db.ref.statusNames['Принят'];
    const sn=db.ref.statusNotes;if(sn&&sn['Принят']!=null){delete sn['Принят'];['Сдан','Требует исправления'].forEach(k=>{if(/ждёт подтверждения$|^орган вернул/.test(sn[k]||''))sn[k]=r.statusNotes[k]});Object.entries(r.statusNotes||{}).forEach(([k,v])=>{if(sn[k]==null)sn[k]=v})}
    const ps=db.ref.permissions||[],fp=(r.permissions||[]).find(x=>x.id==='repConfirm');if(fp&&!ps.some(x=>x.id==='repConfirm')){const i=ps.findIndex(x=>x.id==='changeSum');ps.splice(i<0?ps.length:i+1,0,structuredClone(fp))}
    {const a=ps.find(x=>x.id==='changeStatus'),b=(r.permissions||[]).find(x=>x.id==='changeStatus');if(a&&b&&/«Принят»/.test(a.desc||''))a.desc=b.desc}
    const addP=x=>{if(!x.perms.includes('repConfirm')){const i=x.perms.indexOf('changeSum');x.perms.splice(i<0?x.perms.length:i+1,0,'repConfirm')}};
    (db.roles||[]).forEach(x=>{if(x.id==='chief'||x.id==='owner')addP(x)});(db.ref.roleTemplates||[]).forEach(x=>{if(x.id==='chief')addP(x)});
    ['messageTemplates','templateNotes'].forEach(k=>{const a=db.ref[k];if(a&&r[k])['tgConfWait','tgFix','waPage'].forEach(n=>{if(a[n]==null&&r[k][n]!=null)a[n]=r[k][n]})});
    {const ks=db.ref.kbSteps||[],rk=r.kbSteps||[];const a=ks.find(x=>x.id==='accept'),b=rk.find(x=>x.id==='accept');if(a&&b&&/«Принят»/.test(a.t||''))['t','w','perm'].forEach(k=>a[k]=b[k]);
      const v=ks.find(x=>x.id==='ver'),vb=rk.find(x=>x.id==='ver');if(v&&vb&&/принятого/.test(v.w||''))v.w=vb.w}
    {const a=(db.ref.kbShows||[]).find(x=>x.id==='sh-accept'),b=(r.kbShows||[]).find(x=>x.id==='sh-accept');if(a&&b&&a.items&&a.items[0]&&/орган ещё не подтвердил/.test(a.items[0].x||'')){a.items[0].t=b.items[0].t;a.items[0].x=b.items[0].x}}
    const u=db.ref.kbUi,ru=r.kbUi;if(u&&ru){const old=v=>/«Принят»|принят[а-я]* органом|Отметить принятым|Принято в этом|Дата принятия/.test(JSON.stringify(v));
      Object.keys(ru).forEach(k=>{const a=u[k],b=ru[k];if(!a||!b||typeof b!=='object'||Array.isArray(b))return;Object.keys(a).forEach(n=>{if(!(n in b)&&old(a[n]))delete a[n]});Object.entries(b).forEach(([n,v])=>{if(!(n in a)||old(a[n]))a[n]=structuredClone(v)})});
      if(u.fields)['ac-date','ac-file'].forEach(n=>delete u.fields[n]);if(u.acts&&u.acts['Подтвердить']==='Подтверждает выполненную задачу.')u.acts['Подтвердить']=ru.acts['Подтвердить'];
      if(u.forms&&/подтверждения органа\.$/.test(u.forms['Отметить отчёт сданным']||''))u.forms['Отметить отчёт сданным']=ru.forms['Отметить отчёт сданным'];
      // Окно операции с «Изменить» и «Удалить» (пункт 7): тексты, которые администратор не менял, заменяются новыми
      [['cards','fin','Карточка операции: сумма, детализация, файлы. «Обратная запись» исправляет ошибку без удаления.'],['rows','fin','Одна денежная операция. Нажмите — откроется её карточка с детализацией.'],['rows','staff.bonus','Одно списание остатка в бонус: дата, сотрудник, контрагент, сумма и причина. В меню «…» — карточка контрагента и «Отменить списание».'],
        ['boxes','Операции','Все деньги по контрагенту: поступления, оплаты, списания.'],['boxes','Оплаты (транши)','Оплаты по проекту частями.'],['acts','Удалить','Удаляет запись совсем — только если по ней ещё нет данных.'],['acts','Отменить списание','Возвращает списанный остаток обратно на счёт.'],
        ['forms','Оплата за обслуживание','Оплата за обслуживание: за какой месяц, сумма и дата. Долг уменьшится, оплата попадёт в «Финансовые операции».'],
        // «Вести с» и индикатор незаполненных показателей (пункт 5)
        ['tabs','kpi.month','Быстрый ввод значений за месяц: строка — контрагент, столбец — показатель. Можно вставить блок из Excel.'],['tabs','kpi.missing','Кто ещё не заполнил показатели и насколько просрочен срок заполнения.'],
        ['ctabs','Показатели','Помесячные показатели: итоги «Сумма / Среднее / Максимум / Минимум» и график.'],
        // Страница контрагента по ссылке (пункт 2)
        ['ctabs','Основное','Главные данные: статус обслуживания, ГКЭД, режим, ответственный, баланс и реквизиты.']]
        .forEach(([k,n,was])=>{if(u[k]&&ru[k]&&ru[k][n]!=null&&u[k][n]===was)u[k][n]=ru[k][n]});
      if(Array.isArray(u.els)&&!u.els.some(e=>e.id==='fin-del')){const e=(ru.els||[]).find(x=>x.id==='fin-del');if(e)u.els.push(structuredClone(e))}
      {const a=(u.els||[]).find(e=>e.id==='kpi-bar'),b=(ru.els||[]).find(e=>e.id==='kpi-bar');if(a&&b&&a.x==='За какой месяц вносить значения. Обычно — за прошлый: показатели вносят после окончания месяца.')a.x=b.x}
      {const a=(u.artForms||[]).find(x=>x.mod==='kpi');if(a&&a.fields&&!a.fields.includes('ki-st')){const i=a.fields.indexOf('ki-due');a.fields.splice(i<0?a.fields.length:i+1,0,'ki-st')}}
      // «Принять оплату за обслуживание» (пункт 6): сумма делится по месяцам, поля «За месяц» больше нет
      if(u.fields){const f=u.fields['fp-sum'];if(f&&/долг за выбранный месяц/.test(f.x||''))u.fields['fp-sum']=structuredClone(ru.fields['fp-sum']);delete u.fields['fp-m']}}
    {const a=(db.ref.kbShows||[]).find(x=>x.id==='sh-feepay'),b=(r.kbShows||[]).find(x=>x.id==='sh-feepay');if(a&&b)(a.items||[]).forEach((it,i)=>{const nb=(b.items||[]).find(y=>y.s==='#cp-feepay');if(it.t==='Кнопка «Отметить оплату»'&&nb){it.t=nb.t;it.x=nb.x}})}
    {const a=(db.ref.kbSteps||[]).find(x=>x.id==='feepay'),b=(r.kbSteps||[]).find(x=>x.id==='feepay');if(a&&b&&a.w==='Оплата закрывает начисления по месяцам.')a.w=b.w}
    const arts=db.ref.kbArticles||[];['a2','a3','a5','a6','a7','a8','a9','a11','a12','a13','a16','a17','a18','a20','a21','a22','a23','a_kpi','a_kb','a_kbadm'].forEach(id=>{const b=(r.kbArticles||[]).find(x=>x.id===id),i=arts.findIndex(x=>x.id===id);if(b&&i>=0&&(!arts[i]._ub||arts[i]._ub==='system'))arts[i]=structuredClone(b)});
    const V55={nspm:'2026-08-28 15:40',nspq:'2026-08-28 15:40',roy:'2025-01-15 10:36',enq:'2026-10-23 15:45',enm:'2026-10-23 15:45',patw:'2026-10-23 15:50','НАЛ-10':'2026-10-18 09:54','НАЛ-15':'2026-10-23 15:45','ЕНС-02':'2026-10-18 09:54','ЕНС-03':'2026-10-18 09:54','ЕНС-04':'2026-10-18 09:54','ЕНС-16':'2026-10-18 09:54'};
    const put=(a,b,key)=>{if(a&&b)a.forEach((x,i)=>{const k=key(x),f=V55[k]&&b.find(y=>key(y)===k);if(f&&(x._ua||'')===V55[k])a[i]=structuredClone(f)})};
    put(db.ref.reportTypes,r.reportTypes,x=>x.id);put(db.ref.taxes,r.taxes,x=>x.code);put(db.ref.enRates,r.enRates,x=>x.code);
    // Умное обучение (пункт 1): облачка сценариев про элементы, одинаковые на всех экранах, получают признак «Общий элемент»
    (db.ref.kbShows||[]).forEach(h=>(h.items||[]).forEach(it=>{if(['Галочки выбора','«Столбцы»'].includes(it.t)&&it.common==null)it.common=true}));
    // Показатели (пункт 5): «Вести с» — месяц создания показателя, но не раньше 12 месяцев назад: раньше незаполненными считались только последние 12 месяцев
    {const[y,mo]=TODAY.split('-').map(Number),lo=new Date(Date.UTC(y-1,mo-1,1)).toISOString().slice(0,7);(db.indicators||[]).forEach(i=>{if(!i.start){const c=(i._ca||'').slice(0,7)||TODAY.slice(0,7);i.start=c>lo?c:lo}})}
    // Страница контрагента по ссылке (пункт 2): адрес страницы у организаций платформы — по названию, без повторов; разделы страницы — все; право «Управлять страницей контрагента» у владельца
    // и главного бухгалтера; описание «Менять журнал тарифов», шаг урока, показ и основной набор — из refDB.json; в демо-данных функция включена и у двух контрагентов страницы — как в demoDB.json
    {const o=db.organization,taken=[];(db.platformOrgs||[]).forEach(x=>{if(x.self)return;if(!x.slug)x.slug=slugFree(slugOf(x.name),taken);taken.push(x.slug)});
      if(o){if(!o.slug)o.slug=slugFree(slugOf(o.name),taken);if(!o.pageSec)o.pageSec=['contacts','reports','files','money','kpi','fee','dash'];if(o.features&&o.features.cppage==null)o.features.cppage=db.meta.mode==='demo'}
      const pr=db.ref.permissions||[],fp=(r.permissions||[]).find(x=>x.id==='cpPage');if(fp&&!pr.some(x=>x.id==='cpPage')){const i=pr.findIndex(x=>x.id==='tariff');pr.splice(i<0?pr.length:i+1,0,structuredClone(fp))}
      {const a=pr.find(x=>x.id==='tariff'),b=(r.permissions||[]).find(x=>x.id==='tariff');if(a&&b&&/записывать оплату обслуживания/.test(a.desc||''))a.desc=b.desc}
      const addPg=x=>{if(!x.perms.includes('cpPage')){const i=x.perms.indexOf('tariff');x.perms.splice(i<0?x.perms.length:i+1,0,'cpPage')}};
      (db.roles||[]).forEach(x=>{if(x.id==='chief'||x.id==='owner')addPg(x)});(db.ref.roleTemplates||[]).forEach(x=>{if(x.id==='chief')addPg(x)});
      const ks=db.ref.kbSteps||[],nk=(r.kbSteps||[]).find(x=>x.id==='cppage');if(nk&&!ks.some(x=>x.id==='cppage')){const a=ks.find(x=>x.id==='balance');ks.forEach(x=>{if(a&&x.ord>a.ord)x.ord++});ks.splice(a?ks.indexOf(a)+1:ks.length,0,Object.assign(structuredClone(nk),{ord:a?a.ord+1:nk.ord}))}
      const sh=db.ref.kbShows||[],ns=(r.kbShows||[]).find(x=>x.id==='sh-cppage');if(ns&&!sh.some(x=>x.id==='sh-cppage')){const i=sh.findIndex(x=>x.step==='balance');sh.splice(i<0?sh.length:i+1,0,structuredClone(ns))}
      const ob=db.ref.onboarding&&db.ref.onboarding.base;if(ob&&ob.cppage==null)ob.cppage=false;
      if(db.meta.mode==='demo'){const dc=DBSRC.demo.db.contractors||[];(db.contractors||[]).forEach(c=>{const f=dc.find(x=>x.id===c.id&&x.inn===c.inn);if(f&&f.page&&!c.page){c.page=structuredClone(f.page);(DBSRC.demo.db.history||[]).forEach(h=>{if(h.ent==='cp'&&h.id===c.id&&/^(Страница контрагента|Ссылка на страницу)/.test(h.what))db.history.push(structuredClone(h))})}})}}
    // ЕН — строки ЕНС в назначении (пункт 3): у ЕНС-16 — к каким ставкам она добавляется, у налога с продаж — добавляемые строки ставок, подсказка «Ставки налога» — из refDB.json;
    // процент в старых назначениях ЕН заменяется строкой ЕНС при первом пересчёте (enNorm); в демо-данных строки ЕНС и строки сумм — как в demoDB.json
    {(db.ref.enRates||[]).forEach(x=>{const f=(r.enRates||[]).find(y=>y.code===x.code);if(f&&f.addTo&&!x.addTo)x.addTo=[...f.addTo]});
      (db.ref.reportTypes||[]).forEach(x=>{const f=(r.reportTypes||[]).find(y=>y.id===x.id);if(f&&f.rateAdd&&!x.rateAdd)x.rateAdd=structuredClone(f.rateAdd)});
      const u=db.ref.kbUi,ru=r.kbUi;if(u&&ru&&u.fields&&ru.fields){const f=u.fields['Ставки налога'];if(f&&f.x==='Ставки берутся из каталога платформы; повторяющуюся сумму можно задать, чтобы она подставлялась в отчёт сама.'&&ru.fields['Ставки налога'])u.fields['Ставки налога']=structuredClone(ru.fields['Ставки налога'])}
      if(db.meta.mode==='demo'){const dc=DBSRC.demo.db.contractors||[],dr=DBSRC.demo.db.reports||[];
        (db.contractors||[]).forEach(c=>{const f=dc.find(x=>x.id===c.id&&x.inn===c.inn);if(f)(c.assign||[]).forEach(a=>{if(!['enq','enm'].includes(a.t)||a.en)return;const fa=(f.assign||[]).find(y=>y.t===a.t&&y.from===a.from);if(fa&&fa.en){a.en=structuredClone(fa.en);delete a.rate}})});
        (db.reports||[]).forEach(x=>{const f=!x.lines&&dr.find(y=>y.id===x.id&&y.cp===x.cp&&y.t===x.t&&y.pkey===x.pkey);if(f&&f.lines&&f.sum===x.sum)x.lines=structuredClone(f.lines)})}}}
  // Реквизиты по номеру телефона (v57, решение заказчика 25.10.2026): банки сверены с реестром Нацбанка и получили «Переводы по номеру телефона» — записи, которые администратор не менял,
  // берутся из refDB.json по коду, новые добавляются; переименованные банки и дубль «А-Банк» переименовываются в реквизитах. Счёт организации становится «Расчётным счётом»
  // с назначением «Налоги и обслуживание», прежний основной — основной для налогов и для обслуживания; реквизиты сотрудников — «Счёт или кошелёк». Тексты страницы контрагента,
  // пояснения для контрагента у видов отчётов, записи «Налогов» 23.10 и строки группировки справочников — из refDB.json; в демо-данных реквизиты как в demoDB.json
  if(!db.meta.v57){db.meta.v57=1;const ren={'А-Банк':'АБанк'};
    const bd=db.ref.dictionaries&&db.ref.dictionaries.banks,rb=r.dictionaries&&r.dictionaries.banks;
    if(bd&&rb){const its=bd.items;rb.items.forEach(f=>{const i=its.findIndex(x=>(x.code||'')===f.code);if(i<0){if(!its.some(x=>x.name===f.name))its.push(structuredClone(f));return}const x=its[i];
        if((x._ua||'')<='2026-10-18 09:54'){if(x.name!==f.name&&!ren[x.name])ren[x.name]=f.name;its[i]=structuredClone(f)}else if(x.byPhone==null)x.byPhone=!!f.byPhone});
      its.forEach(x=>{if(x.byPhone==null)x.byPhone=x.type==='Электронный кошелёк'})}
    const rn=n=>ren[n]||n;const o=db.organization;
    if(o){(o.accounts||[]).forEach(a=>{if(!a.kind){a.kind='acc';a.use='both';a.mainTax=a.mainFee=!!a.main;delete a.main;if(a.name==null)a.name=o.name||''}if(a.kind==='phone')a.banks=(a.banks||[]).map(rn);else a.bank=rn(a.bank)});
      if((o.accounts||[]).length)['mainTax','mainFee'].forEach(k=>{if(!o.accounts.some(a=>a[k]))o.accounts[0][k]=true});
      if(o.pageSec&&!o.pageSec.includes('pay'))o.pageSec.unshift('pay')}
    (db.employees||[]).forEach(e=>(e.wallets||[]).forEach(w=>{if(!w.kind)w.kind='acc';if(w.kind==='phone')w.banks=(w.banks||[]).map(rn);else w.prov=rn(w.prov)}));
    const u=db.ref.kbUi,ru=r.kbUi;if(u&&ru&&ru.page&&!u.page)u.page=structuredClone(ru.page);
    const rk=Object.fromEntries((r.reportTypes||[]).map(x=>[x.id,x]));(db.ref.reportTypes||[]).forEach((x,i,a)=>{const f=rk[x.id];if(!f)return;if(['enq','enm'].includes(x.id)&&(x._ua||'')==='2026-10-23 15:45'){a[i]=structuredClone(f);return}if(x.clientNote==null&&f.clientNote)x.clientNote=f.clientNote;if(!db.meta.v208&&x.byPlace==null&&f.byPlace)x.byPlace=f.byPlace});
    // «Сдаётся по месту учёта» (v208): данным, сохранённым в браузере раньше, признак видов берётся из справочника один раз — снятый администратором потом не возвращается
    db.meta.v208=1;
    (db.ref.taxes||[]).forEach((x,i,a)=>{if(['НАЛ-10','НАЛ-15'].includes(x.code)&&(x._ua||'')==='2026-10-24 21:10'){const f=(r.taxes||[]).find(y=>y.code===x.code);if(f)a[i]=structuredClone(f)}});
    (db.ref.dictGroups||[]).forEach(g=>{const fg=(r.dictGroups||[]).find(x=>x.group===g.group);(g.tabs||[]).forEach((t,i)=>{const ft=fg&&fg.tabs.find(x=>x.tab===t.tab);
      if(ft&&((t.tab==='Виды отчётов'&&!/clientNote/.test(t.recordNotes||''))||(t.tab==='Банки'&&t.about==='Банки и электронные кошельки КР.')))g.tabs[i]=structuredClone(ft)})});
    if(db.meta.mode==='demo'){const dd=DBSRC.demo.db,dg=s=>String(s||'').replace(/\D/g,'').replace(/^996/,'0');
      if(o&&!(o.accounts||[]).some(a=>a.kind==='phone')){const ph=((dd.organization||{}).accounts||[]).filter(a=>a.kind==='phone');if(ph.length){if(ph.some(a=>a.mainFee))o.accounts.forEach(a=>a.mainFee=false);o.accounts.push(...structuredClone(ph))}}
      (db.employees||[]).forEach(e=>{const f=(dd.employees||[]).find(x=>x.id===e.id&&x.login===e.login);if(!f||!(f.wallets||[]).length)return;const nums=new Set(f.wallets.map(w=>dg(w.kind==='phone'?w.phone.digits:w.num)));
        if((e.wallets||[]).every(w=>w.kind!=='phone'&&nums.has(dg(w.num))))e.wallets=structuredClone(f.wallets)})}}
  // Описания прав «Принимать деньги…», «Проекты…» и «Подтверждать сдачу…» (v59) — как в ТЗ; у данных, сохранённых в браузере раньше, заменяются, если администратор их не менял
  if(!db.meta.v59){db.meta.v59=1;const was={"repConfirm": "Подтверждать сданные отчёты других сотрудников или возвращать их «На исправление» с причиной; видит все отчёты, ждущие подтверждения, в пределах области группы. Свой сданный отчёт подтвердить нельзя (кроме владельца).", "money": "Принимать деньги от контрагента на налоги, отмечать оплату в бюджет, делать переводы.", "projects": "Создавать проекты и разовые услуги, менять их статус и принимать по ним оплату."};
    Object.keys(was).forEach(id=>{const a=(db.ref.permissions||[]).find(x=>x.id===id),b=(r.permissions||[]).find(x=>x.id===id);if(a&&b&&a.desc===was[id])a.desc=b.desc});
    // Сообщения на странице входа (решение заказчика 26.10.2026): текст auth.code_sent и новые ключи входа в «Локализации», справка «4.1. Вход» — у данных, сохранённых раньше, если их не меняли
    const lo=db.ref.localization;if(Array.isArray(lo)){const ra=(r.localization||[]).filter(x=>/^auth\./.test(x.key)),cs=lo.find(x=>x.key==='auth.code_sent'),rcs=ra.find(x=>x.key==='auth.code_sent');
      if(cs&&rcs&&cs.ru==='Код отправлен в Telegram')Object.assign(cs,structuredClone(rcs));
      ra.forEach(x=>{if(lo.some(y=>y.key===x.key))return;const i=lo.map(y=>/^auth\./.test(y.key)).lastIndexOf(true);lo.splice(i<0?lo.length:i+1,0,structuredClone(x))})}
    const a4=(db.ref.kbArticles||[]).find(x=>x.id==='a4');if(a4&&a4.html)[['<li>После нескольких неверных паролей вход временно блокируется.</li>',/<li>На неверный логин[^]*?<\/li><li>О блокировке[^]*?<\/li>/],['<li>Бот пришлёт в ваш Telegram одноразовый код, он действует 10 минут.</li>',/<li>Если к логину привязан Telegram, бот пришлёт[^]*?<\/li>/],['<li>Если Telegram не привязан, пароль сбрасывает владелец организации (владельцу — администратор платформы).</li>',/<li>Если код не пришёл[^]*?<\/li>/]].forEach(([o,re])=>{const m=(((r.kbArticles||[]).find(x=>x.id==='a4')||{}).html||'').match(re);if(m&&a4.html.includes(o))a4.html=a4.html.replace(o,m[0])})
    // «Бот платформы» вместо «Настройка бота» (решение заказчика 26.10.2026): подсказки и статья «Телеграм» у данных, сохранённых раньше, если их не меняли
    const u=db.ref.kbUi,ru=r.kbUi;if(u&&ru){if(u.tabs&&u.tabs['tg.bot']==='Настройка бота платформы.')u.tabs['tg.bot']=ru.tabs['tg.bot'];if(u.boxes&&u.boxes['Бот платформы']==='Имя бота, токен, вебхук и состояние. «Проверить вебхук» показывает, отвечает ли бот; «Заменить токен» — когда @BotFather выдал новый.')u.boxes['Бот платформы']=ru.boxes['Бот платформы']}
    const a195=(db.ref.kbArticles||[]).find(x=>x.id==='a19_5'),o195='<li>«Настройка бота» — настройки бота платформы.</li>',m195=(((r.kbArticles||[]).find(x=>x.id==='a19_5')||{}).html||'').match(/<li>«Бот платформы»[^]*?<\/li>/);if(a195&&m195&&(a195.html||'').includes(o195))a195.html=a195.html.replace(o195,m195[0])
    // «В Excel» скачивает файл .xlsx (решение заказчика 26.10.2026): описание шага обучения и облачко «Показать как» — у данных, сохранённых раньше, если их не меняли
    {const a=(db.ref.kbSteps||[]).find(x=>x.id==='xls'),b=(r.kbSteps||[]).find(x=>x.id==='xls');if(a&&b&&a.w==='Копирует отфильтрованные строки для вставки в Excel.')a.w=b.w}
    {const a=(db.ref.kbShows||[]).find(x=>x.id==='sh-xls'),b=(r.kbShows||[]).find(x=>x.id==='sh-xls');const ai=a&&(a.items||[])[0],bi=b&&(b.items||[])[0];if(ai&&bi&&/^Копирует отфильтрованные записи с видимыми столбцами/.test(ai.x||''))ai.x=bi.x}
    // Права сотрудника с «Сотрудники и роли», «Изменить» сотрудника, «Удалить» роли, временный пароль (ТЗ, решение заказчика 27.10.2026): статья «Сотрудники» и подсказки полей у данных, сохранённых раньше, если их не меняли
    {const a=(db.ref.kbArticles||[]).find(x=>x.id==='a15'),b=((r.kbArticles||[]).find(x=>x.id==='a15')||{}).html||'';const e=b.match(/<li>«Изменить» — [^<]*<\/li>/),d=b.match(/<li>Роль, которая никому не назначена,[^<]*<\/li><li>Сотрудник с правом «Сотрудники и роли», если он не владелец,[^<]*<\/li>/);
      if(a&&a.html&&e&&d&&!a.html.includes('<li>«Изменить» —'))a.html=a.html.replace('<li>«Передать контрагентов» —',e[0]+'<li>«Передать контрагентов» —').replace('<li>Право «Откат статусов» по умолчанию только у владельца.</li>','<li>Право «Откат статусов» по умолчанию только у владельца.</li>'+d[0])}
    {const f=(db.ref.kbUi||{}).fields,rf=(r.kbUi||{}).fields;if(f&&rf)[['ne-pass','Передайте сотруднику; при первом входе он сменит пароль.'],['no-pass','Передайте его владельцу: при первом входе система попросит задать свой пароль.'],['ne-role','Набор прав: «Главный бухгалтер», «Бухгалтер» или ваша роль.']].forEach(([k,o])=>{if(f[k]&&rf[k]&&f[k].x===o)f[k].x=rf[k].x})}
    // Новый пароль не совпадает с текущим (решение заказчика 27.10.2026): фраза в статье «Вход и профиль» у данных, сохранённых раньше
    {const a=(db.ref.kbArticles||[]).find(x=>x.id==='a4'),o='при первом входе система попросит сменить его.',n=(((r.kbArticles||[]).find(x=>x.id==='a4')||{}).html||'').match(/при первом входе система попросит сменить его\. Новый пароль не может совпадать с текущим[^<]*/);if(a&&a.html&&n&&!a.html.includes('Новый пароль не может совпадать'))a.html=a.html.replace(o,n[0])}
    // «Мои запросы» (решение заказчика 27.10.2026): у запросов «Попросить добавить» есть ответ администратора; в демо — примеры запросов своей организации
    // Запросы администратору (доработки 28.11.2026): прежние демо-запросы «Попросить добавить» заменяются новыми демо-запросами с перепиской; свои — переводит reqNorm (requests.js)
    {const q=db.dictRequests;if(Array.isArray(q)){q.forEach(x=>{if(x.no==null&&x.answer==null)x.answer=''});if(db.meta.mode==='demo'){const src=DBSRC.demo.db.dictRequests||[],k=x=>x._ca+'|'+(x.topic??x.what),sk=new Set(src.map(k)),gone=new Set();
      for(let i=q.length-1;i>=0;i--)if(q[i].no==null&&sk.has(k(q[i]))){gone.add(k(q[i]));q.splice(i,1)}const have=new Set(q.map(k));q.unshift(...structuredClone(src.filter(x=>(x.oid||gone.has(k(x)))&&!have.has(k(x)))))}}
      const uk=db.ref.kbUi,rk2=r.kbUi;if(uk&&rk2)[['addItems','Мои запросы'],['forms','Мои запросы'],['forms','Отклонить запрос'],['forms','Запрос выполнен']].forEach(([g,k])=>{uk[g]=uk[g]||{};if(!(k in uk[g])&&rk2[g]&&rk2[g][k])uk[g][k]=rk2[g][k]});
      const ua=(db.ref.kbUi||{}).acts,ra=(r.kbUi||{}).acts;if(ua&&ra)[['Добавлено','Отмечает запрос выполненным: значение добавлено в справочник, организация увидит ответ.'],['Отклонить','Отклоняет запрос организации: значение в справочник не добавляется.']].forEach(([k,o])=>{if(ua[k]===o&&ra[k])ua[k]=ra[k]});
      const art=id=>(db.ref.kbArticles||[]).find(x=>x.id===id),ref=id=>((r.kbArticles||[]).find(x=>x.id===id)||{}).html||'';
      {const a=art('a16'),m=ref('a16').match(/<li>Что стало с запросом,[^<]*<\/li>/),o='Запрос уйдёт администратору платформы.</li>';if(a&&a.html&&m&&!a.html.includes('Мои запросы')&&a.html.includes(o))a.html=a.html.replace(o,o+m[0])}
      {const a=art('a19_3'),m=ref('a19_3').match(/<li>«Запросы» — просьбы организаций[^<]*<\/li>/),o='<li>«Запросы» — просьбы организаций добавить значение («Добавлено» / «Отклонить»)</li>';if(a&&a.html&&m&&a.html.includes(o))a.html=a.html.replace(o,m[0])}}}
  // Снова включённый показатель обязателен с идущего месяца (решение заказчика 27.10.2026): фраза в статье «Показатели контрагентов» у данных, сохранённых раньше, если её не меняли
  if(!db.meta.v60){db.meta.v60=1;const a=(db.ref.kbArticles||[]).find(x=>x.id==='a_kpi'),o='<li>Если показатель снова включить, его нужно вносить с текущего месяца заполнения; более ранние месяцы не требуются (месяц можно изменить в «с …»)</li>',
    n=((((r.kbArticles||[]).find(x=>x.id==='a_kpi')||{}).html||'').match(/<li>Если показатель снова включить,[^<]*<\/li>/)||[])[0];if(a&&a.html&&n&&a.html.includes(o))a.html=a.html.replace(o,n);
    // Контакты органа правятся в «Админке» (решение заказчика 27.10.2026): подсказки полей и строка «Органы» в статье «Справочники платформы»
    const uf=(db.ref.kbUi||{}).fields,rf=(r.kbUi||{}).fields;if(uf&&rf)['vd-ct','vd-hours','vd-site','vd-cn'].forEach(k=>{if(!(k in uf)&&rf[k])uf[k]=structuredClone(rf[k])});
    const b=(db.ref.kbArticles||[]).find(x=>x.id==='a19_3'),bo='<li>«Органы» — ГНС, Соцфонд, Нацстатком, Таможня и др.</li>',bn=((((r.kbArticles||[]).find(x=>x.id==='a19_3')||{}).html||'').match(/<li>«Органы» — [^<]*<\/li>/)||[])[0];if(b&&b.html&&bn&&b.html.includes(bo))b.html=b.html.replace(bo,bn);
    // Плата за обслуживание (решение заказчика 27.10.2026): с какого месяца начисления и когда месяц просрочен — в статье «Контрагенты»
    const c7=(db.ref.kbArticles||[]).find(x=>x.id==='a7'),o7='по месяцам (только с правом). «Принять оплату',n7=((((r.kbArticles||[]).find(x=>x.id==='a7')||{}).html||'').match(/по месяцам \(только с правом\)\. Начисления идут[^<]*?«Принять оплату/)||[])[0];if(c7&&c7.html&&n7&&c7.html.includes(o7))c7.html=c7.html.replace(o7,n7);
    // «Свои» в «Отчетах для сдачи» (решение заказчика 27.10.2026): строка «Кто что видит» в статье «Отчеты для сдачи»
    const c8=(db.ref.kbArticles||[]).find(x=>x.id==='a8'),o8='<li>Бухгалтер без права «Видеть все отчёты…» видит только отчёты, где он ответственный.</li>',n8=((((r.kbArticles||[]).find(x=>x.id==='a8')||{}).html||'').match(/<li>Бухгалтер с областью «Свои контрагенты»[^<]*<\/li>/)||[])[0];if(c8&&c8.html&&n8&&c8.html.includes(o8))c8.html=c8.html.replace(o8,n8)}
  // Предел шаблона «Ввода из Excel» 480 000 ячеек (решение заказчика 30.10.2026): подсказка «По месяц» и шаг в статье «Показатели контрагентов» у данных, сохранённых раньше, если их не меняли
  if(!db.meta.v61){db.meta.v61=1;const f=((db.ref.kbUi||{}).fields||{})['kx-t'],rf=((r.kbUi||{}).fields||{})['kx-t'];if(f&&rf&&f.x==='Последний месяц; до 24 месяцев в одном шаблоне.')f.x=rf.x;
    const o='ответственного, режим и показатели, нажмите «Скачать шаблон .xlsx»</li>',a=(db.ref.kbArticles||[]).find(x=>x.id==='a_kpi'),n=((((r.kbArticles||[]).find(x=>x.id==='a_kpi')||{}).html||'').match(/ответственного, режим и показатели, нажмите «Скачать шаблон \.xlsx»\. В одном шаблоне[^<]*<\/li>/)||[])[0];if(a&&a.html&&n&&a.html.includes(o))a.html=a.html.replace(o,n);
    // Смена оснований в «Изменить» контрагента (решение заказчика 30.10.2026): подсказки поля и окна, строка «Основное» в статье «Контрагенты»
    const uk=db.ref.kbUi,rk2=r.kbUi;if(uk&&rk2)[['fields','ec-bases'],['forms','Основания изменились']].forEach(([g,k])=>{uk[g]=uk[g]||{};if(!(k in uk[g])&&rk2[g]&&rk2[g][k])uk[g][k]=structuredClone(rk2[g][k])});
    const c7=(db.ref.kbArticles||[]).find(x=>x.id==='a7'),o7='и баланс по контрагенту</li>',n7=((((r.kbArticles||[]).find(x=>x.id==='a7')||{}).html||'').match(/и баланс по контрагенту\. Если в «Изменить» включить[^<]*<\/li>/)||[])[0];if(c7&&c7.html&&n7&&!c7.html.includes('Основания изменились')&&c7.html.includes(o7))c7.html=c7.html.replace(o7,n7);
    // Приостановка, архив и разовые контрагенты как в ТЗ (решение заказчика 30.10.2026): разделы 7.6 и 7.7 статьи «Контрагенты» у данных, сохранённых раньше, если их не меняли
    {const a=(db.ref.kbArticles||[]).find(x=>x.id==='a7'),b=((r.kbArticles||[]).find(x=>x.id==='a7')||{}).html||'',cut=(h,s,e)=>{const i=h.indexOf(s),j=h.indexOf(e,i);return i<0||j<0?null:h.slice(i,j)};
      const o='<li>С этого месяца не создаются начисления за обслуживание и новые отчёты, открытые регулярные задачи отменяются.</li>';if(a&&a.html&&a.html.includes(o)){['<h4>7.6.','<h4>7.7.'].forEach((s,k)=>{const e=k?'</ul>':'<h4>7.7.',x=cut(a.html,s,e),y=cut(b,s,e);if(x&&y)a.html=a.html.replace(x,y)})}}}
  // Сроки при правке каталога и права на задачи (решения заказчика 30.10.2026, продукт пп. Д-17, Д-18, Б-3, Б-4): подсказки «Срок сдачи» и «Исполнитель», строки статей «Справочники платформы», «Отчеты для сдачи» и «Задачи» у данных, сохранённых раньше, если их не меняли
  if(!db.meta.v62){db.meta.v62=1;const fs=((db.ref.kbUi||{}).fields)||{},rf=((r.kbUi||{}).fields)||{};[['ah-d','До какого числа сдать.'],['tk-exec','Кому поручить; он получит сообщение в Telegram сразу.']].forEach(([k,o])=>{if(fs[k]&&rf[k]&&fs[k].x===o)fs[k].x=rf[k].x});
    const sw=(id,o,st,en)=>{const a=(db.ref.kbArticles||[]).find(x=>x.id===id),h=(((r.kbArticles||[]).find(x=>x.id===id))||{}).html||'',i=h.indexOf(st),j=h.indexOf(en,i);if(a&&a.html&&a.html.includes(o)&&i>=0&&j>=0)a.html=a.html.replace(o,h.slice(i,j+en.length))};
    sw('a19_3','<li>Если изменить правило срока, система заранее покажет, сколько несданных отчётов в скольких организациях изменится, и пересчитает только несданные.</li>','<li>Если правка влияет на сроки','переносится на рабочий день сразу при создании.</li>');
    sw('a8','<li><b>Разовый отчёт.</b> «+ Добавить» → «Разовый отчёт» — для пропущенного или нерегулярного отчёта, в том числе за прошлый период.</li>','<li><b>Разовый отчёт.</b>','срок такого отчёта не изменится.</li>');
    sw('a8','статусами. Она проходит тот же путь до «Сдан» и подтверждения сдачи.</li>','статусами. Она проходит','его не меняет.</li>');
    sw('a13','контрагент (необязательно), исполнитель, вид срока и дата.</li>','контрагент (необязательно), исполнитель,','система не меняет.</li>');
    sw('a13','Изменить задачу тоже может только постановщик и владелец.</li>','Изменить задачу тоже','видны, но недоступны.</li>')}
  // v63 (ответы заказчика 30.10.2026): семь служебных шаблонов бота Telegram, право «Сотрудники и роли» без сброса пароля, справка — если администратор не менял тексты
  if(!db.meta.v63){db.meta.v63=1;['messageTemplates','templateNotes'].forEach(k=>{const a=db.ref[k];if(a&&r[k])Object.entries(r[k]).forEach(([n,v])=>{if(a[n]==null)a[n]=v})});
    {const a=(db.ref.permissions||[]).find(x=>x.id==='staff'),b=(r.permissions||[]).find(x=>x.id==='staff');if(a&&b&&a.desc==='Создавать и блокировать сотрудников, назначать роли, менять права ролей (кроме своей), передавать контрагентов; выдаёт только владелец.')a.desc=b.desc}
    const sw=(id,o,st,en)=>{const a=(db.ref.kbArticles||[]).find(x=>x.id===id),h=(((r.kbArticles||[]).find(x=>x.id===id))||{}).html||'',i=h.indexOf(st),j=h.indexOf(en,i);if(a&&a.html&&a.html.includes(o)&&i>=0&&j>=0)a.html=a.html.replace(o,h.slice(i,j+en.length))};
    sw('a15','<li>«Сбросить пароль» — задать временный пароль, если у сотрудника не привязан Telegram</li>','<li>«Сбросить пароль» — задать временный','ан, бот сообщит сотруднику о сбросе</li>');
    sw('a15','себе и сотрудникам с такими ролями не меняет роль, не сбрасывает пароль и не блокирует.','себе и сотрудникам с такими ролями не ме','ь сотрудника сбрасывает только владелец.');
    sw('a4','Все ваши прежние сеансы на других устройствах завершатся.</li></ol><ul>','Все ваши прежние сеансы на других устрой','ароль сбросит владелец организации.</li>');
    sw('a8','(«Продление от госоргана», «Перенос из-за праздника», «Ошибка в расчёте срока», «Изменение законодательства», «Другое»).</li>','(«Продление от госоргана», «Перенос из-з',' изменён вручную; по закону: дата».</li>');
    sw('a16','Запрос уйдёт администратору платформы.</li>','Запрос уйдёт администратору платформы. О','ации — не больше 20 запросов в час.</li>');
    sw('a19_5','«Повторить отправку» и «Повторить ошибки».</li>','«Повторить отправку» и «Повторить ошибки','е с кодом повторно не отправляется.</li>');
    sw('a19_3','<li>«Шаблоны» — категории задач, причины изменения срока, шаблоны ролей, тексты WhatsApp и Telegram</li>','<li>«Шаблоны» — категории задач, причины','дстановками, перечисленными под ним</li>');
    sw('a19_3','(можно скопировать текущий и поправить). Если календарь года не заполнен, администратор получит предупреждение.</li>','(можно скопировать текущий и поправить: ','статусов и правку текстов шаблонов.</li>');
    sw('a19_2','<li>«+ Добавить» → «Организация» — создать организацию вместе с её владельцем (логин и пароль владельца).</li>','<li>«+ Добавить» → «Организация» — созда',' первом входе владелец задаст свой.</li>');
    sw('a19_2','данные сохраняются и возвращаются после «Разблокировать».</li>','данные сохраняются и возвращаются после ','причиной «Демо-организация стенда».</li>');
    sw('a19_1','<li>«Сбросить пароль» — задать временный пароль (например, владельцу организации, который не привязал Telegram).</li>','<li>«Сбросить пароль» — задать временный','ram привязан, бот сообщит о сбросе.</li>');
    sw('a19_3','«ОК, применить». Удаление через загрузку не делается, только отключение.</li>','«ОК, применить». Удаление через загрузку','ажмите «Сравнить» ещё раз».</li>');
    sw('a7','контрагент открывал страницу. Включение','контрагент открывал страницу','новым открытием не считается. Включение')}
  if(!db.meta.v64){db.meta.v64=1;
    const sw=(id,o,st,en)=>{const a=(db.ref.kbArticles||[]).find(x=>x.id===id),h=(((r.kbArticles||[]).find(x=>x.id===id))||{}).html||'',i=h.indexOf(st),j=h.indexOf(en,i);if(a&&a.html&&a.html.includes(o)&&i>=0&&j>=0)a.html=a.html.replace(o,h.slice(i,j+en.length))};
    sw('a8','<li>Прежние версии не меняются. В списке видна последняя версия, остальные — в карточке.</li>','<li>Прежние версии не меняются: в их меню','остальные — в карточке.</li>')}
  // Лендинг (v65): тексты группы «Лендинг» в «Локализации», статусы заявок, шаблон «Telegram: новая заявка с сайта», справка
  if(!db.meta.v65){db.meta.v65=1;const l=db.ref.localization;if(Array.isArray(l)){const have=new Set(l.map(x=>x.key));(r.localization||[]).forEach(x=>{if(!have.has(x.key))l.push(structuredClone(x))})}
    if(db.ref.statuses&&!db.ref.statuses.lead&&r.statuses&&r.statuses.lead)db.ref.statuses.lead=structuredClone(r.statuses.lead);
    ['messageTemplates','templateNotes'].forEach(k=>{const a=db.ref[k];if(a&&r[k]&&a.tgLead==null&&r[k].tgLead!=null)a.tgLead=r[k].tgLead});
    const sw=(id,o,st,en)=>{const a=(db.ref.kbArticles||[]).find(x=>x.id===id),h=(((r.kbArticles||[]).find(x=>x.id===id))||{}).html||'',i=h.indexOf(st),j=h.indexOf(en,i);if(a&&a.html&&a.html.includes(o)&&i>=0&&j>=0)a.html=a.html.replace(o,h.slice(i,j+en.length))};
    sw('a19_2','причиной «Демо-организация стенда».</li></ul>','причиной «Демо-организация стенда».</li>','дописывается к первой.</li></ul>');
    sw('a4','«Сменить пароль».</li></ul><h4>4.2.','«Сменить пароль».</li>','<h4>4.2.');
    sw('a19_4','без программиста («Изменить текст»).</li><li>Сейчас язык один','без программиста («Изменить текст»).</li>','<li>Сейчас язык один');
    sw('a19_5','не отправляется.</li><li>«Бот платформы»','не отправляется.</li>','<li>«Бот платформы»')}
  // v66 (решения заказчика 01.11.2026): тексты демо-организации (кнопка «Посмотреть на демо-организацию», полоса «Демо-версия», вопрос 7) — после того же ключа, что в refDB.json;
  // настоящие контакты на лендинге — если администратор не менял демо-значения
  if(!db.meta.v66){db.meta.v66=1;const l=db.ref.localization;if(Array.isArray(l)){const rl=r.localization||[];rl.forEach((x,i)=>{if(l.some(y=>y.key===x.key))return;let j=-1;for(let k=i-1;k>=0&&j<0;k--)j=l.findIndex(y=>y.key===rl[k].key);l.splice(j<0?l.length:j+1,0,structuredClone(x))})}
    if(Array.isArray(l)){const old={'land.c.phone':'+996 555 000 000','land.c.tg':'@buhuchet_kg','land.c.email':'info@buhuchet.kg'};
    l.forEach(x=>{if(old[x.key]!=null&&x.ru===old[x.key]){const n=(r.localization||[]).find(y=>y.key===x.key);if(n){x.ru=n.ru;x._ua=n._ua;x._ub=n._ub}}})}}
  // v70 (Кутман 02.11.2026): с лендинга убран пункт «Серверы в Европе (Франкфурт), соединение защищено HTTPS» — ключ land.sec.6 больше не нужен
  if(!db.meta.v70){db.meta.v70=1;const l=db.ref.localization;if(Array.isArray(l)){const i=l.findIndex(x=>x.key==='land.sec.6');if(i>=0)l.splice(i,1)}}
  // v71 (Кутман 02.11.2026): ответ «Где хранятся данные?» на лендинге без Франкфурта — если администратор не менял прежний текст
  if(!db.meta.v71){db.meta.v71=1;const l=db.ref.localization;const n=(r.localization||[]).find(y=>y.key==='land.faq.6.a');if(Array.isArray(l)&&n)l.forEach(x=>{if(x.key==='land.faq.6.a'&&x.ru==='На серверах в Европе (Франкфурт) с ежедневными резервными копиями.'){x.ru=n.ru;x._ua=n._ua;x._ub=n._ub}})}
  // v72 (Кутман 02.11.2026): кнопка темы на лендинге — новый ключ land.btn.theme после того же ключа, что в refDB.json
  if(!db.meta.v72){db.meta.v72=1;const l=db.ref.localization;const rl=r.localization||[];if(Array.isArray(l))['land.btn.theme'].forEach(k=>{if(l.some(y=>y.key===k))return;const i=rl.findIndex(y=>y.key===k);if(i<0)return;const j=i>0?l.findIndex(y=>y.key===rl[i-1].key):-1;l.splice(j<0?l.length:j+1,0,structuredClone(rl[i]))})}
  // v74 (Кутман 06.11.2026): у организации три показателя по умолчанию — «ФОТ» добавляется, если нет показателя «ФОТ» или «Фонд оплаты труда»; ведётся с текущего месяца, без значений
  if(!db.meta.v74){db.meta.v74=1;const ks=db.indicators;
    // раздел «Файлы» страницы контрагента (06.11.2026): по умолчанию показывается, как остальные разделы
    {const ps=db.ref.kbUi&&db.ref.kbUi.page&&db.ref.kbUi.page.secs,rs=r.kbUi&&r.kbUi.page&&r.kbUi.page.secs;if(ps&&rs&&ps['Файлы']==null)ps['Файлы']=rs['Файлы']}
    {const o=db.organization;if(o&&Array.isArray(o.pageSec)&&!o.pageSec.includes('files')){const i=o.pageSec.indexOf('reports');o.pageSec.splice(i<0?o.pageSec.length:i+1,0,'files')}}
const t=(e.indicators||[]).find(x=>x.name==='ФОТ');
    if(Array.isArray(ks)&&t&&!ks.some(i=>/^(фот|фонд оплаты труда)$/i.test(String(i.name||'').trim()))){const n=Math.max(0,...ks.map(i=>+String(i.id).slice(1)||0))+1;
      ks.push(Object.assign(structuredClone(t),{id:'k'+n,order:Math.max(0,...ks.map(i=>+i.order||0))+1,_ca:TODAY+' 00:00',start:TODAY.slice(0,7),cps:[],off:{},from:{},seen:[]}))}
    // уведомление о заявке (06.11.2026): в шаблоне новой заявки — ссылка на «Заявки»; новый шаблон повторной заявки
    {const a=db.ref.messageTemplates,n=db.ref.templateNotes;if(a&&r.messageTemplates){if(a.tgLead==='📩 Новая заявка с сайта: {фирма}, {имя}, {телефон}, клиентов: {клиентов}.')a.tgLead=r.messageTemplates.tgLead;if(a.tgLeadRep==null)a.tgLeadRep=r.messageTemplates.tgLeadRep}if(n&&r.templateNotes&&n.tgLeadRep==null)n.tgLeadRep=r.templateNotes.tgLeadRep}
    const st=(db.ref.kbSteps||[]).find(x=>x.id==='kset'),rs=(r.kbSteps||[]).find(x=>x.id==='kset');if(st&&rs&&st.w==='Изменить примеры «Выручка» и «Количество сотрудников» или создать свои.')st.w=rs.w}
  // v76 (решение заказчика 07.11.2026): 5 новых служебных шаблонов бота — вход заблокирован, код для входа в Админку, сброс пароля сотрудника администратором; в демо-данных у jyldyz вход закрыт после 10 неверных паролей подряд
  if(!db.meta.v76){db.meta.v76=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,ks=['tgLoginLocked','tgLoginLockedStaff','tgLoginLockedOwner','tgAdminCode','tgPassResetByAdmin'];
    if(a&&r.messageTemplates)ks.forEach(k=>{if(a[k]==null&&r.messageTemplates[k]!=null)a[k]=r.messageTemplates[k]});if(n&&r.templateNotes)ks.forEach(k=>{if(n[k]==null&&r.templateNotes[k]!=null)n[k]=r.templateNotes[k]});
    const de=(DBSRC.demo.db.employees||[]).find(x=>x.id==='e6'),e=(db.employees||[]).find(x=>x.id==='e6');
    if(db.meta.mode!=='empty'&&de&&e&&e.login==='jyldyz'&&e.pwLocked==null&&e.pwBad==null){e.pwBad=de.pwBad;e.pwLocked=de.pwLocked;const dh=(DBSRC.demo.db.history||[]).filter(h=>h.ent==='emp'&&h.id==='e6'&&/^Вход заблокирован/.test(h.what));if(Array.isArray(db.history))dh.forEach(h=>db.history.push(structuredClone(h)))}}
  // v77 (решение заказчика 07.11.2026): 6 шаблонов замены Telegram и «страница контрагента закрыта»; новый текст «Telegram: привязан другой Telegram», если администратор не менял прежний
  if(!db.meta.v77){db.meta.v77=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgRelinkCode','tgRelinkAsk','tgRelinkWrong','tgRelinkFailed','tgRelinkLimited','tgRelinkNoSend','tgPageClosed'];
    if(a){ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});if(a.tgRelinked==='⚠️ К учётной записи {логин} привязан другой Telegram: {телеграм}. Сюда больше не придут напоминания и коды. Если это сделали не вы, смените пароль (все сеансы завершатся) и снова привяжите свой Telegram в «Мой профиль».'&&rm.tgRelinked)a.tgRelinked=rm.tgRelinked}
    if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]})}
  // v78: лендинг минималистичный, блок «Три символа герба бухгалтеров» и «Подробнее» — новые тексты группы «Лендинг» встают после соседних строк
  if(!db.meta.v78){db.meta.v78=1;const l=db.ref.localization;const rl=r.localization||[];const nk=new Set(['land.hero.lead','land.scroll','land.more','land.less','land.top','land.change.tap','land.sec.short']);if(Array.isArray(l))rl.filter(x=>/^land\.emb\./.test(x.key)||nk.has(x.key)).forEach(x=>{if(l.some(y=>y.key===x.key))return;const i=rl.indexOf(x);const j=i>0?l.findIndex(y=>y.key===rl[i-1].key):-1;l.splice(j<0?l.length:j+1,0,structuredClone(x))})}
  // v79: тексты блока «Видео о Buhuchet.kg» лендинга, видео у шагов уроков и кнопки видео в статьях модулей
  if(!db.meta.v79){db.meta.v79=1;const l=db.ref.localization;const rl=r.localization||[];if(Array.isArray(l))rl.filter(x=>/^land\.video\./.test(x.key)).forEach(x=>{if(l.some(y=>y.key===x.key))return;const i=rl.indexOf(x);const j=i>0?l.findIndex(y=>y.key===rl[i-1].key):-1;l.splice(j<0?l.length:j+1,0,structuredClone(x))});
    const sv={cp1:'vd-cps',rtabs:'vd-reports',journal:'vd-fin',regtasks:'vd-tasks'};(db.ref.kbSteps||[]).forEach(s=>{if(sv[s.id]&&s.video==null)s.video=sv[s.id]});
    const av={a2:'vd-intro',a7:'vd-cps',a8:'vd-reports',a11:'vd-fin',a13:'vd-tasks'};(db.ref.kbArticles||[]).forEach(a=>{if(av[a.id]&&!/<kb-video|<kb-learn/.test(a.html||''))a.html=`<p><kb-video data-id="${av[a.id]}"></kb-video></p>`+(a.html||'')})}
  // v82: признак «Зарплата только безналично» → «Выплата зарплаты»: Да — «Только безналично», Нет — «Безналично и наличными» (на тариф Соцфонда больше не влияет)
  // Тексты ЛЬГ-29 (условия, срок, подсказка юрлицу), условие и пояснение ПЛТ-01 и статья «Контрагенты» — из refDB.json, если администратор их не менял
  if(!db.meta.v82){db.meta.v82=1;(db.contractors||[]).forEach(c=>{if(c&&c.sf&&typeof c.sf.cashless==='boolean'){c.sf.pay=c.sf.cashless?'card':'mixed';delete c.sf.cashless}});
    const bn=x=>(((x.dictionaries||{}).benefits||{}).items||[]).find(b=>b.code==='ЛЬГ-29');const sp=bn(db.ref||{}),fsp=bn(r||{});
    if(sp&&fsp){const ot='бессрочно, пока выполняются условия; при наличной зарплате или исключённом виде деятельности — общий тариф 27,25 %',oc='юрлицо выплачивает зарплату безналично; ';let ch=0;
      if(sp.term===ot){sp.term=fsp.term;if(fsp.verifyNote)sp.verifyNote=fsp.verifyNote;ch=1}if((sp.cond||'').includes(oc)){sp.cond=sp.cond.replace(oc,'');ch=1}
      if(sp.cashHint==null&&fsp.cashHint){sp.cashHint=fsp.cashHint;ch=1}if(ch&&fsp._ua)sp._ua=fsp._ua}
    const tx=((db.ref||{}).taxes||[]).find(x=>x.code==='ПЛТ-01'),ftx=((r||{}).taxes||[]).find(x=>x.code==='ПЛТ-01');
    if(tx&&ftx&&tx.guide&&ftx.guide){const g=tx.guide,fn=ftx.guide.notes||[],n1=fn.find(n=>/^Тариф 12,25 % — только при статусе ЛЬГ-29/.test(n)),n2=fn.find(n=>/^Способ выплаты зарплаты на тариф не влияет/.test(n));
      if(Array.isArray(g.conditions))g.conditions=g.conditions.filter(x=>x.text!=='Юрлицо выплачивает зарплату безналично');
      const i=(g.notes||[]).findIndex(n=>/безналичная зарплата, реестр/.test(n));if(i>=0&&n1){g.notes[i]=n1;if(n2&&!g.notes.includes(n2))g.notes.splice(i+1,0,n2)}}
    const arts=(db.ref||{}).kbArticles||[],ba=((r||{}).kbArticles||[]).find(x=>x.id==='a7'),ia=arts.findIndex(x=>x.id==='a7');if(ba&&ia>=0&&(!arts[ia]._ub||arts[ia]._ub==='system'))arts[ia]=structuredClone(ba);db.meta.v82b=1}
  // v82b: подсказка ЛЬГ-29 по уточнённому ТЗ (ТК КР ст. 153 ч. 3, без перечня постановления № 267) — у тех, кто уже открыл v82 с прежним текстом
  if(!db.meta.v82b){db.meta.v82b=1;const bn=x=>(((x.dictionaries||{}).benefits||{}).items||[]).find(b=>b.code==='ЛЬГ-29');const sp=bn(db.ref||{}),fsp=bn(r||{});
    if(sp&&fsp&&fsp.cashHint&&/постановление № 267 от 21\.05\.2025: например/.test(sp.cashHint||''))sp.cashHint=fsp.cashHint}
  // v84: право «Смотреть аналитику по сотрудникам» — в списке прав, у владельца и у главного бухгалтера (роль и шаблон роли)
  if(!db.meta.v84){db.meta.v84=1;const pr=db.ref.permissions||[],fp=(r.permissions||[]).find(x=>x.id==='staffStats');if(fp&&!pr.some(x=>x.id==='staffStats')){const i=pr.findIndex(x=>x.id==='staffView');pr.splice(i<0?pr.length:i+1,0,structuredClone(fp))}
    const add=x=>{if(x.perms&&!x.perms.includes('staffStats')&&x.perms.includes('staffView'))x.perms.splice(x.perms.indexOf('staffView')+1,0,'staffStats')};
    (db.roles||[]).forEach(x=>{if(x.id==='chief'||x.id==='owner')add(x)});(db.ref.roleTemplates||[]).forEach(x=>{if(x.id==='chief')add(x)})}
  // v80: показатели в расчёте налогов — отметка «Для расчёта налогов» у «Выручки», «ФОТ» и численности, если организация ещё ничего не отмечала
  if(!db.meta.v80){db.meta.v80=1;const ks=db.indicators;if(Array.isArray(ks)&&!ks.some(i=>i.tax)){const f=(re,role,ts)=>{const i=ks.find(x=>!x.archived&&ts.includes(x.type)&&re.test(String(x.name||'').trim()));if(i)i.tax=role};
    f(/^выручка/i,'rev',['som','dec']);f(/^(фот|фонд оплаты труда)$/i,'fot',['som','dec']);f(/^(количество сотрудников|численность)/i,'emp',['int'])}}
  // v88 (поток И, 13.11.2026): статистика модулей сначала скрыта, тема сначала светлая — новые тексты статьи «Как устроен экран», шага «Выбрать тему» и показа «Статистика», если администратор их не менял
  if(!db.meta.v88){db.meta.v88=1;const R=db.ref||{},sys=x=>!x._ub||x._ub==='system';
    const a=(R.kbArticles||[]).find(x=>x.id==='a5'),ba=(r.kbArticles||[]).find(x=>x.id==='a5');if(a&&ba&&sys(a))a.html=ba.html;
    const s=(R.kbSteps||[]).find(x=>x.id==='theme'),bs=(r.kbSteps||[]).find(x=>x.id==='theme');if(s&&bs&&sys(s))s.w=bs.w;
    const sh=Array.isArray(R.kbShows)?R.kbShows.find(x=>x.id==='sh-stats'):null,bsh=Array.isArray(r.kbShows)?r.kbShows.find(x=>x.id==='sh-stats'):null;if(sh&&bsh&&sys(sh))sh.items=structuredClone(bsh.items);
    if(R.kbUi&&R.kbUi.ui&&r.kbUi&&r.kbUi.ui&&/На телефоне они по умолчанию скрыты/.test(R.kbUi.ui.stats||''))R.kbUi.ui.stats=r.kbUi.ui.stats}
  // Поток Т, задача Т1 (пакет заказчика 13.11.2026): шаблоны кнопок и скрытых ответов бота; в сообщениях с кодом код встаёт первым, если администратор не менял прежний текст
  if(!db.meta.tgT1){db.meta.tgT1=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgBtnCopyCode','tgBtnTest','tgTest','tgTestOk','tgActOff','tgActNoRight','tgActStale','tgActNoLink'],
      old={tgCode:'Код для восстановления пароля: {код}. Действует 10 минут.',tgAdminCode:'🔐 Код для входа в Админку ({логин}): {код}. Действует {минут} минут. Если вы сейчас не входили, кто-то знает ваш пароль: смените его кнопкой «Забыли пароль?» на странице входа.',tgRelinkCode:'🔐 К учётной записи {логин} хотят привязать другой Telegram: «{телеграм}». Если это вы, отправьте боту из нового Telegram код: {код}. Никому не сообщайте и не пересылайте этот код — в Buhuchet.kg его никто не спрашивает. Код действует {минут} минут. Если это не вы, смените пароль — все сеансы завершатся.'};
    if(a){ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});Object.keys(old).forEach(k=>{if(a[k]===old[k]&&rm[k])a[k]=rm[k]})}
    if(n){ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]});Object.keys(old).forEach(k=>{if(rn[k])n[k]=rn[k]})}}
  // v91 (поток И, 13.11.2026): версия платформы в подвале лендинга — новый текст «Версия {версия}» сразу после «© {год}»
  if(!db.meta.v91){db.meta.v91=1;const l=db.ref&&db.ref.localization,x=(r.localization||[]).find(y=>y.key==='land.foot.ver');
    if(Array.isArray(l)&&x&&!l.some(y=>y.key===x.key)){const j=l.findIndex(y=>y.key==='land.foot.copy');l.splice(j<0?l.length:j+1,0,structuredClone(x))}}
  // Поток К, задача К3 (пакет заказчика 13.11.2026): Telegram контрагента — шаблоны сообщений, раздел «Telegram» страницы контрагента (включён по умолчанию) и его пояснение
  if(!db.meta.tgK3){db.meta.tgK3=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgCpReq','tgBtnCpOk','tgBtnCpNo','tgCpAsk','tgCpOn','tgCpNo','tgCpOff','tgCpAlready','tgCpLimit','tgCpLinkBad'];
    if(a)ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]});
    const o=db.organization;if(o&&Array.isArray(o.pageSec)&&!o.pageSec.includes('tg'))o.pageSec.push('tg');
    const ps=db.ref.kbUi&&db.ref.kbUi.page&&db.ref.kbUi.page.secs,bs=r.kbUi&&r.kbUi.page&&r.kbUi.page.secs;if(ps&&bs&&ps.Telegram==null&&bs.Telegram)ps.Telegram=bs.Telegram}
  // v93 (поток К, задачи К4 и К5): шаблоны «К оплате» клиенту в Telegram и напоминания о долге; обе настройки организации по умолчанию выключены
  if(!db.meta.tgK4){db.meta.tgK4=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['waPayMonth', 'tgCpPay', 'tgBtnCpReq', 'tgBtnCpPaid', 'tgBtnCpQ', 'tgCpPaidOk', 'tgCpPaidStaff', 'tgCpAskHow', 'tgCpAskSent', 'tgCpAskStaff', 'tgCpAnswer', 'tgCpNotLinked', 'tgCpDebt', 'tgBtnCpNoDebt', 'tgCpNoDebtOk', 'tgBtnCpReqTax', 'tgBtnCpReqFee'];
    if(a)ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]})}
  // Поток Т, задача Т2 (пакет заказчика 13.11.2026): шаблоны кнопок действий, скрытых ответов и просьб бота; «Новая задача» — строка под названием задачи,
  // в коде замены Telegram имя нового Telegram встаёт в конец — если администратор не менял прежний текст
  if(!db.meta.tgT2){db.meta.tgT2=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgBtnWork', 'tgBtnDone', 'tgBtnOpen', 'tgBtnOpenReports', 'tgBtnCancel', 'tgBtnTaskWork', 'tgBtnTaskDone', 'tgBtnTaskOpen', 'tgBtnConfOk', 'tgBtnConfBack', 'tgActRepWork', 'tgActRepDone', 'tgActRepWait', 'tgActRepSum', 'tgActRepPay', 'tgActRepSite', 'tgActAskWait', 'tgActCancelled', 'tgActTaskWork', 'tgActTaskDone', 'tgActTaskWait', 'tgActConfOk', 'tgActConfOwn', 'tgActConfRcpt', 'tgActFailed', 'tgRepAskFile', 'tgTaskAskFile', 'tgConfAskWhy', 'tgConfBackOk', 'tgAskNeedFile', 'tgAskNeedText', 'tgFileBig', 'tgFileType', 'tgMoreOnSite', 'tgConfHead', 'tgTaskTook', 'tgTaskDoneBy', 'tgTaskWaitBy'],
      old={tgTask:'Новая задача от {автор}: {задача}, срок {срок}.',tgRelinkCode:'{код} — код для привязки другого Telegram «{телеграм}» к учётной записи {логин}. Если это вы, отправьте этот код боту из нового Telegram. Никому не сообщайте и не пересылайте код — в Buhuchet.kg его никто не спрашивает. Код действует {минут} минут. Если это не вы, смените пароль — все сеансы завершатся.'};
    if(a){ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});Object.keys(old).forEach(k=>{if(a[k]===old[k]&&rm[k]){a[k]=rm[k];if(n&&rn[k])n[k]=rn[k]}})}
    if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]})}
  // Поток Т, задача Т3 (пакет заказчика 13.11.2026): шаблоны таблиц бота — утреннее напоминание, сводка недели руководителю, долги за обслуживание, «Напомнить»
  if(!db.meta.tgT3){db.meta.tgT3=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgMornHead', 'tgMornSub', 'tgSecOver', 'tgSecToday', 'tgSecBefore', 'tgSecPay', 'tgWeekHead', 'tgWeekSub', 'tgSecDebt', 'tgBtnNudge', 'tgBtnFeeCopy', 'tgNudge', 'tgActNudgeOk', 'tgActNudgeWait', 'tgActNudgeNoTg'];
    if(a)ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]})}
  // Поток Т, задача Т4 (пакет заказчика 13.11.2026, идея 9): кнопка «Это не я» под сообщениями о безопасности — шаблоны кнопки и ответов бота;
  // «Пароль изменён» — со временем смены, «Привязан другой Telegram» и «Telegram отвязан» — с советом нажать кнопку: прежний текст заменяется, если администратор его не менял
  if(!db.meta.tgT4){db.meta.tgT4=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgBtnNotMe', 'tgNotMeDone', 'tgNotMeAdmin', 'tgNotMeStaff', 'tgNotMeOwner', 'tgActNotMeLate'],
      old={tgPassChanged:'🔑 Пароль учётной записи {логин} изменён. Если вы его не меняли, восстановите доступ кнопкой «Забыли пароль?» на странице входа.',tgRelinked:'⚠️ К учётной записи {логин} привязан другой Telegram: {телеграм}. Сюда больше не придут напоминания и коды. Если это сделали не вы, попросите владельца организации (владельцу — администратора платформы) сбросить пароль: все сеансы завершатся, и свой Telegram можно будет привязать снова в «Мой профиль».',tgUnlinked:'Telegram отвязан от учётной записи {логин}: напоминания и коды восстановления пароля сюда больше не придут. Если это сделали не вы, смените пароль — все сеансы завершатся.'};
    if(a){ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});Object.keys(old).forEach(k=>{if(a[k]===old[k]&&rm[k]){a[k]=rm[k];if(n&&rn[k])n[k]=rn[k]}})}
    if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]})}
  // Поток Т, задача Т5 (пакет заказчика 13.11.2026, идея 4): ответы бота по запросу — команды меню «Сегодня», «Неделя», «Просрочено», «Найти контрагента» и тексты ответов
  if(!db.meta.tgT5){db.meta.tgT5=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgCmdToday', 'tgCmdWeek', 'tgCmdOver', 'tgCmdFind', 'tgTodayHead', 'tgTodaySub', 'tgTodayNone', 'tgWeekNone', 'tgOverNone', 'tgFindAsk', 'tgFindShort', 'tgFindNone', 'tgFindMany', 'tgFindMore', 'tgCardSub', 'tgCardDebt', 'tgCardNoReports', 'tgBtnOpenCp'];
    if(a)ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]})}
  // Поток Т, задача Т6 (пакет заказчика 13.11.2026, идеи 14 и 15): заявка с сайта в Telegram с кнопками и кнопки оформленной рассылки
  if(!db.meta.tgT6){db.meta.tgT6=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgLeadHead', 'tgLeadRepHead', 'tgBtnLeadWork', 'tgBtnLeadNo', 'tgBtnLeadOpen', 'tgActLeadWork', 'tgLeadAskWhy', 'tgLeadRefused', 'tgBtnMore', 'tgBtnVideo'];
    if(a)ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});if(n){ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]});['tgLead','tgLeadRep'].forEach(k=>{if(rn[k]!=null)n[k]=rn[k]})}}
  // Поток Т, задача Т8 (пакет заказчика 13.11.2026, идея 11): общий чат фирмы — сводка дня и «Мои»
  if(!db.meta.tgT8){db.meta.tgT8=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgGrpLinked','tgGrpLinkBad','tgGrpOff','tgGrpHead','tgGrpSub','tgBtnGrpMine','tgGrpMineHead','tgGrpMineNone','tgGrpMineToast','tgGrpNoLink'];
    if(a)ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]})}
  // Поток Т, задача Т9 (пакет заказчика 13.11.2026, идея 5): виджет «Мои отчёты на неделю»
  if(!db.meta.tgT9){db.meta.tgT9=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgCmdWidget','tgWgCaption','tgWgHead','tgWgUpd','tgWgOver','tgWgNone','tgWgMore','tgWgDone','tgWgFile','tgWgOld','tgBtnWgRefresh'];
    if(a)ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]})}
  // Повторяющиеся задачи (доработки 28.11.2026): шаблоны строки повтора и сообщений постановщику — из refDB.json
  if(!db.meta.tgT10){db.meta.tgT10=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgTaskRep','tgSerEnd','tgSerStop'];
    if(a)ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]})}
  // Запросы администратору (доработки 28.11.2026): шаблоны уведомлений автору и администраторам
  if(!db.meta.tgT11){db.meta.tgT11=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgReqAns','tgReqAsk','tgReqDone','tgReqAdded','tgReqRej','tgReqNew','tgReqReply'];
    if(a)ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]})}
  // Справочник «БИК банков» (решение заказчика 14.11.2026): у данных, сохранённых раньше, справочник и «Код банка в БИК» у провайдеров берутся из refDB.json, вкладка — в группе «Органы и банки»
  if(!db.meta.bik1){db.meta.bik1=1;const dd=db.ref.dictionaries,rd=r.dictionaries||{};if(dd&&rd.bik&&!dd.bik)dd.bik=structuredClone(rd.bik);
    if(dd&&dd.banks&&rd.banks)dd.banks.items.forEach(x=>{const f=rd.banks.items.find(y=>y.code===x.code);if(f&&f.bikCode&&x.bikCode==null)x.bikCode=f.bikCode});
    const g=(db.ref.dictGroups||[]).find(x=>x.group==='Органы и банки'),fg=(r.dictGroups||[]).find(x=>x.group==='Органы и банки'),ft=fg&&fg.tabs.find(x=>x.tab==='БИК банков');
    if(g&&ft&&!g.tabs.some(x=>x.tab==='БИК банков')){const i=g.tabs.findIndex(x=>x.tab==='Банки');g.tabs.splice(i<0?g.tabs.length:i+1,0,structuredClone(ft))}}
  // Темы в чате с ботом убраны (v109, решение заказчика 14.11.2026): названия тем — из сохранённых шаблонов
  if(!db.meta.tgT7off){db.meta.tgT7off=1;['tgTopicReports','tgTopicTasks','tgTopicLeads','tgTopicSecurity'].forEach(k=>{if(db.ref.messageTemplates)delete db.ref.messageTemplates[k];if(db.ref.templateNotes)delete db.ref.templateNotes[k]})}
  // Поток К, доработки 14.11.2026, блок 4: реквизиты для перевода в тексте сообщений клиенту, кнопки копирования по виду реквизита, «Показать реквизиты для перевода»,
  // ручное «Напомнить в Telegram» об оплате за обслуживание; прежние кнопки «Скопировать реквизиты», «Реквизиты для налогов» и «для обслуживания» больше не используются
  if(!db.meta.tgK14){db.meta.tgK14=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgRqHead', 'tgRqOrg', 'tgRqEmp', 'tgBtnCpCopyPhone', 'tgBtnCpCopyReq', 'tgBtnCpShowReq', 'tgCpFeeHead', 'tgCpFeeRemind', 'tgCpFeePaidStaff', 'tgCpNoReq'];
    if(a)ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]});
    ['tgBtnCpReq', 'tgBtnCpReqTax', 'tgBtnCpReqFee'].forEach(k=>{if(a)delete a[k];if(n)delete n[k]})}
  // Поток К, доработки 14.11.2026, этап 2 (v113): файлы и чеки через бота, «Прислать чек», «Оплата за обслуживание до …» до срока
  if(!db.meta.tgK15){db.meta.tgK15=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgCpFeeSoon', 'tgBtnCpReceipt', 'tgCpReceiptOffer', 'tgCpReceiptAsk', 'tgCpReceiptType', 'tgCpReceiptOk', 'tgCpFileOk', 'tgCpFileWhich', 'tgCpFileOff', 'tgCpFileLimit', 'tgCpFileNo'];
    if(a)ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]})}
  // Поток К, доработки 14.11.2026, этап 3 (v116): страница контрагента — код через Telegram, команда бота «Код от страницы», «Я оплатил»; текст плитки лендинга и пояснение «Как оплатить» — если их не меняли
  if(!db.meta.tgK16){db.meta.tgK16=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgCpCode', 'tgCpCodeNone', 'tgCpCodeLimit', 'tgCpCodeClosed', 'tgCmdCpCode', 'tgCpPagePaidStaff'];
    if(a)ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]});
    const lt=(db.ref.localization||[]).find(x=>x.key==='land.feat.8.d'),rt=(r.localization||[]).find(x=>x.key==='land.feat.8.d');if(lt&&rt&&lt.ru==='По ссылке и коду клиент видит свои отчёты, сроки и что оплатить — только просмотр')lt.ru=rt.ru;
    const u=db.ref.kbUi,ru=r.kbUi;if(u&&u.page&&u.page.secs&&ru&&ru.page&&/кнопкой «Скопировать»\.$/.test(u.page.secs['Как оплатить']||''))u.page.secs['Как оплатить']=ru.page.secs['Как оплатить']}
  // Поток И, доработки 14.11.2026, этап 3 (v117): ответ «Что видит мой клиент?» и сроки документов заявки в согласии на лендинге — если их не меняли
  if(!db.meta.lpI17){db.meta.lpI17=1;const l=db.ref.localization,rl=r.localization||[],old={'land.faq.4.a':'Только то, что вы откроете: по ссылке и 6-значному коду он видит свои отчёты, сроки и что оплатить. Изменить ничего не может.','land.consent.docs':'Документы из заявки хранятся только для создания организации и видны только администратору платформы.'};
    if(Array.isArray(l))l.forEach(x=>{const n=old[x.key]!=null&&x.ru===old[x.key]&&rl.find(y=>y.key===x.key);if(n){x.ru=n.ru;x._ua=n._ua;x._ub=n._ub}})}
  // Блок «Telegram-уведомления» (v111, пакет 14.11.2026, блок 3): путь к общему чату в шаблоне «ссылка устарела» — если администратор не менял текст
  if(!db.meta.tgN1){db.meta.tgN1=1;const a=db.ref.messageTemplates,rm=r.messageTemplates||{};if(a&&a.tgGrpLinkBad==='Ссылка для подключения группы устарела или уже использована. Владелец организации может создать новую: «Моя организация» → «Настройки» → «Общий чат фирмы в Telegram».'&&rm.tgGrpLinkBad)a.tgGrpLinkBad=rm.tgGrpLinkBad;
    const n=db.ref.templateNotes,rn=r.templateNotes||{};if(n&&rn.tgActOff&&n.tgActOff&&!n.tgActOff.includes('Telegram-уведомления'))n.tgActOff=rn.tgActOff}
  // v111 (исправление): поле «Еженедельная сводка, понедельник» (st-dg) заменили «Час напоминаний» и «День сводки» — и в статье «Модуль «Моя организация»»
  if(!db.meta.tgN2){db.meta.tgN2=1;const u=db.ref.kbUi;if(u){if(u.fields)delete u.fields['st-dg'];const a=(u.artForms||[]).find(x=>x.mod==='org'&&Array.isArray(x.fields)&&x.fields.includes('st-dg'));if(a)a.fields.splice(a.fields.indexOf('st-dg'),1,...['tgn-at','tgn-wd'].filter(k=>!a.fields.includes(k)))}}
  // Telegram заявителя (v113, доработки 14.11.2026, блок 1): ответы бота заявителю, «Организация создана» и ссылка, чтобы задать пароль
  // Подписки (v151, доработки 20.11.2026, блок 4, пункт 3; блок 6, пункт 3; поток Т): сообщения владельцам об оплате и памяти, администраторам — о чеках
  if(!db.meta.tgS1){db.meta.tgS1=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgSubSoon','tgSubOver','tgSubPaid','tgSubRejected','tgSubMem80','tgSubMemFull','tgSubCheckNew','tgSubCheckWait'];
    if(a)ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]})}
  // Витрина данных (v158, доработки 20.11.2026: Витрина данных, блок 5, пункт 10; поток Т): владельцам — API-токен создан, отозван, истекает
  if(!db.meta.tgD1){db.meta.tgD1=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgDmTokNew','tgDmTokRevoked','tgDmTokSoon'];
    if(a)ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]})}
  if(!db.meta.tgL1){db.meta.tgL1=1;const a=db.ref.messageTemplates,n=db.ref.templateNotes,rm=r.messageTemplates||{},rn=r.templateNotes||{},ks=['tgLeadGot','tgLeadLinkBad','tgLeadNo','tgLeadDone','tgSetPassNew','tgBtnSetPass'];
    if(a)ks.forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]});if(n)ks.forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]})}
  // v120 (поток К, доработки 15.11.2026): подсказки и обучение на странице контрагента — тексты в справочнике текстов элементов экрана kbUi.cpHelp
  if(!db.meta.cpH1){db.meta.cpH1=1;const u=db.ref&&db.ref.kbUi,ru=r.kbUi;if(u&&ru&&ru.cpHelp&&!u.cpHelp)u.cpHelp=structuredClone(ru.cpHelp)}
  // «Задачи» — только задачи, без отчётов (решение заказчика 17.11.2026): у данных, сохранённых раньше, подсказки и обучение — из refDB.json, если администратор их не менял; шаг «Посмотреть регулярные задачи по отчётам» убран
  if(!db.meta.tasks17){db.meta.tasks17=1;const u=db.ref&&db.ref.kbUi,ru=r.kbUi||{},kb=db.ref&&db.ref.kbSteps;
    if(u){const old=[['mods','tasks','Поручения сотрудникам: регулярные задачи по каждому отчёту создаются сами, ручные ставят старшие.'],['tabs','tasks.mine','Ваши задачи: регулярные по отчётам и ручные от старших.']];
      old.forEach(([g,k,o])=>{if(u[g]&&u[g][k]===o&&ru[g]&&ru[g][k])u[g][k]=ru[g][k]});
      const ft=u.features&&u.features.tasks,rf=ru.features&&ru.features.tasks;if(ft&&rf&&ft.benefit==='Регулярная задача на каждый отчёт и ручные поручения сотрудникам с контролем выполнения.')ft.benefit=rf.benefit;
      const fx=(o,a,b)=>typeof o==='string'?o.split(a).join(b):o&&typeof o==='object'&&typeof o.x==='string'?Object.assign(o,{x:o.x.split(a).join(b)}):o;
      if(u.forms&&u.forms['Подтвердить сдачу'])u.forms['Подтвердить сдачу']=fx(u.forms['Подтвердить сдачу'],' Регулярная задача закроется.','');
      if(u.fields&&u.fields['Файл при сдаче обязателен'])u.fields['Файл при сдаче обязателен']=fx(u.fields['Файл при сдаче обязателен'],'Регулярную задачу по отчёту нельзя закрыть без файла.','Отчёт нельзя отметить сданным без файла.');
      const nk='Возврат моих отчётов на исправление';if(u.fields&&u.fields['Регулярные задачи по отчётам']){delete u.fields['Регулярные задачи по отчётам'];if(!u.fields[nk]&&ru.fields&&ru.fields[nk])u.fields[nk]=structuredClone(ru.fields[nk])}}
    if(Array.isArray(kb)){const i=kb.findIndex(x=>x.id==='regtasks');if(i>=0)kb.splice(i,1)}
    const arts=db.ref.kbArticles||[];['a2','a5','a7','a8','a13','a20','a22','a23'].forEach(id=>{const b=(r.kbArticles||[]).find(x=>x.id===id),x=arts.find(y=>y.id===id);if(b&&x&&(!x._ub||x._ub==='system')&&/егулярн[а-я]* задач/.test(x.html||''))x.html=b.html});
    const v=(db.ref.videos||[]).find(x=>x.id==='vd-tasks'),rv=(r.videos||[]).find(x=>x.id==='vd-tasks');if(v&&rv){if(v.t==='Задачи: ручные и регулярные')v.t=rv.t;if(typeof v.desc==='string'&&v.desc.startsWith('Регулярные задачи по каждому отчёту закрываются сами'))v.desc=rv.desc}
    (db.ref.kbShows||[]).forEach(sh=>(sh.items||[]).forEach(it=>{if(typeof it.x==='string')it.x=it.x.replace('отчёты, регулярные задачи и напоминания','отчёты и напоминания')}));
    const q=db.ref.onboarding&&db.ref.onboarding.questions;if(Array.isArray(q))q.forEach(x=>{if(typeof x.x==='string')x.x=x.x.replace('ручные задачи и регулярные задачи по каждому отчёту','поручения сотрудникам и контроль их выполнения')})}
  // Приветствие v138 «Меньше текста» (17.11.2026, ТЗ п. 9): короткие подзаголовки экранов — у данных, сохранённых раньше, если текст не меняли
  if(!db.meta.ob138){db.meta.ob138=1;const o=db.ref.onboarding,ro=r.onboarding;if(o&&ro)[["s1", "lead", "Программа для бухгалтерской фирмы: какие отчёты сдать каждому клиенту, когда, кто отвечает и что уже сдано и оплачено."], ["s3", "lead", "Ответьте, как вы работаете, — мы включим только нужное. «Не знаю» оставит значение по умолчанию; всё можно поменять позже."], ["s3", "leadAgain", "Ответы заполнены по текущей учётной политике. Поменяйте нужные — на следующем экране будет видно, что изменится."], ["s3", "planLead", "Проверьте список: переключатель меняет решение по любой функции. Нажмите «Применить» — учётная политика сохранится, а уроки появятся в «Базе знаний»."], ["s4", "lead", "Первые шаги вашей программы обучения. Каждый шаг можно пройти с подсказками: «Показать как» подсветит каждую кнопку и поле."], ["s4", "leadStaff", "Ваши первые шаги обучения. «Показать как» подсветит каждую кнопку и поле и объяснит, за что они отвечают."]].forEach(([s,k,old])=>{if(o[s]&&ro[s]&&o[s][k]===old)o[s][k]=ro[s][k]})}
  // Лендинг v133 «Меньше текста, понятнее, плавнее» (решение заказчика 17.11.2026, ТЗ п. 7): у данных, сохранённых раньше, новые тексты лендинга — из refDB.json; прежние меняются, если администратор их не правил
  if(!db.meta.land133){db.meta.land133=1;const l=db.ref.localization,rl=r.localization||[],nw=["land.stats.line", "land.shots.4.t", "land.extra.title", "land.extra.1", "land.extra.2", "land.extra.3", "land.extra.4", "land.extra.5", "land.extra.6", "land.extra.7", "land.extra.8", "land.c.line", "land.f.more", "land.emb.line", "land.emb.more"],old=[["land.brand.sub", 40, "Автоматизация бухгалтерс"], ["land.nav.features", 11, "Возможности"], ["land.nav.demo", 16, "Демо-организация"], ["land.btn.demo", 30, "Посмотреть на демо-орган"], ["land.hero.title", 71, "Отчёты, сроки и деньги к"], ["land.hero.lead", 65, "Отчёты создаются сами, с"], ["land.video.watch", 14, "Смотреть видео"], ["land.shots.1.t", 16, "Отчеты для сдачи"], ["land.shots.2.t", 20, "Карточка контрагента"], ["land.shots.3.t", 11, "На телефоне"], ["land.start.1.t", 15, "Оставьте заявку"], ["land.start.1.d", 58, "Мы свяжемся, покажем про"], ["land.start.2.t", 17, "Добавьте клиентов"], ["land.start.2.d", 71, "Формой, загрузкой из Exc"], ["land.start.3.t", 15, "Отметьте налоги"], ["land.start.3.d", 55, "Программа подберёт отчёт"], ["land.faq.1.a", 85, "Стоимость зависит от чис"], ["land.faq.4.a", 183, "Только то, что вы открое"], ["land.faq.5.q", 43, "Что будет, если изменитс"], ["land.faq.5.a", 105, "Каталог отчётов, ставки "], ["land.faq.6.q", 20, "Где хранятся данные?"], ["land.faq.6.a", 56, "На серверах платформы, с"], ["land.lead.sub", 58, "Мы свяжемся, покажем про"], ["land.f.tgline", 90, "После отправки подключит"], ["land.emb.1.d", 90, "Всё на виду: на Главной "], ["land.emb.3.t", 27, "Кривая Бернулли: учёт ве"], ["land.foot.name", 54, "Buhuchet.kg — автоматиза"]];
    if(Array.isArray(l)){nw.forEach(k=>{const n=rl.find(y=>y.key===k);if(n&&!l.some(x=>x.key===k))l.push(structuredClone(n))});
      old.forEach(([k,n,p])=>{const x=l.find(y=>y.key===k),y=rl.find(z=>z.key===k);if(x&&y&&typeof x.ru==='string'&&x.ru.length===n&&x.ru.startsWith(p)){x.ru=y.ru;x._ua=y._ua;x._ub=y._ub}})}}
  // Лендинг v143: заказчик вернул прежний лендинг со всеми блоками (18.11.2026) — тексты v133 возвращаются к прежним, если администратор их не правил; строки v133 убраны, добавлен блок «Новое»
  if(!db.meta.land143){db.meta.land143=1;const l=db.ref.localization,rl=r.localization||[],gone=["land.stats.line", "land.shots.4.t", "land.extra.title", "land.extra.1", "land.extra.2", "land.extra.3", "land.extra.4", "land.extra.5", "land.extra.6", "land.extra.7", "land.extra.8", "land.c.line", "land.f.more", "land.emb.line", "land.emb.more"],nw=[],v133=[["land.brand.sub", 32, "Программа для бухгалтерс"], ["land.nav.features", 9, "Что умеет"], ["land.nav.demo", 4, "Демо"], ["land.btn.demo", 12, "Открыть демо"], ["land.hero.title", 49, "Сроки отчётов всех ваших"], ["land.hero.lead", 136, "Buhuchet.kg сам ставит о"], ["land.emb.1.d", 77, "На Главной видно, что сд"], ["land.emb.3.t", 29, "Кривая Бернулли: цикл от"], ["land.shots.1.t", 41, "Что сдать на этой неделе"], ["land.shots.2.t", 42, "За 7 и 3 дня до срока бу"], ["land.shots.3.t", 51, "Сколько клиент перевёл н"], ["land.video.watch", 21, "Видео, {длительность}"], ["land.start.1.d", 28, "Позвоним и покажем прогр"], ["land.start.2.t", 18, "Загрузите клиентов"], ["land.start.2.d", 29, "Из Excel или по свидетел"], ["land.start.3.d", 28, "Отчёты и сроки появятся "], ["land.faq.1.a", 69, "Зависит от числа клиенто"], ["land.faq.4.a", 125, "Только свои отчёты, срок"], ["land.faq.5.q", 30, "Где мои данные и кто их "], ["land.faq.5.a", 163, "Только ваши сотрудники, "], ["land.faq.6.q", 25, "Что если изменится закон"], ["land.faq.6.a", 61, "Отчёты, ставки и календа"], ["land.lead.sub", 28, "Позвоним и покажем прогр"], ["land.f.tgline", 44, "Решение и ссылка для вхо"], ["land.foot.name", 11, "Buhuchet.kg"]];
    if(Array.isArray(l)){v133.forEach(([k,n,p])=>{const x=l.find(y=>y.key===k),y=rl.find(z=>z.key===k);if(x&&y&&typeof x.ru==='string'&&x.ru.length===n&&x.ru.startsWith(p)){x.ru=y.ru;x._ua=y._ua;x._ub=y._ub}});
      for(let i=l.length-1;i>=0;i--)if(gone.includes(l[i].key))l.splice(i,1);
      nw.forEach(k=>{const n=rl.find(y=>y.key===k);if(n&&!l.some(x=>x.key===k))l.push(structuredClone(n))})}}
  // Лендинг v144: блок «Новое» убран, его функции — в «Возможностях»: «Уведомления» и «Просмотр файлов», у каждой функции живая карточка с примерами (решение заказчика 18.11.2026)
  if(!db.meta.land144){db.meta.land144=1;const l=db.ref.localization,rl=r.localization||[],gone=["land.nav.new", "land.new.title", "land.new.sub", "land.new.1.t", "land.new.1.d", "land.new.2.t", "land.new.2.d", "land.new.3.t", "land.new.3.d", "land.new.4.t", "land.new.4.d"],nw=["land.feat.13.t", "land.feat.13.d", "land.feat.14.t", "land.feat.14.d", "land.feat.all", "land.feat.1.x", "land.feat.2.x", "land.feat.3.x", "land.feat.4.x", "land.feat.5.x", "land.feat.6.x", "land.feat.7.x", "land.feat.8.x", "land.feat.9.x", "land.feat.10.x", "land.feat.11.x", "land.feat.12.x", "land.feat.13.x", "land.feat.14.x"],old=[["land.feat.4.d", 59, "За 7 и 3 дня и в день ср"], ["land.feat.8.d", 97, "По ссылке и коду клиент "]];
    if(Array.isArray(l)){for(let i=l.length-1;i>=0;i--)if(gone.includes(l[i].key))l.splice(i,1);
      old.forEach(([k,n,p])=>{const x=l.find(y=>y.key===k),y=rl.find(z=>z.key===k);if(x&&y&&typeof x.ru==='string'&&x.ru.length===n&&x.ru.startsWith(p)){x.ru=y.ru;x._ua=y._ua;x._ub=y._ub}});
      nw.forEach(k=>{const n=rl.find(y=>y.key===k);if(n&&!l.some(x=>x.key===k))l.push(structuredClone(n))})}}
  // Лендинг v145: «Задачи» на лендинге — только поручения (решение заказчика 17.11.2026, v129)
  // v149 (ТЗ ed177, 20.11.2026): ответ «Сколько стоит?» — цена; текст, который организация уже поправила, не трогаем
  if(!db.meta.land149){db.meta.land149=1;const l=db.ref.localization,rl=r.localization||[];if(Array.isArray(l)){const x=l.find(y=>y.key==='land.faq.1.a'),y=rl.find(z=>z.key==='land.faq.1.a');if(x&&y&&x.ru==="Стоимость зависит от числа клиентов. Оставьте заявку — расскажем условия подключения."){x.ru=y.ru;x._ua=y._ua;x._ub=y._ub}}}
  if(!db.meta.land145){db.meta.land145=1;const l=db.ref.localization,rl=r.localization||[];if(Array.isArray(l)){const x=l.find(y=>y.key==='land.feat.5.d'),y=rl.find(z=>z.key==='land.feat.5.d');if(x&&y&&x.ru==="Поручения сотрудникам с подтверждением выполнения и задачи по каждому отчёту"){x.ru=y.ru;x._ua=y._ua;x._ub=y._ub}}}
  // Страница контрагента простыми словами (поток К, 17.11.2026, «Меньше текста, понятнее, плавнее», п. 6): пояснения разделов — из refDB.json; подсказки, обзор из 5 шагов,
  // «Помощь» из 9 вопросов и «Словарик» без пунктира у обычных слов — тоже, если администратор платформы их не менял (в истории справочника нет строк «Страница контрагента»)
  if(!db.meta.cpUx17){db.meta.cpUx17=1;const u=db.ref&&db.ref.kbUi,ru=r.kbUi||{};if(u){if(ru.page)u.page=structuredClone(ru.page);
    if(ru.cpHelp&&!(db.ref.dictHistory||[]).some(x=>x.dict==='cppage'))u.cpHelp=structuredClone(ru.cpHelp)}}
  // v157 (пакет 20.11, этап 3, П3, поток И): урок, статьи и подсказки экранов «Витрины данных» — у данных, сохранённых в браузере раньше, недостающие записи из refDB по коду
  if(!db.meta.dmKb157){db.meta.dmKb157=1;const R=db.ref;
    const add=(k,ids)=>{const a=R[k],b=r[k];if(!Array.isArray(a)||!Array.isArray(b))return;b.filter(x=>ids.includes(x.id)&&!a.some(y=>y.id===x.id)).forEach(x=>{const p=b[b.indexOf(x)-1],i=p?a.findIndex(y=>y.id===p.id):-1;a.splice(i>=0?i+1:a.length,0,structuredClone(x))})};
    add('kbGroups',['dm']);add('kbSteps',['dmshow','dmxl','dmcat','dmtok','a-dm']);add('kbShows',['sh-dmshow','sh-dmxl','sh-dmcat','sh-dmtok']);add('kbArticles',['a_dm','a19_6']);
    const u=R.kbUi,ru=r.kbUi;if(u&&ru){const mine=(g,n)=>['mods','add','cards','screens'].includes(g)?n==='dm':['tabs','rows'].includes(g)?n.startsWith('dm.'):g==='fields'?/^(dm|dmp|dk|dq|de)-/.test(n)||n==='Выдавать данные внешним программам по API-токенам':
      ({addItems:['Токен','Попросить шаблон','Шаблон'],forms:['Новый API-токен','Скопируйте токен. Больше он не покажется','Попросить шаблон','Новый шаблон'],buttons:['Отправить запрос','Готово, токен сохранён','Открыть настройки'],acts:['Отозвать','Перевыпустить'],plates:['Запросов сегодня','Ошибок сегодня','Действующих токенов']}[g]||[]).includes(n);
      ['mods','tabs','add','addItems','forms','buttons','acts','rows','cards','plates','fields','screens'].forEach(g=>{u[g]=u[g]||{};Object.entries(ru[g]||{}).forEach(([n,v])=>{if(mine(g,n)&&!(n in u[g]))u[g][n]=structuredClone(v)})});
      if(Array.isArray(u.els))(ru.els||[]).forEach(e=>{if(/^dm-/.test(e.id)&&!u.els.some(x=>x.id===e.id))u.els.push(structuredClone(e))});
      if(Array.isArray(u.artForms)&&!u.artForms.some(f=>f.mod==='dm'))(ru.artForms||[]).filter(f=>f.mod==='dm').forEach(f=>u.artForms.push(structuredClone(f)))}}
  // Повторяющиеся задачи (доработки 28.11.2026): шаг урока, подсказки вкладки «Повторы» и поля «Повтор», абзац статьи «Задачи» — у данных, сохранённых раньше
  if(!db.meta.tsKb168){db.meta.tsKb168=1;const R=db.ref,b=r.kbSteps||[],a=R.kbSteps;
    if(Array.isArray(a)&&!a.some(x=>x.id==='trep')){const x=b.find(y=>y.id==='trep'),i=a.findIndex(y=>y.id==='mtask');if(x)a.splice(i>=0?i+1:a.length,0,structuredClone(x))}
    const u=R.kbUi,ru=r.kbUi||{};if(u){[['tabs','tasks.series'],['fields','tk-rep'],['forms','Повтор']].forEach(([g,n])=>{u[g]=u[g]||{};if(!(n in u[g])&&ru[g]&&ru[g][n]!=null)u[g][n]=structuredClone(ru[g][n])})}
    const x=(R.kbArticles||[]).find(y=>y.id==='a13'),bx=(r.kbArticles||[]).find(y=>y.id==='a13');if(x&&bx&&/13\.7\. Чего пока нет/.test(x.html||''))x.html=x.html.replace(/<h4>13\.7\. Чего пока нет<\/h4><ul>.*?<\/ul>/,(bx.html.match(/<h4>13\.7\. Повторяющиеся задачи<\/h4><ul>.*?<\/ul>/)||[''])[0])}
  // Запросы администратору (доработки 28.11.2026): статья, шаг урока, подсказки экрана; прежние тексты о «Мои запросы» без уведомлений — из refDB.json
  if(!db.meta.rqKb169){db.meta.rqKb169=1;const R=db.ref;
    const add=(k,ids)=>{const a=R[k],b=r[k];if(!Array.isArray(a)||!Array.isArray(b))return;b.filter(x=>ids.includes(x.id)&&!a.some(y=>y.id===x.id)).forEach(x=>{const p=b[b.indexOf(x)-1],i=p?a.findIndex(y=>y.id===p.id):-1;a.splice(i>=0?i+1:a.length,0,structuredClone(x))})};
    add('kbSteps',['rqbug']);add('kbArticles',['a_rq']);
    [['a16','Отдельного уведомления об ответе нет'],['a_dm','ответ появится в «Мои запросы»'],['a19_3','ответ организация видит в «Мои запросы»']].forEach(([id,old])=>{const x=(R.kbArticles||[]).find(y=>y.id===id),bx=(r.kbArticles||[]).find(y=>y.id===id);if(x&&bx&&(x.html||'').includes(old))x.html=bx.html});
    const u=R.kbUi,ru=r.kbUi||{};if(u){if(u.forms)delete u.forms['Попросить шаблон'];
      [['mods',['reqs']],['tabs',['reqs.new','reqs.work','reqs.wait','reqs.closed','reqs.all']],['buttons',['Написать администратору','Взять в работу','Спросить у автора','Заметка','Ответить','Отозвать запрос','Добавить в справочник']],
       ['forms',['Задать вопрос','Сообщить об ошибке','Опечатка','Попросить добавить','Попросить добавить в справочник','Мои запросы']]].forEach(([g,ns])=>{u[g]=u[g]||{};ns.forEach(n=>{if(ru[g]&&ru[g][n]!=null)u[g][n]=structuredClone(ru[g][n])})})}}
  // Доработки 29.11.2026 (пункты 5–6): статья «Что такое Buhuchet.kg» первой в «Базе знаний», статьи Админки «Запросы», «Файлы», «Запуски»,
  // «Документация платформы»; «Материалы для пользователей» вместо «База знаний (содержимое)»; подсказки вкладок «Материалов» и «Документации»
  if(!db.meta.docs170){db.meta.docs170=1;const R=db.ref;
    // новая статья встаёт на своё место (после соседки из refDB, «Что такое Buhuchet.kg» — первой), даже если её уже добавили в конец
    {const a=R.kbArticles,b=r.kbArticles;if(Array.isArray(a)&&Array.isArray(b))b.filter(x=>['a_about','a19_7','a19_8','a19_9','a19_10'].includes(x.id)).forEach(x=>{const j=a.findIndex(y=>y.id===x.id);const cur=j>=0?a.splice(j,1)[0]:structuredClone(x);
      const p=b[b.indexOf(x)-1],i=p?a.findIndex(y=>y.id===p.id):-1;a.splice(!p?0:i>=0?i+1:a.length,0,cur)})}
    {const x=(R.kbArticles||[]).find(y=>y.id==='a_kbadm'),bx=(r.kbArticles||[]).find(y=>y.id==='a_kbadm');if(x&&bx&&(!x._ub||x._ub==='system')){x.t=bx.t;x.html=bx.html}}
    const u=R.kbUi,ru=r.kbUi||{};if(u){if(u.tabs)delete u.tabs['kbadm.shows'];if(u.rows)delete u.rows['kbadm.shows'];
      [['mods',['kbadm','tdocs','afiles','runs']],['tabs',['kbadm.steps','kbadm.video','kbadm.cppage',...['about','mods','tables','erd','enums','base','api'].map(t=>'tdocs.'+t)]],['rows',['kbadm.steps','tdocs.tables','tdocs.mods']]]
        .forEach(([g,ns])=>{u[g]=u[g]||{};ns.forEach(n=>{if(ru[g]&&ru[g][n]!=null)u[g][n]=structuredClone(ru[g][n])})})}}
  // v171 (доработки 29.11.2026, блок 5): статьи модулей в одном порядке разделов «Зачем», «Кто видит», «Вкладки», «Главные действия»,
  // «Связь с другими модулями», «Уроки и видео»; расширены «Учётные записи», «Локализация», «Телеграм». Статью, которую уже меняли в программе (_ua), не трогаем
  if(!db.meta.docs171){db.meta.docs171=1;const arts=db.ref.kbArticles||[];
    ['a6','a7','a8','a9','a10','a11','a12','a13','a14','a_dm','a15','a16','a17','a_kpi','a19_1','a19_4','a19_5'].forEach(id=>{const b=(r.kbArticles||[]).find(x=>x.id===id),i=arts.findIndex(x=>x.id===id);if(b&&i>=0&&!arts[i]._ua)arts[i]=structuredClone(b)})}
  // Ссылки на закон (доработки 30.11.2026): у данных, сохранённых раньше, — ссылки из refDB.json у записей без ссылок (по коду) и вкладка «Акты и редакции» в группе «Налоги и отчёты»
  if(!db.meta.law30){db.meta.law30=1;const R=db.ref,D=R.dictionaries||{},RD=r.dictionaries||{};
    // Правки треда «Налоги» 30.11.2026 (полис заранее всем ИП, роялти по кварталам — новый вид royq после roy, закон о статистике, № 322): записи, которые администратор не менял позже, — из refDB.json
    const fresh=(a,b,k)=>{if(!Array.isArray(a)||!Array.isArray(b))return;b.filter(x=>/^2026-11-30/.test(x._ua||'')).forEach(x=>{const i=a.findIndex(y=>y[k]===x[k]);
      if(i>=0){if((a[i]._ua||'')<'2026-11-30')a[i]=structuredClone(x)}else{const p=b[b.indexOf(x)-1],j=p?a.findIndex(y=>y[k]===p[k]):-1;a.splice(j>=0?j+1:a.length,0,structuredClone(x))}})};
    fresh(R.reportTypes,r.reportTypes,'id');fresh(R.taxes,r.taxes,'code');fresh((D.bases||{}).items,(RD.bases||{}).items,'code');
    // организация работала с роялти — квартальный вид для малого бизнеса подключается с теми же настройками
    const ot=db.organization&&db.organization.types;if(ot&&ot.roy&&ot.roy.on&&!ot.royq)ot.royq=structuredClone(ot.roy);
    const put=(a,b,k)=>{if(!Array.isArray(a)||!Array.isArray(b))return;const m=new Map(b.filter(x=>(x.law||[]).length).map(x=>[x[k],x.law]));a.forEach(x=>{if(x.law==null&&m.has(x[k]))x.law=structuredClone(m.get(x[k]))})};
    put(R.taxes,r.taxes,'code');put(R.reportTypes,r.reportTypes,'id');put(R.enRates,r.enRates,'code');put((D.regimes||{}).items,(RD.regimes||{}).items,'code');put((D.benefits||{}).items,(RD.benefits||{}).items,'code');
    const g=(R.dictGroups||[]).find(x=>x.group==='Налоги и отчёты'),bt=((r.dictGroups||[]).find(x=>x.group==='Налоги и отчёты')||{tabs:[]}).tabs.find(t=>t.tab==='Акты и редакции');
    if(g&&bt&&!g.tabs.some(t=>t.tab==='Акты и редакции')){const i=g.tabs.findIndex(t=>t.tab==='Налоги и ставки');g.tabs.splice(i>=0?i+1:g.tabs.length,0,structuredClone(bt))}}
  // v183 (просьба заказчика 03.12.2026: обучение по нынешнему экрану): статьи, шаги, облачка и показы из refDB.json —
  // только там, где администратор их ещё не менял (статья — по прежней дате изменения, шаг и облачко — по прежнему тексту, показ — по прежнему набору облачков)
  if(!db.meta.kb183){db.meta.kb183=1;const O={"arts": {"a1": null, "a5": "2026-11-17 18:00", "a17": "2026-11-29 12:00", "a8": "2026-11-29 15:00", "a15": "2026-11-29 12:00", "a16": "2026-11-29 12:00"}, "steps": {"profile": {"w": "Название, ИНН, адрес, руководитель и логотип попадают в документы и реквизиты."}, "remind": {"w": "За сколько дней до срока напоминать по умолчанию."}, "search": {"t": "Поиск в верхней панели и фильтры", "w": "Ищет по открытой вкладке и всем видимым столбцам."}, "stats": {"w": "Кнопка с графиком рядом с вкладками."}, "rtabs": {"t": "Посмотреть вкладки «На неделе», «Просрочено», «Ожидают подтверждения» и «Календарь»"}}, "shows": {"sh-profile": "Профиль организации|fields|Кнопка «Сохранить»", "sh-in": "«Принять деньги» в меню «…»", "sh-tdone": "Задача в списке|card", "sh-tconf": "plates|card", "sh-stats": "Кнопка «Статистика»|plates", "sh-cols": "«Столбцы»|Меню «Столбцы»", "sh-grp": "«Группировка»|Меню группировки", "sh-xls": "«В Excel»", "sh-bulk": "Галочки выбора|Панель массовых действий"}, "ui": {"xls": "Копирует все отфильтрованные записи с видимыми столбцами. Откройте Excel и вставьте их через Ctrl+V.", "stats": "Прячет и показывает плашки-итоги над списком. Сначала они скрыты, чтобы список был виден сразу; выбор запоминается в браузере."}};const R=db.ref;
    Object.entries(O.arts).forEach(([id,ua])=>{const a=(R.kbArticles||[]).findIndex(x=>x.id===id),b=(r.kbArticles||[]).find(x=>x.id===id);if(b&&a>=0&&(R.kbArticles[a]._ua||null)===ua)R.kbArticles[a]=structuredClone(b)});
    Object.entries(O.steps).forEach(([id,old])=>{const a=(R.kbSteps||[]).find(x=>x.id===id),b=(r.kbSteps||[]).find(x=>x.id===id);if(a&&b)Object.keys(old).forEach(k=>{if(a[k]===old[k])a[k]=b[k]})});
    const sig=h=>(h.items||[]).map(x=>String(x.t||x.auto||'')).join('|');
    Object.entries(O.shows).forEach(([id,old])=>{const i=(R.kbShows||[]).findIndex(x=>x.id===id),b=(r.kbShows||[]).find(x=>x.id===id);if(b&&i>=0&&sig(R.kbShows[i])===old)R.kbShows[i]=structuredClone(b)});
    const U=(R.kbUi||{}).ui,RU=(r.kbUi||{}).ui||{};if(U)Object.entries(O.ui).forEach(([k,old])=>{if(U[k]===old)U[k]=RU[k]})}
  // v185 (просьба заказчика 03.12.2026: новые уроки): шаги и показы календаря, «Ждут моих действий», «По месяцам», «Подробнее о виде» и «Повторы» —
  // у данных, сохранённых в браузере раньше, недостающие записи из refDB по коду; изменённое администратором не трогается
  if(!db.meta.kb185){db.meta.kb185=1;const R=db.ref;
    const add=(k,ids)=>{const a=R[k],b=r[k];if(!Array.isArray(a)||!Array.isArray(b))return;b.filter(x=>ids.includes(x.id)&&!a.some(y=>y.id===x.id)).forEach(x=>{const p=b[b.indexOf(x)-1],i=p?a.findIndex(y=>y.id===p.id):-1;a.splice(i>=0?i+1:a.length,0,structuredClone(x))})};
    add('kbSteps',['hcal','hact','rmon','rcal','rtype','tser','tcal']);add('kbShows',['sh-hcal','sh-hact','sh-rmon','sh-rcal','sh-rtype','sh-tser','sh-tcal'])}
  // Доработки 03.12.2026 (вкладка «На неделе» → «В этом месяце»): статьи a7, a8, a20, a21, шаг rtabs и описание вкладки из refDB.json — у данных, сохранённых в браузере раньше;
  // статья заменяется, только если её не менял администратор (отметка изменения прежняя), шаг — если название прежнее
  if(!db.meta.mon0312){db.meta.mon0312=1;const R=db.ref,A={a7:'2026-11-29 12:00',a8:'2026-12-03 12:00',a20:'2026-11-17 18:00',a21:null};
    Object.entries(A).forEach(([id,ua])=>{const a=(R.kbArticles||[]).findIndex(x=>x.id===id),b=(r.kbArticles||[]).find(x=>x.id===id);if(b&&a>=0&&(R.kbArticles[a]._ua||null)===ua)R.kbArticles[a]=structuredClone(b)});
    const a=(R.kbSteps||[]).find(x=>x.id==='rtabs'),b=(r.kbSteps||[]).find(x=>x.id==='rtabs');if(a&&b&&a.t==='Посмотреть вкладки «На неделе», «По месяцам», «Просрочено», «Ожидают подтверждения» и «Календарь»')a.t=b.t;
    const U=(R.kbUi||{}).tabs,RU=(r.kbUi||{}).tabs||{};if(U&&U['reports.week']==='Отчёты, которые нужно сдать или оплатить на этой неделе. С неё бухгалтер начинает день.')U['reports.week']=RU['reports.week']}
  // Доработки 03.12.2026, П3 (значок «?» вместо «Подробнее о виде» в окне отчёта): статья a8, шаг rtype и показ sh-rtype из refDB.json — если их не меняли
  if(!db.meta.qt0312){db.meta.qt0312=1;const R=db.ref;
    const a=(R.kbArticles||[]).findIndex(x=>x.id==='a8'),b=(r.kbArticles||[]).find(x=>x.id==='a8');if(b&&a>=0&&R.kbArticles[a]._ua==='2026-12-03 19:49')R.kbArticles[a]=structuredClone(b);
    const s0=(R.kbSteps||[]).find(x=>x.id==='rtype'),s1=(r.kbSteps||[]).find(x=>x.id==='rtype');
    if(s0&&s1){if(s0.t==='Открыть «Подробнее о виде» и ссылку на закон')s0.t=s1.t;if(s0.w==='В окне отчёта под названием — «Подробнее о виде»: описание вида, налоги и строка «Закон» со ссылкой на статью.')s0.w=s1.w}
    const h0=(R.kbShows||[]).find(x=>x.id==='sh-rtype'),h1=(r.kbShows||[]).find(x=>x.id==='sh-rtype');
    if(h0&&h1){const i0=(h0.items||[]).findIndex(x=>x.s==='#rc-type'&&x.t==='«Подробнее о виде»'),n=(h1.items||[]).find(x=>x.s==='#rc-type');if(i0>=0&&n)h0.items[i0]=structuredClone(n)}}
  // Доработки 03.12.2026, часть Б, блок 2: новое право «Массово изменять параметры контрагентов» — после «Отправлять в архив…»; заранее только у владельца
  if(!db.meta.bulk0312){db.meta.bulk0312=1;const ps=db.ref.permissions,np=(r.permissions||[]).find(x=>x.id==='cpBulk');
    if(Array.isArray(ps)&&np&&!ps.some(x=>x.id==='cpBulk')){const i=ps.findIndex(x=>x.id==='cpArchive');ps.splice(i<0?ps.length:i+1,0,structuredClone(np))}
    const ow=(db.roles||[]).find(x=>x.id==='owner');if(ow&&Array.isArray(ow.perms)&&!ow.perms.includes('cpBulk'))ow.perms.push('cpBulk')}
  // Доработки 04.12.2026 (сдача только после суммы к уплате): статьи a2, a8, a21, шаг submit и подсказки «Отметить сданным» из refDB.json — если их не меняли
  if(!db.meta.sum0412){db.meta.sum0412=1;const R=db.ref,A={a2:'2026-11-17 18:00',a8:'2026-12-03 22:38',a21:'2026-12-03 19:49'};
    Object.entries(A).forEach(([id,ua])=>{const a=(R.kbArticles||[]).findIndex(x=>x.id===id),b=(r.kbArticles||[]).find(x=>x.id===id);if(b&&a>=0&&(R.kbArticles[a]._ua||null)===ua)R.kbArticles[a]=structuredClone(b)});
    const s0=(R.kbSteps||[]).find(x=>x.id==='submit'),s1=(r.kbSteps||[]).find(x=>x.id==='submit');if(s0&&s1&&s0.w==='Нажмите следующий шаг на шкале статуса.')s0.w=s1.w;
    const U=R.kbUi||{},RU=r.kbUi||{},k='Отметить сданным';
    if(U.buttons&&U.buttons[k]==='Ставит статус «Сдан»: укажите дату сдачи, сумму к уплате и при необходимости приложите файл.'&&RU.buttons)U.buttons[k]=RU.buttons[k];
    if(U.acts&&U.acts[k]==='Ставит статус «Сдан»: дата, сумма к уплате, файл.'&&RU.acts)U.acts[k]=RU.acts[k]}
  // Доработки 04.12.2026 (взнос ИП за себя): вкладка «Среднемесячная зарплата» в группах справочников и статья a8 — из refDB.json, если их не меняли
  if(!db.meta.ips0412){db.meta.ips0412=1;const R=db.ref;
    const g=(R.dictGroups||[]).find(x=>x.group==='Налоги и отчёты'),rg=(r.dictGroups||[]).find(x=>x.group==='Налоги и отчёты'),nt=rg&&rg.tabs.find(x=>x.tab==='Среднемесячная зарплата');
    if(g&&nt&&!g.tabs.some(x=>x.tab===nt.tab)){const i=g.tabs.findIndex(x=>x.tab==='Акты и редакции');g.tabs.splice(i<0?g.tabs.length:i+1,0,structuredClone(nt))}
    const a=(R.kbArticles||[]).findIndex(x=>x.id==='a8'),b=(r.kbArticles||[]).find(x=>x.id==='a8');if(b&&a>=0&&R.kbArticles[a]._ua==='2026-12-04 10:56')R.kbArticles[a]=structuredClone(b)}
  // Доработки 05.12.2026 (снятие отчёта — вопрос об уже созданных отчётах): статья a8 из refDB.json, если её не меняли
  if(!db.meta.drop0512){db.meta.drop0512=1;const R=db.ref,a=(R.kbArticles||[]).findIndex(x=>x.id==='a8'),b=(r.kbArticles||[]).find(x=>x.id==='a8');if(b&&a>=0&&R.kbArticles[a]._ua==='2026-12-04 19:30')R.kbArticles[a]=structuredClone(b)}
  // Доработки 05.12.2026 (обязательный файл при оплате налога): статьи a7, a9 (и a8 — уточнённые версии при снятии отчёта) из refDB.json, если их не меняли
  if(!db.meta.payf0512){db.meta.payf0512=1;const R=db.ref;[['a7','2026-12-03 19:49'],['a9','2026-11-29 12:00'],['a8','2026-12-05 14:10']].forEach(([id,u])=>{const a=(R.kbArticles||[]).findIndex(x=>x.id===id),b=(r.kbArticles||[]).find(x=>x.id===id);if(b&&a>=0&&R.kbArticles[a]._ua===u)R.kbArticles[a]=structuredClone(b)})}
  // Доработки 05.12.2026 (отчёты: линия шагов, ссылка на оплату, быстрые кнопки, массовое «Не требуется»): статьи a5, a8, a9 и показы sh-submit, sh-accept, sh-pay из refDB.json, если их не меняли
  if(!db.meta.line0512){db.meta.line0512=1;const R=db.ref;[['a5','2026-12-03 12:00'],['a8','2026-12-05 15:30'],['a9','2026-12-05 15:30']].forEach(([id,u])=>{const a=(R.kbArticles||[]).findIndex(x=>x.id===id),b=(r.kbArticles||[]).find(x=>x.id===id);if(b&&a>=0&&R.kbArticles[a]._ua===u)R.kbArticles[a]=structuredClone(b)});
    ['sh-submit','sh-accept','sh-pay'].forEach(id=>{const a=(R.kbShows||[]).findIndex(x=>x.id===id),b=(r.kbShows||[]).find(x=>x.id===id);if(b&&a>=0&&(JSON.stringify(R.kbShows[a]).includes('#rc-main')||(id==='sh-pay'&&(R.kbShows[a].items||[]).some(x=>x.ctx==='cmenu'))))R.kbShows[a]=structuredClone(b)})}
  // Доработки 05.12.2026 (замечания к v195: кнопки шагов в плитках сумм карточки, массовая смена ответственного): статьи a8, a9 и показы sh-submit, sh-pay из refDB.json, если их не меняли
  if(!db.meta.tiles0512){db.meta.tiles0512=1;const R=db.ref;[['a8','2026-12-06 00:30'],['a9','2026-12-06 00:30']].forEach(([id,u])=>{const a=(R.kbArticles||[]).findIndex(x=>x.id===id),b=(r.kbArticles||[]).find(x=>x.id===id);if(b&&a>=0&&R.kbArticles[a]._ua===u)R.kbArticles[a]=structuredClone(b)});
    ['sh-submit','sh-pay'].forEach(id=>{const a=(R.kbShows||[]).findIndex(x=>x.id===id),b=(r.kbShows||[]).find(x=>x.id===id);if(b&&a>=0&&/линией шагов|На линии шагов|у шага «Оплата»/.test(JSON.stringify(R.kbShows[a])))R.kbShows[a]=structuredClone(b)})}
  // Исправления по аудиту 06.12.2026 (ТЗ ed315): П11 — стоимость проекта 0 становится «не задана»; П7 — у прежних списаний в бонус получатель фиксируется; П5 — шаблон «Укажите сумму к уплате»
  if(!db.meta.audit0612){db.meta.audit0612=1;(db.projects||[]).forEach(p=>{if(p.plan===0)p.plan=null});
    const cr=Object.fromEntries((db.contractors||[]).map(c=>[c.id,c.resp]));(db.moneyOps||[]).forEach(o=>{if(o.kind==='bonus'&&!o.bonusTo){const to=o.holder&&o.holder!=='org'?o.holder:cr[o.cp];if(to)o.bonusTo=to}});
    ['messageTemplates','templateNotes'].forEach(k=>{const x=db.ref&&db.ref[k];if(x&&r[k]&&x.tgNoSum==null&&r[k].tgNoSum!=null)x.tgNoSum=r[k].tgNoSum})}
  // Оплаты за обслуживание 2025 года без ставки 2025 года: ставка с первого оплаченного месяца, первый месяц — по правилу «первый месяц» (v197; иначе по правилу v196 весь год уходит в аванс)
  if(!db.meta.fee2025){db.meta.fee2025=1;const F=(db.feePayments||[]).filter(f=>!f.del&&f.month&&f.month<'2026-01'&&!(f.alloc&&f.alloc.length));
    (db.contractors||[]).forEach(c=>{if(c.kind==='oneoff'||!c.tariffs||c.tariffs.some(t=>t.from<'2026-01'))return;const mine=F.filter(f=>f.cp===c.id);if(!mine.length)return;
      const by={};mine.forEach(f=>{by[f.month]=(by[f.month]||0)+f.amount});const ms=Object.keys(by).sort(),first=ms[0];const cnt={};ms.forEach(m=>{cnt[by[m]]=(cnt[by[m]]||0)+1});
      const amt=+Object.keys(cnt).sort((a,b)=>cnt[b]-cnt[a])[0];c.tariffs.unshift({amount:amt,from:first,by:'e1',at:first+'-01',note:'Ставка на 2025 год',per:'M'});
      if(first===c.start.slice(0,7)&&c.start.slice(8)!=='01'&&c.first==='prorate'){const days=new Date(+first.slice(0,4),+first.slice(5,7),0).getDate(),left=days-(+c.start.slice(8))+1,pr=Math.round(amt*left/days);mine.filter(f=>f.month===first).forEach((f,i)=>{f.amount=i?0:pr});by[first]=pr}
      c.feePaid=c.feePaid||{};ms.forEach(m=>{c.feePaid[m]=by[m]})})}
  // Витрина «Должники» (dt07): аванс за обслуживание закрывает долг месяцев по порядку, как в карточке (П3, v199); шаблон, который меняли, не трогаем
  if(!db.meta.dm0712){db.meta.dm0712=1;const n=(r.dmTemplates||[]).find(x=>x.id==='dt07'),o=((db.ref&&db.ref.dmTemplates)||[]).find(x=>x.id==='dt07'&&x.src==='system');
    if(n&&o&&!/surplus/.test(o.sql)&&(o.hist||[]).every(h=>h.who==='system')){o.sql=n.sql;(o.hist=o.hist||[]).push(structuredClone(n.hist[n.hist.length-1]))}}
  // Витрина «Выручка» (dt09) и «Проекты и разовые услуги» (dt10): возврат по проекту уменьшает полученное (П9, v200); шаблон, который меняли, не трогаем
  if(!db.meta.dm0712b){db.meta.dm0712b=1;['dt09','dt10'].forEach(id=>{const n=(r.dmTemplates||[]).find(x=>x.id===id),o=((db.ref&&db.ref.dmTemplates)||[]).find(x=>x.id===id&&x.src==='system');
    if(n&&o&&!/back THEN/.test(o.sql)&&(o.hist||[]).every(h=>h.who==='system')){o.sql=n.sql;(o.hist=o.hist||[]).push(structuredClone(n.hist[n.hist.length-1]))}})}
  // Места учёта (доработки 11.12.2026, П4; просьба заказчика 12.12.2026): столбец «Место учёта (УГНС)» в системных шаблонах dt02/dt03, если их не меняли
  if(!db.meta.dmPl1212){db.meta.dmPl1212=1;['dt02','dt03'].forEach(id=>{const n=(r.dmTemplates||[]).find(x=>x.id===id),o=((db.ref&&db.ref.dmTemplates)||[]).find(x=>x.id===id&&x.src==='system');
    if(n&&o&&!(o.cols||[]).some(c=>c.k==='place')&&(o.hist||[]).every(h=>h.who==='system')){o.sql=n.sql;o.cols=structuredClone(n.cols);(o.hist=o.hist||[]).push(structuredClone(n.hist[n.hist.length-1]))}})}
  // Демо-версия для сайта работает в песочнице: без хранилища браузера, правки гостя пропадают при обновлении (Н-26, решение заказчика 07.12.2026); тексты, которые меняли, не трогаем
  if(!db.meta.demoSbx){db.meta.demoSbx=1;const l=(db.ref&&db.ref.localization)||[],rl=r.localization||[],old={"land.faq.7.a": "Да. «Посмотреть на демо-организацию» открывает программу с выдуманными данными прямо в браузере. Всё, что вы введёте, остаётся только у вас.", "land.demo.strip": "Демо-версия: данные выдуманные, всё работает только в вашем браузере", "land.demo.box.sub": "Данные выдуманные и хранятся только в этом браузере. «Войти как» показывает программу глазами другой роли."};
    Object.keys(old).forEach(k=>{const o=l.find(x=>x.key===k),n=rl.find(x=>x.key===k);if(o&&n&&o.ru===old[k])Object.assign(o,{ru:n.ru,_ua:n._ua,_ub:n._ub})})}
  // Доработки 10.12.2026 (параметры оплаты), блок 4: в демо — контрагенты без ставки (для «Указать» и плашки «Без стоимости обслуживания») и с началом обслуживания раньше заведения в программе
  if(!db.meta.fee1012){db.meta.fee1012=1;const dd=DBSRC.demo&&DBSRC.demo.db;if(db.meta.mode!=='empty'&&dd&&db.contractors&&db.contractors.some(c=>c.id===28&&c.inn==='00087705918135'))
    [31,32,33].forEach(id=>{const n=(dd.contractors||[]).find(x=>x.id===id);if(n&&!db.contractors.some(x=>x.id===id||x.inn===n.inn)){db.contractors.push(structuredClone(n));(db.history=db.history||[]).push(...(dd.history||[]).filter(h=>h.ent==='cp'&&h.id===id).map(h=>structuredClone(h)))}})}
  // Доработки 19.12.2026 (ТЗ ed355): срок в днях у патента и полиса (П6), основание «Импорт из третьих стран» (П10), право «Управлять папками» (П9),
  // подпись команды «Мои подключения» (П8), тексты заявки с фото (П11) — тексты, которые меняли, не трогаем; в демо — подключение контрагента к Telegram владельца и две свои папки
  if(!db.meta.p1912){db.meta.p1912=1;const R=db.ref;
    (R.reportTypes||[]).forEach(t=>{if((t.id==='pat'||t.id==='socip')&&t.perDays==null)t.perDays=true});
    const bs=R.dictionaries&&R.dictionaries.bases&&R.dictionaries.bases.items,nb=(((r.dictionaries||{}).bases||{}).items||[]).find(x=>x.code==='importOther');
    if(Array.isArray(bs)&&nb&&!bs.some(x=>x.code==='importOther')){const i=bs.findIndex(x=>x.code==='importEAEU');bs.splice(i<0?bs.length:i+1,0,structuredClone(nb))}
    const ps=R.permissions,np=(r.permissions||[]).find(x=>x.id==='filesFolders');
    if(Array.isArray(ps)&&np&&!ps.some(x=>x.id==='filesFolders')){const i=ps.findIndex(x=>x.id==='filesDelete');ps.splice(i<0?ps.length:i+1,0,structuredClone(np))}
    const ow=(db.roles||[]).find(x=>x.id==='owner');if(ow&&Array.isArray(ow.perms)&&!ow.perms.includes('filesFolders'))ow.perms.push('filesFolders');
    ['messageTemplates','templateNotes'].forEach(k=>{const a=R[k];if(a&&r[k]&&a.tgCmdLinks==null&&r[k].tgCmdLinks!=null)a.tgCmdLinks=r[k].tgCmdLinks});
    const l=R.localization;if(Array.isArray(l)){const rl=r.localization||[];rl.forEach((x,i)=>{if(l.some(y=>y.key===x.key))return;let j=-1;for(let k=i-1;k>=0&&j<0;k--)j=l.findIndex(y=>y.key===rl[k].key);l.splice(j<0?l.length:j+1,0,structuredClone(x))});
      const old={'land.f.doc.hint':'PDF до 20 МБ','land.e.pdf':'Только PDF'};l.forEach(x=>{if(old[x.key]!=null&&x.ru===old[x.key]){const n=rl.find(y=>y.key===x.key);if(n)Object.assign(x,{ru:n.ru,_ua:n._ua,_ub:n._ub})}})}
    const dd=DBSRC.demo&&DBSRC.demo.db;if(db.meta.mode!=='empty'&&dd&&db.organization){const c=(db.contractors||[]).find(x=>x.id===2),n=((dd.contractors||[]).find(x=>x.id===2)||{}).tgs||[],t=n.find(x=>x.tg==='@erkin_s');
      if(c&&t&&!(c.tgs||[]).some(x=>x.tg==='@erkin_s'||x.id===t.id))(c.tgs=c.tgs||[]).push(structuredClone(t));
      if(!db.organization.folders&&dd.organization&&dd.organization.folders)db.organization.folders=structuredClone(dd.organization.folders);
      // прежнее текстовое поле folder у загруженных вручную (не использовалось) — в свою папку с тем же названием
      (db.files||[]).forEach(f=>{if(typeof f.folder!=='string')return;const x=(db.organization.folders||[]).find(y=>y.name===f.folder);if(x&&!f.fold)f.fold=x.id;delete f.folder})}}
  // Доработки 20.12.2026 (ТЗ ed359): права «Управлять сайтом организации» и «Работать с обращениями с сайта», шаблоны сообщений сайта, раздел «Сообщения» страницы контрагента (сначала включён);
  // в демо — функция «Сайт организации», почта организации, сайт-образец и сводки сайтов других организаций для Админки
  if(!db.meta.p2012){db.meta.p2012=1;const R=db.ref;
    const ps=R.permissions;[['siteEdit','org'],['siteAppeals','cpPage']].forEach(([id,after])=>{const np=(r.permissions||[]).find(x=>x.id===id);if(Array.isArray(ps)&&np&&!ps.some(x=>x.id===id)){const i=ps.findIndex(x=>x.id===after);ps.splice(i<0?ps.length:i+1,0,structuredClone(np))}});
    const ow=(db.roles||[]).find(x=>x.id==='owner');if(ow&&Array.isArray(ow.perms))['siteEdit','siteAppeals'].forEach(p=>{if(!ow.perms.includes(p))ow.perms.push(p)});
    ['messageTemplates','templateNotes'].forEach(k=>{const a=R[k];if(a&&r[k])Object.keys(r[k]).forEach(t=>{if(/^(tgSite|tgCpMsg|waSite)/.test(t)&&a[t]==null)a[t]=r[k][t]})});
    const o=db.organization;if(o&&Array.isArray(o.pageSec)&&!o.pageSec.includes('msg'))o.pageSec.push('msg');
    const dd=DBSRC.demo&&DBSRC.demo.db;if(db.meta.mode!=='empty'&&dd&&o&&dd.organization){if(o.features&&o.features.site==null)o.features.site=!!dd.organization.features.site;if(!o.email&&dd.organization.email)o.email=dd.organization.email;if(!o.site&&dd.organization.site)o.site=structuredClone(dd.organization.site);
      (db.platformOrgs||[]).forEach(p=>{const f=(dd.platformOrgs||[]).find(x=>x.id===p.id);if(f&&f.site&&!p.site)p.site=structuredClone(f.site)})}}
  // Замечания к v212 (20.12.2026): 16 шаблонов сайта с сеткой рядов, темы «светлая / белая / тёмная / тёплая тёмная»; в демо — новый сайт-образец; свои шаблоны администратора остаются
  if(!db.meta.p2012b){db.meta.p2012b=1;const R=db.ref,nt=r.siteTemplates||[];if(Array.isArray(R.siteTemplates)){const ids=new Set(nt.map(t=>t.id)),own=R.siteTemplates.filter(t=>!ids.has(t.id));R.siteTemplates.length=0;R.siteTemplates.push(...structuredClone(nt),...own)}
    const o=db.organization,dd=DBSRC.demo&&DBSRC.demo.db,fix=sn=>{if(sn&&sn.theme&&!sn.theme.mode){sn.theme.mode=sn.theme.dark?'dark':'white';delete sn.theme.dark}};
    if(o&&o.site){if(db.meta.mode!=='empty'&&dd&&dd.organization&&dd.organization.site&&!o.site.v213)o.site=structuredClone(dd.organization.site);else{fix(o.site.draft);fix(o.site.pub);(o.site.vers||[]).forEach(fix)}}}
  // Доработки 20.12.2026 (ТЗ ed365): налоги — срочные правки до 01.01.2027 (патч налогового консультанта tz/data/taxes-patch-2026-12-20.json): календарь по Трудовому кодексу,
  // ранние сроки ЕНД и финотчётности, «до начала месяца» (месяц −1), предел взносов и ставки общепита по датам; запись, изменённую в Админке (другая отметка изменения), не трогаем;
  // сроки несданных отчётов пересчитываются по действующему правилу после загрузки данных (dueFix в start.js)
  if(!db.meta.tax2012){db.meta.tax2012=1;const R=db.ref,H=R.holidays,rh=r.holidays||{};
    if(H&&typeof H==='object'){['02-23','04-07','11-07','11-08'].forEach(k=>{if(H[k]!=null&&rh[k]==null)delete H[k]});['01-02','01-03','01-04','01-05','01-06','05-02','05-03','05-04','05-06','05-07','05-08','2027-01-27'].forEach(k=>{if(H[k]==null&&rh[k]!=null)H[k]=rh[k]})}
    const dict=(o,k)=>((o&&o.dictionaries&&o.dictionaries[k])||{}).items;
    const upd=(a,b,key,ids)=>{if(!Array.isArray(a)||!Array.isArray(b))return;ids.forEach(id=>{const n=b.find(x=>x[key]===id),i=a.findIndex(x=>x[key]===id);if(n&&i>=0&&(a[i]._ua||'')===(n._ua||''))a[i]=structuredClone(n)})};
    upd(R.reportTypes,r.reportTypes,'id',['endo','endi','npa','fin','tf1q','tur1q','pkid','gam','pat','patw','soc']);
    upd(R.taxes,r.taxes,'code',['НАЛ-02','НАЛ-03','НАЛ-14','ПЛТ-01','ПЛТ-04']);upd(R.enRates,r.enRates,'code',['ЕНС-12']);
    upd(dict(R,'benefits'),dict(r,'benefits'),'code',['ЛЬГ-04','ЛЬГ-31']);upd(dict(R,'forms'),dict(r,'forms'),'code',['ФС-02']);upd(dict(R,'organs'),dict(r,'organs'),'code',['ОРГ-11']);
    db.meta.dueFix='срочные налоговые правки 20.12.2026: календарь и сроки видов'}
  // Производственный календарь (23.12.2026, v215): сверка с приказами Минтруда на 2026 и 2027 годы — переноса 09.03.2026 и рабочей субботы 14.03.2026 в приказе нет;
  // статьи «Справочники» и «Справочники платформы» обновляем, если администратор их не менял
  if(!db.meta.cal2312){db.meta.cal2312=1;const R=db.ref,H=R.holidays,W=R.workingSaturdays;if(H){if(H['2026-03-09']==='Перенос: 8 марта')delete H['2026-03-09'];if(/^День голосования/.test(H['2027-01-27']||''))H['2027-01-27']=(r.holidays||{})['2027-01-27']||H['2027-01-27']}
    if(Array.isArray(W)&&W.includes('2026-03-14'))W.splice(W.indexOf('2026-03-14'),1);
    // Налоги, ред. 4 патча 20.12.2026: импорт из ЕАЭС — срок с нерабочего дня переносится (НК ст. 18 ч. 6)
    [['reportTypes','id','imp','2026-10-25 10:31'],['taxes','code','НАЛ-07','2026-10-18 09:54']].forEach(([k,f,v,ua])=>{const n=(r[k]||[]).find(x=>x[f]===v),i=(R[k]||[]).findIndex(x=>x[f]===v);if(n&&i>=0&&R[k][i]._ua===ua)R[k][i]=structuredClone(n)});
    ['a16','a19_3'].forEach(id=>{const n=(r.kbArticles||[]).find(x=>x.id===id),i=(R.kbArticles||[]).findIndex(x=>x.id===id);if(n&&i>=0&&(!R.kbArticles[i]._ub||R.kbArticles[i]._ub==='admin'))R.kbArticles[i]=structuredClone(n)});
    if(!db.meta.dueFix)db.meta.dueFix='производственный календарь 2026 и 2027 годов по приказам Минтруда'}
  // Решение заказчика 23.12.2026: всё после v214 — одна версия 215. В сохранённых копиях новости v216–v218 сводим в v215; прочитанное и строки колокольчика по ним убираем,
  // чтобы сводная новость и будущая v216 показались как новые. Новость, созданную администратором самим, не трогаем
  if(!db.meta.one215){db.meta.one215=1;const N=db.ref.news,ids=['v215','v216','v217','v218'];if(Array.isArray(N)&&N.length){
    const i=N.findIndex(n=>n.id==='v215'),keep=N.filter(n=>!ids.includes(n.id)||n._cb!=='admin'),nw=(r.news||[]).filter(n=>['v215','v216'].includes(n.id)&&!keep.some(k=>k.id===n.id)).map(x=>structuredClone(x));
    N.length=0;N.push(...keep);N.splice(i<0?N.length:Math.min(i,N.length),0,...nw);
    Object.keys(db.newsRead||{}).forEach(u=>{if(Array.isArray(db.newsRead[u]))db.newsRead[u]=db.newsRead[u].filter(x=>!ids.includes(x))});
    ['bell'].forEach(k=>{if(Array.isArray(db[k]))db[k]=db[k].filter(x=>!(x&&x.ev==='news'&&x.open&&ids.includes(x.open.id)))})}}
  // Версия 216, 23.12.2026: разделы с тайм-кодами и субтитры видео; «8 вопросов» опросника → «не больше 10». Правленное администратором не трогаем
  if(!db.meta.vid216){db.meta.vid216=1;const R=db.ref,mine=x=>x._ub&&!['admin','system'].includes(x._ub);
    (r.videos||[]).forEach(n=>{const v=(R.videos||[]).find(x=>x.id===n.id);if(v&&n.chapters&&!v.chapters&&!v.cues&&v._ua===n._ua){v.chapters=structuredClone(n.chapters);v.cues=structuredClone(n.cues)}});
    ['a17','a21','a_kbadm','a_kb'].forEach(id=>{const n=(r.kbArticles||[]).find(x=>x.id===id),i=(R.kbArticles||[]).findIndex(x=>x.id===id);if(n&&i>=0&&!mine(R.kbArticles[i])&&R.kbArticles[i]._ua===n._ua)R.kbArticles[i]=structuredClone(n)});
    const p=(R.kbSteps||[]).find(x=>x.id==='policy'),pn=(r.kbSteps||[]).find(x=>x.id==='policy');if(p&&pn&&/^Ответьте на 8 вопросов/.test(p.w||''))p.w=pn.w;
    const h=(R.kbShows||[]).find(x=>x.id==='sh-policy'),hn=(r.kbShows||[]).find(x=>x.id==='sh-policy');if(h&&hn&&h.items&&h.items[0]&&/^8 вопросов/.test(h.items[0].x||''))h.items[0].x=hn.items[0].x}
  // Версия 216, 24.12.2026: субтитры видео включаются переключателем
  if(!db.meta.vid217){db.meta.vid217=1;const a=(db.ref.kbArticles||[]).find(x=>x.id==='a_kb');if(a&&a.html)a.html=a.html.replace('сами субтитры под картинкой можно выключить','чтобы субтитры шли под картинкой, включите переключатель «Субтитры» в панели плеера')}
  // Решение заказчика 24.12.2026: видео и переключатель субтитров — одна версия 216. В сохранённых копиях новости v216–v218 заменяем сводной v216 и черновиком v217;
  // прочитанное и строки колокольчика по ним убираем. Новость, созданную администратором самим, не трогаем
  if(!db.meta.one216){db.meta.one216=1;const N=db.ref.news,ids=['v216','v217','v218'];if(Array.isArray(N)&&N.length){
    const i=N.findIndex(n=>ids.includes(n.id)&&n._cb==='admin'),keep=N.filter(n=>!ids.includes(n.id)||n._cb!=='admin'),nw=(r.news||[]).filter(n=>ids.includes(n.id)&&!keep.some(k=>k.id===n.id)).map(x=>structuredClone(x));
    N.length=0;N.push(...keep);N.splice(i<0?N.length:Math.min(i,N.length),0,...nw);
    Object.keys(db.newsRead||{}).forEach(u=>{if(Array.isArray(db.newsRead[u]))db.newsRead[u]=db.newsRead[u].filter(x=>!ids.includes(x))});
    if(Array.isArray(db.bell))db.bell=db.bell.filter(x=>!(x&&x.ev==='news'&&x.open&&ids.includes(x.open.id)))}}
  // Версия 217 (решение заказчика 24.12.2026: актуализация инструкций): статьи, подсказки, уроки и показы из refDB.json, девять новых уроков —
  // у данных, сохранённых в браузере раньше; изменённое администратором не трогаем (сверка с прежними датой, текстом и набором облачков)
  if(!db.meta.inst217){db.meta.inst217=1;const R=db.ref,O={"arts": {"a_about": null, "a2": "2026-12-04 10:56", "a3": "2026-10-22 23:30", "a4": "2026-11-01 21:00", "a5": "2026-12-06 00:30", "a6": "2026-11-29 20:15", "a7": "2026-12-05 15:30", "a8": "2026-12-06 01:10", "a9": "2026-12-06 01:10", "a10": "2026-11-29 12:00", "a11": "2026-11-29 12:00", "a14": "2026-11-29 12:00", "a_dm": "2026-11-29 12:00", "a17": "2026-12-03 12:00", "a_site": "2026-12-20 20:20", "a18": null, "a19_2": "2026-12-22 17:30", "a19_3": "2026-12-23 12:00", "a19_6": null, "a20": "2026-12-03 19:49", "a21": "2026-12-04 10:56", "a22": "2026-11-17 18:00", "a23": "2026-11-17 18:00", "a_kpi": "2026-11-29 12:00"}, "steps": {"dmxl": "Выделите ячейки мышью или с Shift — внизу количество, сумма и среднее; Ctrl+C копирует их для вставки в Excel. Значения не правятся.", "feepause": "Вкладка «Обслуживание» в карточке контрагента.", "settings": "«Сегодня» и время напоминаний в Telegram считаются по этим настройкам.", "tariff": "Журнал тарифов: ежемесячно или ежегодно, изменения — с 1-го числа."}, "shows": {"sh-bulk": "Галочки выбора|Панель массовых действий|Меню «⋯»", "sh-cols": "«Столбцы»|Меню «Столбцы»|Меню «⋯»", "sh-cppage": "Блок «Страница контрагента»|Кнопки страницы|Сразу многим", "sh-dmxl": "Строк и время|Таблица «как в Excel»|Строка состояния|Фильтр столбца|«В Excel»", "sh-in": "Кнопка «Принять деньги»|«Принять деньги» в меню «…»", "sh-kcard": "boxes", "sh-pay": "«Отметить оплаченным»|То же в карточке", "sh-resp": "Плашка «Без ответственного»|«Сменить ответственного» в меню «…»|Ответственный в карточке|Несколько сразу", "sh-settings": "fields|Кнопка «Сохранить настройки»", "sh-tariff": "boxes|Кнопка «Новая ставка»", "sh-ver": "«Создать уточнённый»|То же в карточке"}, "ui": {"fields": {"og-slug": {"n": "Адрес страницы организации", "req": 1, "x": "Короткое латинское имя организации в ссылках на страницы контрагентов: www.buhuchet.kg/<адрес>/inn/<ИНН>. 3–30 символов: строчные латинские буквы, цифры и дефис, уникально на платформе. При смене отправленные ссылки перестают открываться."}, "tf-from": {"n": "Действует с месяца", "req": 1, "x": "С какого месяца действует ставка: новая ставка начинает действовать с 1-го числа, прошлые начисления не меняются."}, "tf-why": null}, "boxes": {"Журнал тарифов": "Стоимость обслуживания по периодам: новая ставка действует с 1-го числа выбранного месяца.", "Начисления и оплаты": "Начисления за обслуживание по месяцам и оплаты, которые их закрыли.", "Страница контрагента": "Ссылка и код из 6 цифр, по которым контрагент без входа смотрит свои отчёты, показатели и оплату за обслуживание. Здесь же «Включить», «Сменить код», «Выключить» и разделы страницы.", "Внешний доступ по API": null, "Дашборды по ссылке": null}, "tabs": {"org.settings": "Часовой пояс, роль по умолчанию для новых сотрудников, Telegram-напоминания и хранилище файлов.", "dm.out": "Отчёт по шаблону сразу на экране: выберите шаблон и параметры, нажмите «Показать». Таблица как в Excel: выделение, сумма и среднее, сортировка, фильтры, «В Excel». Значения не правятся.", "dm.tpl": "Каталог готовых отчётов по модулям: описание и параметры. «Показать» открывает отчёт во «Выводе», «Выпустить токен» — ключ для внешней программы. В Админке — список шаблонов и редактор на SQL.", "home.act": null, "cps.appeals": null, "reports.months": null, "kpi.grid": null, "files.all": null, "files.sent": null, "dm.lnk": null, "dm.con": null, "org.site": null, "org.sub": null, "kb.video": null, "kb.vviews": null, "orgs.list": null, "orgs.act": null, "orgs.leads": null, "orgs.sites": null, "orgs.subs": null, "afiles.store": null, "afiles.all": null, "afiles.check": null, "pdicts.acts": null, "pdicts.smz": null, "pdicts.bik": null, "runs.jobs": null, "runs.runs": null}, "features": {"site": null, "cppage": {"benefit": "Контрагент сам смотрит свои отчёты и сроки, показатели и оплату за обслуживание по ссылке с кодом — без входа в программу.", "art": "a7", "g": "cps"}}, "acts": {"Без обслуживания в этом месяце": null, "Вернуть обслуживание за этот месяц": null, "Своя сумма за этот месяц": null, "Изменить свою сумму": null, "Вернуть сумму по ставке": null, "Переместить в папку": null}, "buttons": {"Новая ставка": null, "Месяцы без обслуживания": null, "Добавить место учёта": null}, "addItems": {"Ссылка": null}, "ctabs": {"Обслуживание": "Журнал тарифов, начисления и оплаты за обслуживание, пауза начислений.", "Файлы": "Все файлы контрагента из отчётов, оплат, задач и проектов."}, "forms": {"Новая ссылка на дашборд": null, "Добавить место учёта": null, "Месяцы без обслуживания": null, "Новый шаблон": "Слева запрос — один SELECT с параметрами :month, :date_from; справа параметры и столбцы, сбоку — таблицы и поля из «Технической документации». «Проверить» показывает первые 100 строк, «Опубликовать» — после успешной проверки."}, "add": {"dm": "Выпускает API-токен или отправляет администратору платформы просьбу о новом шаблоне; в Админке — новый шаблон или свой токен."}}},mine=x=>x._ub&&!['admin','system'].includes(x._ub),eq=(a,b)=>JSON.stringify(a==null?null:a)===JSON.stringify(b==null?null:b);
    Object.entries(O.arts).forEach(([id,ua])=>{const i=(R.kbArticles||[]).findIndex(x=>x.id===id),n=(r.kbArticles||[]).find(x=>x.id===id);if(n&&i>=0&&!mine(R.kbArticles[i])&&(R.kbArticles[i]._ua||null)===ua)R.kbArticles[i]=structuredClone(n)});
    Object.entries(O.steps).forEach(([id,w])=>{const a=(R.kbSteps||[]).find(x=>x.id===id),n=(r.kbSteps||[]).find(x=>x.id===id);if(a&&n&&a.w===w)a.w=n.w});
    const sig=h=>(h.items||[]).map(x=>String(x.t||x.auto||'')).join('|');
    Object.entries(O.shows).forEach(([id,s])=>{const i=(R.kbShows||[]).findIndex(x=>x.id===id),n=(r.kbShows||[]).find(x=>x.id===id);if(n&&i>=0&&!R.kbShows[i]._ua&&sig(R.kbShows[i])===s)R.kbShows[i]=structuredClone(n)});
    const add=(k,ids)=>{const a=R[k],b=r[k];if(!Array.isArray(a)||!Array.isArray(b))return;b.filter(x=>ids.includes(x.id)&&!a.some(y=>y.id===x.id)).forEach(x=>{const p=b[b.indexOf(x)-1],i=p?a.findIndex(y=>y.id===p.id):-1;a.splice(i>=0?i+1:a.length,0,structuredClone(x))})},nw=["pcal", "cpbulk", "places", "appeals", "feemon", "fold", "fsent", "dmdash", "dmlnk"];
    add('kbSteps',nw);add('kbShows',nw.map(x=>'sh-'+x));
    if(R.kbUi&&r.kbUi)Object.entries(O.ui).forEach(([g,m])=>{const a=R.kbUi[g]=R.kbUi[g]||{},n=r.kbUi[g]||{};Object.entries(m).forEach(([k,v])=>{if(eq(a[k],v)&&n[k]!=null)a[k]=structuredClone(n[k])})});
    const e=((R.kbUi||{}).els||[]).find(x=>x.id==='dm-st'),en=((r.kbUi||{}).els||[]).find(x=>x.id==='dm-st');if(e&&en)e.x=en.x;
    const v=(R.news||[]).find(x=>x.id==='v217'),vn=(r.news||[]).find(x=>x.id==='v217');if(v&&vn&&v.status==='Черновик')Object.assign(v,structuredClone(vn));
    const N=R.news,d=(r.news||[]).find(x=>x.id==='v218');if(d&&Array.isArray(N)&&!N.some(x=>x.id==='v218')){const i=N.findIndex(x=>x.id==='v217');N.splice(i>=0?i+1:N.length,0,structuredClone(d))}}
  // Версия 218, 24.12.2026: налоги — правки по закону к 2027 году (патч налогового консультанта tz/data/taxes-patch-2027-01.json): кто сдаёт, льготы, индексы форм, пояснения.
  // Запись обновляем, только если её отметка изменения прежняя: правленное в Админке не трогаем
  if(!db.meta.tax2701){db.meta.tax2701=1;const R=db.ref,dict=(o,k)=>((o&&o.dictionaries&&o.dictionaries[k])||{}).items;
    const upd=(a,b,key,m)=>{if(!Array.isArray(a)||!Array.isArray(b))return;Object.entries(m).forEach(([ua,ids])=>ids.forEach(id=>{const n=b.find(x=>x[key]===id),i=a.findIndex(x=>x[key]===id);if(n&&i>=0&&(a[i]._ua||'')===ua)a[i]=structuredClone(n)}))};
    upd(R.reportTypes,r.reportTypes,'id',{'2026-11-30 22:55':['roy','royq','t1m','os11','pipm','inv2m','inv2y','trgz','ecom','ga67','gr01','ban1','k85','kino1','fk1','sh4','sh7','sh29','sh10','cen2'],'2026-10-25 10:31':['bon','sez','imn','endi','tbo','fin','pkid']});
    upd(R.taxes,r.taxes,'code',{'2026-10-18 09:54':['НАЛ-01','НАЛ-02','НАЛ-03','НАЛ-05','НАЛ-06','НАЛ-11','НАЛ-19','НАЛ-20','ПЛТ-05','ПЛТ-06'],'2026-12-22 15:58':['НАЛ-07'],'2026-11-30 22:55':['НАЛ-12'],'2026-11-09 19:26':['ПЛТ-01'],'2026-10-23 12:00':['ПЛТ-04']});
    upd(dict(R,'regimes'),dict(r,'regimes'),'code',{'2026-10-23 15:50':['РЕЖ-02'],'2026-10-18 09:54':['РЕЖ-09','РЕЖ-11']});
    upd(dict(R,'benefits'),dict(r,'benefits'),'code',{'2026-10-18 09:54':['ЛЬГ-03','ЛЬГ-08','ЛЬГ-09','ЛЬГ-11','ЛЬГ-15','ЛЬГ-17','ЛЬГ-22']});
    // У ЛЬГ-22 новое название, а у контрагентов льгота хранится по названию — заменяем и там
    const b22=(dict(R,'benefits')||[]).find(b=>b.code==='ЛЬГ-22'),o22='Производитель энергии из возобновляемых источников';if(b22&&b22.name!==o22)(db.contractors||[]).forEach(c=>{if(Array.isArray(c.ben))c.ben=c.ben.map(n=>n===o22?b22.name:n);if(c.benDates&&c.benDates[o22]){c.benDates[b22.name]=c.benDates[o22];delete c.benDates[o22]}});
    upd(R.avgWages,r.avgWages,'id',{'2026-12-04 20:50':['smz-jalalabad-city-dzhalalabad-2027']});
    const l=(R.notes||{}).enRates;if(Array.isArray(l))l.forEach((x,i)=>{if(typeof x==='string')l[i]=x.replace('Размер бизнеса (ст. 4 НК)','Размер бизнеса (ст. 174 п. 50, 52, 54 НК)')})}
  // Дополнение версии 218, 24.12.2026 (ТЗ ed390): платежи недропользователей — новые виды roys, roym, infr, lic, licd, налоги ПЛТ-11 и ПЛТ-12, два акта; отметка своя: копии с первой 218 уже прошли tax2701.
  // Имеющуюся запись обновляем, только если её отметка изменения прежняя
  if(!db.meta.subsoil2412){db.meta.subsoil2412=1;const R=db.ref,dict=(o,k)=>((o&&o.dictionaries&&o.dictionaries[k])||{}).items,D24=/^2026-12-24/;
    const add=(a,b,key,ok)=>{if(!Array.isArray(a)||!Array.isArray(b))return;b.forEach((x,i)=>{if(!ok(x)||a.some(y=>y[key]===x[key]))return;const p=b[i-1],j=p?a.findIndex(y=>y[key]===p[key]):-1;a.splice(j>=0?j+1:a.length,0,structuredClone(x))})};
    const upd=(a,b,key,m)=>{if(!Array.isArray(a)||!Array.isArray(b))return;Object.entries(m).forEach(([id,ua])=>{const n=b.find(x=>x[key]===id),i=a.findIndex(x=>x[key]===id);if(n&&i>=0&&(a[i]._ua||'')===ua)a[i]=structuredClone(n)})};
    add(R.reportTypes,r.reportTypes,'id',x=>D24.test(x._ua||''));add(R.taxes,r.taxes,'code',x=>D24.test(x._ua||''));add(R.lawActs,r.lawActs,'key',x=>['nontax','pkm449'].includes(x.key));
    upd(R.reportTypes,r.reportTypes,'id',{roy:'2026-12-24 10:53',royq:'2026-12-24 10:53',sez:'2026-12-24 10:53'});upd(R.taxes,r.taxes,'code',{'НАЛ-12':'2026-12-24 10:53'});
    upd(dict(R,'bases'),dict(r,'bases'),'code',{subsoil:'2026-11-30 22:55'});upd(dict(R,'benefits'),dict(r,'benefits'),'code',{'ЛЬГ-23':'2026-10-23 15:45'});
    // Организация работала с роялти — новые виды подключаются с теми же настройками (как royq в v181)
    const ot=db.organization&&db.organization.types;if(ot&&ot.roy&&ot.roy.on)['roys','roym','infr','lic','licd'].forEach(k=>{if(!ot[k])ot[k]=structuredClone(ot.roy)});
    (R.dictGroups||[]).forEach(g=>(g.tabs||[]).forEach(t=>{if(typeof t.about==='string')t.about=t.about.replace('10 платежей вне НК','12 платежей вне НК')}));
    const n=(r.news||[]).find(x=>x.id==='v218'),i=(R.news||[]).findIndex(x=>x.id==='v218');if(n&&i>=0&&R.news[i]._ua==='2026-12-24 10:54'){R.news[i]=structuredClone(n);Object.keys(db.newsRead||{}).forEach(u=>{if(Array.isArray(db.newsRead[u]))db.newsRead[u]=db.newsRead[u].filter(x=>x!=='v218')})}}
  // Версия 218: подсказки «Размер бизнеса» — статья 174 и роялти недропользователей; текст, изменённый администратором, оставляем
  if(!db.meta.size2412){db.meta.size2412=1;const u=db.ref.kbUi||{},ru=r.kbUi||{},f=(u.fields||{})['nc-size'],b=u.boxes||{},o='Размер бизнеса (ст. 4)',n='Размер бизнеса (ст. 174)';
    if(f&&f.x==="Выручка за 12 месяцев до 8 млн сом или больше: от этого зависит, сдавать ежемесячно или ежеквартально.")f.x=ru.fields['nc-size'].x;
    if(b[o]!=null){b[n]=b[o]==="Малый, средний и крупный бизнес по выручке за 12 месяцев: от размера зависит, сдаются единый налог и налог с продаж ежеквартально или ежемесячно."?ru.boxes[n]:b[o];delete b[o]}}
  // v219: ролики YouTube с тайм-кодами — строка о YouTube в статье администратора; остальной текст статьи не трогаем
  if(!db.meta.yt2412){db.meta.yt2412=1;const g=R=>((R||{}).kbArticles||[]).find(x=>x.id==='a_kbadm'),a=g(db.ref),n=(((g(r)||{}).html||'').match(/<li><b>Видео с YouTube<\/b>[^]*?<\/li>/)||[])[0],o='Без описания видео не публикуется.</li>';
    if(a&&a.html&&n&&!a.html.includes('<b>Видео с YouTube</b>'))a.html=a.html.replace(o,o+n)}
  // v220: видео у шага урока с нужного времени, видео для контрагентов и при первом входе — новые видео, отметки у нетронутых и тексты статей
  if(!db.meta.vid220){db.meta.vid220=1;const R=db.ref,L=R.videos||(R.videos=[]);(r.videos||[]).forEach(b=>{const x=L.find(y=>y.id===b.id);if(!x){if(['vd-acc','vd-client'].includes(b.id))L.push(structuredClone(b));return}
      if(x._ua!==b._ua)return;if(b.first&&!L.some(y=>y.first===b.first))x.first=b.first;(b.chapters||[]).forEach((c,i)=>{const k=(x.chapters||[])[i];if(c.stepIds&&k&&k.start===c.start&&!k.stepIds)k.stepIds=[...c.stepIds]})});
    const h=((R.kbUi||{}).cpHelp||{}).hints;if(h&&h.videoHead==null)h.videoHead='Видео';
    [["a_kb","включите переключатель «Субтитры» в панели плеера",". У шага урока кнопка «Видео» с временем открывает видео сразу на том месте, где объясняют этот шаг."],["a17","опросник и «С чего начать»"," с кнопкой видео для начала; бухгалтеру при первом входе тоже предлагается своё видео"],["a_kbadm","Субтитры загружаются файлом .vtt или .srt, а всё сразу — файлом .json."," В списке «Шаг урока» у раздела отметьте шаги, которые он объясняет: кнопка «Видео» у этих шагов откроет видео с начала раздела. Видео, выбранное в самом шаге, важнее."],["a_kbadm","Качество картинки YouTube выбирает сам по скорости интернета.</li>","<li><b>Где показать видео</b>: в форме видео «Для кого» — «Контрагенты» показывает его только в «Помощи» на странице контрагента. «Предлагать при первом входе» — владельцу или сотруднику, который ведёт отчёты: по одному видео на каждого.</li>"],["a7","присылает файлы и пишет бухгалтеру."," В «Помощи» на странице есть ответы на частые вопросы и видео, как ею пользоваться."]].forEach(([id,o,n])=>{const a=(R.kbArticles||[]).find(x=>x.id===id);if(a&&a.html&&!a.html.includes(n))a.html=a.html.replace(o,()=>o+n)})}
  // Версия 221, «Подключение ИИ» (доработки 25.12.2026): данные, сохранённые раньше, получают разделы ИИ (в демо-режиме — демо-записи), право, статьи, уроки и подсказки;
  // запись, изменённую администратором, не трогаем (сверка с прежней датой или текстом). Здесь же четыре мелочи по видео из v220
  if(!db.meta.ai2512){db.meta.ai2512=1;const R=db.ref,dm=db.meta.mode!=='empty',mine=x=>x._ub&&x._ub!=='system';
    if(db.organization&&db.organization.aiOn==null&&dm)db.organization.aiOn=true;
    (db.roles||[]).forEach(x=>{if(Array.isArray(x.perms)&&!x.perms.includes('aiOwn')&&(x.id==='owner'||dm&&x.id==='acc'))x.perms.push('aiOwn')});
    const add=(k,ids)=>{const a=R[k],b=r[k];if(!Array.isArray(a)||!Array.isArray(b))return;b.filter(x=>ids.includes(x.id)&&!a.some(y=>y.id===x.id)).forEach(x=>{const p=b[b.indexOf(x)-1],i=p?a.findIndex(y=>y.id===p.id):-1;a.splice(i>=0?i+1:a.length,0,structuredClone(x))})};
    add('permissions',['aiOwn']);add('kbSteps',['aion','ai','a-ai']);add('kbShows',['sh-aion','sh-ai','sh-a-ai']);add('kbArticles',['a_ai','a19_11']);
    ['messageTemplates','templateNotes'].forEach(k=>{if(R[k]&&r[k]&&R[k].tgAiAdm==null)R[k].tgAiAdm=r[k].tgAiAdm});
    Object.entries({"a3": "2026-12-24 11:00", "a4": "2026-12-24 11:00", "a6": "2026-12-24 11:00", "a17": "2026-12-24 11:00", "a19_9": null, "a22": "2026-12-24 11:00", "a_kbadm": "2026-10-22 23:50"}).forEach(([id,ua])=>{const i=(R.kbArticles||[]).findIndex(x=>x.id===id),n=(r.kbArticles||[]).find(x=>x.id===id);if(n&&i>=0&&!mine(R.kbArticles[i])&&(R.kbArticles[i]._ua||null)===ua)R.kbArticles[i]=structuredClone(n)});
    const U=R.kbUi,N=r.kbUi;if(U&&N){['tabs','mods','boxes','plates','forms','fields'].forEach(g=>{const a=U[g]=U[g]||{},n=N[g]||{};({"tabs": ["org.ailog", "ai.conn", "ai.log", "ai.acc"], "mods": ["ai"], "boxes": ["Подключение ИИ", "Мой ИИ", "Вход для ИИ", "Мой Claude", "Что доступно ИИ администратора", "Режим изменений"], "plates": ["Действуют", "Организаций с ИИ", "Обращений сегодня", "Отказов сегодня"], "forms": ["aiLog", "aiOn", "aiMy", "aiConsent", "aiProp", "aiMsg", "aiClaude", "Мой ИИ", "Предложение от ИИ", "Сообщение клиенту", "Обращение через ИИ", "Разрешить Claude доступ?", "Включить подключение ИИ?", "Пример разговора с Claude"], "fields": ["Разрешить сотрудникам подключать свой Claude", "Разрешить режим «Делать сразу»"]})[g].forEach(k=>{if(a[k]==null&&n[k]!=null)a[k]=structuredClone(n[k])})});
      Object.entries({"tabs/org.settings": "Часовой пояс, роль по умолчанию, хранилище файлов, «Внешний доступ по API», «Дашборды по ссылке» и все сообщения бота в Telegram.", "tabs/kbadm.video": "Видео платформы: переключатель «Список» — загрузка, публикация, показ на лендинге; «Просмотры» — кто и сколько смотрел.", "mods/org": "Профиль и реквизиты фирмы, учётная политика (какие модули включены) и настройки."}).forEach(([p,o])=>{const i=p.indexOf('/'),g=p.slice(0,i),k=p.slice(i+1);if(U[g]&&U[g][k]===o)U[g][k]=N[g][k]})}
    [['cp1','vd-cps'],['rtabs','vd-reports'],['journal','vd-fin']].forEach(([id,v])=>{const x=(R.kbSteps||[]).find(y=>y.id===id);if(x&&x.video===v)delete x.video});
    const f=(R.videos||[]).find(x=>x.id==='vd-fin'),fn=(r.videos||[]).find(x=>x.id==='vd-fin');if(f&&fn&&!(f.chapters||[]).length&&f._ua===fn._ua)f.chapters=structuredClone(fn.chapters)}
  // Действия ИИ (доработки 25.12.2026, П13–П16): прежние разрешения «Предлагать изменения» не переносятся, все действия — «Никому»; инструкции обновляются, если администратор их не правил
  if(!db.meta.ai222){db.meta.ai222=1;const R=db.ref,mine=x=>x._ub&&x._ub!=='system',O=db.organization;
    if(O){if(!O.aiActs)O.aiActs={};if(!O.aiDayLimit)O.aiDayLimit=200;Object.values(O.aiAcc||{}).forEach(a=>Object.values(a).forEach(x=>{delete x.w}))}
    Object.entries({"a_ai": "2026-12-25 09:00", "a17": "2026-12-25 09:00", "a22": "2026-12-25 09:00"}).forEach(([id,ua])=>{const i=(R.kbArticles||[]).findIndex(x=>x.id===id),n=(r.kbArticles||[]).find(x=>x.id===id);if(n&&i>=0&&!mine(R.kbArticles[i])&&(R.kbArticles[i]._ua||null)===ua)R.kbArticles[i]=structuredClone(n)});
    Object.entries({"aion": "Владелец разрешает сотрудникам подключать свой Claude и отмечает, какие разделы ИИ может читать и где может предлагать изменения.", "ai": "Спрашивайте о сроках, суммах и клиентах обычными словами. Нужны право «Подключать свой ИИ» и ваша учётная запись Claude."}).forEach(([id,w])=>{const x=(R.kbSteps||[]).find(y=>y.id===id),n=(r.kbSteps||[]).find(y=>y.id===id);if(x&&n&&x.w===w)x.w=n.w});
    ['sh-aion','sh-ai'].forEach(id=>{const i=(R.kbShows||[]).findIndex(x=>x.id===id),n=(r.kbShows||[]).find(x=>x.id===id);if(n&&i>=0&&R.kbShows[i].v===221&&!mine(R.kbShows[i]))R.kbShows[i]=structuredClone(n)});
    const U=R.kbUi,N=r.kbUi;if(U&&N){Object.entries({"boxes/Подключение ИИ": "Разрешает сотрудникам с правом «Подключать свой ИИ» подключить свой Claude. Здесь же: какие разделы ИИ может читать и менять, режим «Делать сразу» и список подключений. Меняет только владелец.", "boxes/Режим изменений": "«Просить подтверждение» или «Делать сразу». Сообщение клиенту и правка справочника подтверждаются всегда.", "boxes/Что мой ИИ может читать": null, "boxes/Что мой ИИ может менять": null, "forms/aiAct": null, "forms/Кому открыть действие": null, "forms/aiUndo": null, "forms/Отменить изменение": null, "forms/aiLog": "Одно обращение: запрос ИИ, условия и ответ платформы целиком. Изменить или удалить запись нельзя.", "forms/Обращение через ИИ": "Одно обращение: запрос ИИ, условия и ответ платформы целиком. Изменить или удалить запись нельзя."}).forEach(([p,o])=>{const i=p.indexOf('/'),g=p.slice(0,i),k=p.slice(i+1),a=U[g]=U[g]||{};if((a[k]??null)===o)a[k]=N[g][k]});['Предел изменений в день на сотрудника','Причина отмены'].forEach(k=>{if(U.fields&&U.fields[k]==null)U.fields[k]=N.fields[k]})}}
  // Смена владельца организации (доработки 25.12.2026): два шаблона, статьи и числа демо-пользователей
  if(!db.meta.own2512){db.meta.own2512=1;const R=db.ref,mine=x=>x._ub&&x._ub!=='system';
    ['messageTemplates','templateNotes'].forEach(k=>['tgOwnerOld','tgOwnerNew'].forEach(t=>{if(R[k]&&r[k]&&R[k][t]==null)R[k][t]=r[k][t]}));
    Object.entries({"a3": "2026-12-25 09:00", "a15": "2026-12-03 12:00", "a19_2": "2026-12-24 11:00"}).forEach(([id,ua])=>{const i=(R.kbArticles||[]).findIndex(x=>x.id===id),n=(r.kbArticles||[]).find(x=>x.id===id);if(n&&i>=0&&!mine(R.kbArticles[i])&&(R.kbArticles[i]._ua||null)===ua)R.kbArticles[i]=structuredClone(n)});
    Object.entries({"r.abdyldaev": {"bal": 18500}, "b.toktomamatov": {"taxLeft": 42300, "tser": 2}, "aprofi": {"taxLeft": 12800, "tser": 1}}).forEach(([l,v])=>{const u=(db.platformUsers||[]).find(x=>x.login===l);if(u)Object.entries(v).forEach(([k,n])=>{if(u[k]==null)u[k]=n})})}
  // Доработки 25.12.2026, ч. 2 (v222): доступы ИИ в правах роли, «Перевести в разовые», стоимость через ИИ — инструкции обновляются, если администратор их не правил; сами доступы не меняются
  if(!db.meta.ai2512b){db.meta.ai2512b=1;const R=db.ref,mine=x=>x._ub&&x._ub!=='system',nx=(k,id)=>(r[k]||[]).find(x=>x.id===id);
    Object.entries({"a_ai": "2026-12-25 16:00", "a17": "2026-12-25 16:00", "a3": "2026-12-25 09:00", "a7": "2026-12-24 11:00", "a10": "2026-12-24 11:00", "a22": "2026-12-25 16:00"}).forEach(([id,ua])=>{const i=(R.kbArticles||[]).findIndex(x=>x.id===id),n=nx('kbArticles',id);if(n&&i>=0&&!mine(R.kbArticles[i])&&(R.kbArticles[i]._ua||null)===ua)R.kbArticles[i]=structuredClone(n)});
    Object.entries({"aion": "Владелец разрешает сотрудникам подключать свой Claude, отмечает, что ИИ может читать, и открывает ролям действия, которые ИИ может выполнять.", "roles": "Права разбиты по модулям и действиям: просмотр, изменение, архив и особые действия; у модулей с контрагентами — область «Свои контрагенты» или «Все контрагенты». Без права «Просматривать…» модуль не виден.", "oneoff": "Для клиентов на одну работу: без отчётов и абонентской платы."}).forEach(([id,w])=>{const x=(R.kbSteps||[]).find(y=>y.id===id),n=nx('kbSteps',id);if(x&&n&&x.w===w)x.w=n.w});
    [['kbSteps','tokind','pause'],['kbShows','sh-tokind','sh-pause']].forEach(([k,id,aft])=>{const L=R[k],n=nx(k,id);if(L&&n&&!L.some(x=>x.id===id)){const i=L.findIndex(x=>x.id===aft);L.splice(i>=0?i+1:L.length,0,structuredClone(n))}});
    const i=(R.kbShows||[]).findIndex(x=>x.id==='sh-aion'),sn=nx('kbShows','sh-aion');if(sn&&i>=0&&R.kbShows[i].v===221&&!mine(R.kbShows[i]))R.kbShows[i]=structuredClone(sn);
    const U=R.kbUi,N=r.kbUi;if(U&&N){if(U.boxes&&U.boxes['Подключение ИИ']==="Разрешает сотрудникам с правом «Подключать свой ИИ» подключить свой Claude. Здесь же: что ИИ может читать, какие действия открыты ролям, предел изменений в день, режим «Делать сразу» и список подключений. Меняет только владелец.")U.boxes['Подключение ИИ']=N.boxes['Подключение ИИ'];
      [['forms','aiRole'],['forms','Доступы ИИ'],['forms','Перевести в разовые'],['forms','Перевести в постоянное обслуживание'],['acts','Перевести в разовые'],['acts','Перевести в постоянное обслуживание'],['acts','Настроить доступы ИИ']].forEach(([g,k])=>{const a=U[g]=U[g]||{};if(a[k]==null&&N[g][k]!=null)a[k]=N[g][k]})}}
  // ChatGPT рядом с Claude (v222): тексты, которые администратор не правил
  if(!db.meta.gpt2512){db.meta.gpt2512=1;const R=db.ref,mine=x=>x._ub&&x._ub!=='system',U=R.kbUi,N=r.kbUi;
    Object.entries({"a4": "2026-12-25 09:00", "a19_11": "2026-12-25 09:00"}).forEach(([id,ua])=>{const i=(R.kbArticles||[]).findIndex(x=>x.id===id),n=(r.kbArticles||[]).find(x=>x.id===id);if(n&&i>=0&&!mine(R.kbArticles[i])&&(R.kbArticles[i]._ua||null)===ua)R.kbArticles[i]=structuredClone(n)});
    [["kbSteps", "aion", "w", "Владелец разрешает сотрудникам подключать свой Claude, а в правах роли отмечает, что ИИ может читать и менять."], ["kbSteps", "ai", "t", "Подключить свой Claude"], ["kbSteps", "ai", "w", "Спрашивайте о сроках, суммах и клиентах обычными словами, а с разрешения владельца поручайте изменения. Нужны право «Подключать свой ИИ» и ваша учётная запись Claude."], ["permissions", "aiOwn", "desc", "Подключить к платформе свой Claude в «Мой профиль» → «Мой ИИ». ИИ видит то же, что сотрудник, и может собрать весь доступный список, даже если выгрузка в Excel закрыта; выдаёт только владелец."]].forEach(([k,id,f,o])=>{const x=(R[k]||[]).find(y=>y.id===id),n=(r[k]||[]).find(y=>y.id===id);if(x&&n&&x[f]===o)x[f]=n[f]});
    ['sh-aion','sh-ai'].forEach(id=>{const i=(R.kbShows||[]).findIndex(x=>x.id===id),n=(r.kbShows||[]).find(x=>x.id===id);if(n&&i>=0&&(R.kbShows[i].v||0)<222&&!mine(R.kbShows[i]))R.kbShows[i]=structuredClone(n)});
    if(U&&N){[["mods", "ai", "Подключения Claude ко всей платформе: кто подключил, журнал обращений, доступы и режим ИИ администратора."], ["tabs", "ai.conn", "Все подключения Claude на платформе и переключатель «Вход для ИИ»."], ["boxes", "Подключение ИИ", "Разрешает сотрудникам с правом «Подключать свой ИИ» подключить свой Claude. Здесь же: режим «Делать сразу», предел изменений в день и список подключений. Что ИИ может читать и менять, отмечают в правах роли. Меняет только владелец."], ["boxes", "Мой ИИ", "Подключение вашего Claude, предложения, которые вас ждут, доступы и журнал ваших обращений."], ["forms", "aiMy", "Подключение вашего Claude, доступы и режим, журнал ваших обращений."], ["forms", "Мой ИИ", "Подключение вашего Claude, доступы и режим, журнал ваших обращений."], ["forms", "aiConsent", "Окно открывается из Claude. «Разрешить» выдаёт доступ в пределах ваших прав, «Отказать» — ничего не выдаёт."]].forEach(([g,k,o])=>{if(U[g]&&U[g][k]===o)U[g][k]=N[g][k]});[['forms','Разрешить ChatGPT доступ?'],['forms','Пример разговора с ChatGPT'],['fields','Разрешить сотрудникам подключать свой Claude или ChatGPT']].forEach(([g,k])=>{if(U[g]&&U[g][k]==null)U[g][k]=N[g][k]})}}
  if(!db.meta.gpt2512b){db.meta.gpt2512b=1;const U=db.ref.kbUi,N=r.kbUi;if(U&&N)[["forms", "aiOn", "Что ИИ сможет и чего не сможет. Прочитайте предупреждение: ответы попадают на серверы Anthropic."], ["forms", "Включить подключение ИИ?", "Что ИИ сможет и чего не сможет. Прочитайте предупреждение: ответы попадают на серверы Anthropic."]].forEach(([g,k,o])=>{if(U[g]&&U[g][k]===o)U[g][k]=N[g][k]})}
  if(db.organization&&db.organization.payFirst==null)db.organization.payFirst=true;
  // Доработки 05.12.2026, П3 (ТЗ ed309): «Статус «В работе» у отчётов» включён, если такие отчёты уже есть; «Частичная оплата налога» — выключена
  if(db.organization&&db.organization.workSt==null)db.organization.workSt=(db.reports||[]).some(x=>x.status==='В работе'&&!x.superseded);
  if(db.organization&&db.organization.partPay==null)db.organization.partPay=false;
  if(db.organization&&db.organization.repConfirm==null)db.organization.repConfirm=true;
  if(db.organization&&db.organization.taskConfirm==null)db.organization.taskConfirm=true;
  if(!db.kbProgress.u)db.kbProgress.u={};
  // Доработки 22.12.2026: лендинг понятен сразу (П1–П12) — новые и изменённые тексты лендинга, шаблоны второго шага заявки; текст, который администратор уже поправил, не трогаем
  if(!db.meta.land2212&&db.ref){db.meta.land2212=1;const R=db.ref,l=R.localization,rl=r.localization||[],old={"land.hero.title":"Отчёты, сроки и деньги клиентов бухгалтерской фирмы — в одной программе","land.hero.lead":"Отчёты создаются сами, сроки — по НК КР, напоминания — в Telegram","land.hero.note":"Работает в браузере на компьютере и телефоне — устанавливать ничего не нужно","land.btn.demo":"Посмотреть на демо-организацию","land.start.1.d":"Мы свяжемся, покажем программу и создадим вашу организацию","land.faq.7.a":"Да. «Посмотреть на демо-организацию» открывает программу с выдуманными данными прямо в браузере. Всё, что вы введёте, никуда не отправляется и пропадёт при обновлении страницы.","land.lead.sub":"Мы свяжемся, покажем программу и создадим вашу организацию","land.f.tgline":"После отправки подключите Telegram: через него придёт решение по заявке и ссылка для входа","land.ok.docs":"Заявка отправлена. Подключите Telegram, чтобы узнать решение","land.ok.tgon":"Заявка отправлена. Решение по заявке придёт в Telegram","land.consent.text":"Отправляя заявку, вы соглашаетесь, что Buhuchet.kg хранит ваши имя, название фирмы, телефон и Telegram, чтобы связаться с вами по заявке, в соответствии с Законом КР «Об информации персонального характера». Данные не передаются третьим лицам. Чтобы удалить заявку, напишите нам."},oldT={"tgLeadGot":"✅ Заявка получена, о решении сообщим здесь. Фирма: {фирма}.","tgLeadNo":"Отказ по заявке. Фирма: {фирма}. Причина: {причина}."};
    if(Array.isArray(l)){l.forEach(x=>{const n=old[x.key]!=null&&x.ru===old[x.key]&&rl.find(y=>y.key===x.key);if(n)Object.assign(x,{ru:n.ru,_ua:n._ua,_ub:n._ub})});
      rl.forEach((x,i)=>{if(l.some(y=>y.key===x.key))return;let j=-1;for(let k=i-1;k>=0&&j<0;k--)j=l.findIndex(y=>y.key===rl[k].key);l.splice(j<0?l.length:j+1,0,structuredClone(x))})}
    const a=R.messageTemplates,rm=r.messageTemplates||{};if(a){Object.keys(oldT).forEach(k=>{if(a[k]===oldT[k]&&rm[k])a[k]=rm[k]});['tgLeadDocs','tgBtnLeadDocs'].forEach(k=>{if(a[k]==null&&rm[k]!=null)a[k]=rm[k]})}
    const ka=(R.kbArticles||[]).find(x=>x.id==='a19_2'),kn=(r.kbArticles||[]).find(x=>x.id==='a19_2');if(ka&&kn&&typeof ka.html==='string'&&ka.html.includes('её комментарий дописывается к первой'))Object.assign(ka,{html:kn.html,_ua:kn._ua,_ub:kn._ub});
    const n=R.templateNotes,rn=r.templateNotes||{};if(n)['tgLeadDocs','tgBtnLeadDocs'].forEach(k=>{if(n[k]==null&&rn[k]!=null)n[k]=rn[k]})}
  // Лендинг — итоговый макет (решение заказчика 23.12.2026): новые и изменённые тексты; поправленное администратором остаётся
  if(!db.meta.land2312&&db.ref){db.meta.land2312=1;const l=db.ref.localization,rl=r.localization||[],old={"land.btn.demo":"Посмотреть демо без регистрации","land.stats.types":"видов отчётов и платежей в каталоге","land.stats.remind":"Напоминания за 7 и 3 дня и в день срока","land.stats.cal":"Производственный календарь КР","land.change.title":"Что меняется","land.feat.all":"Все функции — ещё {число}","land.price.unit":"сом в месяц за одного клиента","land.price.pack":"Клиенты считаются пакетами по {шаг}: 25 клиентов — пакет на 30","land.price.first":"Скидка {первый} % на первый оплаченный месяц","land.price.terms":"Платите за несколько месяцев — дешевле","land.start.1.d":"Нужны только имя и телефон. Мы свяжемся и покажем программу. Решите подключаться — приложите документы фирмы, и мы создадим вашу организацию","land.start.2.d":"Формой, загрузкой из Excel или из свидетельства и выписки о регистрации","land.start.3.d":"Программа подберёт отчёты и создаст их на каждый период","land.start.4.d":"Сотрудники отмечают сдачу, старший подтверждает, руководитель видит всё на Главной","land.faq.1.a":"100 сом в месяц за одного вашего клиента, пакетами по 10. При оплате на 3–12 месяцев — скидка до 20 %, первый месяц за полцены.","land.faq.7.a":"Да. «Посмотреть демо без регистрации» открывает программу с выдуманными данными прямо в браузере. Всё, что вы введёте, никуда не отправляется и пропадёт при обновлении страницы."},gone=new Set(["land.btn.more","land.more","land.less","land.top","land.hero.title","land.hero.sub","land.hero.lead","land.hero.note","land.scroll","land.emb.sub","land.emb.motto.ru","land.change.tap","land.feat.1.x","land.feat.2.x","land.feat.3.x","land.feat.4.x","land.feat.5.x","land.feat.6.x","land.feat.7.x","land.feat.8.x","land.feat.9.x","land.feat.10.x","land.feat.11.x","land.feat.12.x","land.feat.13.x","land.feat.14.x","land.feat.15.x","land.feat.16.x","land.feat.17.x","land.feat.18.x","land.feat.19.x","land.shots.1.t","land.shots.1.d","land.shots.2.t","land.shots.2.d","land.shots.3.t","land.shots.3.d","land.video.title","land.video.watch"]);
    if(Array.isArray(l)){l.forEach(x=>{const n=old[x.key]!=null&&x.ru===old[x.key]&&rl.find(y=>y.key===x.key);if(n)Object.assign(x,{ru:n.ru,_ua:n._ua,_ub:n._ub})});for(let i=l.length-1;i>=0;i--)if(gone.has(l[i].key))l.splice(i,1);
      rl.forEach((x,i)=>{if(l.some(y=>y.key===x.key))return;let j=-1;for(let k=i-1;k>=0&&j<0;k--)j=l.findIndex(y=>y.key===rl[k].key);l.splice(j<0?l.length:j+1,0,structuredClone(x))})}}
  return {db,miss}}
function dbFresh(mode){const db=structuredClone(mode==='empty'?DBSRC.empty.db:DBSRC.demo.db);delete db.ref;
  db.meta={file:'TemDB.json',version:DB_VER,mode,from:DB_FILES[mode==='empty'?'empty':'demo'],created:TODAY+' '+bishkekNow().hm};
  if(mode!=='empty')db.meta.calmNew=1;
  const f=dbFill(db).db;if(mode==='empty')f.organization.created=TODAY;return f}
function dbBoot(){let s=null;try{s=JSON.parse(localStorage.getItem(DB_KEY)||'null')}catch(e){}
  if(s&&s.meta&&s.meta.file==='TemDB.json'){const f=dbFill(s);DBMISS=f.miss;return f.db}
  return dbFresh(DATA_MODE)}
const DB=dbBoot();DATA_MODE=DB.meta.mode||DATA_MODE;
const dbSets=o=>{const x={};Object.entries(o||{}).forEach(([k,v])=>x[k]=new Set(v));return x};
const nowStamp=()=>TODAY+' '+bishkekNow().hm;
const D=s=>{const[y,m,d]=s.split('-').map(Number);return new Date(Date.UTC(y,m-1,d))};
const toIso=dt=>dt.toISOString().slice(0,10);
const mkDate=(y,m,d)=>toIso(new Date(Date.UTC(y,m-1,d)));
const addDays=(s,n)=>{const d=D(s);d.setUTCDate(d.getUTCDate()+n);return toIso(d)};
const diffDays=(a,b)=>Math.round((D(a)-D(b))/864e5);
const fmtD=s=>s?`${s.slice(8,10)}.${s.slice(5,7)}.${s.slice(0,4)}`:'';
const minIso=(a,b)=>a<b?a:b, maxIso=(a,b)=>a>b?a:b;
const MONTHS=['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];
const MONTHS_G=['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
const DOW=['воскресенье','понедельник','вторник','среда','четверг','пятница','суббота'];
const DOW_S=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
const ym=s=>s.slice(0,7);
const ymG=k=>{const[y,m]=k.split('-').map(Number);return `${MONTHS_G[m-1]} ${y}`};
const ymLabel=k=>{const[y,m]=k.split('-').map(Number);return `${MONTHS[m-1]} ${y}`};
const addMonths=(k,n)=>{const[y,m]=k.split('-').map(Number);const d=new Date(Date.UTC(y,m-1+n,1));return toIso(d).slice(0,7)};
const lastDay=k=>{const[y,m]=k.split('-').map(Number);return mkDate(y,m+1,0)};
const isWeekend=()=>{const d=D(TODAY).getUTCDay();return d===0||d===6};
function weekRange(){const wd=(D(TODAY).getUTCDay()+6)%7;let mon=addDays(TODAY,-wd);if(isWeekend())mon=addDays(mon,7);return [mon,addDays(mon,6)]}

/* Money: «1 250,50», only soms */
function fmtM(n,dec=true){if(n==null||n===''||isNaN(n))return '';const neg=n<0;const v=Math.abs(+n);const[i,f]=v.toFixed(dec?2:0).split('.');return (neg?'−':'')+i.replace(/\B(?=(\d{3})+(?!\d))/g,' ')+(f?','+f:'')}
const som=n=>fmtM(n,(Math.round(n*100)%100)!==0)+' сом';
const parseNum=s=>{if(s==null)return NaN;const t=String(s).replace(/[\s ]/g,'').replace(',','.');return t===''?NaN:+t};

