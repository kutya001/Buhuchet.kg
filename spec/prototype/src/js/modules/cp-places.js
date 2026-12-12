'use strict';
// Места учёта контрагента (доработки 11.12.2026, решение заказчика 11.12.2026: «Места учёта у контрагента»).
// Обособленное подразделение в другом районе встаёт на учётную регистрацию в УГНС своего района с прежним ИНН (НК КР ст. 29, 114);
// отчёты видов с признаком «Сдаётся по месту учёта» (byPlace) создаются по каждому месту отдельно. Подписка платформы не меняется.
const plCanEdit=c=>can('createCp')&&!c.archived;
// Виды, назначенные контрагенту, которые можно сдавать по месту учёта
const plTypes=c=>c.assign.filter(a=>!a.to&&T[a.t]&&byPlace(T[a.t])).map(a=>T[a.t]);
const plTypesTxt=p=>(p.types||[]).filter(id=>T[id]).map(id=>T[id].short).join(', ')||'нет';
const plClosed=p=>!!(p.to&&p.to<ym(TODAY));

// Строка «Места учёта» во вкладке «Основное» карточки контрагента (вместо строки «Налоговый орган (УГНС)»)
function plKv(c){const ed=plCanEdit(c)&&c.kind!=='oneoff';const ps=plList(c);
  const main=`<div class="pl-row"><span>${esc(ugnsLabel(c.ugns)||'не указан')}</span>${ps.length?' <span class="tag">основное</span>':''}</div>`;
  const rows=ps.map(p=>`<div class="pl-row${plClosed(p)?' faint':''}"><span>${esc(ugnsLabel(p.ugns))}${p.name?` · ${esc(p.name)}`:''}</span> <span class="faint">с ${esc(ymG(p.from))}${p.to?` по ${esc(ymLabel(p.to).toLowerCase())}`:''}</span>${plClosed(p)?' <span class="tag">закрыто</span>':''}<div class="hint" style="margin:0">Сдаёт здесь: ${esc(plTypesTxt(p))}</div>${ed?`<button type="button" class="linkbtn" data-pl-ed="${esc(p.id)}">изменить</button>`:''}</div>`).join('');
  return `<div><span class="k">${ps.length?'Места учёта (УГНС)':'Налоговый орган (УГНС)'}${tipI('Основное — УГНС по месту регистрации. Дополнительное — обособленное подразделение в другом районе: учётная регистрация в УГНС этого района с тем же ИНН (НК КР ст. 114). Отчёты отмеченных видов (Соцфонд, налог с продаж, единый налог и другие) сдаются там отдельно.')}</span><span class="v">${main}${rows}${ed?`<button type="button" class="linkbtn" data-pl-add>${ic('plus','sm')}Добавить место учёта</button>`:''}</span></div>`}

function plBind(c,root,redraw){
  $$('[data-pl-add]',root).forEach(b=>b.onclick=()=>plDlg(c,null,redraw));
  $$('[data-pl-ed]',root).forEach(b=>b.onclick=()=>plDlg(c,plById(c,b.dataset.plEd),redraw))}

// Прошлые периоды места (доработки 11.12.2026, места учёта, П3; просьба заказчика 12.12.2026): отчёты за периоды до текущего, в которых место действует
// с месяца «С», контрагент обслуживается, отчёта этого места ещё нет; не глубже, чем в окне «С какого периода» (MX_BACK)
function plPast(c,pl,types){const out=[];types.forEach(id=>{const t0=T[id];if(!t0)return;const a=c.assign.find(x=>x.t===id&&!x.to);if(!a)return;const te=tEff(t0,a,c);if(te.oneOff||te.active===false)return;
  mxPast(c,te).forEach(p=>{const s=ym(pstart(te,p)),e=ym(pend(te,p));if(e<pl.from||(pl.to&&s>pl.to))return;if(c.kind!=='oneoff'&&!pInService(c,te,p))return;
    if(REPORTS.some(r=>r.cp===c.id&&r.t===id&&r.pkey===pstart(te,p)&&r.pl===pl.id&&!r.superseded))return;out.push({te,p,a})})});
  return out.sort((x,y)=>pstart(x.te,x.p)<pstart(y.te,y.p)?-1:1)}
