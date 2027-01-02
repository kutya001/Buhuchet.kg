'use strict';
// Управленческий учёт и зарплата фирмы (доработки 01.01.2027, П1–П15): данные, счета, расчёт зарплаты, движение денег, прибыль.
// Учёт только своей фирмы, не её клиентов; без проводок. Всё, что считается, считается здесь: экраны, ИИ и выгрузки берут цифры отсюда.
/* ═════════════ Управленческий учёт: данные ═════════════
   DB.mgmt: since — «Вести учёт с» (первое число месяца); done — пройденные шаги настройки; tariff — тариф Соцфонда фирмы; met — методы начисления с обычными суммами;
   acc0 — остатки счетов на дату начала; cats — статьи; sups — поставщики; exps — расходы (pays — оплаты, due — «Ещё не оплачен», old — долг до начала учёта, spread — на сколько месяцев);
   recur — повторяющиеся и разовые плановые платежи (поля — в mgmt-plan.js); moves — переводы, вложения, займы, прочий доход; workers — работники без входа; terms — условия оплаты с датой «Действует с»;
   ytd — начислено и удержано с начала года; sheets — документы начисления (fix — исправление утверждённого: пока его не записали, действует прежний расчёт);
   pls — ведомости на выплату: rows — кому и сколько; outs — сами выплаты, каждая на одного человека и отдельной операцией (pl — ведомость); taxp — оплаты налога и взносов; abs — отсутствия; prems — премии и корректировки (corr);
   resp — журнал ответственных; recs — сверки; closed — закрытые периоды; plan — план по статьям; vac — начальный остаток отпуска и средний заработок; fired — увольнения;
   tabs — поправки табеля: месяц → сотрудник → день → часы; payDay — день выплаты зарплаты; у ведомости cfg — кого и какие методы в этом документе не считать */
const MA=DB.mgmt;
const MA_LISTS=['pls','cats','sups','exps','recur','moves','workers','terms','sheets','outs','taxp','abs','prems','resp','recs','closed','holds'];
const MA_OBJS=['respNow','acc0','ytd','plan','vac','fired','done','tabs'];
const MA_CATS=[['pay','Зарплата',1],['paytax','Налоги и взносы с зарплаты',1],['intern','Стажёрские',1],['bonus','Бонусы сотрудникам',1],['ftax','Налоги фирмы'],['rent','Аренда'],['util','Коммунальные услуги'],['net','Связь и интернет'],['soft','Программы и подписки'],['ads','Реклама'],['edu','Обучение'],['car','Транспорт'],['bank','Банк'],['other','Прочее']];
const MA_METS=[['salary','Оклад','сом в месяц','За отработанные дни по производственному календарю'],['fee','Процент от оплат за обслуживание','%','От денег, которые за месяц заплатили свои контрагенты'],['cp','Сумма за контрагента','сом в месяц','За каждого своего контрагента на обслуживании'],['rep','Сумма за сданный отчёт','сом за отчёт','Получает тот, кто сдал отчёт'],['prem','Премия','сом','Разовая или каждый месяц, с причиной']];
const MA_MM=Object.fromEntries(MA_METS.map(x=>[x[0],x]));
const MA_KINDS=[['td','Трудовой договор'],['sov','Совместитель'],['ip','ИП или патент, без удержаний'],['st','Стажёр, без налога и взносов']];
const maKindName=k=>(MA_KINDS.find(x=>x[0]===k)||['',''])[1];
function maInit(){MA_LISTS.forEach(k=>{if(!Array.isArray(MA[k]))MA[k]=[]});MA_OBJS.forEach(k=>{if(!MA[k])MA[k]={}});
  if(!MA.cats.length)MA.cats.push(...MA_CATS.map(([id,name,sys])=>({id,name,...(sys?{sys:1}:{})})));
  if(!MA.met)MA.met={salary:{on:1,v:40000},fee:{on:0,v:15},cp:{on:0,v:5000},rep:{on:0,v:300,by:{}},prem:{on:1}};if(!MA.tariff)MA.tariff='spino';
  // До v229 одна выплата была сразу на нескольких человек: теперь ведомость и по операции на каждого
  if(MA.outs.some(o=>!o.pl)){const N=[];let n=MA.outs.reduce((a,x)=>Math.max(a,+String(x.id).slice(2)||0),0);MA.outs.forEach(o=>{if(o.pl){N.push(o);return}const au={_ub:o._ub,_cb:o._cb,_ua:o._ua,_ca:o._ca},p={id:maId(MA.pls,'pl'),m:o.m,kind:o.kind,acc:o.acc,date:o.date,rows:Object.entries(o.items).map(([emp,sum])=>({emp,sum})),...au,...(o.del?{del:o.del}:{})};MA.pls.push(p);Object.entries(o.items).forEach(([e,v],i)=>N.push({...o,id:i?'po'+(++n):o.id,items:{[e]:v},pl:p.id}))});MA.outs=N}
  // Закрытие месяца — документ: один на месяц, прежние записи об открытии остаются в его истории
  if(MA.closed.some(x=>!x.st)){const M={};MA.closed.forEach(x=>{const p=M[x.m]||(M[x.m]={m:x.m,hist:[]});if(x.hist)p.hist.push(...x.hist);else{p.hist.push({k:'ok',by:x.by,at:x.at});if(x.reopened)p.hist.push({k:'open',by:x.reBy||x.by,at:x.reopened,why:x.why||''})}Object.assign(p,{by:x.by,at:x.at,net:x.net,st:x.st||(x.reopened?'open':'ok'),_cb:p._cb||x._cb||x.by,_ca:p._ca||x._ca||x.at})});MA.closed=Object.values(M);MA.closed.forEach((x,i)=>x.id='cm'+(i+1))}}
