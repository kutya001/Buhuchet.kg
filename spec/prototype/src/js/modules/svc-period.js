'use strict';
/* Доработки 26.12.2026, П2: прошлый месяц в «Приостановить», «Возобновить», «В архив» и «Вернуть из архива».
   Периоды, отчёты и начисления меняет одна функция svcPerRun; «Что изменится» (svcPerPlan) — тот же расчёт на тех же данных с возвратом обратно,
   поэтому числа в окне и после сохранения всегда одинаковы. s: {op:'pause'|'resume'|'arch'|'unarch', f — месяц, t — месяц возобновления} */
const permName=k=>(PERMS.find(p=>p[0]===k)||[])[1]||k;
const svcIsPast=m=>!!m&&m<ym(TODAY);
// Прошлые месяцы меняют начисления: к обычному праву нужно ещё «Менять журнал тарифов»
const svcPastOk=()=>!feat('fee')||can('tariff');
const svcPastWhy=()=>`Прошлые месяцы доступны с правом «${permName('tariff')}»`;
const svcStartM=c=>[(c.start||'').slice(0,7),((c.periods||[])[0]||{}).from].filter(Boolean).sort()[0]||'';
// Убрать из периодов месяцы с f по месяц перед t (без t — всё, начиная с f)
function svcCut(ps,f,t){const out=[];(ps||[]).forEach(p=>{if(p.from<f)out.push({from:p.from,to:p.to&&p.to<f?p.to:addMonths(f,-1)});if(t&&(!p.to||p.to>=t))out.push({from:p.from>t?p.from:t,to:p.to})});return out}
function svcPerMut(c,s){const l=lastPeriod(c),cur=ym(TODAY);
  if(s.op==='pause')c.periods=svcCut(c.periods,s.f,s.t);
  else if(s.op==='resume'){if(l&&!l.to&&l.from>cur){l.from=s.f;const pv=c.periods[c.periods.length-2];if(pv&&pv.to&&addMonths(pv.to,1)>=s.f){c.periods.pop();pv.to=null}}else if(l&&l.to&&addMonths(l.to,1)>=s.f)l.to=null;else c.periods.push({from:s.f,to:null})}
  else if(s.op==='arch'){c.archived=true;if(c.kind!=='oneoff')c.periods=svcCut(c.periods,addMonths(s.f,1))}
  else if(s.op==='unarch'){c.archived=false;if(c.kind!=='oneoff'){if(l&&l.to&&addMonths(l.to,1)>=s.f)l.to=null;else c.periods.push({from:s.f,to:null})}}}
// Сама запись: периоды, отчёты («Не требуется» / «К сдаче» / новые), срок оплаты досчитанных задним числом сумм
function svcPerRun(c,s){const was=Object.assign({},c,{periods:(c.periods||[]).map(p=>Object.assign({},p))}),b0=feeSnap(c),n0=REPORTS.length,cur=ym(TODAY);
  const mine=REPORTS.filter(r=>r.cp===c.id&&!r.superseded),st0=new Map(mine.map(r=>[r,r.status])),old=addDays(TODAY,-31);
  svcPerMut(c,s);
  if(c.kind!=='oneoff'){
    mine.forEach(r=>{if(OPEN.has(r.status)&&!repInService(c,r)&&(r.due>=old||repInService(was,r))){r.status='Не требуется';r._paused=true}});
    if(!c.archived){const ms=[];for(let m=svcStartM(c);m&&m<cur;m=addMonths(m,1))if(inService(c,m)&&!inService(was,m))ms.push(m);
      if(ms.length)fillServiceMonths(c,ms);applyService(c)}}
  feeMarkLate(c,b0);
  const add=REPORTS.slice(n0).filter(r=>r.cp===c.id),off=mine.filter(r=>r.status==='Не требуется'&&OPEN.has(st0.get(r))),back=mine.filter(r=>OPEN.has(r.status)&&st0.get(r)==='Не требуется');
  return {off,back,add,over:[...back,...add].filter(r=>OPEN.has(r.status)&&r.due<TODAY).length,sub:mine.filter(r=>r.subDate&&!repInService(c,r)&&repInService(was,r))}}
