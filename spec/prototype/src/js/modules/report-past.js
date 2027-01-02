'use strict';
// «Закрыть прошлые отчёты»: владелец ставит «Сдан» и «Оплачено» просроченным отчётам, которые фирма сдала до работы в платформе (v229)
/* ═════════════ Закрыть прошлые отчёты ═════════════
   Решение заказчика 02.01.2027: без суммы, оплаты, файла и подтверждения, только владелец, только просроченные.
   r.cl — отметка закрытия: {by, at, why, sub: поставлен «Сдан», pay: поставлено «Оплачено», was: прежние поля сдачи}.
   r.clPaid — часть «Оплачено», за которой нет операции с деньгами: сумму ведёт derive (сумму вписали позже — она сразу оплаченная).
   Дата сдачи остаётся пустой: настоящую платформа не знает, поэтому в «Сдано в этом месяце», «Активность» и зарплату за отчёты такие не входят */
const clS=r=>!!(r&&r.cl&&r.cl.sub&&r.status==='Сдан');
const clP=r=>!!(r&&r.cl&&r.cl.pay);
const CL_BACK='Закрыт владельцем: вернуть можно через «Отменить закрытие»';
// Отчёт сдали заново обычным путём — отметка «закрыт владельцем» со сдачи снимается
const clDrop=r=>{if(!r.cl)return;r.cl.sub=false;if(!r.cl.pay)delete r.cl};
// Оплаченное без операции пересчитывается от суммы: было 0 — стала вся сумма, свои оплаты остаются как есть
const clTop=r=>{if(!clP(r))return;const own=r2f(r.paid-(r.clPaid||0));r.clPaid=Math.max(0,r2f((r.sum||0)-own));r.paid=r2f(own+r.clPaid)};
// Что закроется у отчёта: сдача со сроком раньше сегодняшнего и оплата, у которой прошли все сроки (будущие доли не трогаем); null — закрывать нечего
function rpPlan(r){if(r.superseded||r.status==='Не требуется'||!CPM[r.cp]||CPM[r.cp].archived)return null;const t=tR(r),sch=schedule(r),l=sch[sch.length-1];
  const sub=!t.payOnly&&OPEN.has(r.status)&&r.due<TODAY,pay=feat('taxpay')&&!!t.sum&&!clP(r)&&(r.sum==null||r.sum>0&&r.paid<r.sum)&&!!l&&l.due<TODAY;
  return sub||pay?{sub,pay}:null}
const rpTo=p=>p.sub&&p.pay?'Сдан и оплачен':p.sub?'Сдан':'Оплачен';
const rpAll=()=>visReports().filter(rpPlan);
const rpDone=()=>visReports().filter(r=>r.cl&&!r.superseded);
// Кнопка: «Просрочено», «По месяцам» и документ закрытия месяца; видна владельцу, когда есть что закрыть или отменить
const rpBtn=(m='')=>maOwner()&&(rpAll().length||rpDone().length)?`<button type="button" class="btn sm" data-rp="${m}">${ic('check','sm')}Закрыть прошлые отчёты</button>`:'';
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-rp]');if(!b)return;e.stopPropagation();const k=b.dataset.rp;
  // Из «Закрытия месяца» приходит месяц срока сдачи: открываются периоды отчётов с этим сроком
  rpDlg(k.startsWith('due:')?{months:[...new Set(rpAll().filter(r=>ym(r.due)===k.slice(4)).map(rmYm))]}:{months:k?[k]:[]})},true);
function rpClose(rs,why){const at=nowStamp(),w=why.replace(/[()]/g,'');rs.forEach(r=>{const p=rpPlan(r);if(!p||mcRep(r))return;const o=r.status,ps=r.payStatus,was=r.cl&&r.cl.was;
    r.cl={by:S.me,at,why:w,sub:p.sub||clS(r),pay:p.pay||clP(r),was:p.sub?{status:o,fixWhy:r.fixWhy||'',fixBy:r.fixBy||null,fixAt:r.fixAt||null}:was||null};
    if(p.sub){Object.assign(r,{status:'Сдан',subDate:null,subAt:at,subBy:S.me,confAt:at,confBy:S.me,confNote:'',fixWhy:'',fixBy:null,fixAt:null});log('r',r.id,`Статус: ${o} → Сдан (закрыт владельцем без проверки: ${w})`,r.cp)}
    if(p.pay){clTop(r);log('r',r.id,`Оплата: ${ps} → Оплачено (закрыта владельцем без операции: ${w})`,r.cp)}})}