maInit();
const maOn=()=>feat('mgmt'),maR2=n=>Math.round((+n||0)*100+1e-6)/100;
function maId(L,p){return p+(L.reduce((a,x)=>Math.max(a,+String(x.id).slice(p.length)||0),0)+1)}
const maCat=id=>MA.cats.find(c=>c.id===id)||{id,name:'Прочее'};
const maCatsOwn=cur=>MA.cats.filter(c=>!c.sys&&(!c.off||c.id===cur));
const maSup=id=>MA.sups.find(s=>s.id===id);
const maStart=()=>MA.since||ym(TODAY)+'-01';
const maLog=(id,what,pay)=>log(pay?'mapay':'ma',id,what);
// Права: деньги и отчёты — maView, ввод — maEdit, закрытие — maClose, зарплата всех — payView, расчёт и выплата — payRun
const maCan=p=>maOn()&&can(p),maOwner=()=>!isAdmin()&&!!me()&&me().role==='owner';
const maNo=(p,t)=>{toast(t||`Нужно право «${aiPermName(p)}»`,'lock',true)};

/* ── Закрытый период ── */
// k — раздел (MC_ACC в mgmt-close.js): в закрытом месяце владелец может открыть доступ к разделу отдельно; без k — закрыт ли сам месяц
const maShut=(m,k)=>MA.closed.some(x=>x.m===m&&x.st==='ok'&&!(k&&x.acc&&x.acc[k]));
function maShutErr(d,k='ops'){if(!d)return '';const m=d.slice(0,7);return m<ym(maStart())?`Учёт ведётся с ${fmtD(maStart())}`:maShut(m,k)?`${ymLabel(m)[0].toUpperCase()+ymLabel(m).slice(1)} закрыт: записать нельзя`:''}
const maDateErr=(d,fut,k)=>!d?'Укажите дату':!fut&&d>TODAY?'Дата не может быть позже сегодняшней':maShutErr(d,k);

/* ── Счета фирмы: из реквизитов организации, наличные и «У владельца» ── */
function maAccs(){return [...ORG.accounts.map(a=>({id:accKey(a),name:a.kind==='phone'?`Кошелёк ${rqNum(a)}`:rqProv(a),sub:a.kind==='phone'?'по номеру телефона':'р/с '+rqNum(a),icon:a.kind==='phone'?'phone':'landmark',bank:1,mainTax:a.mainTax})),{id:'cash',name:'Наличные',sub:'касса фирмы',icon:'coins'},{id:'owner',name:'У владельца',sub:'деньги фирмы на руках у владельца',icon:'user'}]}
const maAcc=id=>maAccs().find(a=>a.id===id)||{id,name:'Счёт удалён',sub:'',icon:'alert'};
const maAccOpts=(none)=>[...(none?[['',none]]:[]),...maAccs().map(a=>[a.id,a.name])];
const maFeeAcc=f=>{const t=f.to;return !t||t==='org'?fpTo()[0][0]:t};

/* ── Работники: сотрудники организации и работники без входа ── */
const maWho=id=>{const w=MA.workers.find(x=>x.id===id);if(w)return {id,name:w.name,short:w.name,nologin:1,active:!w.off,w};const e=EM[id];return e?{id,name:e.fio,short:e.short,active:e.active!==false,e}:{id,name:'Удалён',short:'Удалён',active:false}};
const maPeople=()=>[...EMP.map(e=>e.id),...MA.workers.map(w=>w.id)].map(maWho);
const maTermsOf=id=>MA.terms.filter(t=>t.emp===id&&!t.del).sort((a,b)=>a.from<b.from?-1:1);
const maTerm=(id,m)=>{const e=lastDay(m||ym(TODAY));return maTermsOf(id).filter(t=>t.from<=e).pop()||null};
// Кто участвует в расчёте месяца: есть условия, принят до конца месяца и не уволен раньше его начала
const maInMonth=m=>maPeople().filter(p=>{const t=maTerm(p.id,m),f=MA.fired[p.id];return t&&t.hired<=lastDay(m)&&(!f||f.date>=m+'-01')});

/* ── Ответственный за контрагента на дату: журнал ведётся с даты начала учёта, до первой записи — нынешний ── */
const maRespKey=c=>MA.resp.filter(x=>x.cp===c.id).sort((a,b)=>a.from<b.from?-1:1);
function maRespAt(c,d){const L=maRespKey(c);if(!L.length)return c.resp;const x=L.filter(y=>y.from<=d).pop();return x?x.emp:L[0].was||c.resp}
// Смена ответственного замечается при каждом пересчёте: в каких бы окнах её ни сделали, в журнале появится строка с датой
function maRespTrack(){if(!maOn())return;const N=MA.respNow;CPS.forEach(c=>{const r=c.resp||null,was=N[c.id];if(was===undefined){N[c.id]=r;return}if(r===was)return;const L=maRespKey(c),same=L.find(y=>y.from===TODAY);if(same)same.emp=r;else MA.resp.push({cp:c.id,from:TODAY,emp:r,...(L.length?{}:{was})});N[c.id]=r})}

/* ── Ставки: тариф фирмы из справочника, вычет 1 000 сом, подоходный налог 10 % ── */
const MA_DED=1000,MA_TAX=.1;
const maTar=()=>sfById(MA.tariff)||sfTariffs()[0];
function maRates(m){const t=maTar(),p=(t&&t.parts)||[],pct=re=>{const x=p.find(y=>re.test(y.payer));return x?parseFloat(String(x.rate).replace(',','.'))/100||0:0};return {firm:pct(/работодатель/i),emp:pct(/работник/i),cap:sfCapNum(sfCapAt(t,m+'-01'))||Infinity,name:t?sfShort(t):''}}
function maAvgW(m){const u=ORG.ugns,L=(DB.ref.avgWages||[]).filter(w=>w.from<=m+'-31'&&(u?(w.ugns||[]).includes(u):/Бишкек/.test(w.place))).sort((a,b)=>a.from<b.from?-1:1);const w=L[L.length-1];return w?w.full||w.sum||0:0}
// Удержания с начисленного: взносы, налог, «Доплата налога за счёт фирмы» (база ниже среднемесячной зарплаты), на руки, стоит фирме
// Правила «часть 8» (Т1–Т5): больничный вне базы; взнос фирмы — не меньше чем со средней; доплата = (средняя − база) × 10 % нарастающим итогом с начала года
// o: ded — доп. вычет, rate — ставка, part — отработанная часть месяца, short — договор меньше 15 дней, noAvg — средняя для налога не применяется, sick — больничный, prev — итоги прошлых месяцев года
const maDedOf=(kind,o={})=>(kind==='sov'||o.short?0:MA_DED)+(+o.ded||0);
function maHold(all,kind,m,o={}){if(kind==='st'||kind==='ip')return {soc:0,tax:0,net:maR2(all),firm:0,top:0,cost:maR2(all)};
  const sick=maR2(Math.min(all,o.sick||0)),g=maR2(all-sick),r=maRates(m),dd=maDedOf(kind,o),av=g>0?maR2(maAvgW(m)*(o.rate||1)*(o.part??1)):0,soc=maR2(Math.min(g,r.cap)*r.emp),firm=maR2(Math.min(Math.max(g,av),r.cap)*r.firm),base=maR2(Math.max(0,g-soc-dd)),tax=maR2(base*MA_TAX),use=!(kind==='sov'||o.noAvg),p=o.prev||{ta:0,tb:0,top:0},ta=use?av:0,tb=use?base:0,top=use&&av?maR2(Math.max(0,(p.ta+ta-p.tb-tb)*MA_TAX-p.top)):0;
  return {soc,tax,net:maR2(all-soc-tax),firm,top,cost:maR2(all+firm+top),av,ta,tb,dd,sick,...(p.ta?{pv:p}:{})}}