// «Что изменится»: та же запись, результат посчитан, всё возвращено как было
function svcPerPlan(c,s){const keep={periods:c.periods,archived:c.archived,feeLate:c.feeLate&&JSON.parse(JSON.stringify(c.feeLate)),_ua:c._ua,_ub:c._ub},n=REPORTS.length,h=HIST.length,rid=RID,rs=REPORTS.filter(r=>r.cp===c.id).map(r=>[r,Object.assign({},r)]);
  const fee=noSvc(c)?null:feeImpact(c,x=>svcPerMut(x,s));c.periods=(keep.periods||[]).map(p=>Object.assign({},p));let R;
  try{const r=svcPerRun(c,s);R={off:r.off.length,back:r.back.length,add:r.add.length,over:r.over,sub:r.sub.map(x=>`${T[x.t].short} ${x.plabel}`)}}
  finally{REPORTS.length=n;HIST.length=h;RID=rid;rs.forEach(([r,o])=>{Object.keys(r).forEach(k=>{if(!(k in o))delete r[k]});Object.assign(r,o)});c.periods=keep.periods;c.archived=keep.archived;c._ua=keep._ua;c._ub=keep._ub;if(keep.feeLate)c.feeLate=keep.feeLate;else delete c.feeLate}
  return Object.assign(R,{fee})}
const svcFeeSee=c=>feat('fee')&&can('fee')&&!noSvc(c);
const svcRepN=n=>`${n} ${plural(n,'отчёт','отчёта','отчётов')}`;
function svcPlanHtml(c,P){const L=[];
  if(P.off)L.push(`Станет «Не требуется»: <b>${svcRepN(P.off)}</b>`);
  if(P.back)L.push(`Вернётся «К сдаче»: <b>${svcRepN(P.back)}</b>`);if(P.add)L.push(`Будет создано: <b>${svcRepN(P.add)}</b>`);
  if(P.over)L.push(`<span class="red">Из них срок уже прошёл: <b>${svcRepN(P.over)}</b></span>`);
  if(P.sub.length)L.push(`Останется сданным: <b>${P.sub.slice(0,8).map(esc).join(', ')}${P.sub.length>8?` и ещё ${P.sub.length-8}`:''}</b>`);
  return `${svcFeeSee(c)&&P.fee?feeImpactHtml(P.fee):''}<div class="box flat"><h3>${svcFeeSee(c)&&P.fee?'Отчёты':'Что изменится: отчёты'}</h3>${L.length?`<ul class="to-l">${L.map(x=>`<li>${x}</li>`).join('')}</ul>`:'<span class="faint">Отчёты не меняются</span>'}</div>`}
const svcFeeTail=(c,P)=>P&&P.fee&&P.fee.rows.length?`. Долг за обслуживание: ${som(P.fee.d0)} → ${som(P.fee.d1)}${P.fee.a0!==P.fee.a1?`, аванс: ${som(P.fee.a0)} → ${som(P.fee.a1)}`:''}`:'';
const svcWhyTail=why=>why?'. Причина: '+why:'';
const svcRepTail=r=>[r.off.length?`отчётов «Не требуется»: ${r.off.length}`:'',r.back.length+r.add.length?`отчётов к сдаче: ${r.back.length+r.add.length}`:''].filter(Boolean).map(x=>', '+x).join('');
// Запись с историей — для окон и для предложений ИИ (доработки 25.12.2026, П14)
function cpPauseDo(c,f,t,why){const P=svcIsPast(f)?svcPerPlan(c,{op:'pause',f,t}):null,r=svcPerRun(c,{op:'pause',f,t});
  log('cp',c.id,`Обслуживание приостановлено с ${ymG(f)}${t?', возобновление с '+ymG(t):''}${svcWhyTail(why)}${svcFeeTail(c,P)}`,c.id);return Object.assign(r,{on:r.back.length+r.add.length,offN:r.off.length})}
function cpResumeDo(c,f,why){const P=svcIsPast(f)?svcPerPlan(c,{op:'resume',f}):null,r=svcPerRun(c,{op:'resume',f});
  log('cp',c.id,`Обслуживание возобновлено с ${ymG(f)}${svcWhyTail(why)}${svcFeeTail(c,P)}`,c.id);return Object.assign(r,{on:r.back.length+r.add.length})}
function cpArchDo(c,f,why){const P=svcIsPast(f)&&c.kind!=='oneoff'?svcPerPlan(c,{op:'arch',f}):null,r=svcPerRun(c,{op:'arch',f});
  log('cp',c.id,`Отправлен в архив${P?`, обслуживание закончилось: ${ymLabel(f)}`:''}${svcWhyTail(why)}${svcFeeTail(c,P)}`,c.id);pgOff(c,'контрагент в архиве');
  if(typeof cpPlanArch==='function')cpPlanArch(c);return r}
