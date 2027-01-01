'use strict';
// Организация, роли, сотрудники, контрагенты, отчёты, тарифы
/* ═════════════ Organization, people, roles ═════════════ */
// Права ролей — справочник платформы «Права ролей» (refDB.permissions): набор задаёт система, названия и описания ведёт администратор платформы
const PERM_REF=DB.ref.permissions;
const PERMS=[];
// Группы прав — в порядке меню модулей, последней «Общие права»; feature — функция учётной политики, без которой модуль выключен
// view — право «Просматривать …»: без него модуль не виден, остальные права группы не действуют; scope — у группы есть область «Свои контрагенты / Все контрагенты»
const PERM_GROUPS=[['cps','Контрагенты',null,'cpView',1],['reports','Отчеты для сдачи',null,'repView',1],['fin','Финансовые операции по контрагентам','finops','finView',1],['projects','Проекты контрагентов','projects','projView',1],['kpi','Показатели контрагентов','indicators','kpiView',1],['tasks','Задачи','tasks'],['files','Файловый менеджер','files','filesView',1],['dm','Витрина данных',null,'dmView'],['ma','Управленческий учёт','mgmt'],['staff','Сотрудники',null,'staffView'],['dicts','Справочники'],['kb','База знаний'],['org','Моя организация'],['common','Общие права']].map(([id,name,feature,view,scope])=>({id,name,feature,view,scope:!!scope,perms:[]}));
const PERM_VIEW=Object.fromEntries(PERM_GROUPS.filter(g=>g.view).map(g=>[g.id,g.view]));
const SCOPE_GROUPS=PERM_GROUPS.filter(g=>g.scope).map(g=>g.id);
const permGroup=p=>{const x=PERM_REF.find(y=>y.id===p);return x?x.group:''};
permsBuild();
function permsBuild(){PERMS.splice(0,PERMS.length,...PERM_REF.map(p=>[p.id,p.name,p.desc,p.group]));PERM_GROUPS.forEach(g=>g.perms=PERMS.filter(p=>p[3]===g.id))}
// Кто может менять галочку права в роли: владелец — всё, кроме прав, которые есть только у владельца; остальные (с правом «Сотрудники и роли») — не свою роль и не права, которые выдаёт только владелец
const OWNER_ONLY=['org'],OWNER_GRANTS=['rollback','archiveRest','staff','dmTokens','dmLinks','aiOwn','payView','payRun'];
function roleLock(r,p,sel){if(r.locked)return 'Права владельца не меняются';const v=PERM_VIEW[permGroup(p)];if(sel&&v&&v!==p&&!sel.has(v))return 'Сначала дайте просмотр';if(OWNER_ONLY.includes(p))return 'Это право есть только у владельца организации';if(me().role==='owner')return '';if(myRole()&&myRole().id===r.id)return 'Права своей роли меняет владелец';if(OWNER_GRANTS.includes(p))return 'Это право выдаёт только владелец';if(!(myRole()||{perms:[]}).perms.includes(p))return 'Этого права нет у вашей роли';return ''}
// Сотрудник с правом «Сотрудники и роли», не владелец (ТЗ «Сотрудники → Роли», решение заказчика 27.10.2026): свою роль, роли с правами «выдаёт только владелец» и роли шире своей
// не меняет, не назначает и не снимает; себе и сотрудникам с такими ролями не меняет роль, не сбрасывает пароль, не блокирует и не разблокирует; недоступные кнопки скрыты
// «Шире своей» — по действующим правам и области, как в продукте (roleWithinRights): право группы без её «Просматривать …» и «Все контрагенты» без просмотра группы не считаются
const roleEff=r=>r.perms.filter(p=>{const v=PERM_VIEW[permGroup(p)];return !v||v===p||r.perms.includes(v)});
const roleAllIn=(r,g,eff)=>eff.includes(PERM_VIEW[g])&&(eff.includes('viewAll')||roleScope(r)[g]==='all');
const roleWider=(r,m)=>{if(!m||r.locked)return true;const er=roleEff(r),em=roleEff(m);return er.some(p=>!em.includes(p))||SCOPE_GROUPS.some(g=>roleAllIn(r,g,er)&&!roleAllIn(m,g,em))};
function roleEditOff(r){if(r.locked||r.id==='owner')return 'Права владельца не меняются';if(me().role==='owner')return '';const m=myRole();if(m&&m.id===r.id)return 'Права своей роли меняет владелец';if(r.perms.some(p=>OWNER_GRANTS.includes(p)))return 'Роль с правами, которые выдаёт только владелец, меняет владелец';return ''}
function roleAssignOff(r){const w=roleEditOff(r);if(w||me().role==='owner')return w;return roleWider(r,myRole())?'Роль с правами шире ваших меняет владелец':''}
const rolesAssignable=()=>ROLES.filter(r=>r.id!=='owner'&&!roleAssignOff(r));
// Сменить роль, сбросить пароль, заблокировать: владельца — никто; себя и сотрудников с ролями, которые нельзя назначить, — только владелец
const empLocked=e=>e.role==='owner'||me().role!=='owner'&&(e.id===S.me||!!roleAssignOff(ROLES.find(r=>r.id===e.role)||{perms:[]}));
// Переключатель «Все контрагенты» у группы: не владельцу — только если у его роли в этой группе «Все контрагенты»
const roleScopeOff=g=>me().role==='owner'||seeAll(g)?'':'«Все контрагенты» нет у вашей роли';
// «Изменить» (ФИО и телефон) — у любого сотрудника; данные владельца меняет только он сам
const empEditOff=e=>!can('staff')||e.role==='owner'&&e.id!==S.me;
const ROLES=DB.roles;
/* Шаблоны ролей платформы: новая организация получает их копии и дальше меняет у себя */
const ROLE_TPL=DB.ref.roleTemplates;
const ORG=DB.organization;
const FEATURES=[
 ['tasks','Задачи','Поручения сотрудникам и контроль их выполнения'],
 ['calendar','Календарь отчётов','Вкладка «Календарь» в модуле отчётов'],
 ['fee','Плата за обслуживание','Журнал тарифов, начисления, должники'],
 ['taxpay','Учёт оплаты налогов','Деньги от контрагента и оплата в бюджет'],
 ['accounts','Виртуальные счета и бонусы','Счета сотрудников и списание остатка в бонус',['taxpay']],
 ['telegram','Напоминания в Telegram','Напоминания о сроках, просрочках и еженедельная сводка'],
 ['files','Файлы в карточках','Прикрепление отчётов, квитанций и документов'],
 ['finops','Финансовые операции по контрагентам','Модуль «Финансовые операции» и вкладка «Деньги» в карточке контрагента'],
 ['projects','Проекты контрагентов','Модуль «Проекты», вкладка «Проекты» в карточке и проекты в задачах'],
 ['indicators','Показатели контрагентов','Модуль «Показатели контрагентов» и вкладка «Показатели» в карточке контрагента'],
 ['cppage','Страница контрагента по ссылке','Контрагент по ссылке и коду из 6 цифр смотрит свои отчёты, показатели и оплату за обслуживание'],
 ['site','Сайт организации','Свой сайт www.buhuchet.kg/<адрес> с конструктором и обращения посетителей во вкладке «Обращения с сайта»'],
 ['mgmt','Управленческий учёт','Деньги, расходы, зарплата и прибыль вашей фирмы']];
