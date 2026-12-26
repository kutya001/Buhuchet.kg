'use strict';
/* Доработки 26.12.2026, П5: «Действует с» для режима, формы собственности, УГНС, размера бизнеса и льгот.
   c.info — «Сведения по месяцам»: [{m, k, was, now, by, at, now_}] — с месяца m поле k стало now; now_ — изменили «сейчас», сроки открытых отчётов пересчитаны сразу.
   c.plans — будущие перемены: [{id, m, f:{поле: значение}, pick:null|{add, rem}, by, at, bad, soon}]. На одно поле — одна перемена.
   Что изменится и запись считает одна функция cpSinceCalc */
const CPI_KEYS=['regime','form','ugns','size','ben'];
const CPI_L={regime:'Режим',form:'Форма собственности',ugns:'Налоговый орган (УГНС)',size:'Размер бизнеса',ben:'Льготы и статусы'};
// Режим хранится парой с дополнительным, льготы — со сроками: меняются вместе
const cpiGet=(c,k)=>k==='regime'?[c.regime||'',c.regime2||'']:k==='ben'?{l:[...(c.ben||[])],d:JSON.parse(JSON.stringify(c.benDates||{}))}:k==='size'?c.size||'small':c[k]||'';
function cpiPut(c,k,v){if(k==='regime'){c.regime=v[0];c.regime2=v[1]}else if(k==='ben'){c.ben=[...v.l];if(Object.keys(v.d||{}).length)c.benDates=JSON.parse(JSON.stringify(v.d));else delete c.benDates}else if(k==='ugns'){if(v)c.ugns=v;else delete c.ugns}else c[k]=v;return c}
const cpiEq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const cpiTxt=(k,v)=>k==='regime'?(v[0]?`${REGIME_FULL[v[0]]||v[0]}${v[1]?' + '+(REGIME_FULL[v[1]]||v[1]):''}`:'не указан'):k==='ben'?(v.l.length?v.l.map(n=>n+(v.d[n]&&v.d[n].to?` до ${fmtD(v.d[n].to)}`:'')).join(', '):'нет'):k==='size'?bizName(v):k==='ugns'?(v?ugnsLabel(v)||v:'не указан'):v||'не указана';
const cpiWhat=f=>Object.entries(f).map(([k,v])=>`${CPI_L[k].replace(/^./,s=>s.toLowerCase())}: ${cpiTxt(k,v)}`).join('; ');
// Значение поля в месяце m: от сегодняшнего назад по журналу; dueOnly — для сроков, без перемен «сейчас»
function cpiAt(c,k,m,dueOnly){let v=cpiGet(c,k);(c.info||[]).filter(x=>x.k===k&&x.m>m&&!(dueOnly&&x.now_)).sort((a,b)=>a.m<b.m?1:-1).forEach(x=>{v=x.was});return v}
// Контрагент со сведениями месяца m
function cpInfoAt(c,m,dueOnly){if(!(c.info||[]).some(x=>x.m>m&&!(dueOnly&&x.now_)))return c;const o=Object.assign({},c);CPI_KEYS.forEach(k=>cpiPut(o,k,cpiAt(c,k,m,dueOnly)));return o}
function cpAtRep(r,dueOnly){return cpInfoAt(CPM[r.cp],ym(r.pkey||r.due),dueOnly)}

/* ── Журнал. Перемены «сейчас» из любого окна, загрузки и предложений ИИ записываются сами: сравнение со снимком при пересчёте ── */
const CPI_SNAP={};
const cpiSnap=c=>{CPI_SNAP[c.id]=Object.fromEntries(CPI_KEYS.map(k=>[k,JSON.stringify(cpiGet(c,k))]))};
function cpiLog(c,k,m,was,now,o={}){const L=c.info||(c.info=[]),ex=o.now_&&L.find(x=>x.k===k&&x.m===m&&x.now_);
  if(ex){ex.now=now;ex.by=o.by||S.me;ex.at=nowStamp();if(cpiEq(ex.was,ex.now))L.splice(L.indexOf(ex),1);return}
  L.push({m,k,was,now,by:o.by||S.me,at:nowStamp(),...(o.now_?{now_:1}:{})})}