function cpUnarchDo(c,f,why){const P=svcIsPast(f)&&c.kind!=='oneoff'?svcPerPlan(c,{op:'unarch',f}):null,r=svcPerRun(c,{op:'unarch',f});
  log('cp',c.id,`Возвращён из архива${P?`, обслуживается с ${ymG(f)}`:''}${svcWhyTail(why)}${svcFeeTail(c,P)}`,c.id);return r}

/* ── Окна ── */
// Общая часть окон: «Причина» обязательна у прошлого месяца, «Что изменится» — под полями. get() — {f,t} из полей или null; res — раскрывает расчёт
function svcWhyFld(id,ph){return fld('Причина',inp(id,'',`placeholder="${ph}" maxlength="300"`),{full:true,id,hint:'<span class="svc-wh"></span>'})}
const svcPastHint=c=>c.kind==='oneoff'?'':svcPastOk()?'Можно выбрать прошлый месяц: окно покажет, что изменится':svcPastWhy();
function svcBind(el,{ids,why,plan,html}){const upd=()=>{const m=val(el,ids[0]),past=svcIsPast(m)&&svcPastOk(),b=el.querySelector('.svc-imp'),h=el.querySelector('.svc-wh');
    if(h)h.textContent=past?'Обязательна: выбран прошлый месяц':'';if(!b)return;b.innerHTML='';if(!past)return;const P=plan();if(P)b.innerHTML=html(P)};
  ids.forEach(i=>{const x=el.querySelector('#'+i);if(x){x.addEventListener('input',upd);x.addEventListener('change',upd)}});upd()}