const EMP=DB.employees;
const EM=Object.fromEntries(EMP.map(e=>[e.id,e]));
const PLATFORM_ADMIN={id:'admin',fio:'Администратор платформы',short:'Админ',login:'admin',role:'platform',tg:'@buhuchet_admin'};
const empName=id=>id&&EM[id]?EM[id].short:'';
// Отображаемое имя сотрудника (решение заказчика 06.11.2026): автоматически — имя и первая буква фамилии («Мээрим К.»); заданное вручную — любое, 2–40 знаков, без повтора среди активных сотрудников
const autoShort=fio=>{const p=String(fio||'').trim().split(/\s+/).filter(Boolean);return p.length>1?p[1]+' '+p[0][0]+'.':p[0]||''};
const shortManual=e=>!!e&&e.short!==autoShort(e.fio);
function shortErr(v,selfId){v=String(v||'').trim();if(v.length<2||v.length>40)return 'От 2 до 40 знаков';const o=EMP.find(x=>x.id!==selfId&&x.active&&String(x.short||'').trim().toLowerCase()===v.toLowerCase());return o?`Такое имя уже у сотрудника ${o.fio}`:''}
// Поле «Отображаемое имя»: пока не задано вручную — следует за ФИО; очищенное поле снова получает автоматическое имя
const shortHint='Как сотрудник называется в программе: в списках, задачах, истории. Пустое поле — имя и первая буква фамилии';
function bindShort(el,shId,fioOf,manual){const s=el.querySelector('#'+shId);if(!s)return;let man=!!manual;
  const fi=typeof fioOf==='string'?el.querySelector('#'+fioOf):null,fio=()=>fi?fi.value:fioOf();
  if(fi)fi.addEventListener('input',()=>{if(!man){s.value=autoShort(fio());setErr(el,shId,'')}});
  s.addEventListener('input',()=>{man=s.value.trim()!==''});
  s.addEventListener('blur',()=>{if(!s.value.trim()){s.value=autoShort(fio());man=false}})}