// Средние, базы и доплаты прошлых месяцев этого года: по утверждённым документам
const maTopPrev=(id,m)=>MA.sheets.filter(s=>s.st==='ok'&&s.m<m&&s.m.slice(0,4)===m.slice(0,4)).map(s=>s.rows.find(r=>r.emp===id&&r.ta)).filter(Boolean).reduce((a,r)=>({ta:maR2(a.ta+r.ta),tb:maR2(a.tb+r.tb),top:maR2(a.top+r.top)}),{ta:0,tb:0,top:0});
// Оклад «на руки» → начисленный
function maGrossUp(n,kind,m,o={}){if(kind==='st'||kind==='ip')return n;const r=maRates(m),ded=maDedOf(kind,o),g=(n-ded*MA_TAX)/((1-r.emp)*(1-MA_TAX));return maR2(g*(1-r.emp)>ded?g:n/(1-r.emp))}

/* ── Дни месяца ── */
const maDays=m=>{const o=[];for(let d=m+'-01';d<=lastDay(m);d=addDays(d,1))o.push(d);return o};
const maAbs=(id,m)=>MA.abs.filter(a=>a.emp===id&&!a.del&&a.from<=lastDay(m)&&a.to>=m+'-01');
const maAbsDays=(a,m)=>maDays(m).filter(d=>d>=a.from&&d<=a.to);
const MA_ABS={vac:'Отпуск',sick:'Больничный',free:'Без содержания'};
// Средний заработок в день: начислено за 3 прошлых месяца / 3 / 29,6 (ТК ст. 95); до начала учёта — введённый вручную
function maAvgDay(id,m){const L=[1,2,3].map(k=>addMonths(m,-k)).map(k=>{const s=maSheet(k),r=s&&s.st==='ok'&&s.rows.find(x=>x.emp===id);return r?r.gross-(r.sick||0):null});
  if(L.every(x=>x!=null))return {v:maR2(L.reduce((a,x)=>a+x,0)/3/29.6),how:`${som(L.reduce((a,x)=>a+x,0))} за 3 месяца / 3 / 29,6`};
  const v=(MA.vac[id]||{}).avg;if(v)return {v:maR2(v/29.6),how:`средний заработок ${som(v)} введён вручную / 29,6`};
  const t=maTerm(id,m),s=t&&t.met.salary;return {v:maR2((s?s.v*(t.rate||1):0)/29.6),how:`нет трёх месяцев учёта: взят оклад / 29,6`,est:1}}
function maVacLeft(id,till){const ts=maTermsOf(id);if(!ts.length||maTerm(id).kind==='st'||maTerm(id).kind==='ip')return null;const from=ts[0].hired>maStart()?ts[0].hired:maStart(),n=Math.max(0,diffDays(till||TODAY,from)+1),used=MA.abs.filter(a=>a.emp===id&&a.kind==='vac'&&!a.del).reduce((s,a)=>s+diffDays(a.to,a.from)+1,0);return Math.max(0,Math.round(((MA.vac[id]||{}).left||0)+n*28/365-used))}