function rpUndo(rs,why){const w=why.replace(/[()]/g,'');rs.forEach(r=>{if(!r.cl||r.superseded||mcRep(r))return;const c=r.cl;
    if(clS(r)){const to=(c.was||{}).status||'К сдаче';Object.assign(r,{subDate:null,subAt:null,subBy:null,confAt:null,confBy:null,confNote:''},c.was||{},{status:to});log('r',r.id,`Статус: Сдан → ${to} (откат: отменено закрытие, ${w})`,r.cp)}
    if(c.pay){r.paid=Math.max(0,r2f(r.paid-(r.clPaid||0)));delete r.clPaid;log('r',r.id,`Оплата: Оплачено → ${r.paid>0?'Оплачено частично':'Не оплачено'} (откат: отменено закрытие, ${w})`,r.cp)}
    delete r.cl})}
// o.months — отмеченные месяцы; o.undo — сразу «Отменить закрытие»; o.ids — только эти отчёты
function rpDlg(o={}){if(!maOwner())return toast('Закрыть прошлые отчёты может только владелец','lock',true);
  const st={undo:!!o.undo,on:new Set(o.months||[]),off:new Set(),q:'',all:false};
  const src=()=>(st.undo?rpDone():rpAll()).filter(r=>!o.ids||o.ids.includes(r.id)),free=()=>src().filter(r=>!mcRep(r));
  const rows=()=>{const q=st.q.trim().toLowerCase();return free().filter(r=>(o.ids||st.on.has(rmYm(r)))&&(!q||`${CPM[r.cp].name} ${CPM[r.cp].inn}`.toLowerCase().includes(q))).sort((a,b)=>COLL.compare(CPM[a.cp].name,CPM[b.cp].name)||(a.due<b.due?-1:1)||a.id-b.id)};
  const pick=()=>rows().filter(r=>!st.off.has(r.id)),rn=n=>`${n} ${plural(n,'отчёт','отчёта','отчётов')}`;
  openModal({form:true,size:'mid',render:()=>({title:'Закрыть прошлые отчёты',sub:'Если отчёты сданы и налоги оплачены ещё до работы в платформе',
    body:`${o.ids?'':`<div class="chipsel" id="rp-seg" role="group" aria-label="Что сделать"><button type="button" data-rpu="0">Закрыть</button><button type="button" data-rpu="1">Отменить закрытие</button></div>`}<div id="rp-m"></div><div id="rp-l"></div>
      <div class="form">${fld('Причина',inp('rp-why','','maxlength="200" placeholder="Например: сдали до подключения к платформе"'),{req:true,full:true,id:'rp-why'})}</div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="rp-ok"></button>`,
    mount(el,m){const ok=$('#rp-ok',el);
      const foot=()=>{const n=pick().length;ok.disabled=!n;ok.innerHTML=st.undo?`${ic('history','sm')}Отменить закрытие${n?`: ${n}`:''}`:`${ic('check','sm')}Закрыть${n?`: ${rn(n)}`:''}`;const a=$('#rp-a',el),R=rows();if(a){a.checked=n===R.length;a.indeterminate=n>0&&n<R.length}};
      const list=()=>{const R=rows(),V=st.all?R:R.slice(0,60),sel=o.ids||st.on.size,lk=src().filter(r=>mcRep(r)),mon=st.undo?0:R.filter(r=>{const p=rpPlan(r);return p&&p.pay&&(r.recv||0)>r.paid}).length;
        $('#rp-l',el).innerHTML=`${!src().length?`<div class="note">${ic('ok')}<span>${st.undo?'Закрытых так отчётов нет.':'Просроченных отчётов нет.'}</span></div>`:!sel?free().length?`<span class="hint">Выберите один или несколько месяцев.${st.undo?'':' Нужного нет? Срок его отчётов ещё не прошёл.'}</span>`:'':!R.length?'<span class="hint">По этому контрагенту ничего не найдено.</span>':`<label class="check-row"><input type="checkbox" class="ck" id="rp-a"><span class="grow"><b>Все отчёты в списке</b></span></label><div class="list">${V.map(r=>`<label class="li mc-c"><input type="checkbox" class="ck" data-rpr="${r.id}" ${st.off.has(r.id)?'':'checked'}><div class="grow"><div class="t1">${esc(CPM[r.cp].name)}</div><div class="t2">${esc(repTitle(r))} · ${esc(r.plabel)} · срок ${fmtD(tR(r).payOnly?r.payDue:r.due)}</div></div>${st.undo?`<span class="faint">${fmtD(r.cl.at.slice(0,10))}</span>`:`<span class="pill green sm">${rpTo(rpPlan(r))}</span>`}</label>`).join('')}</div>${R.length>V.length?`<button type="button" class="btn sm" id="rp-more">Показать все: ${R.length}</button>`:''}`}
          ${mon?`<div class="note">${ic('wallet')}<span>У ${mon} ${plural(mon,'отчёта','отчётов','отчётов')} уже приняты деньги контрагента. Они останутся его свободным остатком.</span></div>`:''}
          ${lk.length?`<div class="note">${ic('lock')}<span>Не показано: ${rn(lk.length)}. Месяц срока закрыт в «Учёте». Сначала откройте там раздел «Отчёты».</span></div>`:''}`;
        $$('[data-rpr]',el).forEach(c=>c.onchange=()=>{const id=+c.dataset.rpr;c.checked?st.off.delete(id):st.off.add(id);foot()});
        const a=$('#rp-a',el);if(a)a.onchange=()=>{rows().forEach(r=>a.checked?st.off.delete(r.id):st.off.add(r.id));list()};
        if($('#rp-more',el))$('#rp-more',el).onclick=()=>{st.all=true;list()};foot()};
      const head=()=>{const by={};free().forEach(r=>{const k=rmYm(r);by[k]=(by[k]||0)+1});const M=Object.keys(by).sort();st.on.forEach(k=>{if(!by[k])st.on.delete(k)});
        $$('[data-rpu]',el).forEach(b=>{const on=(b.dataset.rpu==='1')===st.undo;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on)});
        $('#rp-m',el).innerHTML=o.ids||!M.length?'':`<div class="form"><div class="fld full"><label>За какие месяцы ${tipI('Месяц, которым заканчивается период отчёта: отчёт за III квартал — сентябрь, годовой — декабрь')}</label><div class="chipsel" role="group" aria-label="Месяцы">${M.map(k=>`<button type="button" data-rpm="${k}" class="${st.on.has(k)?'on':''}" aria-pressed="${st.on.has(k)}">${maCap(ymLabel(k))}<span class="n">${by[k]}</span></button>`).join('')}</div></div>${fld('Контрагент',inp('rp-q',st.q,'placeholder="Все. Название или ИНН"'),{full:true,id:'rp-q'})}</div>`;
        $$('[data-rpm]',el).forEach(b=>b.onclick=()=>{const k=b.dataset.rpm,on=!st.on.has(k);on?st.on.add(k):st.on.delete(k);b.classList.toggle('on',on);b.setAttribute('aria-pressed',on);list()});
        const q=$('#rp-q',el);if(q)q.oninput=()=>{st.q=q.value;list()};list()};
      $$('[data-rpu]',el).forEach(b=>b.onclick=()=>{st.undo=b.dataset.rpu==='1';st.off.clear();st.on.clear();st.q='';st.all=false;head()});
      ok.onclick=()=>{const L=pick(),why=val(el,'rp-why').trim();if(!L.length)return;if(!setErr(el,'rp-why',why?'':'Укажите причину'))return;
        st.undo?rpUndo(L,why):rpClose(L,why);m.close();refreshAll();const ids=L.map(r=>r.id);
        st.undo?toast(`Закрытие отменено: ${rn(L.length)}`,'history'):toast(`Закрыто: ${rn(L.length)}`,'check',false,{label:'Отменить',run:()=>rpDlg({undo:true,ids})})};
      head()}})})}