function cpiTick(){const cur=ym(TODAY);CPS.forEach(c=>{const s=CPI_SNAP[c.id];if(s)CPI_KEYS.forEach(k=>{const v=cpiGet(c,k),j=JSON.stringify(v);if(s[k]!==j)cpiLog(c,k,cur,JSON.parse(s[k]),v,{now_:1})});cpiSnap(c)})}
// Значение справочника переименовали: журнал и перемены следуют за ним
function cpiRename(kind,o,n){const fx=(k,v)=>kind==='regimes'&&k==='regime'?v.map(x=>x===o?n:x):kind==='benefits'&&k==='ben'?{l:v.l.map(x=>x===o?n:x),d:Object.fromEntries(Object.entries(v.d).map(([a,b])=>[a===o?n:a,b]))}:kind==='forms'&&k==='form'&&v===o?n:v;
  CPS.forEach(c=>{(c.info||[]).forEach(x=>{x.was=fx(x.k,x.was);x.now=fx(x.k,x.now)});(c.plans||[]).forEach(p=>Object.keys(p.f).forEach(k=>{p.f[k]=fx(k,p.f[k])}));const s=CPI_SNAP[c.id];if(s)CPI_KEYS.forEach(k=>{s[k]=JSON.stringify(fx(k,JSON.parse(s[k])))})})}

/* ── «Что изменится» и запись ── */
const cpiDiff=(c,x)=>Object.fromEntries(CPI_KEYS.filter(k=>!cpiEq(cpiGet(c,k),cpiGet(x,k))).map(k=>[k,cpiGet(x,k)]));
const cpPlanOf=(c,k)=>(c.plans||[]).find(p=>k in p.f);
const cpSinceWhy=(c,m)=>{const cur=ym(TODAY),st=svcStartM(c);return !m?'Укажите месяц':st&&m<st?`Не раньше начала обслуживания: ${ymLabel(st)}`:m>addMonths(cur,24)?'Не дальше двух лет вперёд':''};
// Отчёты квартала, полугодия и года, внутрь которых попала перемена: остаются по прежним сведениям
function cpSinceIn(c,m){if(m.slice(5)==='01')return [];return c.assign.filter(a=>!a.to&&T[a.t]).map(a=>{const t=tEff(T[a.t],a,c);if(!['Q','H','Y'].includes(t.per))return null;const p=perOfYm(t,m);return ym(pstart(t,p))<m?`${t.short} ${plabel(t,p)}`:null}).filter(Boolean)}
function cpSinceCalc(c,f,m,o={}){const cur=ym(TODAY),mode=!m||m===cur?'now':m>cur?'plan':'past';
  const rows=Object.keys(f).map(k=>{const p=cpPlanOf(c,k);return {k,was:mode==='past'?cpiAt(c,k,m):cpiGet(c,k),now:f[k],repl:mode==='plan'&&p&&p!==o.plan?p:null,keep:mode!=='plan'&&p&&p!==o.plan?p:null}});
  return {mode,m:mode==='now'?cur:m,rows,inn:mode==='now'?[]:cpSinceIn(c,m),made:mode==='past'?REPORTS.filter(r=>r.cp===c.id&&!r.superseded&&r.status!=='Не требуется'&&ym(r.pkey)>=m).sort((a,b)=>a.due<b.due?-1:1):[]}}
function cpSinceHtml(P){if(!P.rows.length)return '';const L=P.rows.map(x=>`<li>${CPI_L[x.k]}: ${esc(cpiTxt(x.k,x.was))} → <b>${esc(cpiTxt(x.k,x.now))}</b>${x.repl?` <span class="faint">(вместо запланированного с ${ymG(x.repl.m)}: ${esc(cpiTxt(x.k,x.repl.f[x.k]))})</span>`:''}${x.keep?` <span class="faint">(с ${ymG(x.keep.m)} останется запланированное: ${esc(cpiTxt(x.k,x.keep.f[x.k]))})</span>`:''}</li>`).join('');
  const N=[];if(P.mode==='plan')N.push(`До ${ymG(P.m)} действуют прежние сведения. После сохранения выберите отчёты: их снимут и назначат с того же месяца.`);
  if(P.mode==='past')N.push(P.made.length?`Уже созданные отчёты с ${ymG(P.m)} не изменятся: <b>${P.made.length}</b>. После сохранения откроется их список, проверьте каждый.`:`Созданных отчётов с ${ymG(P.m)} нет.`);
  if(P.inn.length)N.push(`Перемена попала внутрь периода, отчёт останется по прежним сведениям, проверьте его: <b>${esc(P.inn.join(', '))}</b>.`);
  return `<div class="box flat cps-imp"><h3>Что изменится ${P.mode==='now'?'сейчас':'с '+ymG(P.m)}</h3><ul class="to-l">${L}${N.map(x=>`<li>${x}</li>`).join('')}</ul></div>`}