/* ── Расчёт одного человека за месяц. lines — «Как посчитано»: каждая строка объясняет себя словами ── */
// Прошлые отчёты, закрытые владельцем, в зарплату за отчёты не входят: когда их сдали, платформа не знает
const maSubDay=r=>clS(r)?'':String(repConfOn()?r.confAt||'':r.subAt||r.subDate||'').slice(0,10);
const maRepWho=r=>r.subBy||r.resp;
// Отчёты, за которые уже заплатили в утверждённых ведомостях прошлых месяцев: за один отчёт платим один раз
function maRepPaid(id,m){const o=new Map();MA.sheets.filter(s=>s.st==='ok'&&s.m<m).sort((a,b)=>a.m<b.m?-1:1).forEach(s=>s.rows.forEach(r=>(r.reps||[]).forEach(x=>{if(x.back)o.delete(x.r+':'+r.emp);else o.set(x.r+':'+r.emp,{r:x.r,emp:r.emp,v:x.v})})));return [...o.values()].filter(x=>!id||x.emp===id)}
// Настройка документа начисления: off — кого не включать, met — какие методы у человека не считать
const maCfg=m=>(maSheet(m)||{}).cfg||{};
// Табель: сколько часов в этот день. Поправка из MA.tabs важнее графика, отсутствие важнее поправки
const maHours=t=>8*Math.min(1,t&&t.rate||1),maTabO=(id,m,d)=>{const x=((MA.tabs[m]||{})[id]||{})[+d.slice(8)];return x==null?null:+x};
const maTabPart=(id,m,d,t)=>{const o=maTabO(id,m,d);return o==null?1:Math.min(1,o/maHours(t))};
function maCalc(id,m){const t=maTerm(id,m),p=maWho(id),f=MA.fired[id],L=[],add=(k,name,how,sum)=>L.push({k,t:name,how,sum:maR2(sum)});let reps=[];
  const days=maDays(m),wd=days.filter(isWorking),inJob=d=>d>=t.hired&&(!f||d<=f.date),abs=maAbs(id,m),off=new Set(abs.flatMap(a=>maAbsDays(a,m))),work=wd.filter(d=>inJob(d)&&!off.has(d)),o={ded:t.ded,rate:t.rate||1,noAvg:t.noAvg,short:days.filter(inJob).length<15},X=(maCfg(m).met||{})[id]||[],M=Object.fromEntries(Object.entries(t.met).filter(([k])=>!X.includes(k))),W=maR2(work.reduce((a,d)=>a+maTabPart(id,m,d,t),0)),rt=t.rate&&t.rate!==1?` × ставка ${String(t.rate).replace('.',',')}`:'';
  if(M.salary){const g=M.salary.net?maGrossUp(M.salary.v,t.kind,m,o):M.salary.v;add('salary',t.kind==='st'?'Стажёрские':'Оклад',`${som(g)}${M.salary.net?` (на руки ${som(M.salary.v)})`:''}${rt}${W===wd.length?`, отработан весь месяц: ${wd.length} раб. дн.`:` × ${String(W).replace('.',',')} из ${wd.length} рабочих дней по табелю`}`,wd.length?g*(t.rate||1)*W/wd.length:0)}
  if(M.fee){const L2=FEEPAYS.filter(x=>!x.del&&ym(x.date)===m&&x.date>=maStart()&&CPM[x.cp]&&maRespAt(CPM[x.cp],x.date)===id),s=L2.reduce((a,x)=>a+(x.back?-x.amount:x.amount),0);add('fee','Процент от оплат за обслуживание',`${String(M.fee.v).replace('.',',')} % от ${som(s)}, оплат: ${L2.length}`,Math.max(0,s)*M.fee.v/100)}
  if(M.cp){let n=0,part=0;CPS.forEach(c=>{if(noSvc(c)||!inService(c,m)||feeOffM(c,m))return;const k=days.filter(d=>inJob(d)&&maRespAt(c,d)===id).length;if(!k)return;n++;part+=k/days.length});add('cp','Сумма за контрагента',`${som(M.cp.v)} × ${n} ${plural(n,'контрагент','контрагента','контрагентов')}${Math.abs(part-n)>.001?`, за дни ответственности (${String(maR2(part)).replace('.',',')} полного месяца)`:''}`,M.cp.v*part)}
  if(M.rep){const was=maRepPaid(null,m),had=new Set(was.map(x=>x.r)),by=(MA.met.rep||{}).by||{},R=REPORTS.filter(r=>r.status==='Сдан'&&!r.superseded&&maSubDay(r).slice(0,7)===m&&maSubDay(r)>=maStart()&&maRepWho(r)===id&&!had.has(r.id)),v=r=>by[r.t]!=null?by[r.t]:M.rep.v,sum=R.reduce((a,r)=>a+v(r),0);
    reps=R.map(r=>({r:r.id,v:v(r)}));const own=R.some(r=>v(r)!==M.rep.v);add('rep','Сумма за сданный отчёт',`${own?`отчётов: ${R.length}, у части видов своя сумма`:`${som(M.rep.v)} × ${R.length} ${plural(R.length,'отчёт','отчёта','отчётов')}`}`,sum);
    const back=was.filter(x=>x.emp===id&&(y=>!y||y.status!=='Сдан')(REPORTS.find(y=>y.id===x.r)));if(back.length){reps.push(...back.map(x=>({r:x.r,v:-x.v,back:1})));add('rep','Возвращены на исправление',`отчётов: ${back.length}, оплачены в прошлых ведомостях`,-back.reduce((a,x)=>a+x.v,0))}}
  MA.prems.filter(x=>x.emp===id&&!x.del&&x.corr&&x.m===m).forEach(x=>add('corr','Корректировка',x.why,x.sum));
  (X.includes('prem')?[]:MA.prems).filter(x=>x.emp===id&&!x.del&&!x.corr&&(x.m===m||x.every&&x.m<=m&&(!x.till||m<=x.till))).forEach(x=>add('prem',x.sum<0?'Премия уменьшена':'Премия',x.why,x.sum));
  const pr=L.filter(x=>x.k==='prem').reduce((a,x)=>a+x.sum,0);if(pr<0)add('prem','Премия не бывает меньше нуля','уменьшение больше премии не учитывается',-pr);
  if(t.kind!=='st'&&t.kind!=='ip'){abs.filter(a=>a.kind==='vac').forEach(a=>{const n=maAbsDays(a,m).length,v=maAvgDay(id,a.from.slice(0,7));add('vac','Отпускные',`${n} дн. × ${som(v.v)} в день: ${v.how}`,n*v.v)});
    abs.filter(a=>a.kind==='sick'&&a.sum>0&&a.from.slice(0,7)===m).forEach(a=>add('sick','Больничный',`${fmtD(a.from)}–${fmtD(a.to)}, сумму ввёл бухгалтер`,a.sum));
    if(f&&f.date.slice(0,7)===m&&f.days>0){const v=maAvgDay(id,m);add('comp','Компенсация отпуска',`${f.days} дн. × ${som(v.v)}: ${v.how}`,f.days*v.v)}}
  const gross=maR2(Math.max(0,L.reduce((a,x)=>a+x.sum,0)));o.part=wd.length?Math.min(1,W/wd.length):0;o.sick=L.filter(x=>x.k==='sick').reduce((a,x)=>a+x.sum,0);o.prev=maTopPrev(id,m);return {emp:id,name:p.name,kind:t.kind,post:t.post||'',lines:L,gross,...maHold(gross,t.kind,m,o),reps,ded:t.ded||0,bad:t.kind==='st'&&!t.ctr?1:0}}