const readShort=(el,shId,fio)=>val(el,shId).trim().replace(/\s+/g,' ')||autoShort(fio);
const initials=fio=>fio.split(' ').slice(0,2).map(w=>w[0]).join('');

/* ═════════════ Counterparties & reports ═════════════ */
const CPS=DB.contractors,REPORTS=DB.reports,OPS=DB.moneyOps,HIST=DB.history,TASKS=DB.tasks,TSER=DB.taskSeries,FEEPAYS=DB.feePayments,SERVICES=DB.services,PROJECTS=DB.projects,FILES=DB.files,BONUSOPS=DB.bonusOps,SENT=DB.sentFiles;
const nextNum=(a,p='')=>a.reduce((m,x)=>Math.max(m,+String(x.id).slice(p.length)||0),0)+1;
let CPID=nextNum(CPS),RID=nextNum(REPORTS),OPID=nextNum(OPS),TID=nextNum(TASKS,'t');
const CPM={};CPS.forEach(c=>CPM[c.id]=c);


function makeReport(cp,t,p,resp,pl){
  const {base,due}=dueOf(t,p);
  const a=cp.assign&&cp.assign.find(a=>a.t===t.id&&!a.to);const fx=a&&a.fixed!=null&&t.sum?a.fixed:null;
  const o={auto:fx!=null,id:RID++,cp:cp.id,t:t.id,p,pkey:pstart(t,p),plabel:plabel(t,p),phuman:phuman(t,p),ver:0,dueBase:base,due,status:'К сдаче',subDate:null,sum:fx,paid:0,resp,files:[],superseded:false,...(pl?{pl}:{}),_cb:'system',_ca:nowStamp(),_ub:'system',_ua:nowStamp()};
  // Доработки 19.12.2026, П6: ИП на ставке ЕНС-15 (0 %) отчёт по единому налогу не сдаёт (ст. 426 ч. 5 НК) — отчёт создаётся сразу «Не требуется»; ставку сменили — следующие обычные
  if(isEnT(t)&&formEnd(cp)==='ip'&&a&&(a.en||[]).length&&a.en.every(e=>e.code===EN0_IP)){o.status='Не требуется';o.naWhy=EN0_WHY}
  return o;
}
const EN0_IP='ЕНС-15',EN0_WHY='ЕН 0 %: отчёт не сдаётся (ст. 426 ч. 5 НК)';
// Срок в днях (доработки 19.12.2026, П6): следующая строка появляется, когда прошлая оплачена; «Действует с» — следующий день после «Действует по», срок тот же.
// В продукте — ночной запуск и сразу после оплаты; в прототипе — при каждом пересчёте (derive)
function dLinesTick(){CPS.forEach(c=>{if(c.archived||c.kind==='oneoff')return;(c.assign||[]).forEach(a=>{if(a.to||a.per!=='D'||!T[a.t]||!T[a.t].perDays)return;const t=tEff(T[a.t],a,c);
  const rs=REPORTS.filter(r=>r.cp===c.id&&r.t===a.t&&!r.superseded&&r.p&&r.p.d).sort((x,y)=>x.pkey<y.pkey?-1:1),l=rs[rs.length-1];if(!l||!(l.sum>0&&l.paid>=l.sum))return;
  const d=addDays(dEnd(l.p),1);if(rs.some(r=>r.pkey===d))return;const n=makeReport(c,t,{d,n:l.p.n},a.resp||c.resp);n.prevLine=l.id;REPORTS.push(n)})})}
