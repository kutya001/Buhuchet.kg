'use strict';
/* Доработки 10.12.2026 (параметры оплаты), блоки 2 и 3: ставка с любого месяца с пересчётом и блоком «Что изменится»,
   галочка «Начислить и за месяцы до заведения в программе», срок оплаты сумм, досчитанных задним числом,
   «Без обслуживания в этом месяце» и «Своя сумма за этот месяц». Блок 1 (список и массовые окна) — contractors.js и cp-fill.js.
   Поля контрагента: feeFromStart — начисления с месяца начала обслуживания; feeOff{месяц:{by,at,why}} — месяц без обслуживания;
   feeOwn{месяц:{a,by,at,why}} — своя сумма за месяц; feeLate{месяц:{a,due,at}} — досчитанная задним числом часть начисления и её срок */

/* ── Расчёт ── */
// Первый месяц, за который могут идти начисления: с галочкой — месяц начала обслуживания, иначе более поздний из начала и заведения (27.10.2026)
const feeMin=(c,pre)=>(pre||c.feeFromStart)?c.start.slice(0,7):maxIso(c.start.slice(0,7),(c._ca||'').slice(0,7));
// Начало обслуживания раньше месяца, когда контрагента завели в программе: в окне ставки есть галочка (блок 2, пункт 3)
const feeEarly=c=>c.kind!=='oneoff'&&!!c.start&&c.start.slice(0,7)<(c._ca||'').slice(0,7);
const feeR2=n=>Math.round(n*100)/100;
// Сдвиг даты начала обслуживания на копии или у контрагента: начало первого периода сдвигается вместе с ней (как cpSetStart)
function feeStartMut(x,d){const was=x.start;x.start=d;const p0=(x.periods||[])[0];if(p0&&(!was||p0.from===was.slice(0,7)))p0.from=d.slice(0,7)}
const feeSnap=c=>{const o={};feeMonths(c).forEach(m=>{o[m]=feeCharge(c,m)});return o};
const feeClone=c=>Object.assign({},c,{tariffs:c.tariffs.map(t=>Object.assign({},t)),feeOff:Object.assign({},c.feeOff),feeOwn:Object.assign({},c.feeOwn),periods:(c.periods||[]).map(p=>Object.assign({},p))});
// Ближайший «День оплаты обслуживания» после дня изменения (блок 2, пункт 6)
function feeNextPay(c,d){d=d||TODAY;const m=d.slice(0,7),day=Math.min(28,Math.max(1,+c.feeDay||1));let x=mkDate(+m.slice(0,4),+m.slice(5,7),day);if(x<=d){const n=addMonths(m,1);x=mkDate(+n.slice(0,4),+n.slice(5,7),day)}return x}
// После изменения: начисление месяца, чей срок оплаты уже прошёл, выросло — добавленная часть получает срок feeNextPay;
// уменьшилось — сначала уменьшается ещё не наступившая часть; долг, просроченный до изменения, остаётся просроченным
function feeMarkLate(c,b0){const L=c.feeLate||{},due=feeNextPay(c),cur=new Set(feeMonths(c));
  new Set([...Object.keys(b0),...cur]).forEach(m=>{const a=cur.has(m)?feeCharge(c,m):0,d=feeR2(a-(b0[m]||0));if(!d||feeDue(c,m)>TODAY)return;const l=L[m],pend=l&&l.due>TODAY?l.a:0;
    if(d>0)L[m]={a:feeR2(pend+d),due,at:TODAY};else if(pend){const n=feeR2(Math.max(0,pend+d));if(n)l.a=n;else delete L[m]}});
  if(Object.keys(L).length)c.feeLate=L;else delete c.feeLate}
// Долг и аванс по контрагенту, как в карточке (derive): аванс закрывает месяцы от старых к новым; долг — месяцы, чей обычный срок оплаты наступил
// (и просроченный, и досчитанный задним числом), — для «Что изменится»
function feeTot(x){let pool=FEEPAYS.filter(f=>f.cp===x.id&&!f.del).reduce((a,f)=>a+fpAdv(f),0)+feeOver(x),debt=0;if(pool<0){debt=-pool;pool=0}
  feeMonths(x).forEach(m=>{const need=Math.max(0,feeCharge(x,m)-feePaidIn(x,m)),u=Math.min(need,Math.max(0,pool));pool-=u;if(feeDue(x,m)<=TODAY)debt+=need-u});
  return {debt:Math.max(0,feeR2(debt)),adv:Math.max(0,feeR2(pool))}}