/* ── Ведомость ── */
const maSheet=m=>MA.sheets.find(s=>s.m===m);
const maSum=(L,k)=>maR2(L.reduce((a,x)=>a+(+x[k]||0),0));
const maOuts=(m,kind)=>MA.outs.filter(o=>!o.del&&o.m===m&&(!kind||o.kind===kind));
const maGot=(id,m,kind)=>maR2(maOuts(m,kind).reduce((a,o)=>a+(o.items[id]||0),0));
// Лишне выданное само не вычитается (ТК ст. 96): его удерживают отдельным действием, за месяц не больше 20 % от «на руки»
const MA_HOLD=.2,MA_HWHY={error:'Счётная ошибка',advance:'Аванс не отработан'};
const maHolds=(id,f)=>MA.holds.filter(h=>h.emp===id&&!h.del&&f(h)),maHeld=(id,m)=>maSum(maHolds(id,h=>h.to===m),'sum');
function maOver(id,m){const s=maSheet(m),r=s&&s.st==='ok'&&s.rows.find(x=>x.emp===id);return r?maR2(Math.max(0,maGot(id,m)+maHeld(id,m)-r.net-maSum(maHolds(id,h=>h.m===m),'sum'))):0}
const maHoldMax=(r,m)=>maR2(Math.max(0,Math.min(r.net*MA_HOLD-maHeld(r.emp,m),maLeft(r,m))));
function maLeft(r,m){return maR2(Math.max(0,r.net-maGot(r.emp,m)-maHeld(r.emp,m)))}
const maAdvOf=(r,m)=>maR2(maGot(r.emp,m,'adv')+maHeld(r.emp,m));
const maBuild=m=>maInMonth(m).filter(p=>!((maCfg(m).off||[]).includes(p.id))).map(p=>maCalc(p.id,m));
// Отпечаток версии: одобрение в чате относится к показанной ведомости, изменилось хоть одно число — кнопка не срабатывает
const maVer=(rows,m)=>{const s=JSON.stringify(rows.map(r=>[r.emp,r.gross,r.soc,r.tax,r.net,r.firm,r.top,maAdvOf(r,m)]));let h=7;for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))|0;return (h>>>0).toString(36)};
function maSheetSt(s){if(!s)return 'Не рассчитана';if(s.fix)return 'Исправляется';if(s.st!=='ok')return 'Черновик';const paid=maOuts(s.m,'pay').length,left=s.rows.reduce((a,r)=>a+maLeft(r,s.m),0);return left<=.004?'Выплачена':paid?'Выплачена частично':'Утверждена'}
const MA_ST={'Не рассчитана':['gray','circle'],'Черновик':['gray','edit'],'Исправляется':['yellow','edit'],'Утверждена':['blue','check'],'Выплачена частично':['yellow','half'],'Выплачена':['green','ok'],'Не оплачен':['gray','circle'],'Оплачен частично':['yellow','half'],'Оплачен':['green','ok'],'Просрочен':['red','alert']};
function maSheetWhy(m){return m<ym(maStart())?`Учёт ведётся с ${fmtD(maStart())}`:m>ym(TODAY)?'Месяц ещё не начался':maShut(m,'pay')?`${ymLabel(m)} закрыт`:!maInMonth(m).length?'Ни у кого не заполнены условия оплаты':''}
function maCalcSave(m){let s=maSheet(m);if(s&&s.st==='ok'&&!s.fix)return s;const rows=maBuild(m);if(s&&s.fix){s.fix.rows=rows;s.calc=nowStamp();return s}if(!s){s=born({id:maId(MA.sheets,'sh'),m,st:'draft',rows});MA.sheets.push(s)}else{s.rows=rows;touch(s)}s.calc=nowStamp();maLog(s.id,`Ведомость за ${ymLabel(m)} рассчитана: начислено ${som(maSum(rows,'gross'))}, сотрудников ${rows.length}`,1);return s}
// Документ месяца можно менять: черновик или исправление. Премия, отпуск и табель сразу попадают в него
const maRecalc=(...M)=>[...new Set(M)].forEach(m=>{const s=maSheet(m);if(s&&(s.st!=='ok'||s.fix)&&!maSheetWhy(m))maCalcSave(m)});
const maLocked=m=>{const s=maSheet(m);return maShut(m,'pay')||!!s&&s.st==='ok'&&!s.fix};
const maLockErr=m=>maShutErr(m+'-01','pay')||(maLocked(m)?`Документ за ${ymLabel(m)} утверждён: откройте его и нажмите «Исправить»`:'');
function maApprove(s){if(s.fix)return maFixDone(s);s.st='ok';s.okAt=nowStamp();s.okBy=S.me;touch(s);maLog(s.id,`Ведомость за ${ymLabel(s.m)} утверждена: на руки ${som(maSum(s.rows,'net'))}`,1);
  s.rows.forEach(r=>{const e=EM[r.emp];if(!e)return;const text=tplFill('tgMaSlip',{месяц:ymLabel(s.m)});bellPut(r.emp,{kind:'other',ev:'ma_slip',open:{k:'profile'},text,key:`ma_slip:${s.m}:${s.okAt}`});tgSvc(e,'Расчётный листок готов')})}
// Каждому человеку — своя операция; pl — ведомость, без неё (выплата через ИИ) ведомость создаётся сразу
function maPay(m,kind,items,acc,date,pl){const L=Object.entries(items),t=maR2(L.reduce((a,x)=>a+x[1],0));if(!pl){pl=born({id:maId(MA.pls,'pl'),m,kind,acc,date,rows:L.map(([emp,sum])=>({emp,sum}))});MA.pls.push(pl)}
  L.forEach(([id,v])=>{const o=born({id:maId(MA.outs,'po'),m,kind,acc,date,items:{[id]:v},pl:pl.id});MA.outs.push(o);maLog(o.id,`${kind==='adv'?'Аванс':'Зарплата'} за ${ymLabel(m)}, ${maWho(id).name}: ${som(v)}, счёт «${maAcc(acc).name}»`,1)});maLog(pl.id,`Выплачено ${som(t)}, человек ${L.length}, счёт «${maAcc(acc).name}»`,1);return pl}