const plPastTxt=L=>L.map(x=>`${esc(x.te.short)} ${esc(phuman(x.te,x.p))} — срок ${fmtD(dueOf(x.te,x.p).due)}${dueOf(x.te,x.p).due<TODAY?' (просрочен)':''}`).join(', ');
function plPastMake(c,pl,L){L.forEach(x=>{const r=born(makeReport(c,x.te,x.p,x.a.resp||c.resp,pl.id));REPORTS.push(r);log('r',r.id,`Создан за прошлый период по месту учёта ${plArea(pl.ugns)}`,c.id)});return L.length}

const plPastBox=(c,p,st)=>{const L=plPast(c,{id:p?p.id:'_new',from:st.from,to:st.to||null},[...st.types]);return L.length?`<div class="box flat" data-f="pl-past" style="margin-top:12px"><p style="margin:0 0 4px"><b>Прошлые периоды</b></p><label class="check-row"><input type="checkbox" id="pl-past" ${st.past?'checked':''}><span class="grow">Создать отчёты и за прошлые периоды: ${L.length}</span></label><div class="hint">${plPastTxt(L)}</div></div>`:''};

// Окно места учёта: УГНС, название, с месяца, по месяц (у действующего), какие отчёты сдаются здесь
function plDlg(c,p,done){const isNew=!p;const ts=plTypes(c);
  const st={past:false,ugns:p?p.ugns:'',name:p?p.name||'':'',from:p?p.from:ym(TODAY),to:p?p.to||'':'',types:new Set(p?p.types||[]:ts.filter(t=>byPlace(t)==='yes').map(t=>t.id))};
  // УГНС: активные, кроме основного и других действующих мест этого контрагента
  const busy=new Set([c.ugns,...plList(c).filter(x=>x!==p&&!plClosed(x)).map(x=>x.ugns)].filter(Boolean));
  const opts=DICT.ugns.items.filter(x=>(x.active&&!busy.has(ugK(x)))||ugK(x)===st.ugns).map(x=>[ugK(x),ugT(x)]);
  openModal({form:true,render:m=>({title:isNew?'Добавить место учёта':'Место учёта',sub:esc(c.name)+' · ИНН '+esc(c.inn),
    body:`<div class="form">${fld('Налоговый орган (УГНС)',sel('pl-ugns',[['','— выберите —'],...opts],st.ugns),{req:true,full:true,id:'pl-ugns',hint:'Район обособленного подразделения: там оно стоит на учётной регистрации с тем же ИНН'})}
      ${fld('Название',inp('pl-name',st.name,'maxlength="80" placeholder="Например: магазин, Жибек Жолу 100"'),{full:true,id:'pl-name'})}
      ${fld('С месяца',inp('pl-from',st.from,'type="month"'),{req:true,id:'pl-from'})}${isNew?'<div></div>':fld('По месяц',inp('pl-to',st.to,`type="month" min="${esc(st.from)}"`),{id:'pl-to',hint:'Пусто — действует. Укажите месяц, когда подразделение закрыто: отчёты после него получат «Не требуется»'})}
      ${fld('Какие отчёты сдаются здесь',ts.length?`<div class="pl-types">${ts.map(t=>`<label class="row" style="gap:8px;min-height:30px"><input type="checkbox" data-pl-t="${esc(t.id)}" ${st.types.has(t.id)?'checked':''}> <span>${esc(t.name)}</span>${byPlace(t)==='opt'?' <span class="faint">по выбору</span>':''}</label>`).join('')}</div>`:`<div class="note warn">${ic('alert')}<span>У контрагента нет назначенных видов, которые сдаются по месту учёта (Соцфонд, налог с продаж, единый налог, роялти, налог на имущество). Сначала назначьте их во вкладке «Подбор отчётов».</span></div>`,{full:true,id:'pl-types'})}
      
      </div><div id="pl-pastbox">${plPastBox(c,p,st)}</div><div class="note">${ic('info')}<span>Отчёты отмеченных видов создаются по этому месту отдельно: своя сумма, срок, статус и файлы. НДС, налог на прибыль и единая декларация сдаются только по основному УГНС. Подписка платформы не меняется.</span></div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="pl-ok">Сохранить</button>`,
    mount(el){const pastUpd=()=>{st.from=val(el,'pl-from');st.to=$('#pl-to',el)?val(el,'pl-to'):'';st.types=new Set($$('[data-pl-t]',el).filter(x=>x.checked).map(x=>x.dataset.plT));const pc=$('#pl-past',el);if(pc)st.past=pc.checked;$('#pl-pastbox',el).innerHTML=plPastBox(c,p,st)};
      el.addEventListener('change',e=>{if(e.target.closest('#pl-from,#pl-to,[data-pl-t],#pl-past'))pastUpd()});
      $('#pl-ok',el).onclick=()=>{const past=!!($('#pl-past',el)||{}).checked;const ug=val(el,'pl-ugns'),name=val(el,'pl-name'),from=val(el,'pl-from'),to=$('#pl-to',el)?val(el,'pl-to'):'';
      const types=$$('[data-pl-t]',el).filter(x=>x.checked).map(x=>x.dataset.plT);
      const ok=[setErr(el,'pl-ugns',!ug?'Выберите УГНС':busy.has(ug)?'Это УГНС уже есть у контрагента':''),setErr(el,'pl-from',!from?'Укажите месяц':''),!$('#pl-to',el)||setErr(el,'pl-to',to&&to<from?'Раньше месяца начала':''),setErr(el,'pl-types',ts.length&&!types.length?'Отметьте хотя бы один вид':'')].every(Boolean);
      if(!ok)return;
      let off=0;const plN=()=>REPORTS.filter(r=>r.cp===c.id&&p&&r.pl===p.id).length;let before=0;
      if(isNew){if(!c.places)c.places=[];p=born({id:'pl'+(c.places.reduce((n,x)=>Math.max(n,+String(x.id).slice(2)||0),0)+1),ugns:ug,name,from,to:null,types});c.places.push(p);
        log('cp',c.id,`Добавлено место учёта: ${ugnsLabel(ug)}${name?' · '+name:''} с ${ymG(from)}; сдаёт: ${plTypesTxt(p)}`,c.id)}
      else{const drop=(p.types||[]).filter(id=>!types.includes(id)),ch=[];
        if(p.ugns!==ug)ch.push('УГНС: '+ugnsLabel(ug));if((p.name||'')!==name)ch.push('название');if(p.from!==from)ch.push("с "+ymG(from));if((p.to||'')!==to)ch.push(to?'по '+ymLabel(to).toLowerCase():'действует');if(drop.length||types.some(id=>!(p.types||[]).includes(id)))ch.push('сдаёт: '+types.map(id=>T[id].short).join(', '));
        Object.assign(p,{ugns:ug,name,from,to:to||null,types});touch(p);
        // Закрытие места или снятый вид: несданные отчёты этого места за более поздние периоды — «Не требуется»
        REPORTS.filter(r=>r.cp===c.id&&r.pl===p.id&&OPEN.has(r.status)&&!r.subDate&&!r.superseded&&((p.to&&ym(r.pkey)>p.to)||ym(pend(tFor(r)||T[r.t],r.p))<p.from||(drop.includes(r.t)&&r.due>=TODAY))).forEach(r=>{const o=r.status;r.status='Не требуется';r._paused=1;off++;log('r',r.id,`Статус: ${o} → Не требуется (место учёта ${plArea(p.ugns)}: ${drop.includes(r.t)?'вид снят':'вне срока действия'})`,c.id)});
        if(ch.length)log('cp',c.id,`Место учёта ${plArea(p.ugns)}: ${ch.join('; ')}`,c.id)}
      before=plN();if(!c.archived&&p.types.length)assignTypes(c,p.types,null,null,null,true,null,true);if(past&&!c.archived)plPastMake(c,p,plPast(c,p,p.types));
      const n=plN()-before;touch(c);m.close();refreshAll();if(done)done();
      toast(`${isNew?'Место учёта добавлено':'Место учёта сохранено'}${n?`. Создано отчётов: ${n}`:''}${off?`. «Не требуется»: ${off}`:''}`,'ok')}}})})}