// «Что изменится»: mut меняет копию контрагента; по каждому месяцу «было начислено → станет», оплачено, долг и аванс до и после
function feeImpact(c,mut){const x=feeClone(c);mut(x);const b=feeSnap(c),a=feeSnap(x),t0=feeTot(c),t1=feeTot(x);
  const rows=[...new Set([...Object.keys(b),...Object.keys(a)])].sort().filter(m=>Math.abs((b[m]||0)-(a[m]||0))>0.004).map(m=>({m,b:b[m]||0,a:a[m]||0,paid:(c.feePaid||{})[m]||0,late:(a[m]||0)>(b[m]||0)&&feeDue(x,m)<=TODAY}));
  return {x,rows,d0:t0.debt,d1:t1.debt,a0:t0.adv,a1:t1.adv,due:rows.some(r=>r.late)?feeNextPay(x):null}}
function feeImpactHtml(I,note){if(!I)return '';const r=I.rows,dd=feeR2(I.d1-I.d0),da=feeR2(I.a1-I.a0);
  return `<div class="box flat fee-imp"><h3>Что изменится</h3>${r.length?`<div class="tbl-wrap"><table class="mini"><thead><tr><th>Месяц</th><th class="num">Было начислено</th><th class="num">Станет</th><th class="num">Оплачено</th></tr></thead><tbody>${r.slice(0,24).map(x=>`<tr><td>${esc(ymLabel(x.m))}</td><td class="num">${fmtM(x.b)}</td><td class="num strong">${fmtM(x.a)}</td><td class="num">${fmtM(x.paid)}</td></tr>`).join('')}</tbody></table></div>${r.length>24?`<span class="hint">и ещё ${r.length-24} мес.</span>`:''}`:'<span class="faint">Начисления за прошлые и текущий месяц не меняются</span>'}
    <div class="row fee-imp-t">${dd>0?`<span class="pill red">${ic('alert')}долг вырастет на ${som(dd)}</span>`:dd<0?`<span class="pill green">${ic('ok')}долг уменьшится на ${som(-dd)}</span>`:''}${da>0?`<span class="pill blue">${ic('info')}появится аванс ${som(da)}</span>`:da<0?`<span class="pill">аванс уменьшится на ${som(-da)}</span>`:''}<span class="muted">Долг за обслуживание: ${som(I.d0)} → <b>${som(I.d1)}</b></span></div>
    ${I.due?`<div class="hint">Срок оплаты добавленных сумм — ${fmtD(I.due)}: до него долг не красный, контрагента нет в «Должниках», напоминаний нет.</div>`:''}${note?`<div class="hint">${note}</div>`:''}</div>`}
const feePer=t=>t&&t.per==='Y'?'в год':'в месяц';
// Месяцы со своей суммой и без обслуживания в диапазоне ставки не пересчитываются (блок 2, пункт 4)
function feeKeepNote(c,from,to){const L=[...Object.keys(c.feeOwn||{}).filter(m=>m>=from&&(!to||m<=to)).map(m=>`${ymLabel(m)} (своя сумма)`),...Object.keys(c.feeOff||{}).filter(m=>m>=from&&(!to||m<=to)).map(m=>`${ymLabel(m)} (без обслуживания)`)];return L.length?'Не пересчитываются: '+L.join(', '):''}
const feeOffTxt=c=>{const k=Object.keys(c.feeOff||{}).sort();return k.length?'Без обслуживания: '+k.map(ymLabel).join(', '):''};