/* ── Налог и взносы с зарплаты к уплате: взносы — после утверждения, налог — после выплаты; срок 20-е число следующего месяца ── */
function maPayTax(){const out=[];MA.sheets.filter(s=>s.st==='ok').forEach(s=>{const due=m=>shiftWork(addMonths(m,1)+'-20'),paid=k=>maR2(MA.taxp.filter(x=>x.m===s.m&&x.kind===k&&!x.del).reduce((a,x)=>a+x.sum,0));
    const soc=maR2(maSum(s.rows,'soc')+maSum(s.rows,'firm'));if(soc>0||paid('soc')>0)out.push({k:'soc',m:s.m,t:`Взносы в Соцфонд за ${ymLabel(s.m)}`,sum:soc,left:maR2(soc-paid('soc')),due:due(s.m)});
    let tax=0,last='';s.rows.forEach(r=>{const got=maGot(r.emp,s.m),all=r.net>0?Math.min(1,got/r.net):0;tax+=(r.tax+r.top)*all});maOuts(s.m).forEach(o=>{if(o.date>last)last=o.date});tax=maR2(tax);
    if(tax>0||paid('tax')>0)out.push({k:'tax',m:s.m,t:`Подоходный налог за ${ymLabel(s.m)}`,sum:tax,left:maR2(tax-paid('tax')),due:due(last.slice(0,7)||s.m)})});return out}

/* ── Расходы и долги поставщикам ── */
const maExps=()=>MA.exps.filter(e=>!e.del);
const maPaid=e=>maR2((e.pays||[]).filter(p=>!p.del).reduce((a,p)=>a+p.sum,0));
const maExpLeft=e=>maR2(Math.max(0,e.sum-maPaid(e)));
const maExpOver=e=>!!e.due&&maExpLeft(e)>0&&e.due<TODAY;
const maExpSt=e=>maExpLeft(e)<=0?'Оплачен':maPaid(e)>0?'Оплачен частично':'Не оплачен';
// Аванс поставщику: переплаченное по счетам минус то, что уже зачли
const maSupAdv=id=>maR2(maExps().filter(e=>e.sup===id).reduce((a,e)=>a+Math.max(0,maPaid(e)-e.sum),0)-maExps().filter(e=>e.sup===id).flatMap(e=>e.pays||[]).filter(p=>p.acc==='adv'&&!p.del).reduce((a,p)=>a+p.sum,0));
const maSupDebt=id=>maR2(maExps().filter(e=>e.sup===id).reduce((a,e)=>a+maExpLeft(e),0));
// Доля расхода в месяце m: расход вперёд раскладывается на 2–12 месяцев поровну
function maExpIn(e,m){if(e.old)return 0;const n=e.spread>1?e.spread:1,k=(+m.slice(0,4)-+e.month.slice(0,4))*12+(+m.slice(5)-+e.month.slice(5));if(k<0||k>=n)return 0;const p=maR2(e.sum/n);return k===n-1?maR2(e.sum-p*(n-1)):p}
// Что заплатить: счета поставщиков, повторяющиеся платежи, взносы и налог; просроченные первыми
function maDue(){const L=[...maExps().filter(e=>maExpLeft(e)>0).map(e=>({k:'e'+e.id,t:(maSup(e.sup)||{}).name||maCat(e.cat).name,x:maCat(e.cat).name+(e.old?' · долг до начала учёта':` · ${ymLabel(e.month)}`),sum:maExpLeft(e),due:e.due||e.month+'-01',e})),
    ...maRecDue().map(x=>({k:'r'+x.r.id+':'+x.key,t:maRecName(x.r),x:`${maRecKind(x.r)} · ${maRecTxt(x.r)}`,sum:x.r.sum||0,due:x.due,rec:x})),
    ...maPayTax().filter(x=>x.left>0).map(x=>({k:`t${x.k}:${x.m}`,t:x.t,x:'Налоги и взносы с зарплаты',sum:x.left,due:x.due,tax:x}))];
  return L.sort((a,b)=>a.due<b.due?-1:a.due>b.due?1:0)}
// Напоминания о сроках поставщикам: за 3 дня и в день срока; долг виден тем, кто видит деньги фирмы
function maBell(){if(!maOn())return;const to=EMP.filter(e=>e.active&&aiAskSee(e,'maView')).map(e=>e.id);maDue().filter(x=>x.e||x.rec).forEach(x=>{const n=diffDays(x.due,TODAY);if(n>3)return;const when=n>0?'soon':n===0?'day':'over';bellPutAll(to,{kind:'other',ev:'ma_due',open:{k:'ma',tab:'cal'},text:tplFill('tgMaDue',{поставщик:x.t,сумма:x.rec&&!x.sum?'сумма по факту':x.rec&&x.rec.r.est?`примерно ${som(x.sum)}`:som(x.sum),дата:fmtD(x.due)}),key:`ma_due:${x.k}:${x.due}:${when}`})});
  const own=EMP.filter(e=>e.active&&aiAskSee(e,'payView')).map(e=>e.id);maPeople().forEach(p=>{const t=maTerm(p.id);if(t&&t.kind==='st'&&t.till&&diffDays(t.till,TODAY)<=7)bellPutAll(own,{kind:'other',ev:'ma_intern',open:{k:'ma',tab:'pay'},text:`Стажировка заканчивается ${fmtD(t.till)}: ${p.short}. Продлите её или примите на работу`,key:`ma_intern:${p.id}:${t.till}`})})}

