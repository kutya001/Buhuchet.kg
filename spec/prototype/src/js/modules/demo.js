'use strict';
// Демо-организация: кнопка «Посмотреть на демо-организацию» на лендинге (ТЗ «Лендинг» → «Демо-организация», решение заказчика 01.11.2026)
/* ═════════════ Демо-организация ═════════════ */
/* В прототипе кнопка открывает программу демо-организации от лица владельца с полосой «Демо-версия…»; «Вернуться на сайт» и «Оставить заявку» ведут на лендинг.
   Демо-версия для сайта (buhuchet.kg/demo) — тот же файл, собранный с признаком BU_DEMO (python3 build.py → dist/demo.html):
   сразу программа без экрана входа и без Админки, свои ключи хранилища браузера (budemo.*), исходящие запросы запрещены (Content-Security-Policy: connect-src 'none'),
   «Оставить заявку» и «Вернуться на сайт» переходят на страницы сайта из BU_DEMO.lead и BU_DEMO.site. */
const DEMO={build:typeof BU_DEMO!=='undefined'&&!!BU_DEMO,on:false,ro:null,done:new Set(),hide:false};
DEMO.on=DEMO.build;
/* Доработки 22.12.2026, П2 и П9: демо-данные выгружены осенью, и без правки сегодня они открываются сотнями просрочек — гость думает, что программа такая.
   demoCalm приводит их к сегодняшнему дню: отчёты с прошедшим сроком сданы и оплачены, остаются несколько свежих просрочек (late) и ближайшие сроки; у клиентов из calm просрочек нет — их страницу показывает подсказка.
   Меняет только нетронутые записи (keep(r) — запись правил пользователь). Числа не случайные: одни и те же данные дают один и тот же вид */
function demoCalm(d,{late=3,keep=null,calm=null}={}){const arch=new Set(d.contractors.filter(c=>c.archived).map(c=>c.id)),t=r=>typeof tR==='function'?tR(r):T[r.t],live=r=>T[r.t]&&!r.superseded&&!arch.has(r.cp)&&!(keep&&keep(r));
  const past=d.reports.filter(r=>live(r)&&OPEN.has(r.status)&&r.due<TODAY).sort((a,b)=>a.due<b.due?1:a.due>b.due?-1:a.id-b.id),left=new Set(),seen=new Set();
  past.forEach(r=>{if(left.size<late&&!t(r).payOnly&&r.status!=='Требует исправления'&&r.due>=addDays(TODAY,-14)&&!seen.has(r.cp)&&!(calm&&calm.has(r.cp))){left.add(r.id);seen.add(r.cp)}});
  const last={};d.reports.forEach(r=>{if(r.sum>0&&r.status==='Сдан'){const k=r.cp+'|'+r.t;if(!last[k]||last[k].pkey<r.pkey)last[k]=r}});
  let op=d.moneyOps.reduce((m,o)=>Math.max(m,+o.id||0),0);const recv={};d.moneyOps.forEach(o=>{if(o.kind==='in')(o.alloc||[]).forEach(x=>{recv[x.r]=(recv[x.r]||0)+x.a})});
  const pay=(r,day)=>{const need=Math.round((r.sum-(r.paid||0))*100)/100;if(!(need>0))return;const base={cp:r.cp,by:r.resp,holder:r.resp,report:r.id,files:[]},inn=Math.round((r.sum-(recv[r.id]||0))*100)/100,tt=`${T[r.t].short} ${r.plabel||''}`.trim();
    if(inn>0){d.moneyOps.push({...base,id:++op,kind:'in',amount:inn,date:day,total:inn,alloc:[{r:r.id,a:inn}],feeAlloc:[],note:'За '+tt,_ca:day+' 10:20'});recv[r.id]=(recv[r.id]||0)+inn}
    d.moneyOps.push({...base,id:++op,kind:'pay',amount:need,date:day,note:tt,_ca:day+' 14:05'});r.paid=r.sum};
  past.filter(r=>!left.has(r.id)).forEach((r,i)=>{const day=addDays(r.due,-1-r.id%4),k=last[r.cp+'|'+r.t],at=`${day} ${10+r.id%7}:${10+r.id%47}`,was=r.status;
    if(t(r).sum&&r.sum==null)r.sum=k?Math.max(10,Math.round(k.sum*(88+r.id*7%25)/1000)*10):0;
    if(t(r).payOnly&&!(r.sum>0))r.sum=3000;if(t(r).sum)pay(r,day);
    Object.assign(r,{status:'Сдан',subDate:day,subBy:r.resp,subAt:at,_ub:r.resp,_ua:at});
    // Последние шесть ждут подтверждения старшего бухгалтера — видно, как работает подтверждение
    if(i>=6)Object.assign(r,{confAt:addDays(day,1)+' 11:15',confBy:'e2',confNote:''});
    d.history.push({at,who:r.resp,ent:'r',id:r.id,cp:r.cp,what:`Статус: ${was} → Сдан${r.sum>0?`, сумма к уплате ${fmtM(r.sum,false)} сом`:''}`})});
  // Сданные раньше, но не оплаченные: два последних остаются просрочкой оплаты, остальные оплачены в срок
  d.reports.filter(r=>live(r)&&r.status==='Сдан'&&r.sum>(r.paid||0)&&r.payDue&&r.payDue<TODAY).sort((a,b)=>a.payDue<b.payDue?1:-1).slice(2).forEach(r=>pay(r,r.payDue));
  return d}