/* ── Блок 2: ставка с любого месяца ── */
// Окно «Новая ставка» (карточка → «Обслуживание») и «Стоимость обслуживания: <контрагент>» (o.list — из списка контрагентов)
// Запись ставки — одна для окна и для предложения ИИ (доработки 25.12.2026, ч. 2, П3)
const feeRateMut=(x,s)=>{if(s.pre)x.feeFromStart=true;const e=x.tariffs.find(t=>t.from===s.from);if(e){e.amount=s.n;e.per=s.per}else x.tariffs.push({amount:s.n,per:s.per,from:s.from})};
function feeRateDo(c,s){const cur=ym(TODAY),e=c.tariffs.find(t=>t.from===s.from),I=feeImpact(c,x=>feeRateMut(x,s)),b0=feeSnap(c),was=e?`${som(e.amount)} ${feePer(e)}`:'';
  if(s.pre)c.feeFromStart=true;
  if(e)Object.assign(e,{amount:s.n,per:s.per,edited:{by:S.me,at:nowStamp(),why:s.why}});else c.tariffs.push({amount:s.n,per:s.per,from:s.from,by:S.me,at:TODAY,note:s.why||s.note||''});
  feeMarkLate(c,b0);touch(c);
  log('cp',c.id,`${e?`Изменена ставка с ${ymG(s.from)}: ${was} → ${som(s.n)} ${feePer({per:s.per})}`:`Новая ставка ${som(s.n)} ${feePer({per:s.per})} с ${ymG(s.from)}`}${s.from<=cur?' (задним числом)':''}${s.pre?`; начисления и за месяцы до заведения в программе, с ${ymG(c.start.slice(0,7))}`:''}${s.why?'. Причина: '+s.why:''}. Долг за обслуживание: ${som(I.d0)} → ${som(I.d1)}`,c.id);return I}