// Запись: будущий месяц — перемена, прошлый — сведения сразу с отметкой месяца. «Сейчас» записывает само окно (как раньше) через cpSinceSet с пересчётом сроков
function cpSinceDo(c,f,m,o={}){const P=cpSinceCalc(c,f,m,o),mass=o.mass?' · массовое изменение':'';if(!P.rows.length)return P;
  if(P.mode==='plan'){const L=c.plans||(c.plans=[]);
    L.forEach(p=>{if(p!==o.plan)Object.keys(f).forEach(k=>{if(k in p.f)delete p.f[k]})});if(o.plan)L.splice(L.indexOf(o.plan),1);c.plans=L.filter(p=>Object.keys(p.f).length);
    const same=c.plans.find(p=>p.m===m),keepPick=o.plan&&cpiEq(o.plan.f,f)?o.plan.pick:null;
    P.plan=same||{id:Math.max(0,...c.plans.map(p=>p.id))+1,m,f:{},pick:keepPick,by:S.me,at:nowStamp()};if(same)same.pick=null;else c.plans.push(P.plan);Object.assign(P.plan.f,f);P.plan.bad='';
    log('cp',c.id,`${o.plan?'Изменено запланированное':'Запланировано'} с ${ymG(m)}: ${P.rows.map(x=>`${CPI_L[x.k]}: ${cpiTxt(x.k,x.was)} → ${cpiTxt(x.k,x.now)}`).join('; ')}${mass}`,c.id)}
  else {if(o.plan&&c.plans)c.plans=c.plans.filter(p=>p!==o.plan);const ov=cpOvMap(c);
    if(P.mode==='past')P.rows.forEach(x=>{const was=cpiAt(c,x.k,addMonths(m,-1));c.info=(c.info||[]).filter(y=>!(y.k===x.k&&y.m>=m));if(!cpiEq(was,x.now))cpiLog(c,x.k,m,was,x.now)});
    P.rows.forEach(x=>cpiPut(c,x.k,x.now));if(P.mode==='past')cpiSnap(c);
    log('cp',c.id,`${P.mode==='past'?`Действует с ${ymG(m)}`:'Изменено'}: ${P.rows.map(x=>`${CPI_L[x.k]}: ${cpiTxt(x.k,x.was)} → ${cpiTxt(x.k,x.now)}`).join('; ')}${mass}`,c.id);
    if(P.mode==='now')P.nd=cpRedue(c,ov);if(o.wait&&c.kind!=='oneoff')c.pkWait=P.m}
  touch(c);return P}
// Поле «Действует с» в окнах: список «Сейчас / С другого месяца» и месяц
const sinceFld=(id,st,o={})=>fld('Действует с',`<div class="row since">${sel(id,[['now',`Сейчас · ${ymLabel(ym(TODAY))}`],['m','С другого месяца']],st.since||'now','style="width:auto"')}${st.since==='m'?inp(id+'-m',st.sm||addMonths(ym(TODAY),1),'type="month" aria-label="Месяц, с которого действует" style="width:auto"'):''}</div>`,{id,full:true,hint:o.hint||'Прошлый или будущий месяц. Одно на режим, форму, УГНС, размер бизнеса и льготы'});
const sinceM=st=>st.since==='m'?st.sm||addMonths(ym(TODAY),1):'';
function sinceBind(el,id,st,draw){const a=$('#'+id,el),b=$('#'+id+'-m',el);if(a)a.onchange=()=>{st.since=a.value;if(st.since==='m'&&!st.sm)st.sm=addMonths(ym(TODAY),1);draw()};if(b)b.onchange=()=>{st.sm=b.value;draw()}}
// Что открыть после сохранения: будущий месяц — подбор отчётов, прошлый — «Проверьте»
function cpSinceNext(c,P){if(P.mode==='plan'){if(c.kind==='oneoff')return;if(can('assign'))cpPlanPick(c,P.plan);else toast('Отчёты для этой перемены выберет сотрудник с правом назначать отчёты','info')}else if(P.mode==='past'&&(P.made.length||P.inn.length))cpSinceCheck(c,P)}
function cpSinceCheck(c,P){openModal({size:'mid',live:true,render:()=>({title:'Проверьте отчёты',sub:`${esc(c.name)} · с ${ymG(P.m)}`,body:`<p style="margin:0" class="muted">Сведения изменены. Созданные отчёты остались как есть: проверьте, подходят ли они.</p>${P.inn.length?`<div class="note warn">${ic('alert')}<span>Перемена попала внутрь периода: ${esc(P.inn.join(', '))}</span></div>`:''}
    <div class="list">${P.made.map(r=>`<button type="button" class="li rowbtn" data-cpsr="${r.id}"><span class="grow"><b>${esc(T[r.t].short)}</b> · ${esc(r.plabel)}<span class="t2" style="display:block">срок ${fmtD(r.due)}</span></span><span class="muted">${esc(r.status)}</span>${ic('right','sm')}</button>`).join('')||'<span class="faint">Созданных отчётов нет</span>'}</div>`,
    foot:`${c.kind!=='oneoff'&&pkEdit(c)?`<button class="btn" id="cps-pick">${ic('list','sm')}Подбор отчётов</button>`:''}<div class="grow"></div><button class="btn cta" data-close>Готово</button>`,
    mount(el,m){$$('[data-cpsr]',el).forEach(b=>b.onclick=()=>{const r=REPORTS.find(x=>x.id===+b.dataset.cpsr);if(r)openReport(r)});if($('#cps-pick',el))$('#cps-pick',el).onclick=()=>{m.close();openCp(c,'pick')}}})})}