// Рабочие данные прототипа и демо-версии: один раз, после загрузки (start.js); в пустой организации и в загруженном файле ничего не меняется
function demoCalmRun(){if(!DB.meta||DB.meta.mode==='empty'||DB.meta.calm2212)return;DB.meta.calm2212=TODAY;derive();
  const seed=new Map((DBSRC.demo.db.reports||[]).map(r=>[r.id,r._ua]));demoCalm(dbOrg(),{keep:DB.meta.calmNew?null:r=>r._ub!=='system'&&seed.get(r.id)!==r._ua,calm:new Set(CPS.filter(pgOn).map(c=>c.id))});delete DB.meta.calmNew;derive();
  // Плата за обслуживание: прошлые месяцы оплачены, два должника остаются
  CPS.filter(c=>c.feeDebt>0).sort((a,b)=>a.feeDebt-b.feeDebt||a.id-b.id).slice(2).forEach(c=>feeMonths(c).forEach(m=>{const x=feeLeftAt(c,m).over;if(!(x>0))return;c.feePaid=c.feePaid||{};c.feePaid[m]=r2f((c.feePaid[m]||0)+x);FEEPAYS.push({id:fpId(),cp:c.id,month:m,amount:x,alloc:[{m,a:x}],date:minIso(feeDue(c,m),TODAY),by:'e2',holder:'org'})}));
  // Задачи с прошедшим сроком — на ближайшие дни, одна остаётся просроченной
  OPID=nextNum(OPS);
  TASKS.filter(t=>taskOver(t)&&!t.ser).sort((a,b)=>a.date<b.date?-1:1).forEach((t,i)=>{t.date=t.kind==='month'?lastDay(ym(TODAY)):i?addDays(TODAY,i%8):addDays(TODAY,-2)});derive()}
