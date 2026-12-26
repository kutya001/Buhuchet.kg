'use strict';
/* Доработки 26.12.2026, П3: «Передать дела» — контрагенты, отдельные отчёты, задачи и проекты сотрудника; у каждой строки своё «Кому».
   heldOf(e) — что числится за человеком; этой же функцией проверяется блокировка. handDo — вся передача одним действием */
function heldOf(e){const id=e.id,own=new Set(CPS.filter(c=>c.resp===id).map(c=>c.id));
  const asg=[];CPS.forEach(c=>{if(!own.has(c.id))(c.assign||[]).forEach(a=>{if(a.resp===id&&(!a.to||a.to>=TODAY))asg.push({c,a})})});
  return {cps:CPS.filter(c=>own.has(c.id)),reps:REPORTS.filter(r=>r.resp===id&&!own.has(r.cp)&&repUnfinished(r)),asg,
    tasks:feat('tasks')?TASKS.filter(t=>t.exec===id&&taskOpen(t)&&!own.has(t.cp)):[],ser:TSER.filter(s=>s.tpl.exec===id&&s.state!=='Завершена'&&!own.has(s.tpl.cp)),
    pr:PROJECTS.filter(p=>projActive(p)&&(p.resps.includes(id)||p.lead===id||p.works.some(w=>!w.done&&w.exec===id)))}}
const heldN=h=>h.cps.length+h.reps.length+h.asg.length+h.tasks.length+h.ser.length+h.pr.length;
const heldTxt=h=>[h.cps.length&&`контрагенты — ${h.cps.length}`,h.reps.length+h.asg.length&&`отдельные отчёты — ${h.reps.length||h.asg.length}`,h.tasks.length+h.ser.length&&`задачи — ${h.tasks.length+h.ser.length}`,h.pr.length&&`проекты — ${h.pr.length}`].filter(Boolean).join(', ');
// P: {cps: {id контрагента: кому}, reps, tasks, pr: кому}. Возвращает, кому сколько
function handDo(e,h,P){const G={},g=to=>G[to]=G[to]||{c:0,r:0,t:0,p:0},id=e.id;
  h.cps.forEach(c=>{const to=P.cps[c.id];transferCp(c,to);(c.assign||[]).forEach(a=>{if(a.resp===id)a.resp=to});g(to).c++});
  h.reps.forEach(r=>{r.resp=P.reps;log('r',r.id,`Ответственный: ${e.short} → ${empName(P.reps)} (передача дел)`,r.cp);g(P.reps).r++});
  const by=new Map();h.asg.forEach(({c,a})=>{a.resp=P.reps;by.set(c,[...(by.get(c)||[]),T[a.t].short])});by.forEach((l,c)=>{log('cp',c.id,`Ответственный за отчёты ${l.join(', ')}: ${e.short} → ${empName(P.reps)} (передача дел)`,c.id);if(!h.reps.length)g(P.reps).r+=l.length});
  h.tasks.forEach(t=>{t.exec=P.tasks;log('t',t.id,`Исполнитель: ${e.short} → ${empName(P.tasks)} (передача дел)`,t.cp);g(P.tasks).t++});
  h.ser.forEach(s=>{s.tpl.exec=P.tasks;touch(s);tsLog(s,`Исполнитель повтора: ${e.short} → ${empName(P.tasks)} (передача дел)`);g(P.tasks).t++});
  h.pr.forEach(p=>{const to=P.pr,was=p.resps.map(empName).join(', ');p.resps=[...new Set(p.resps.map(x=>x===id?to:x))];if(!p.resps.includes(to))p.resps.push(to);if(p.lead===id)p.lead=to;const n=p.works.filter(w=>!w.done&&w.exec===id).map(w=>w.exec=to).length;
    log('p',p.id,`Ответственные: ${was} → ${p.resps.map(empName).join(', ')}${n?`, невыполненных работ передано: ${n}`:''} (передача дел)`,p.cp);g(to).p++});
  const tx=x=>[x.c&&`контрагентов ${x.c}`,x.r&&`отчётов ${x.r}`,x.t&&`задач ${x.t}`,x.p&&`проектов ${x.p}`].filter(Boolean).join(', ');
  log('emp',id,'Переданы дела: '+Object.entries(G).map(([to,x])=>`${empName(to)} — ${tx(x)}`).join('; '));
  Object.entries(G).forEach(([to,x])=>{log('emp',to,`Получены дела от ${e.short}: ${tx(x)}`);const u=EM[to];if(to===S.me)return;const text=tplFill('tgHandover',{сотрудник:e.short,дела:tx(x)});
    bellPut(to,{kind:'other',ev:'handover',open:x.c?{k:'cps'}:{k:'employee',id:to},text,key:bellOnce('handover:'+to)});if(tgLive(u))TG_LOG.unshift({id:TG_LOG.length+1,at:nowStamp(),to:u.short+' '+u.tg,org:ORG.name,kind:'Переданы дела',st:'Ожидает',tries:0,err:'',txt:text})});
  return G}