// Льготы из карточки: те же правила, отдельное маленькое окно «Действует с»
function cpSinceDlg(c,x,done){const f=cpiDiff(c,x),st={since:'now',sm:''};if(!Object.keys(f).length)return toast('Без изменений');
  openModal({form:true,size:'mid',render:m=>({title:'С какого месяца действует',sub:esc(c.name),body:`<div class="form">${sinceFld('cs-s',st,{hint:'Прошлый, текущий или будущий месяц'})}</div>${cpSinceWhy(c,sinceM(st)||ym(TODAY))?'':cpSinceHtml(cpSinceCalc(c,f,sinceM(st)))}`,foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="cs-ok">Сохранить</button>',
    mount(el){sinceBind(el,'cs-s',st,()=>m.draw());$('#cs-ok',el).onclick=()=>{const mm=sinceM(st);if(!setErr(el,'cs-s',mm?cpSinceWhy(c,mm):''))return;const P=cpSinceDo(c,f,mm);m.close();refreshAll();toast(P.mode==='plan'?`Начнёт действовать с ${ymG(P.m)}`:'Сохранено'+(P.nd?`. Сроки по статусу изменены у ${P.nd} ${plural(P.nd,'отчёта','отчётов','отчётов')}`:''));done&&done();cpSinceNext(c,P)}}})})}

/* ── Отчёты для перемены ── */
const cpPlanCx=(c,p)=>{const x=Object.assign({},c);Object.keys(p.f).forEach(k=>cpiPut(x,k,p.f[k]));return x};
function cpPlanPick(c,p){const cx=cpPlanCx(c,p),before=pkCpBefore(c),cur=[...before];
  const sel=p.pick?new Set([...cur.filter(x=>!p.pick.rem.includes(x)),...p.pick.add]):new Set([...cur.filter(id=>!compatible(T[id],cx)),...pkAuto(cx).filter(id=>!before.has(id)&&!pkAuto(c).includes(id))]);
  pickDlg({cx,before,sel,title:`${c.name} · с ${ymG(p.m)}`,onApply:({sel})=>{if(!(c.plans||[]).includes(p))return;p.pick={add:[...sel].filter(x=>!before.has(x)),rem:cur.filter(x=>!sel.has(x))};touch(c);
    const n=l=>l.map(x=>T[x].short).join(', ');log('cp',c.id,`Отчёты с ${ymG(p.m)}: ${[p.pick.add.length?'назначить '+n(p.pick.add):'',p.pick.rem.length?'снять '+n(p.pick.rem):''].filter(Boolean).join('; ')||'без изменений'}`,c.id);refreshAll();toast(`Отчёты выбраны: сменятся с ${ymG(p.m)}`)}})}