/* ── Движение денег: каждая строка — деньги на счёте фирмы ── */
/* Значок вида операции (замечания 02.01.2027): один и тот же в «+ Добавить», таблицах, отчётах и календаре. У своих статей расходов — монеты */
const MA_ICO={fee:'building',svc:'briefcase',proj:'briefcase',inc:'coins',tr:'repeat','own+':'user','own-':'user','loan+':'landmark','loan-':'repeat','exp:pay':'users','exp:paytax':'landmark','exp:intern':'users','exp:bonus':'gift','exp:ftax':'landmark','exp:rent':'home','exp:util':'gauge','exp:net':'globe','exp:soft':'cloud','exp:ads':'star','exp:edu':'grad','exp:car':'pin','exp:bank':'cards'};
const maIco=g=>MA_ICO[g]||'coins';
const maDot=(g,dir)=>`<span class="pl-dot ma-i ${g==='tr'||!dir?'gray':dir>0?'green':'red'}" aria-hidden="true">${ic(maIco(g),'sm')}</span>`;
const maGi=(g,dir,t)=>`<span class="ma-gi">${maDot(g,dir)}<span>${esc(t)}</span></span>`;
// Вид по подписи — для отчётов и долгов, где хранится только название
function maGOf(t){const N={'Обслуживание':'fee','Разовые услуги':'svc','Поставщики':'svc','Прочий доход':'inc','Зарплата':'exp:pay','Стажёрские':'exp:intern'};if(N[t])return N[t];if(/^Проект/.test(t))return 'proj';const m=Object.keys(MA_MV).find(k=>MA_MV[k]===t);if(m)return m;const c=MA.cats.find(c=>c.name===t);return c?'exp:'+c.id:/налог|взнос/i.test(t)?'exp:paytax':/за[йё]м/i.test(t)?'loan+':/аванс/i.test(t)?'svc':''}
const MA_MV={tr:'Перевод между счетами','own+':'Вложил владелец','own-':'Забрал владелец','loan+':'Займ получен','loan-':'Займ возвращён',inc:'Прочий доход'};
function maLedger(){const s0=maStart(),L=[],add=(d,acc,sum,g,t,o)=>{if(d>=s0&&sum)L.push(Object.assign({d,acc,sum:maR2(sum),g,t},o))};const cn=id=>(CPM[id]||{name:'—'}).name;
  FEEPAYS.forEach(f=>{if(!f.del)add(f.date,maFeeAcc(f),f.back?-f.amount:f.amount,'fee',cn(f.cp)+(f.back?' · возврат аванса':''),{cp:f.cp,f,go:{k:'cp',id:f.cp,tab:'fee'}})});
  SERVICES.forEach(s=>{if(!s.del)(s.pays||[]).forEach(p=>{if(!p.del)add(p.date,p.acc||'',p.back?-p.amount:p.amount,'svc',`${s.name} · ${cn(s.cp)}`,{cp:s.cp,pay:p,own:s,ent:'s'})})});
  PROJECTS.forEach(s=>{if(!s.del)(s.pays||[]).forEach(p=>{if(!p.del)add(p.date,p.acc||'',p.back?-p.amount:p.amount,'proj',`${s.name} · ${cn(s.cp)}`,{cp:s.cp,pay:p,own:s,ent:'p'})})});
  maExps().forEach(e=>(e.pays||[]).forEach(p=>{if(!p.del&&p.acc!=='adv')add(p.date,p.acc,-p.sum,'exp:'+e.cat,[maCat(e.cat).name,(maSup(e.sup)||{}).name,e.note].filter(Boolean).join(' · '),{e,p})}));
  MA.moves.forEach(v=>{if(v.del)return;const t=MA_MV[v.kind]+(v.note?' · '+v.note:'');if(v.kind==='tr'){add(v.date,v.from,-v.sum,'tr',`${t} → ${maAcc(v.to).name}`,{v});add(v.date,v.to,v.sum,'tr',`${t} ← ${maAcc(v.from).name}`,{v});if(v.fee)add(v.date,v.from,-v.fee,'exp:bank','Комиссия за перевод',{v})}
    else add(v.date,v.acc,/-$/.test(v.kind)?-v.sum:v.sum,v.kind,t,{v})});
  // Каждая выплата — своя строка с именем; кто не видит зарплату, видит одну сумму на ведомость
  const pv=can('payView'),OU=MA.outs.filter(o=>!o.del),OG=new Map();if(!pv)OU.forEach(o=>{const k=[o.pl,o.date,o.acc].join('|'),g=OG.get(k);if(g)Object.assign(g.items,o.items);else OG.set(k,{...o,items:{...o.items}})});
  (pv?OU:[...OG.values()]).forEach(o=>{const nm=pv?' · '+Object.keys(o.items).map(i=>maWho(i).short).join(', '):'',it=Object.entries(o.items),st=it.filter(([id])=>(maTerm(id,o.m)||{}).kind==='st').reduce((a,x)=>a+x[1],0),rest=it.reduce((a,x)=>a+x[1],0)-st,t=`${o.kind==='adv'?'Аванс':'Зарплата'} за ${ymLabel(o.m)}${nm}`;if(rest)add(o.date,o.acc,-rest,'exp:pay',t,{o});if(st)add(o.date,o.acc,-st,'exp:intern',`Стажёрские за ${ymLabel(o.m)}${nm}`,{o})});
  MA.taxp.forEach(x=>{if(!x.del)add(x.date,x.acc,-x.sum,'exp:paytax',`${x.kind==='soc'?'Взносы в Соцфонд':'Подоходный налог'} за ${ymLabel(x.m)}`,{x})});
  BONUSOPS.forEach(b=>{if(!b.del&&b.acc)add(b.date,b.acc,-b.amount,'exp:bonus',maBonT(b),{b})});
  return L.sort((a,b)=>a.d<b.d?1:a.d>b.d?-1:0)}
// Кому выплачен бонус, видит только тот, кто видит зарплату
const maBonT=b=>can('payView')?`Бонус · ${empName(b.emp)}`:'Бонус сотруднику';
const maBal=(acc,L,till)=>maR2((MA.acc0[acc]||0)+(L||maLedger()).filter(x=>x.acc===acc&&(!till||x.d<=till)).reduce((a,x)=>a+x.sum,0));
const maMoney=L=>{L=L||maLedger();return maR2(maAccs().reduce((a,x)=>a+maBal(x.id,L),0))};
const maNoAcc=L=>(L||maLedger()).filter(x=>!x.acc);
// Деньги клиентов на налоги: на счёте организации и у сотрудников. К деньгам фирмы и к прибыли не относятся
// У сотрудника не может лежать меньше нуля: минус одного (ошибка ввода) не уменьшает чужие деньги у другого
function maClient(){let org=0;const E={};OPS.forEach(o=>{if(o.del||!OPK[o.kind])return;const v=['in','back','corr','xfer'].includes(o.kind)?o.amount:-o.amount;if(o.holder==='org')org+=v;else E[o.holder]=(E[o.holder]||0)+v});return {org:maR2(org),emp:maR2(Object.values(E).reduce((a,x)=>a+Math.max(0,x),0))}}