// «Кто что сдаёт» (доработки 11.12.2026, места учёта, П4; просьба заказчика 12.12.2026): у вида, который контрагент сдаёт и по дополнительным местам,
// в клетке рядом с галочкой — число отчётов по районам с цветом худшего статуса; по нажатию — список по районам. Строка района — ближайший несданный отчёт, иначе последний
function mxPlRows(c,t){const m=ym(TODAY);const ps=plList(c).filter(p=>(p.types||[]).includes(t.id)&&plOpen(p,m));if(!ps.length)return null;
  const cur=pl=>{const L=REPORTS.filter(r=>r.cp===c.id&&r.t===t.id&&!r.superseded&&samePl(r,pl)&&r.status!=='Не требуется');
    return L.filter(r=>OPEN.has(r.status)).sort((a,b)=>a.due<b.due?-1:1)[0]||L.sort((a,b)=>a.pkey<b.pkey?1:-1)[0]||null};
  return [{pl:null,ug:c.ugns,name:'',r:cur(null)},...ps.map(p=>({pl:p.id,ug:p.ugns,name:p.name||'',r:cur(p.id)}))]}
const MX_PL_RANK=r=>!r?0:r.overdue?5:r.status==='Требует исправления'?4:r.status==='К сдаче'?3:r.status==='В работе'?2:1;
function mxPlChip(c,t){const rows=mxPlRows(c,t);if(!rows)return '';const w=rows.map(x=>x.r).sort((a,b)=>MX_PL_RANK(b)-MX_PL_RANK(a))[0];
  const col=!w?'faint':w.overdue?'red':((ST[w.status]||['gray'])[0]);
  return `<button type="button" class="mx-pl pill ${col}" data-mxpl="${esc(t.id)}" data-mxc="${c.id}" title="Отчёты по районам: ${rows.length}${w&&w.overdue?', есть просроченный':''} — нажмите, чтобы увидеть">${rows.length}</button>`}
function mxPlPop(btn,c,t){const rows=mxPlRows(c,t)||[];
  openPop(btn,`<div class="mx-tip mx-plp"><b>${esc(t.short)} · ${esc(c.name)}</b><div class="faint" style="margin:2px 0 6px">Отчёты по районам: ${rows.length}</div>${rows.map(x=>`<div class="mx-plr"${x.r?` data-mxrep="${x.r.id}" tabindex="0"`:''}><div class="grow"><div>${esc(plArea(x.ug)||'УГНС не указан')}${x.name?` · ${esc(x.name)}`:''}${x.pl?'':' <span class="tag">основное</span>'}</div><div class="faint">${x.r?`${esc(x.r.phuman||phuman(tR(x.r),x.r.p))} · срок ${fmtD(x.r.due)}${x.r.overdue?' · <span class="red">просрочен</span>':''}`:'отчёта ещё нет'}</div></div>${x.r?pill(x.r.status,ST):''}</div>`).join('')}</div>`,
    {mount:el=>{el.onclick=e=>{const d=e.target.closest('[data-mxrep]');if(!d)return;const r=REPORTS.find(x=>x.id===+d.dataset.mxrep);closePop();if(r)openReport(r)}}})}