function empBlock(e){e.active=false;depBlocked(e);log('emp',e.id,'Заблокирован')}
function handDlg(e,block){const h=heldOf(e);if(!heldN(h))return toast('За сотрудником ничего не числится','check');const emps=EMP.filter(x=>x.active&&x.id!==e.id).map(x=>[x.id,x.short]);
  const st={all:'',cps:Object.fromEntries(h.cps.map(c=>[c.id,''])),reps:'',tasks:'',pr:''};
  const R=[['cps','Контрагенты',h.cps.length],['reps','Отдельные отчёты',h.reps.length||h.asg.length],['tasks','Задачи',h.tasks.length+h.ser.length],['pr','Проекты',h.pr.length]].filter(x=>x[2]);
  const ids=new Set(h.cps.map(c=>c.id)),unf=REPORTS.filter(r=>ids.has(r.cp)&&repUnfinished(r)&&(r.resp===e.id||!r.resp)).length,tk=TASKS.filter(t=>ids.has(t.cp)&&t.exec===e.id&&taskOpen(t)).length,arc=h.cps.filter(c=>c.archived).length,money=h.cps.filter(c=>c.paysTo==='emp').reduce((a,c)=>a+c.avail,0);
  const sub={cps:[arc?`в архиве ${arc}`:'',`с ними незавершённые отчёты ${unf}`,`задачи ${tk}`,feat('taxpay')&&money?`остаток на налоги ${som(money)}`:''].filter(Boolean).join(', '),
    reps:`у чужих контрагентов: незавершённые ${h.reps.length}${h.asg.length?`, назначения на будущее ${h.asg.length}`:''}`,tasks:`без контрагента и по чужим: открытые ${h.tasks.length}${h.ser.length?`, повторяющиеся ${h.ser.length}`:''}`,pr:'где он ответственный, и его невыполненные работы'};
  const split=()=>{const m={};Object.values(st.cps).forEach(v=>m[v]=(m[v]||0)+1);return m},cpV=()=>{const k=Object.keys(split());return k.length===1?k[0]:'*'};
  openModal({form:true,size:'mid',render:m=>({title:'Передать дела',sub:`от ${esc(e.fio)}${block?' · затем блокировка':''}`,body:`${block?`<div class="note warn">${ic('lock')}<span>Заблокировать можно, когда за сотрудником ничего не числится. Передайте дела: передача и блокировка сохранятся вместе.</span></div>`:''}
    <div class="form">${fld('Кому всё',sel('ho-all',[['','— выберите —'],...emps],st.all),{req:true,full:true,id:'ho-all',hint:'Любую строку ниже можно передать другому'})}</div>
    <div class="list ho-l">${R.map(([k,l,n])=>{const v=k==='cps'?cpV():st[k],mx=v==='*';return `<div class="ho-r"><div class="grow"><div class="t1"><b>${l}</b> · ${n}</div><div class="t2">${esc(sub[k])}</div>${mx?`<div class="t2 ho-s">${Object.entries(split()).map(([a,b])=>`${a?esc(empName(a)):'<span class="red">не выбрано</span>'} — ${b}`).join(', ')}</div>`:''}
      ${k==='cps'&&n>1?`<button type="button" class="linkbtn" data-hopick>Выбрать контрагентов</button>`:''}</div>${fld('',sel('ho-'+k,[['',mx?'разным':'— кому —'],...emps],mx?'':v,`data-ho="${k}" aria-label="Кому: ${l}"`),{id:'ho-'+k})}</div>`}).join('')}</div>
    <div class="hint">Сданные отчёты, выполненные задачи и бонусы останутся за ${esc(e.short)}. Получатели узнают одним сообщением.</div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn ${block?'danger':'cta'}" id="ho-ok">${block?'Передать и заблокировать':'Передать'}</button>`,
    mount(el){const setCps=v=>Object.keys(st.cps).forEach(k=>st.cps[k]=v);
      $('#ho-all',el).onchange=x=>{st.all=x.target.value;setCps(st.all);st.reps=st.tasks=st.pr=st.all;m.draw()};
      $$('[data-ho]',el).forEach(s=>s.onchange=()=>{if(s.dataset.ho==='cps')setCps(s.value);else st[s.dataset.ho]=s.value;m.draw()});
      const pk=$('[data-hopick]',el);if(pk)pk.onclick=()=>handPick(e,h.cps,st,emps,()=>m.draw());
      $('#ho-ok',el).onclick=()=>{const bad=R.map(([k])=>setErr(el,'ho-'+k,(k==='cps'?Object.values(st.cps).every(Boolean):st[k])?'':'Выберите, кому'));if(!bad.every(Boolean))return;
        if([...Object.values(st.cps),st.reps,st.tasks,st.pr].some(x=>x&&!EM[x].active))return toast('Получатель заблокирован: выберите другого','alert',true);
        const G=handDo(e,h,st);if(block)empBlock(e);m.close();refreshAll();toast(`Дела переданы: ${Object.keys(G).map(empName).join(', ')}${block?'. Сотрудник заблокирован':''}`,block?'lock':'refresh')}}})})}