const svcWhyErr=(m,why)=>svcIsPast(m)&&!why?'Укажите причину: выбран прошлый месяц':'';
function pauseDlg(c){const cur=ym(TODAY),nm=addMonths(cur,1),mn=svcPastOk()?maxIso(svcStartM(c),mcMin('cp')):cur;
  const err=f=>!f?'Укажите месяц':f<cur&&!svcPastOk()?svcPastWhy():f<mn?`Не раньше начала обслуживания: ${ymLabel(mn)}`:'',errT=(f,t)=>t&&t<=f?'Месяц возобновления должен быть позже месяца паузы':'';
  openModal({form:true,size:'mid',render:()=>({title:'Приостановить обслуживание',sub:esc(c.name),body:`<div class="form">${fld('Приостановить с месяца',inp('pz-from',nm,`type="month" min="${mn}"`),{req:true,id:'pz-from',hint:svcPastHint(c)})}${fld('Возобновить с месяца',inp('pz-to','','type="month"'),{id:'pz-to',hint:'Пусто — без срока'})}${svcWhyFld('pz-why','Например: сезонная деятельность')}</div>
    <div class="svc-imp"></div>
    <div class="note">${ic('info')}<span>С этого месяца отчёты не создаются, плата не начисляется, напоминаний нет. Несданные отчёты за месяцы паузы станут «Не требуется», сданные останутся; квартальный и годовой остаются к сдаче, если контрагент обслуживался хотя бы один месяц периода.</span></div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="pz-ok">Приостановить</button>',
    mount(el,m){svcBind(el,{ids:['pz-from','pz-to'],plan:()=>{const f=val(el,'pz-from'),t=val(el,'pz-to');return err(f)||errT(f,t)?null:svcPerPlan(c,{op:'pause',f,t})},html:P=>svcPlanHtml(c,P)});
      $('#pz-ok',el).onclick=()=>{const f=val(el,'pz-from'),t=val(el,'pz-to'),why=val(el,'pz-why');
        if(![setErr(el,'pz-from',err(f)),setErr(el,'pz-to',errT(f,t)),setErr(el,'pz-why',svcWhyErr(f,why))].every(Boolean))return;
        const r=cpPauseDo(c,f,t,why);m.close();refreshAll();toast(`Приостановлено с ${ymG(f)}${svcRepTail(r)}`,'pause')}}})});
}
// Месяц возобновления — позже начала паузы: убрать паузу целиком можно только «Отменить приостановку» с правом «Откат статусов» (ТЗ; решение заказчика 30.10.2026, продукт п. В-13)
function resumeDlg(c){const cur=ym(TODAY),l=lastPeriod(c),plan=l&&!l.to&&l.from>cur,pv=plan?c.periods[c.periods.length-2]:l,p0=pv&&pv.to?addMonths(pv.to,1):null,p1=p0?addMonths(p0,1):svcStartM(c);
  const mn=svcPastOk()?maxIso(p1,mcMin('cp')):maxIso(cur,p1),def=plan?l.from:maxIso(cur,mn);
  const err=f=>!f?'Укажите месяц':p0&&f<=p0?`Не раньше ${ymG(p1)}: пауза начинается с ${ymG(p0)}. Убрать паузу целиком можно кнопкой «Отменить приостановку» (нужно право «Откат статусов»)`:f<cur&&!svcPastOk()?svcPastWhy():f<mn?`Не раньше ${ymG(mn)}`:'';
  openModal({form:true,size:'mid',render:()=>({title:'Возобновить обслуживание',sub:`${esc(c.name)} · ${esc(periodsText(c))}`,body:`<div class="form">${fld('Возобновить с месяца',inp('rs-from',def,`type="month" min="${mn}"`),{req:true,id:'rs-from',hint:`${p0?`Пауза с ${ymG(p0)}. `:''}${svcPastHint(c)}`})}${svcWhyFld('rs-why','Например: клиент вернулся раньше')}</div><div class="svc-imp"></div>
    <div class="note">${ic('info')}<span>Отчёты за месяц возобновления и следующие периоды создадутся сами.${feat('fee')&&can('fee')&&curTariff(c)?` Плата — по текущей ставке ${som(curTariff(c).amount)} ${curTariff(c).per==='Y'?'в год':'в месяц'}; новую ставку можно внести во вкладке «Обслуживание».`:''}</span></div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="rs-ok">Возобновить</button>',
    mount(el,m){svcBind(el,{ids:['rs-from'],plan:()=>{const f=val(el,'rs-from');return err(f)?null:svcPerPlan(c,{op:'resume',f})},html:P=>svcPlanHtml(c,P)});
      $('#rs-ok',el).onclick=()=>{const f=val(el,'rs-from'),why=val(el,'rs-why');if(![setErr(el,'rs-from',err(f)),setErr(el,'rs-why',svcWhyErr(f,why))].every(Boolean))return;
        const r=cpResumeDo(c,f,why);m.close();refreshAll();toast(`Обслуживание ${f>cur?'возобновится':'возобновлено'} с ${ymG(f)}${svcRepTail(r)}`,'play')}}})});
}
// «Вернуть из архива»: «Обслуживать с месяца» — текущий, прошлый — не раньше месяца после окончания прежнего обслуживания
function unarchiveCp(c,after){if(!seatOk())return false;const cur=ym(TODAY),l=lastPeriod(c),one=c.kind==='oneoff';
  if(c.newId&&CPM[c.newId]&&!CPM[c.newId].archived)toast(`Новая карточка этого контрагента: ${CPM[c.newId].name}`,'info');
  const p1=l&&l.to?addMonths(l.to,1):svcStartM(c),lo=p1>cur?cur:maxIso(p1,mcMin('cp')),mn=svcPastOk()?lo:cur,def=cur;
  const err=f=>one?'':!f?'Укажите месяц':f>cur?'Не позже текущего месяца':f<cur&&!svcPastOk()?svcPastWhy():f<mn?`Не раньше ${ymG(mn)}: обслуживание закончилось в ${ymLabel(l.to)}`:'';
  openModal({form:true,size:'mid',render:()=>({title:'Вернуть из архива',sub:`${esc(c.name)}${!one&&periodsText(c)?' · '+esc(periodsText(c)):''}`,body:`${one?'<p style="margin:0">Разовый контрагент снова станет активным и займёт место в пакете.</p>':`<div class="form">${fld('Обслуживать с месяца',inp('ua-from',def,`type="month" min="${mn}" max="${cur}"`),{req:true,id:'ua-from',hint:svcPastHint(c)})}${svcWhyFld('ua-why','Например: клиент не уходил, архив по ошибке')}</div><div class="svc-imp"></div>
    <div class="note">${ic('info')}<span>Контрагент займёт место в пакете. Отчёты за текущий и следующие периоды создадутся сами.</span></div>`}`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="ua-ok">Вернуть из архива</button>',
    mount(el,m){if(!one)svcBind(el,{ids:['ua-from'],plan:()=>{const f=val(el,'ua-from');return err(f)?null:svcPerPlan(c,{op:'unarch',f})},html:P=>svcPlanHtml(c,P)});
      $('#ua-ok',el).onclick=()=>{const f=one?cur:val(el,'ua-from'),why=one?'':val(el,'ua-why');if(!one&&![setErr(el,'ua-from',err(f)),setErr(el,'ua-why',svcWhyErr(f,why))].every(Boolean))return;if(!seatOk())return;
        cpUnarchDo(c,f,why);m.close();refreshAll();const n=REPORTS.filter(x=>x.cp===c.id&&OPEN.has(x.status)&&!x.superseded).length;toast(one?'Контрагент возвращён из архива':`Контрагент возвращён из архива, открытых отчётов: ${n}`);after&&after()}}})});return true}