function dLineAdd(c,a,d,n){const t=tEff(T[a.t],a,c),r=makeReport(c,t,{d,n},a.resp||c.resp);REPORTS.push(r);return r}

/* Места учёта контрагента (доработки 11.12.2026): обособленное подразделение в другом районе встаёт на учётную регистрацию
   в УГНС своего района с прежним ИНН (НК КР ст. 29, 114), отчёты видов с признаком byPlace сдаются там отдельно (ст. 100 ч. 6, 202–203, 371, 426; Инструкция № 729 п. 19).
   c.places = [{id, ugns, name, from:'YYYY-MM', to:'YYYY-MM'|null, types:[id вида]}]; у отчёта места — r.pl (у основного места поля нет) */
const plList=c=>(c&&c.places)||[];
const plById=(c,id)=>plList(c).find(x=>x.id===id)||null;
const plOf=r=>r&&r.pl?plById(CPM[r.cp],r.pl):null;
const samePl=(r,pl)=>(r.pl||null)===(pl||null);
const plUg=ug=>DICT.ugns.items.find(x=>ugK(x)===ug)||null;
// Короткое имя района: «Первомайский р-н» (без города), иначе краткое название УГНС
const plArea=ug=>{const u=plUg(ug);return u?String(u.short||u.name).replace(/,\s*[^,]*$/,''):(ug||'')};
const plName=p=>p?(p.name?`${plArea(p.ugns)} · ${p.name}`:plArea(p.ugns)):'';
// УГНС отчёта: места учёта или основное контрагента
const repUgns=r=>{const p=plOf(r);return p?p.ugns:(CPM[r.cp]||{}).ugns};
// Название вида с районом для отчётов дополнительного места: «Соцфонд · Первомайский р-н» (в списках, на странице клиента, в Telegram)
const repTitle=(r,full)=>{const t=T[r.t];const n=full?t.name:t.short;return r.pl?`${n} · ${plArea(repUgns(r))}`:n};
const plOpen=(p,m)=>p.from<=m&&(!p.to||m<=p.to);
// Места, где в периоде p сдаётся вид t: место действует хотя бы один месяц периода и вид отмечен у места
function plsFor(c,t,p){const a=ym(pstart(t,p)),b=ym(pend(t,p));return plList(c).filter(x=>(x.types||[]).includes(t.id)&&x.from<=b&&(!x.to||a<=x.to))}
// Признак вида «Сдаётся по месту учёта»: 'yes' — галочка в окне места стоит сразу, 'opt' — по выбору, иначе нет
const byPlace=t=>t&&(t.byPlace==='yes'||t.byPlace==='opt')?t.byPlace:'';

function schedule(r){
  const t=tR(r);if(!t.sum)return [];
  const sum=r.sum||0;let dates;
  if(Array.isArray(t.inst)&&t.inst.length)dates=t.inst;
  let parts;
  if(dates){const y=r.p.y;const n=dates.length;const each=Math.floor(sum/n/10)*10;parts=dates.map(([m,d],i)=>({due:shiftWork(mkDate(y,m,d)),amount:i<n-1?each:sum-each*(n-1)}))}
  else parts=[{due:t.pay?payDueOf(tFor(r),r.p,r.due):r.due,amount:sum}];
  let left=r.paid;parts.forEach(x=>{x.paid=Math.min(left,x.amount);left-=x.paid});
  return parts;
}