function handPick(e,cps,st,emps,done){const T_={...st.cps};let to='';const on=new Set();
  openModal({form:true,size:'mid',render:m=>({title:'Кому каких контрагентов',sub:`от ${esc(e.fio)}`,body:`<div class="hint">Отметьте часть контрагентов, выберите сотрудника и нажмите «Назначить отмеченным».</div><div class="list ho-pick">${cps.map(c=>`<label class="check-row"><input type="checkbox" value="${c.id}" ${on.has(c.id)?'checked':''}><span class="grow">${esc(c.name)}${c.archived?' <span class="tag">в архиве</span>':''}</span><span class="${T_[c.id]?'muted':'red'}">${T_[c.id]?esc(empName(T_[c.id])):'не выбрано'}</span></label>`).join('')}</div>
      <div class="row ho-to">${sel('hp-to',[['','— кому —'],...emps],to,'aria-label="Кому" style="width:auto"')}<button type="button" class="btn sm" id="hp-set">Назначить отмеченным</button></div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="hp-ok">Готово</button>',
    mount(el){$$('.ho-pick input',el).forEach(x=>x.onchange=()=>x.checked?on.add(+x.value):on.delete(+x.value));$('#hp-to',el).onchange=x=>to=x.target.value;
      $('#hp-set',el).onclick=()=>{if(!on.size)return toast('Отметьте контрагентов','alert',true);if(!to)return toast('Выберите сотрудника','alert',true);on.forEach(id=>T_[id]=to);on.clear();m.draw()};
      $('#hp-ok',el).onclick=()=>{st.cps=T_;m.close();done()}}})})}
function blockDlg(e){const h=heldOf(e);if(heldN(h))return handDlg(e,true);
  confirmDlg({title:`Заблокировать ${esc(e.short)}?`,text:'Сотрудник не сможет войти. Его история сохранится.',ok:'Заблокировать',danger:true,run:()=>{if(heldN(heldOf(e)))return handDlg(e,true);empBlock(e);refreshAll();toast('Сотрудник заблокирован','lock')}})}