const cpPlanPickTxt=p=>{if(!p.pick)return '';const n=l=>l.map(x=>T[x]?T[x].short:x).join(', ');return [p.pick.add.length?'назначить '+n(p.pick.add):'',p.pick.rem.length?'снять '+n(p.pick.rem):''].filter(Boolean).join('; ')||'без изменений'};
// Почему перемену нельзя применить
function cpPlanWhy(c,p){const cx=cpPlanCx(c,p),off=(l,n,v)=>v&&!l.some(x=>x.name===v&&x.active!==false)?`${n} «${v}» выключен в справочнике`:'';
  if(p.f.regime){const w=p.f.regime.map(v=>off(DICT.regimes.items,'Режим',v)).find(Boolean)||gkCheck(cx).block[0];if(w)return w}
  if(p.f.form){const w=off(DICT.forms.items,'Вид формы собственности',p.f.form);if(w)return w}
  if(p.f.ben){const w=p.f.ben.l.filter(v=>!(c.ben||[]).includes(v)).map(v=>off(DICT.benefits.items,'Статус',v)).find(Boolean);if(w)return w}
  const t=p.pick&&p.pick.add.find(id=>!T[id]||pkOffT(T[id])||!pkOn(T[id]));if(t)return `Вид отчёта «${T[t]?T[t].short:t}» выключен`;return ''}
function cpPlanSay(c,k,v,key){const to=c.resp&&depNow(c.resp),u=EM[to];if(!u||u.active===false)return;const text=dot1(tplFill(k,v)).trim();
  if(bellPut(to,{kind:'other',ev:k,cp:c.id,open:{k:'contractor',id:c.id},text,key},true)&&tgLive(u))TG_LOG.unshift({id:TG_LOG.length+1,at:nowStamp(),to:u.short+' '+u.tg,org:ORG.name,kind:'Изменение с месяца',st:'Ожидает',tries:0,err:'',txt:text})}
const cpPlanVars=(c,p)=>({контрагент:c.name,что:cpiWhat(p.f),месяц:ymLabel(p.m)});
// Месяц наступил: сведения и отчёты меняются, как выбрано заранее; перемена убирается из списка, поэтому повторный запуск ничего не удваивает
function cpPlanApply(c,p){const m1=p.m+'-01',ov=cpOvMap(c),L=[];c.plans=c.plans.filter(x=>x!==p);
  Object.keys(p.f).forEach(k=>{const was=cpiGet(c,k);if(!cpiEq(was,p.f[k])){cpiLog(c,k,p.m,was,p.f[k],{by:p.by});L.push(`${CPI_L[k]}: ${cpiTxt(k,was)} → ${cpiTxt(k,p.f[k])}`)}cpiPut(c,k,p.f[k])});cpiSnap(c);
  if(p.pick){const n0=REPORTS.length;let del=0;p.pick.rem.forEach(id=>{const a=c.assign.find(a=>a.t===id&&!a.to);if(!a)return;a.to=addDays(m1,-1);const rs=REPORTS.filter(r=>r.cp===c.id&&r.t===id&&r.pkey>=m1&&!r.superseded&&pkDropOk(r));rs.forEach(r=>REPORTS.splice(REPORTS.indexOf(r),1));del+=rs.length});
    const add=p.pick.add.filter(id=>!c.assign.some(a=>a.t===id&&!a.to)),had=new Set(REPORTS);if(add.length)assignTypes(c,add,m1,{},null,true);
    // Отчёт периода, начавшегося до перемены, по новым сведениям не создаётся
    REPORTS.filter(r=>!had.has(r)&&r.cp===c.id&&r.pkey<m1).forEach(r=>REPORTS.splice(REPORTS.indexOf(r),1));
    L.push(`отчёты: ${cpPlanPickTxt(p)}${del?`, убрано «К сдаче»: ${del}`:''}`)}
  else if(c.kind!=='oneoff')c.pkWait=p.m;
  cpRedue(c,ov);log('cp',c.id,`Наступил ${ymLabel(p.m)}, изменения применены: ${L.join('; ')||'без изменений'}`,c.id,{who:'system'});cpPlanSay(c,'tgPlanDone',cpPlanVars(c,p),`plan_done:${c.id}:${p.id}:${p.m}`)}