/* Fees: tariff journal → monthly charges */
function tariffAt(c,m){let t=null;c.tariffs.slice().sort((a,b)=>a.from<b.from?-1:1).forEach(x=>{if(x.from<=m)t=x});return t}
const curTariff=c=>tariffAt(c,ym(TODAY));
const inService=(c,m)=>(c.periods||[]).some(p=>p.from<=m&&(!p.to||m<=p.to));
const lastPeriod=c=>c.periods[c.periods.length-1];
// Доработки 10.12.2026 (параметры оплаты), блок 3: месяц без обслуживания (нет начисления, отчётов и задач месяца; статус «Обслуживается») и своя сумма за месяц
function feeOffM(c,m){return !!(c.feeOff&&c.feeOff[m])}
// Месяц без обслуживания, за который отчёты не создаются (доработки 11.12.2026, отчёты месяца без обслуживания, П2, П5): галочка «Не создавать отчёты за этот месяц»; у отметок до доработки — не создавать
const feeOffNoRep=(c,m)=>feeOffM(c,m)&&c.feeOff[m].rep!==false;
function feeOwnM(c,m){return (c.feeOwn&&c.feeOwn[m])||null}
// Срок оплаты за месяц — «день оплаты» этого месяца; если он раньше начала обслуживания или дня, когда контрагента завели, — тот же день следующего месяца
function feeDue(c,m){let d=mkDate(+m.slice(0,4),+m.slice(5,7),c.feeDay);const s=c.start||'',cr=(c._ca||'').slice(0,10);if(d<s||d<=cr){const n=addMonths(m,1);d=mkDate(+n.slice(0,4),+n.slice(5,7),c.feeDay)}return d}
// Разовый контрагент вне архива — «Обслуживается»: его отчёты, назначенные вручную, видны в «Просрочено» и «В этом месяце» (ТЗ; решение заказчика 30.10.2026, продукт п. В-14)
// Разовый, который никогда не был на постоянном обслуживании: ни начислений, ни показателей. Переведённый из постоянных (onceFrom — с какого месяца он разовый) хранит начисления, долг и показатели прежних месяцев (доработки 25.12.2026, ч. 2, П2)
const noSvc=c=>c.kind==='oneoff'&&!c.onceFrom;
const cpStatus=c=>c.archived?'В архиве':c.kind==='oneoff'||inService(c,ym(TODAY))?'Обслуживается':'Приостановлен';
// Отчёт за период нужен, если контрагент обслуживался хотя бы один месяц периода: квартальный и годовой — тоже (ТЗ; решение заказчика 30.10.2026, продукт п. В-11)
function pInService(c,t,p){const e=ym(pend(t,p));for(let m=ym(pstart(t,p));m<=e;m=addMonths(m,1))if(inService(c,m)&&!feeOffNoRep(c,m))return true;return false}
const repInService=(c,r)=>c.kind==='oneoff'||pInService(c,tFor(r),r.p);
const pTxt=m=>m.slice(5)+'.'+m.slice(0,4);
const periodsText=c=>(c.periods||[]).map(p=>`${pTxt(p.from)}–${p.to?pTxt(p.to):'…'}`).join(', ')+(c.feeOff&&Object.keys(c.feeOff).length?'; без обслуживания: '+Object.keys(c.feeOff).sort().map(pTxt).join(', '):'');
const fileName=(t,r)=>`квитанция_${t.short.replace(/[\s.\/]+/g,'')}_${r.plabel.replace(/[\s.]+/g,'-')}.pdf`;
// Месяцы платы за обслуживание: с более позднего из месяца начала обслуживания и месяца, когда контрагента завели в программе, по идущий месяц;
// долг прошлых лет остаётся (решение заказчика 27.10.2026, продукт п. В-5)
// Галочка «Начислить и за месяцы до заведения в программе» (c.feeFromStart) — с месяца начала обслуживания (Доработки 10.12.2026, блок 2, пункт 3)
const feeM0=c=>c.feeFromStart?c.start.slice(0,7):maxIso(c.start.slice(0,7),(c._ca||'').slice(0,7));
// Месяц, за который вообще идёт начисление: не раньше первого месяца начислений и внутри периода обслуживания (будущие месяцы — тоже)
const feeIn=(c,m)=>!noSvc(c)&&m>=feeM0(c)&&inService(c,m);
function feeMonths(c){if(noSvc(c))return [];const out=[];let m=feeM0(c);const end=ym(TODAY);while(m<=end){if(inService(c,m))out.push(m);m=addMonths(m,1)}return out}
// Месяц без обслуживания — 0, своя сумма — она сама; при годовой ставке отметки начисление не меняют (блок 3)
function feeCharge(c,m){const t=tariffAt(c,m);if(!t)return 0;if(t.per==='Y')return m.slice(5)===t.from.slice(5)?t.amount:0;if(feeOffM(c,m))return 0;const own=feeOwnM(c,m);if(own)return own.a;
  if(m===c.start.slice(0,7)&&c.start.slice(8)!=='01'){if(c.first==='next')return 0;if(c.first==='prorate'){const days=+lastDay(m).slice(8);const left=days-(+c.start.slice(8))+1;return Math.round(t.amount*left/days)}}
  return t.amount}