// «В архив»: «Обслуживание закончилось» — последний месяц обслуживания; массово — один месяц и одна причина на всех
function archiveDlg(cs,done){const cur=ym(TODAY),many=cs.length>1,reg=cs.filter(c=>c.kind!=='oneoff'),mn=svcPastOk()&&reg.length?maxIso(reg.map(svcStartM).sort().pop(),mcMin('cp')):cur,late=reg.find(c=>svcStartM(c)===mn);
  const err=f=>!reg.length?'':!f?'Укажите месяц':f>cur?'Не позже текущего месяца':f<cur&&!svcPastOk()?svcPastWhy():f<mn?`Не раньше начала обслуживания: ${ymLabel(mn)}${many&&late?` (${late.name})`:''}`:'';
  const sum=PS=>{const fv=PS.some(x=>svcFeeSee(x.c)&&x.P.fee),k=(x,n)=>svcFeeSee(x.c)&&x.P.fee?x.P.fee[n]:0,t=n=>feeR2(PS.reduce((a,x)=>a+k(x,n),0)),off=PS.reduce((a,x)=>a+x.P.off,0);
    return `<div class="box flat fee-imp"><h3>Что изменится</h3><div>Станет «Не требуется»: <b>${svcRepN(off)}</b>${fv?` · Долг: ${som(t('d0'))} → <b>${som(t('d1'))}</b> · Аванс: ${som(t('a0'))} → <b>${som(t('a1'))}</b>`:''}</div>
      <div class="tbl-wrap"><table class="mini m-cards"><thead><tr><th>Контрагент</th><th class="num">«Не требуется»</th><th class="num">Останется сдано</th>${fv?'<th class="num">Долг станет</th><th class="num">Аванс станет</th>':''}</tr></thead><tbody>${PS.map(x=>`<tr><td>${esc(x.c.name)}</td><td class="num" data-l="«Не требуется»">${x.P.off}</td><td class="num" data-l="Останется сдано">${x.P.sub.length}</td>${fv?`<td class="num" data-l="Долг станет">${fmtM(k(x,'d1'))}</td><td class="num" data-l="Аванс станет">${fmtM(k(x,'a1'))}</td>`:''}</tr>`).join('')}</tbody></table></div></div>`};
  openModal({form:true,size:'mid',render:()=>({title:many?`Отправить в архив ${cs.length} ${plural(cs.length,'контрагента','контрагентов','контрагентов')}?`:`Отправить в архив ${esc(cs[0].name)}?`,body:`${reg.length?`<div class="form">${fld('Обслуживание закончилось',inp('ar-to',cur,`type="month" min="${mn}" max="${cur}"`),{req:true,id:'ar-to',hint:`Последний месяц обслуживания. ${svcPastHint(reg[0])}`})}${svcWhyFld('ar-why','Например: клиент ушёл к другому бухгалтеру')}</div><div class="svc-imp"></div>`:''}
    <div class="note">${ic('info')}<span>Отчёты за периоды после обслуживания станут «Не требуется»; за обслуженные месяцы остаются к сдаче, сданные не меняются. Долг останется в карточке: принять его можно и из архива.</span></div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn danger" id="ar-ok">В архив</button>',
    mount(el,m){if(reg.length)svcBind(el,{ids:['ar-to'],plan:()=>{const f=val(el,'ar-to');return err(f)?null:many?reg.map(c=>({c,P:svcPerPlan(c,{op:'arch',f})})):svcPerPlan(reg[0],{op:'arch',f})},html:P=>many?sum(P):svcPlanHtml(reg[0],P)});
      $('#ar-ok',el).onclick=()=>{const f=reg.length?val(el,'ar-to'):cur,why=reg.length?val(el,'ar-why'):'';if(reg.length&&![setErr(el,'ar-to',err(f)),setErr(el,'ar-why',svcWhyErr(f,why))].every(Boolean))return;
        cs.forEach(c=>cpArchDo(c,f,why));m.close();done&&done();refreshAll();
        const rest=cs.filter(c=>feat('taxpay')&&c.free>0),debt=cs.filter(c=>cpOwed(c)>0);
        if(!rest.length){toast(`Отправлено в архив${debt.length&&feat('fee')&&can('fee')?`. Долг ${som(debt.reduce((a,c)=>a+cpOwed(c),0))} можно принять в карточке`:''}`,'archive');return}
        if(can('archiveRest'))restDlg(rest);else toast(`Отправлено в архив. Остаток денег (${som(rest.reduce((a,c)=>a+c.free,0))}) решает владелец`,'archive')}}})});
}