function cpPlanCancel(c,p,why,sys){c.plans=(c.plans||[]).filter(x=>x!==p);log('cp',c.id,`Отменено запланированное с ${ymG(p.m)}: ${cpiWhat(p.f)}${why?'. '+why:''}`,c.id,sys?{who:'system'}:undefined)}
function cpPlanArch(c){(c.plans||[]).slice().forEach(p=>cpPlanCancel(c,p,'Контрагент в архиве',true));delete c.pkWait}
// За 3 рабочих дня до первого числа месяца — по производственному календарю
function workBefore(d,n){while(n>0){d=addDays(d,-1);if(isWorking(d))n--}return d}
function cpPlanTick(){if(typeof bellPut!=='function')return;const cur=ym(TODAY);CPS.forEach(c=>{if(!(c.plans||[]).length)return;if(c.archived)return cpPlanArch(c);
  c.plans.slice().sort((a,b)=>a.m<b.m?-1:1).forEach(p=>{if(p.m<=cur){const w=cpPlanWhy(c,p);if(!w)return cpPlanApply(c,p);if(p.bad!==w){p.bad=w;log('cp',c.id,`Не применилось запланированное с ${ymG(p.m)}: ${cpiWhat(p.f)}. ${w}`,c.id,{who:'system'});cpPlanSay(c,'tgPlanBad',{...cpPlanVars(c,p),причина:w},`plan_bad:${c.id}:${p.id}:${w}`)}}
    else if(!p.soon&&TODAY>=workBefore(p.m+'-01',3)){p.soon=TODAY;cpPlanSay(c,'tgPlanSoon',{...cpPlanVars(c,p),отчёты:p.pick||c.kind==='oneoff'?'':'Отчёты для этого изменения не выбраны, выберите их в карточке.'},`plan_soon:${c.id}:${p.id}:${p.m}`)}})})}

/* ── Карточка: плашки перемен и журнал ── */
function cpPlanHtml(c){const ed=can('createCp')&&!c.archived,as=can('assign')&&!c.archived;
  const L=(c.plans||[]).slice().sort((a,b)=>a.m<b.m?-1:1).map(p=>`<div class="note ${p.bad?'warn':''} cps-pl">${ic(p.bad?'alert':'calendar')}<span class="grow"><b>С ${ymG(p.m)}: ${esc(Object.keys(p.f).map(k=>k==='regime'?cpiTxt(k,p.f[k]):`${CPI_L[k].replace(/^./,s=>s.toLowerCase())} — ${cpiTxt(k,p.f[k])}`).join('; '))}</b>${p.bad?`<br>Не применилось: ${esc(p.bad)}`:''}${c.kind==='oneoff'?'':p.pick?`<br><span class="muted">Отчёты: ${esc(cpPlanPickTxt(p))}</span>`:'<br>Отчёты не выбраны'}</span>
    <span class="cps-b">${c.kind!=='oneoff'&&as?`<button type="button" class="btn sm ${p.pick?'':'cta'}" data-cpp="pick:${p.id}">${p.pick?'Отчёты':'Выбрать'}</button>`:''}${ed?`<button type="button" class="btn sm" data-cpp="ed:${p.id}">Изменить</button><button type="button" class="btn sm" data-cpp="no:${p.id}">Отменить</button>`:''}</span></div>`);
  if(c.pkWait&&!c.archived&&c.kind!=='oneoff')L.push(`<div class="note warn cps-pl">${ic('alert')}<span class="grow"><b>Отчёты не выбраны</b><br>Сведения изменились с ${ymG(c.pkWait)}, назначенные отчёты остались прежними</span>${as?'<span class="cps-b"><button type="button" class="btn sm cta" data-cpp="tab:0">Выбрать</button><button type="button" class="btn sm" data-cpp="ok:0">Менять не нужно</button></span>':''}</div>`);
  return L.join('')}
function cpInfoHtml(c){const L=(c.info||[]).slice().sort((a,b)=>a.m<b.m?1:a.m>b.m?-1:a.at<b.at?1:-1);if(!L.length)return '';
  return `<details class="rc-det cps-j"><summary>Сведения по месяцам · ${L.length}</summary><div class="tbl-wrap"><table class="mini m-cards"><thead><tr><th>С месяца</th><th>Что</th><th>Было</th><th>Стало</th><th>Кто изменил</th></tr></thead><tbody>${L.map(x=>`<tr><td data-l="С месяца">${esc(ymLabel(x.m))}</td><td data-l="Что">${CPI_L[x.k]}</td><td class="wrap" data-l="Было">${esc(cpiTxt(x.k,x.was))}</td><td class="wrap" data-l="Стало"><b>${esc(cpiTxt(x.k,x.now))}</b></td><td data-l="Кто изменил">${esc(empName(x.by)||'Система')}<div class="hint">${fmtDT(x.at)}</div></td></tr>`).join('')}</tbody></table></div></details>`}