function feeRateDlg(c,o={}){if(!c)return;const cur=ym(TODAY),has=c.tariffs.length,ct=curTariff(c)||c.tariffs.slice().sort((a,b)=>a.from<b.from?1:-1)[0];
  const st={sum:ct?String(ct.amount):'',per:ct?ct.per||'M':'M',from:o.from||(has?(o.list?cur:addMonths(cur,1)):maxIso(feeMin(c),mcMin('fee'))),why:'',pre:false};
  if(!has&&st.from>addMonths(cur,1))st.from=maxIso(feeMin(c),mcMin('fee'));
  const early=feeEarly(c)&&!c.feeFromStart;
  const ex=()=>c.tariffs.find(t=>t.from===st.from);
  const mut=x=>{const n=parseNum(st.sum);if(isNaN(n)||n<0||!st.from)return;feeRateMut(x,{...st,n})};
  const next=()=>c.tariffs.filter(t=>t.from>st.from).sort((a,b)=>a.from<b.from?-1:1)[0];
  const span=()=>{if(!st.from)return '';const n=next();return n?`Действует с ${ymG(st.from)} по ${ymLabel(addMonths(n.from,-1))}; с ${ymG(n.from)} остаётся ставка ${som(n.amount)}`:`Действует с ${ymG(st.from)} и дальше`};
  const needWhy=()=>!!ex()||(!!st.from&&st.from<=cur);
  openModal({form:true,size:'mid',render:mm=>({title:o.list?`Стоимость обслуживания: ${esc(c.name)}`:'Новая ставка обслуживания',sub:o.list?(ct?`Сейчас: ${som(ct.amount)} ${feePer(ct)}`:'Ставка ещё не указана'):esc(c.name),
    body:`<div class="form">${fld('Сумма, сом',inp('tf-sum',st.sum,'inputmode="decimal" class="inp tnum"'),{req:true,id:'tf-sum'})}${fld('Периодичность',sel('tf-per',[['M','В месяц'],['Y','В год (одна оплата)']],st.per),{id:'tf-per',hint:'Годовая ставка начисляется раз в год, в месяце «действует с»'})}
      ${fld('Действует с месяца',inp('tf-from',st.from,`type="month" min="${feeMin(c,st.pre)}"`),{req:true,id:'tf-from',hint:'<span id="tf-span"></span>'})}
      ${early?`<div class="fld full"><label class="check-row"><input type="checkbox" id="tf-pre" ${st.pre?'checked':''}><span class="grow">Начислить и за месяцы до заведения в программе: с ${esc(ymG(c.start.slice(0,7)))}<div class="hint">Контрагента завели в программе ${fmtD((c._ca||'').slice(0,10))}, обслуживание начато ${fmtD(c.start)}</div></span></label></div>`:''}
      ${fld('Причина',inp('tf-why',st.why,'placeholder="Например: ставку не внесли при заведении"'),{full:true,id:'tf-why',hint:'<span id="tf-whyh"></span>'})}</div>
      <div id="tf-ex"></div><div id="tf-imp"></div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="tf-ok">Сохранить</button>',
    mount(el){
      const upd=()=>{const e=ex();$('#tf-imp',el).innerHTML=st.from?feeImpactHtml(feeImpact(c,mut),feeKeepNote(c,st.from,next()?addMonths(next().from,-1):null)):'';$('#tf-span',el).textContent=span();
        $('#tf-ex',el).innerHTML=e?`<div class="note warn">${ic('edit')}<span>На ${esc(ymLabel(st.from))} ставка уже есть: ${som(e.amount)} ${feePer(e)}. «Изменить ставку» изменит её — вторая ставка на один месяц не добавляется.</span></div>`:'';
        $('#tf-whyh',el).textContent=needWhy()?(e?'Обязательна: меняется внесённая ставка':'Обязательна: ставка с прошлого или текущего месяца'):'Необязательна для ставки с будущего месяца';$('#tf-ok',el).textContent=e?'Изменить ставку':'Сохранить';$('#tf-from',el).min=feeMin(c,st.pre)};
      $('#tf-sum',el).oninput=e=>{st.sum=e.target.value;upd()};$('#tf-per',el).onchange=e=>{st.per=e.target.value;upd()};$('#tf-from',el).oninput=e=>{st.from=e.target.value;upd()};$('#tf-why',el).oninput=e=>{st.why=e.target.value};
      if($('#tf-pre',el))$('#tf-pre',el).onchange=e=>{st.pre=e.target.checked;upd()};upd();
      $('#tf-ok',el).onclick=()=>{const n=parseNum(st.sum),min=feeMin(c,st.pre),e=ex(),why=st.why.trim();
        const ok=[setErr(el,'tf-sum',isNaN(n)||n<0?'Введите сумму: 0 или больше':''),setErr(el,'tf-from',!st.from?'Укажите месяц':st.from<min?`Не раньше: ${ymLabel(min)} — с этого месяца идут начисления${early&&!st.pre?'. Раньше — отметьте «Начислить и за месяцы до заведения»':''}`:mcFrom(st.from,'fee')),setErr(el,'tf-why',needWhy()&&!why?'Укажите причину':'')].every(Boolean);if(!ok)return;
        if(e&&Math.abs(e.amount-n)<0.001&&(e.per||'M')===st.per&&!st.pre){mm.close();return toast('Изменений нет')}
        const I=feeRateDo(c,{n,per:st.per,from:st.from,pre:st.pre,why,note:o.list?'Указана в списке контрагентов':''});
        mm.close();refreshAll();const dd=feeR2(I.d1-I.d0);toast(`${e?'Ставка изменена':o.list?'Стоимость обслуживания указана':'Ставка добавлена в журнал'}${dd?`: долг за обслуживание ${dd>0?'вырос':'уменьшился'} на ${som(Math.abs(dd))}`:''}`)}}})});
}

/* ── Блок 3: месяц без обслуживания и своя сумма за месяц ── */
const FEE_CLOSED=new Set(['Выполнена','Подтверждена','Отменена']);
// Отчёты, которые получат «Не требуется»: несданные, их период целиком без обслуживания после отметки
function feeOffReps(c,m){const x=feeClone(c);x.feeOff[m]={};return REPORTS.filter(r=>r.cp===c.id&&!r.superseded&&OPEN.has(r.status)&&!r.subDate&&(()=>{const t=tFor(r);return ym(pstart(t,r.p))<=m&&m<=ym(pend(t,r.p))&&!pInService(x,t,r.p)})())}
// Галочки «Отчёты этого месяца» (доработки 11.12.2026, отчёты месяца без обслуживания, П1–П3): o.rep — не создавать отчёты, o.del — удалить уже созданные без движения (правило 05.12, pkDropOk);
// отчёты с движением получают «Не требуется поставила система»; o.rep снята — отчёты месяца не трогаются
const feeOffSplit=(c,m,o)=>{if(o&&o.rep===false)return {del:[],na:[]};const rs=feeOffReps(c,m);return o&&o.del?{del:rs.filter(pkDropOk),na:rs.filter(r=>!pkDropOk(r))}:{del:[],na:rs}};
const feeOffBox=(st,del)=>`<div class="box flat pk-drop"><p style="margin:0 0 4px"><b>Отчёты этого месяца</b></p><label class="check-row"><input type="checkbox" data-fo-rep ${st.rep?'checked':''}><span class="grow">Не создавать отчёты за этот месяц</span></label>
  ${del?`<label class="check-row"><input type="checkbox" data-fo-del ${st.rep&&st.del?'checked':''} ${st.rep?'':'disabled'}><span class="grow">Удалить уже созданные отчёты: ${del}<div class="hint">Удалённые отчёты вернуть нельзя. «Вернуть обслуживание за этот месяц» создаст отчёты месяца заново, пустыми.</div></span></label>`:`<div class="hint" style="margin:0">Созданных отчётов, которые можно удалить, нет</div>`}
  ${st.rep?'':'<div class="hint" style="margin:4px 0 0">Отчёты месяца создаются и сдаются как обычно; нет только начисления за обслуживание.</div>'}</div>`;
const feeOffBind=(el,st,draw)=>{const a=$('[data-fo-rep]',el),b=$('[data-fo-del]',el);if(a)a.onchange=()=>{st.rep=a.checked;if(!st.rep)st.del=false;draw()};if(b)b.onchange=()=>{st.del=b.checked;draw()}};
// Названия отчётов видит тот, у кого есть «Просматривать отчёты» (П8), остальным — только число
const feeRepNames=rs=>can('repView')?`${rs.slice(0,6).map(r=>esc(repTitle(r)+' '+r.plabel)).join(', ')}${rs.length>6?'…':''}`:'названия скрыты';
const feeOffRTxt=r=>`${r.del?`; удалено отчётов «К сдаче»: ${r.del}`:''}${r.na?`; отчётов «Не требуется»: ${r.na}`:''}${r.rep===false?'; отчёты создаются':''}`;
const feeOffTasks=(c,m)=>TASKS.filter(t=>t.cp===c.id&&t.ser&&t.date&&ym(t.date)===m&&!FEE_CLOSED.has(t.status));
// Поставить или снять отметку; возвращает {na, tasks, back}. В историю пишет вызывающий; bulk — срок досчитанных сумм ставит вызывающий (массовое окно)
function feeOffApply(c,m,on,why,bulk,o){const b0=feeSnap(c);let na=0,tk=0,back=0,del=0;const rep=!(o&&o.rep===false);
  if(on){const sp=feeOffSplit(c,m,o),reps=sp.na,tasks=feeOffTasks(c,m);(c.feeOff=c.feeOff||{})[m]=Object.assign({by:S.me,at:nowStamp(),why},rep?{}:{rep:false});if(c.feeOwn)delete c.feeOwn[m];
    // Удаление проверяется в момент сохранения: отчёт, который успели сдать или оплатить, не удаляется, а получает «Не требуется» (П3)
    sp.del.forEach(r=>{if(!pkDropOk(r)){reps.push(r);return}const i=REPORTS.indexOf(r);if(i>=0){REPORTS.splice(i,1);del++}});
    reps.forEach(r=>{r.status='Не требуется';r._paused=true;log('r',r.id,`Статус: Не требуется поставила система (${ymLabel(m)} без обслуживания)`,c.id,{who:'system'});na++});
    tasks.forEach(t=>{t.status='Отменена';log('t',t.id,`Задача отменена: ${ymLabel(m)} без обслуживания`,c.id,{who:'system'});tk++})}
  else{if(c.feeOff)delete c.feeOff[m];if(c.feeOff&&!Object.keys(c.feeOff).length)delete c.feeOff;
    // «Не требуется поставила система» возвращаются в «К сдаче», в том числе с прошедшим сроком; недостающие отчёты месяца досоздаются
    REPORTS.filter(r=>r.cp===c.id&&!r.superseded&&r.status==='Не требуется'&&r._paused&&!r.subDate).forEach(r=>{const t=tFor(r);if(ym(pstart(t,r.p))<=m&&m<=ym(pend(t,r.p))&&pInService(c,t,r.p)&&c.assign.some(a=>a.t===r.t&&!a.to)){r.status='К сдаче';delete r._paused;log('r',r.id,`Статус: Не требуется → К сдаче (${ymLabel(m)} снова с обслуживанием)`,c.id,{who:'system'});back++}});
    if(typeof fillServiceMonths==='function')back+=fillServiceMonths(c,[m])||0}
  if(!bulk)feeMarkLate(c,b0);touch(c);return {na,del,tasks:tk,back,rep:on?rep:undefined}}
const feeOffOk=c=>feat('fee')&&can('fee')&&can('cpPause')&&can('tariff')&&c.kind!=='oneoff'&&!c.archived;
const feeOwnOk=(c,m)=>feat('fee')&&can('fee')&&can('tariff')&&c.kind!=='oneoff'&&!c.archived&&!feeOffM(c,m)&&(()=>{const t=tariffAt(c,m);return !!t&&(t.per||'M')==='M'})();
// Окно одного месяца: on — «Без обслуживания в этом месяце», иначе «Вернуть обслуживание за этот месяц»
function feeOffDlg(c,m,on){const st={why:'',rep:true,del:false};const tasks=on?feeOffTasks(c,m):[],nDel=on?feeOffSplit(c,m,{del:true}).del.length:0;
  const I=feeImpact(c,x=>{if(on){x.feeOff[m]={};delete x.feeOwn[m]}else delete x.feeOff[m]});const paid=(c.feePaid||{})[m]||0;
  openModal({form:true,size:'mid',render:mm=>({title:on?'Без обслуживания в этом месяце':'Вернуть обслуживание за этот месяц',sub:`${esc(c.name)} · ${esc(ymLabel(m))}`,
    body:`<div class="form">${fld('Месяц',inp('fo-m',ymLabel(m),'disabled'),{id:'fo-m'})}${fld('Причина',inp('fo-why',st.why,on?'placeholder="Например: клиент не работал в этом месяце"':'placeholder="Например: отметку поставили по ошибке"'),{req:true,full:true,id:'fo-why'})}</div>
      ${on?feeOffBox(st,nDel):''}${feeImpactHtml(I)}<div class="note">${ic('info')}<span>${on?(sp=>`Статус контрагента остаётся «Обслуживается». ${paid?`За месяц уже оплачено ${som(paid)}: оплата не удаляется, а становится авансом и закроет другие неоплаченные месяцы от старых к новым. `:''}${st.rep?`${sp.del.length?`Отчётов будет удалено: <b>${sp.del.length}</b> (${feeRepNames(sp.del)}); `:''}Отчётов получат «Не требуется»: <b>${sp.na.length}</b>${sp.na.length?` (${feeRepNames(sp.na)})`:''}; `:'Отчёты месяца создаются как обычно; '}регулярных задач отменится: <b>${tasks.length}</b>.${st.rep?' Квартальные и годовые отчёты остаются, если в периоде есть месяц с обслуживанием.':''}`)(feeOffSplit(c,m,st))
        :'Начисление вернётся по ставке. Отчёты с отметкой «Не требуется поставила система» вернутся в «К сдаче», в том числе с прошедшим сроком; отменённые задачи сами не восстанавливаются.'}</span></div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="fo-ok">Сохранить</button>`,
    mount(el){$('#fo-why',el).oninput=e=>{st.why=e.target.value};feeOffBind(el,st,()=>mm.draw());
      $('#fo-ok',el).onclick=()=>{const why=st.why.trim();if(!setErr(el,'fo-why',why?'':'Укажите причину'))return;const r=feeOffApply(c,m,on,why,false,st);
        log('cp',c.id,`${on?`${ymLabel(m)} — без обслуживания`:`${ymLabel(m)} — обслуживание возвращено`}. Причина: ${why}. Долг за обслуживание: ${som(I.d0)} → ${som(I.d1)}${feeOffRTxt(r)}${r.tasks?`; задач отменено: ${r.tasks}`:''}${r.back?`; отчётов снова к сдаче: ${r.back}`:''}`,c.id);
        mm.close();refreshAll();toast(on?`${ymLabel(m)} — без обслуживания${feeOffRTxt(r).replace(/; /g,', ')}`:`Обслуживание за ${ymLabel(m)} возвращено${r.back?`, отчётов к сдаче: ${r.back}`:''}`)}}})});
}
// «Месяцы без обслуживания»: галочки от начала обслуживания до 12 месяцев вперёд, так отмечается будущий месяц или несколько сразу
function feeOffListDlg(c){const end=addMonths(ym(TODAY),12),ms=[];for(let m=c.start.slice(0,7);m<=end;m=addMonths(m,1))if(inService(c,m)&&!mcFrom(m,'fee'))ms.push(m);
  const st={sel:new Set(ms.filter(m=>feeOffM(c,m))),why:'',rep:true,del:false};const onL=()=>ms.filter(m=>st.sel.has(m)&&!feeOffM(c,m));const ch=()=>ms.filter(m=>st.sel.has(m)!==feeOffM(c,m));
  const mut=x=>ch().forEach(m=>{if(st.sel.has(m)){x.feeOff[m]={};delete x.feeOwn[m]}else delete x.feeOff[m]});
  openModal({form:true,size:'mid',render:mm=>({title:'Месяцы без обслуживания',sub:esc(c.name),
    body:`<div class="note">${ic('info')}<span>Отмеченный месяц — без начисления, отчётов и задач этого месяца; статус контрагента остаётся «Обслуживается». Месяцы могут идти не подряд.</span></div>
      <div class="fee-offs">${ms.slice().reverse().map(m=>`<label class="check-row"><input type="checkbox" data-fom="${m}" ${st.sel.has(m)?'checked':''}><span class="grow">${esc(ymLabel(m))}${feeOffM(c,m)?' <span class="tag">сейчас без обслуживания</span>':''}${feeOwnM(c,m)?' <span class="tag">своя сумма</span>':''}</span></label>`).join('')}</div>
      <div class="form">${fld('Причина',inp('fl-why',st.why),{req:true,full:true,id:'fl-why'})}</div><div id="fl-rep"></div><div id="fl-imp"></div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="fl-ok">Сохранить</button>',
    mount(el){const upd=()=>{const n=ch().length,L=onL();$('#fl-rep',el).innerHTML=L.length?feeOffBox(st,L.reduce((a,m)=>a+feeOffSplit(c,m,{del:true}).del.length,0)):'';feeOffBind(el,st,upd);
        $('#fl-imp',el).innerHTML=n?feeImpactHtml(feeImpact(c,mut),`Меняется месяцев: ${n}.${L.length?` Отчёты: ${st.rep?(st.del?'без движения удаляются, остальные — «Не требуется»':'«Не требуется»'):'создаются как обычно'}; регулярные задачи отменяются.`:''}`):'';$('#fl-ok',el).disabled=!n};
      $$('[data-fom]',el).forEach(b=>b.onchange=()=>{if(b.checked)st.sel.add(b.dataset.fom);else st.sel.delete(b.dataset.fom);upd()});$('#fl-why',el).oninput=e=>{st.why=e.target.value};upd();
      $('#fl-ok',el).onclick=()=>{const why=st.why.trim(),L=ch();if(!L.length)return mm.close();if(!setErr(el,'fl-why',why?'':'Укажите причину'))return;const I=feeImpact(c,mut);let na=0,tk=0,bk=0,dl=0;
        L.forEach(m=>{const r=feeOffApply(c,m,st.sel.has(m),why,false,st);na+=r.na;tk+=r.tasks;bk+=r.back;dl+=r.del});
        const on=L.filter(m=>st.sel.has(m)),off=L.filter(m=>!st.sel.has(m));
        log('cp',c.id,`${on.length?'Без обслуживания: '+on.map(ymLabel).join(', '):''}${on.length&&off.length?'; ':''}${off.length?'Обслуживание возвращено: '+off.map(ymLabel).join(', '):''}. Причина: ${why}. Долг за обслуживание: ${som(I.d0)} → ${som(I.d1)}${feeOffRTxt({na,del:dl,rep:L.some(m=>st.sel.has(m))?st.rep:undefined})}${tk?`; задач отменено: ${tk}`:''}${bk?`; отчётов снова к сдаче: ${bk}`:''}`,c.id);
        mm.close();refreshAll();toast(`Месяцы без обслуживания сохранены: изменено ${L.length}`)}}})});
}
// «Своя сумма за этот месяц» (rate — «Вернуть сумму по ставке»)
function feeOwnDlg(c,m,rate){const o=feeOwnM(c,m),t=tariffAt(c,m),st={sum:o?String(o.a):'',why:''};
  const x0=feeClone(c);if(x0.feeOwn)delete x0.feeOwn[m];const byRate=feeCharge(x0,m);
  const mut=x=>{if(rate){delete x.feeOwn[m];return}const n=parseNum(st.sum);if(!isNaN(n)&&n>=0)x.feeOwn[m]={a:n}};
  openModal({form:true,size:'mid',render:mm=>({title:rate?'Вернуть сумму по ставке':'Своя сумма за этот месяц',sub:`${esc(c.name)} · ${esc(ymLabel(m))}`,
    body:`<div class="form">${fld('Месяц',inp('fw-m',ymLabel(m),'disabled'),{id:'fw-m',hint:`По ставке: ${som(byRate)}${t?' '+feePer(t):''}`})}${rate?'':fld('Сумма, сом',inp('fw-sum',st.sum,'inputmode="decimal" class="inp tnum"'),{req:true,id:'fw-sum',hint:'0 — за месяц не платит, а отчёты сдаём'})}${fld('Причина',inp('fw-why',''),{req:true,full:true,id:'fw-why'})}</div>
      <div id="fw-imp"></div><div class="note">${ic('info')}<span>${rate?'Начисление за месяц снова будет по ставке.':'Начисление за месяц будет равно этой сумме; отчёты и задачи месяца идут как обычно. Смена ставки этот месяц не пересчитывает.'} Записанные оплаты не меняются: излишек станет авансом, недостающее — долгом.</span></div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="fw-ok">Сохранить</button>`,
    mount(el){const upd=()=>{$('#fw-imp',el).innerHTML=feeImpactHtml(feeImpact(c,mut))};if($('#fw-sum',el))$('#fw-sum',el).oninput=e=>{st.sum=e.target.value;upd()};$('#fw-why',el).oninput=e=>{st.why=e.target.value};upd();
      $('#fw-ok',el).onclick=()=>{const n=parseNum(st.sum),why=st.why.trim();if(!rate&&!setErr(el,'fw-sum',isNaN(n)||n<0?'Введите сумму: 0 или больше':''))return;if(!setErr(el,'fw-why',why?'':'Укажите причину'))return;
        const I=feeImpact(c,mut),b0=feeSnap(c);if(rate){if(c.feeOwn)delete c.feeOwn[m];if(c.feeOwn&&!Object.keys(c.feeOwn).length)delete c.feeOwn}else(c.feeOwn=c.feeOwn||{})[m]={a:n,by:S.me,at:nowStamp(),why,rate:byRate};
        feeMarkLate(c,b0);touch(c);log('cp',c.id,`${rate?`${ymLabel(m)}: сумма снова по ставке (${som(byRate)})`:`Своя сумма за ${ymLabel(m)}: ${som(n)} (по ставке ${som(byRate)})`}. Причина: ${why}. Долг за обслуживание: ${som(I.d0)} → ${som(I.d1)}`,c.id);
        mm.close();refreshAll();toast(rate?'Сумма за месяц снова по ставке':`Своя сумма за ${ymLabel(m)}: ${som(n)}`)}}})});
}
// Меню «…» строки месяца в «Начисления и оплаты»
function feeMonMenu(b,c,m){if(mcNo(mcWhy(m,'fee')))return;const it=[];
  if(feeOffOk(c))it.push(feeOffM(c,m)?{label:'Вернуть обслуживание за этот месяц',icon:'play',run:()=>feeOffDlg(c,m,false)}:{label:'Без обслуживания в этом месяце',icon:'pause',sub:'нет начисления, отчётов и задач месяца',run:()=>feeOffDlg(c,m,true)});
  if(feeOwnOk(c,m))it.push({label:feeOwnM(c,m)?'Изменить свою сумму':'Своя сумма за этот месяц',icon:'edit',run:()=>feeOwnDlg(c,m)});
  if(feeOwnM(c,m)&&can('tariff')&&!c.archived)it.push({label:'Вернуть сумму по ставке',icon:'refresh',run:()=>feeOwnDlg(c,m,true)});
  if(!it.length)return toast('Нужны права «Приостанавливать контрагентов» и «Менять журнал тарифов»','lock',true);menu(b,it)}
const feeMonBtn=c=>feat('fee')&&can('fee')&&c.kind!=='oneoff'&&!c.archived&&(can('tariff')||can('cpPause'));