/* ── Прибыль месяца: начисленные доходы минус расходы месяца ── */
function maProfit(m){const I=[],E={},cp=(id)=>(CPM[id]||{name:'—'}).name,ex=(c,t,sum,o)=>{if(!sum)return;(E[c]=E[c]||[]).push(Object.assign({t,sum:maR2(sum)},o))};
  CPS.forEach(c=>{if(feeMonths(c).includes(m)){const v=feeCharge(c,m);if(v)I.push({g:'Обслуживание',t:c.name,sum:v,cp:c.id,go:{k:'cp',id:c.id,tab:'fee'}})}});
  SERVICES.forEach(s=>{if(!s.del&&ym(s.date)===m&&s.date>=maStart())I.push({g:'Разовые услуги',t:`${s.name} · ${cp(s.cp)}`,sum:s.amount,cp:s.cp})});
  const L=maLedger().filter(x=>ym(x.d)===m);L.filter(x=>x.g==='proj').forEach(x=>I.push({g:'Проекты, по оплатам',t:x.t,sum:x.sum,cp:x.cp}));L.filter(x=>x.g==='inc').forEach(x=>I.push({g:'Прочий доход',t:x.t,sum:x.sum}));
  maExps().forEach(e=>{const v=maExpIn(e,m);ex(e.cat,[(maSup(e.sup)||{}).name,e.note].filter(Boolean).join(' · ')||maCat(e.cat).name,v,{e,d:e.date})});
  MA.moves.filter(v=>!v.del&&v.fee&&ym(v.date)===m).forEach(v=>ex('bank','Комиссия за перевод',v.fee));
  const s=maSheet(m);if(s&&s.st==='ok'){const sec=can('payView');ex('pay',sec?'Зарплата по ведомости':'Зарплата, одной суммой',maSum(s.rows.filter(r=>r.kind!=='st'),'gross'),{sh:s});ex('intern','Стажёрские по ведомости',maSum(s.rows.filter(r=>r.kind==='st'),'gross'),{sh:s});ex('paytax','Взносы и налог за счёт фирмы',maSum(s.rows,'firm')+maSum(s.rows,'top'),{sh:s})}
  BONUSOPS.filter(b=>!b.del&&b.acc&&ym(b.date)===m).forEach(b=>ex('bonus',maBonT(b),b.amount));
  const inc=maSum(I,'sum'),exp=maR2(Object.values(E).flat().reduce((a,x)=>a+x.sum,0));return {m,I,E,inc,exp,net:maR2(inc-exp),noPay:!(s&&s.st==='ok')}}
// Почему прибыль не равна деньгам: разница складывается из названных причин, остаток — «Прочее»
function maWhy(m){const P=maProfit(m),L=maLedger().filter(x=>ym(x.d)===m),sum=f=>maR2(L.filter(f).reduce((a,x)=>a+x.sum,0)),cash=sum(x=>x.g!=='tr'),acr=g=>maR2(P.I.filter(x=>x.g===g).reduce((a,x)=>a+x.sum,0)),ec=c=>maR2((P.E[c]||[]).reduce((a,x)=>a+x.sum,0));
  const pays=['pay','intern','paytax'],rows=[['Начислили за обслуживание, но ещё не получили (или получили старый долг)',sum(x=>x.g==='fee')-acr('Обслуживание')],['Разовые услуги: сделали и получили в разное время',sum(x=>x.g==='svc')-acr('Разовые услуги')],
    ['Зарплата, взносы и налог: начислены и выплачены в разное время',pays.reduce((a,c)=>a+sum(x=>x.g==='exp:'+c)+ec(c),0)],['Счета поставщиков: расход одного месяца, деньги другого',maR2(L.filter(x=>x.e).reduce((a,x)=>a+x.sum,0))+maR2(Object.values(P.E).flat().filter(x=>x.e).reduce((a,x)=>a+x.sum,0))],
    ['Владелец вложил или забрал, займы',sum(x=>/^(own|loan)/.test(x.g))]].map(([t,v])=>({t,sum:maR2(v)}));const rest=maR2(cash-P.net-rows.reduce((a,x)=>a+x.sum,0));if(Math.abs(rest)>.01)rows.push({t:'Прочее',sum:rest});return {P,cash,rows}}
// Прибыль по контрагентам: стоимость работы сотрудника делится поровну между контрагентами, за которых он отвечал
function maByCp(m){const s=maSheet(m),cost={},cnt={},last=lastDay(m)>TODAY?TODAY:lastDay(m);if(s&&s.st==='ok')s.rows.forEach(r=>cost[r.emp]=r.cost);const P=maProfit(m),act=CPS.filter(c=>!noSvc(c)&&inService(c,m));act.forEach(c=>{const e=maRespAt(c,last);if(e)cnt[e]=(cnt[e]||0)+1});
  const ids=new Set([...act.map(c=>c.id),...P.I.filter(x=>x.cp).map(x=>x.cp)]);return [...ids].map(id=>{const c=CPM[id],inc=maR2(P.I.filter(x=>x.cp===id).reduce((a,x)=>a+x.sum,0)),e=maRespAt(c,last),w=act.includes(c)&&e&&cnt[e]?maR2((cost[e]||0)/cnt[e]):0;return {id,c,inc,w,net:maR2(inc-w),emp:e}}).sort((a,b)=>b.net-a.net)}
// Прогноз остатка на конец месяца: деньги + ожидаемые оплаты обслуживания этого месяца − то, что к оплате − оценка зарплаты
function maForecast(){const m=ym(TODAY),L=maLedger(),now=maMoney(L),got=maR2(L.filter(x=>x.g==='fee'&&ym(x.d)===m).reduce((a,x)=>a+x.sum,0)),ch=maR2(CPS.reduce((a,c)=>a+(feeMonths(c).includes(m)?feeCharge(c,m):0),0)),due=maR2(maDue().filter(x=>x.due<=lastDay(m)).reduce((a,x)=>a+x.sum,0)),pm=addMonths(m,-1),ps=maSheet(pm),pay=ps&&ps.st==='ok'?maR2(ps.rows.reduce((a,r)=>a+maLeft(r,pm),0)):pm>=ym(maStart())?maSum(maBuild(pm),'net'):0;
  const exp=Math.max(0,maR2(ch-got));return {now,exp,due,pay,end:maR2(now+exp-due-pay)}}

// Месяц, с которым работают сейчас: самый ранний незакрытый прошлый, иначе текущий
function maWorkM(){let m=ym(maStart());const c=ym(TODAY);while(m<c&&maShut(m))m=addMonths(m,1);return m>c?c:m}