function cpPlanMount(el,c){$$('[data-cpp]',el).forEach(b=>b.onclick=()=>{const [k,id]=b.dataset.cpp.split(':'),p=(c.plans||[]).find(x=>x.id===+id);if(k==='tab')return openCp(c,'pick');if(k==='ok'){delete c.pkWait;log('cp',c.id,'После смены сведений отчёты оставлены прежними',c.id);refreshAll();return toast('Отчёты оставлены прежними')}
  if(!p)return;if(k==='pick')return cpPlanPick(c,p);if(k==='ed')return editCpDlg(c,p);confirmDlg({title:'Отменить изменение?',text:`С ${ymG(p.m)} ничего не изменится: ${esc(cpiWhat(p.f))}. Сейчас действуют прежние сведения.`,ok:'Отменить изменение',danger:true,run:()=>{if(!(c.plans||[]).includes(p))return;cpPlanCancel(c,p);touch(c);refreshAll();toast('Изменение отменено')}})})}
// Отчёт прошлого периода: сведения, которые действовали тогда
function repInfoHtml(r){const c=CPM[r.cp],x=cpAtRep(r);if(x===c)return '';const d=CPI_KEYS.filter(k=>!cpiEq(cpiGet(c,k),cpiGet(x,k)));if(!d.length)return '';
  return `<div class="note rep-info">${ic('history')}<span>Сведения контрагента за ${esc(r.plabel)}: ${d.map(k=>`${CPI_L[k].replace(/^./,s=>s.toLowerCase())} — <b>${esc(cpiTxt(k,cpiGet(x,k)))}</b>, сейчас ${esc(cpiTxt(k,cpiGet(c,k)))}`).join('; ')}</span></div>`}
/* Массовое «Изменить параметры»: те же поля с общим «Действует с», без выбора отчётов */
function cpInfoDefs(){const act=l=>l.filter(x=>x.active!==false),nx=(c,k,v)=>k==='regime'?[v==='-'?'':v,v==='-'||c.regime2===v?'':c.regime2||'']:k==='ben+'?{l:[...(c.ben||[]),v],d:c.benDates||{}}:k==='ben-'?{l:(c.ben||[]).filter(x=>x!==v),d:Object.fromEntries(Object.entries(c.benDates||{}).filter(([n])=>n!==v))}:v;
  const mk=(k,l,opts)=>{const key=k.replace(/[+-]$/,'');return {k:'i'+(k==='ben+'?'benp':k==='ben-'?'benm':k),l,perm:['createCp'],info:true,opts,cur:c=>k==='ben+'?'':k==='ben-'?'':JSON.stringify(cpiGet(c,key)),same:(c,v)=>k==='ben+'?(c.ben||[]).includes(v):k==='ben-'?!(c.ben||[]).includes(v):cpiEq(cpiGet(c,key),nx(c,k,v)),
    skip:(c,v,x)=>{if(c.archived)return 'в архиве';const w=x.imon?cpSinceWhy(c,x.imon):'';if(w)return w;return k==='regime'&&v!=='-'?gkCheck(cpiPut(Object.assign({},c),'regime',nx(c,k,v))).block[0]||'':''},
    txt:(c,v)=>`${cpiTxt(key,cpiGet(c,key))} → ${cpiTxt(key,nx(c,k,v))}`,run:(c,v,x)=>{cpSinceDo(c,{[key]:nx(c,k,v)},x.imon,{mass:true,wait:true});return ''}}};
  return [mk('regime','Режим налогообложения',act(DICT.regimes.items).map(x=>[x.name,REGIME_FULL[x.name]||x.name])),mk('form','Форма собственности',act(DICT.forms.items).map(x=>[x.name,x.name])),mk('ugns','Налоговый орган (УГНС)',act(DICT.ugns.items).map(x=>[ugK(x),ugT(x)])),mk('size','Размер бизнеса',BIZSZ.map(b=>[b.code,b.name])),
    mk('ben+','Отметить льготу или статус',act(DICT.benefits.items).map(x=>[x.name,x.name])),mk('ben-','Снять льготу или статус',act(DICT.benefits.items).map(x=>[x.name,x.name]))]}