const demoOwner=()=>EMP.find(e=>e.role==='owner'&&e.active!==false)||EMP.find(e=>e.active!==false)||EMP[0];
function demoStrip(){let el=$('#demo-strip');if(!DEMO.on){if(el)el.remove();document.documentElement.style.removeProperty('--demo-h');if(DEMO.ro){DEMO.ro.disconnect();DEMO.ro=null}return}
  const t=LT('land.demo.strip'),i=t.indexOf(':'),a=i>0?t.slice(0,i):t,b=i>0?t.slice(i):'';
  if(!el){el=document.createElement('div');el.id='demo-strip';el.className='demo-strip';el.setAttribute('role','region');el.setAttribute('aria-label',a);document.body.prepend(el)}
  el.innerHTML=`<span class="ds-t">${ic('eye','sm')}<span><b>${esc(a)}</b><span class="ds-sub">${esc(b)}</span></span></span><span class="ds-r"><button type="button" class="btn sm cta" data-demo-lead>${LE('land.btn.lead')}</button><button type="button" class="btn sm" data-demo-back>${LE('land.demo.back')}</button></span>`;
  // «С чего начать» (П9): три шага — отчёты недели, карточка клиента, его страница; пройденный шаг отмечен
  if(!DEMO.hide)el.innerHTML+=`<div class="ds-steps" role="group" aria-label="${LE('land.demo.steps')}"><b>${LE('land.demo.steps')}</b>${[1,2,3].map(n=>`<button type="button" class="ds-st ${DEMO.done.has(n)?'ok':''}" data-demo-step="${n}"><i>${DEMO.done.has(n)?ic('check','sm'):n}</i><span>${LE('land.demo.step.'+n)}</span></button>`).join('')}<button type="button" class="ds-x" data-demo-hide aria-label="${LE('land.demo.steps.x')}" title="${LE('land.demo.steps.x')}">${ic('x','sm')}</button></div>`;
  const set=()=>document.documentElement.style.setProperty('--demo-h',el.offsetHeight+'px');set();
  if(!DEMO.ro&&'ResizeObserver' in window){DEMO.ro=new ResizeObserver(set);DEMO.ro.observe(el)}}
// Клиент для шагов 2 и 3 — тот, у кого включена страница по ссылке; код в демо вводить не нужно
const demoCp=()=>CPS.find(c=>!c.archived&&pgOn(c))||CPS.find(c=>!c.archived);
function demoStep(n){const c=demoCp();DEMO.done.add(n);if(PUB.open)pubClose();MODALS.slice().forEach(m=>m.close());demoStrip();
  if(n===1)return go('reports','week');if(!c)return;if(n===2)return openCp(c);
  if(!pgOn(c))return toast('Страница клиента в демо выключена','lock');pubShow(ORG.slug,c.inn);PUB.open.demo=true;pubDraw()}
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-demo-step],[data-demo-hide]');if(!b)return;e.preventDefault();if(b.dataset.demoStep)return demoStep(+b.dataset.demoStep);DEMO.hide=true;demoStrip()});
function demoOn(){DEMO.on=true;DEMO.done.clear();DEMO.hide=false;document.body.classList.add('demo-on');demoStrip()}
function demoOff(){if(DEMO.build||!DEMO.on)return;DEMO.on=false;document.body.classList.remove('demo-on');demoStrip();renderSide()}
// Прототип: лендинг → программа демо-организации от лица владельца
function demoOpen(){if(DEMO.build)return;
  const run=()=>{landHide();const lg=$('#login');if(lg)lg.remove();S.loggedIn=true;demoOn();const o=demoOwner();
    if(S.me!==o.id)switchUser(o.id);else{MODALS.slice().forEach(m=>m.close());location.hash='#home';renderSide()}buIntro()};
  if(DATA_MODE==='empty')return confirmDlg({title:'Включить демо-данные?',text:'Демо-организация открывается на демо-данных (demoDB.json). Данные пустой организации в прототипе пропадут.',ok:'Включить',run:()=>{setDataMode('demo');run()}});
  run()}
// «Вернуться на сайт» и «Оставить заявку»: в демо-версии для сайта — переход на страницу сайта, в прототипе — лендинг
function demoExit(to){if(DEMO.build){location.href=to==='lead'?BU_DEMO.lead:BU_DEMO.site;return}location.hash=to==='lead'?'#landing/lead':'#landing'}
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-demo-lead],[data-demo-back]');if(!b)return;e.preventDefault();demoExit(b.hasAttribute('data-demo-lead')?'lead':'site')});
if(DEMO.build){document.body.classList.add('demo-on');addEventListener('DOMContentLoaded',()=>{demoStrip();const b=document.getElementById('demo-boot');if(b)b.remove()})}
