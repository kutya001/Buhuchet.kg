'use strict';
// Админка → «Организации» → «Сменить владельца» (доработки 25.12.2026, В1–В11): только администратор платформы.
// Владелец в организации всегда один; роль владельца никто больше не меняет и не назначает. У демо-организации кнопка неактивна,
// поэтому здесь только пользователи других организаций (OTHER_USERS). Метод API продукта: POST /admin/organizations/{id}/owner
const OWNER_ROLE='Владелец организации',OC_WHY_MAX=300;
const ocMember=(o,login)=>OTHER_USERS.find(u=>u.org===o.id&&u.login===login)||null;
// Роли организации, кроме роли владельца: из шаблонов новой организации и те, что уже есть у сотрудников
const ocRoleNames=o=>[...new Set([...(ocTem().roles||[]).filter(r=>r.id!=='owner').map(r=>r.name),...orgUsers(o).map(u=>u.role)])].filter(n=>n!==OWNER_ROLE);
const ocTgOf=u=>u.tg===null?null:u.tg||'@'+u.login;
const ocWho=u=>`${u.fio} (${u.login})`;
// Что числится за человеком и перейдёт при «Отключить» — по правилам «Передать контрагентов»
function ocHeld(o,u){const d=ocData(o);return {cps:d.cps.filter(c=>c.resp===u.login&&!c.archived).length,reps:d.reps.filter(r=>r.resp===u.login&&OC_OPEN.has(r.status)).length,
  tasks:d.tasks.filter(t=>t.exec===u.login).length,series:u.tser||0,money:u.taxLeft||0}}
const ocAiOf=(o,u)=>AI_CONNS.filter(c=>c.uid===u.login&&c.org===o.id&&aiLive(c));
const ocIssued=(o,u)=>({tok:DM_TOK.filter(k=>k.org===o.id&&k.by===u.login&&dmLive(k)),lnk:DM_LNK.filter(k=>k.org===o.id&&k.by===u.login&&dlLive(k))});
const ocSesN=u=>SESS.filter(s=>s.u===u.login&&s.st==='open').length;
const ownerAct=(o,done)=>({label:'Сменить владельца',icon:'refresh',disabled:!!o.self,reason:o.self?'У демо-организации владелец не меняется':'',run:()=>ownerChangeDlg(o,done)});

function ownerChangeDlg(o,done){if(!isAdmin()||o.self)return;const prev=ocMember(o,o.owner);if(!prev)return toast('У организации не найден владелец','alert',true);
  const staff=orgUsers(o).filter(u=>u.active&&u!==prev),roles=ocRoleNames(o),iss=ocIssued(o,prev),nIss=iss.tok.length+iss.lnk.length;
  const st={mode:staff.length?'emp':'new',emp:'',fio:'',ph:null,login:'',prev:'',role:'',why:'',revoke:null,head:true};
  // Снимок на момент открытия: изменили карточку или сотрудника — смена не проходит (В8)
  const snap=()=>JSON.stringify([o,prev,st.mode==='emp'?ocMember(o,st.emp):null]);const at0={o:JSON.stringify([o,prev]),u:Object.fromEntries(staff.map(u=>[u.login,JSON.stringify(u)]))};
  const same=()=>snap()===JSON.stringify([JSON.parse(at0.o)[0],JSON.parse(at0.o)[1],st.mode==='emp'?JSON.parse(at0.u[st.emp]):null]);
  const read=el=>{if($('#ow-emp',el))st.emp=val(el,'ow-emp');if($('#ow-fio',el)){st.fio=val(el,'ow-fio').replace(/\s+/g,' ');st.login=val(el,'ow-login').toLowerCase();const p=readPhone(el,'ow-ph');st.ph=p.empty?null:p.ph}
    if($('#ow-role',el))st.role=val(el,'ow-role');st.why=val(el,'ow-why');if($('#ow-rev',el))st.revoke=$('#ow-rev',el).checked;st.head=$('#ow-head',el).checked};
  const radio=(name,v,cur,t,sub,dis)=>`<label class="check-row${dis?' dis':''}"><input type="radio" name="${name}" value="${v}" ${cur===v?'checked':''} ${dis?'disabled':''}><span class="grow">${t}<div class="hint" style="margin:0">${sub}</div></span></label>`;
  openModal({form:true,size:'mid',render:m=>{const e=st.mode==='emp'?ocMember(o,st.emp):null,h=st.prev==='off'?ocHeld(o,prev):null;
    return {title:'Сменить владельца',sub:esc(o.name),body:`<div class="box flat"><div class="kv">${acKv('Сейчас владелец',`<b>${esc(prev.fio)}</b>`)}${acKv('Логин',`<span class="mono">${esc(prev.login)}</span>`)}</div></div>
      <div class="box ow-b" data-f="ow-mode"><h3>Новый владелец</h3>${radio('ow-m','emp',st.mode,'Сотрудник организации',staff.length?'Логин, пароль, Telegram, контрагенты и история остаются':'Других активных сотрудников в организации нет',!staff.length)}${radio('ow-m','new',st.mode,'Новый человек','Появится новая учётная запись с временным паролем')}
        ${st.mode==='emp'?`${fld('Сотрудник',sel('ow-emp',[['','Выберите сотрудника'],...staff.map(u=>[u.login,`${u.fio} · ${u.role}`])],st.emp),{req:true,full:true,id:'ow-emp'})}${e&&e.bal?`<div class="note warn">${ic('alert')}<span>На счёте этого сотрудника ${som(e.bal)}. Деньги останутся на его счёте и будут видны в его карточке.</span></div>`:''}`
        :`<div class="form">${fld('ФИО',inp('ow-fio',st.fio,'maxlength="200"'),{req:true,full:true,id:'ow-fio'})}${fld('Логин',inp('ow-login',st.login,'class="inp mono" autocomplete="off" autocapitalize="off"'),{req:true,id:'ow-login',hint:'Уникален на всей платформе'})}${fld('Телефон',phoneInput('ow-ph',st.ph),{id:'ow-ph'})}</div><span class="hint">Временный пароль система покажет один раз после смены. Telegram новый владелец привяжет сам.</span>`}</div>
      <div class="box ow-b"><h3>Прежний владелец</h3><div class="fld full" data-f="ow-prev">${radio('ow-p','keep',st.prev,'Оставить сотрудником','Логин и пароль прежние, права — по выбранной роли')}${radio('ow-p','off',st.prev,'Отключить','Войти не сможет, история сохранится. Новый владелец сможет его разблокировать')}<div class="err" hidden></div></div>
        ${st.prev?fld('Роль прежнего владельца',sel('ow-role',[['','Выберите роль'],...roles],st.role),{req:true,full:true,id:'ow-role',hint:st.prev==='off'?'С этой ролью он вернётся, если его разблокируют':''}):''}
        ${h?`<div class="box flat"><h3>Перейдёт новому владельцу</h3><div class="kv">${acKv('Контрагенты',h.cps)}${acKv('Незавершённые отчёты',h.reps)}${acKv('Открытые задачи',h.tasks)}${acKv('Серии повторяющихся задач',h.series)}${acKv('Остаток денег на налоги',som(h.money))}</div></div>`:''}</div>
      ${fld('Основание',inp('ow-why',st.why,`maxlength="${OC_WHY_MAX}" placeholder="Приказ № 5 от 20.12.2026"`),{req:true,full:true,id:'ow-why',hint:'Запишется в историю организации'})}
      <div class="box ow-b">${nIss?`<label class="check-row"><input type="checkbox" id="ow-rev" ${(st.revoke??st.prev==='off')?'checked':''}><span class="grow">Отозвать токены и ссылки, выданные прежним владельцем: ${nIss}<div class="hint" style="margin:0">API-токенов — ${iss.tok.length}, ссылок на дашборды — ${iss.lnk.length}. Без флажка продолжат работать: они принадлежат организации</div></span></label>`:''}
        <label class="check-row"><input type="checkbox" id="ow-head" ${st.head?'checked':''}><span class="grow">Записать новым руководителем в реквизитах организации<div class="hint" style="margin:0">Сейчас: ${esc((o.req||{}).head||'не указан')}</div></span></label></div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="ow-next">Далее</button>',
    mount(el){if($('#ow-ph',el))bindPhone(el,'ow-ph');
      $$('[name="ow-m"]',el).forEach(x=>x.onchange=()=>{read(el);st.mode=x.value;m.draw()});
      // Флажок «Отозвать» следует за выбором, пока его не тронули после выбора
      $$('[name="ow-p"]',el).forEach(x=>x.onchange=()=>{read(el);st.prev=x.value;st.revoke=null;m.draw()});
      const s=$('#ow-emp',el);if(s)s.onchange=()=>{read(el);m.draw()};
      $('#ow-next',el).onclick=()=>{read(el);const ph=$('#ow-ph',el)?readPhone(el,'ow-ph'):null;
        const ok=[st.mode==='emp'?setErr(el,'ow-emp',st.emp?'':'Выберите сотрудника'):[setErr(el,'ow-fio',st.fio?'':'Введите ФИО'),setErr(el,'ow-login',!/^[a-z0-9._-]{3,}$/.test(st.login)?'Латиница, цифры, точка, дефис; от 3 символов':allUsers().some(u=>u.login===st.login)?'Такой логин уже занят на платформе':''),setErr(el,'ow-ph',ph.empty||ph.ok?'':`Введите ${ph.need} цифр номера`)].every(Boolean),
          setErr(el,'ow-prev',st.prev?'':'Выберите, что будет с прежним владельцем'),st.prev?setErr(el,'ow-role',st.role?'':'Выберите роль'):true,setErr(el,'ow-why',st.why?'':'Укажите основание')].every(Boolean);
        if(!ok){const b=el.querySelector('.fld.bad');if(b)b.scrollIntoView({block:'center'});return}
        ownerConfirm(o,prev,st,same,()=>{m.close();done&&done()})}}}}})}

// Окно подтверждения «Было → Станет»
function ownerConfirm(o,prev,st,same,after){const next=st.mode==='emp'?ocMember(o,st.emp):{fio:st.fio,login:st.login},iss=ocIssued(o,prev),nIss=iss.tok.length+iss.lnk.length,off=st.prev==='off',h=off?ocHeld(o,prev):null;
  const row=(k,a,b)=>`<tr><td>${k}</td><td>${a}</td><td><b>${b}</b></td></tr>`,nm=u=>`${esc(u.fio)}<div class="aud mono">${esc(u.login)}</div>`;
  const list=[`${esc(prev.fio)}: ${off?`учётная запись отключится, роль «${esc(st.role)}»`:`останется сотрудником с ролью «${esc(st.role)}»`}.`,
    h?`Новому владельцу перейдут контрагенты — ${h.cps}, незавершённые отчёты — ${h.reps}, открытые задачи — ${h.tasks}, серии задач — ${h.series}, остаток на налоги — ${som(h.money)}.`:'',
    `Открытые сеансы закончатся: ${ocSesN(prev)+(st.mode==='emp'?ocSesN(next):0)}. ${st.mode==='emp'?'Прежнему и новому владельцу нужно войти заново.':'Новый владелец войдёт с временным паролем.'}`,
    `Подключения ИИ ${st.mode==='emp'?'обоих':'прежнего владельца'} закроются: ${ocAiOf(o,prev).length+(st.mode==='emp'?ocAiOf(o,next).length:0)}. Ждущие предложения ИИ отменятся.`,
    nIss?(st.revoke?`Будут отозваны API-токены — ${iss.tok.length} и ссылки на дашборды — ${iss.lnk.length}.`:`API-токены и ссылки прежнего владельца продолжат работать: ${nIss}.`):'',
    `${ocTgOf(prev)?'Прежний владелец получит сообщение в Telegram.':'У прежнего владельца Telegram не привязан: сообщение ему не уйдёт.'}`].filter(Boolean);
  openModal({size:'mid',noMax:true,render:()=>({title:'Проверьте смену владельца',sub:esc(o.name),body:`<div class="tbl-wrap"><table class="mini m-cards ow-t"><thead><tr><th></th><th>Было</th><th>Станет</th></tr></thead><tbody>${row('Владелец',nm(prev),nm(next))}${row('Роль прежнего владельца',OWNER_ROLE,esc(st.role)+(off?', отключён':''))}${st.head?row('Руководитель в реквизитах',esc((o.req||{}).head||'не указан'),esc(next.fio)):''}</tbody></table></div>
      <ul class="ow-l">${list.map(x=>`<li>${x}</li>`).join('')}</ul><div class="kv">${acKv('Основание',esc(st.why),1)}</div><span class="hint">Подписка, тариф, роли и настройки организации не меняются. Данные контрагентов и отчётов сохраняются.</span>`,
    foot:'<button class="btn ghost" data-close>Назад</button><button class="btn danger" id="ow-ok">Сменить владельца</button>',
    mount(el,m){$('#ow-ok',el).onclick=()=>{if(m.used)return;m.used=true;
      if(!same()||o.owner!==prev.login||(st.mode==='new'&&allUsers().some(u=>u.login===st.login))){m.close();return toast('Запись изменена другим пользователем. Закройте окно и откройте его снова','alert',true)}
      const r=ownerChange(o,prev,st);m.close();after();refreshAll();toast('Владелец организации сменён','check');if(r.pass)ownerNewPass(o,r)}}})})}

function ownerNewPass(o,r){openModal({render:()=>({title:'Новый владелец создан',sub:esc(o.name),body:`<div class="kv">${acKv('ФИО',esc(r.next.fio),1)}${acKv('Логин',`<span class="mono">${esc(r.next.login)}</span>`)}${acKv('Временный пароль',pwTxt('ow-pw',r.pass))}</div><p class="muted" style="margin:0">Передайте логин и пароль новому владельцу лично. Пароль показывается один раз, при первом входе нужно будет задать свой.</p>`,foot:'<button class="btn cta" data-close>Готово</button>'})})}

// Вся смена одним действием: проверки уже пройдены, дальше только запись (в продукте — одна транзакция)
function ownerChange(o,prev,st){const off=st.prev==='off',emp=st.mode==='emp',h=off?ocHeld(o,prev):null,iss=ocIssued(o,prev),at=nowStamp(),pass=emp?'':tmpPass(),oldHead=(o.req||{}).head||'';let next;
  // Закрепление контрагентов демо-набора строится по списку сотрудников: запоминаем его, чтобы смена не перемешала остальных
  if(!o.team)o.team=orgUsers(o).filter(u=>u.active).map(u=>u.login);
  if(emp)next=ocMember(o,st.emp);else{next={_cb:S.me,_ca:at,login:st.login,fio:st.fio,short:autoShort(st.fio),org:o.id,role:OWNER_ROLE,lastIn:'ещё не входил',active:true,tmpPass:pass,tg:null};if(st.ph)next.phone=st.ph;OTHER_USERS.push(next);o.employees=(o.employees||0)+1}
  const was=next.role;next.role=OWNER_ROLE;o.owner=next.login;prev.role=st.role;delete prev.setup;
  if(off){prev.active=false;prev.blockedBy='owner';o.employees=Math.max(0,(o.employees||1)-1);(o.moves=o.moves||[]).push({from:prev.login,to:next.login});
    ['tser','taxLeft'].forEach(k=>{if(prev[k]){next[k]=(next[k]||0)+prev[k];delete prev[k]}})}
  let ses=0,ai=0,pr=0;[prev,...(emp?[next]:[])].forEach(u=>{ses+=accEndSessions(u.login,'Завершён: сменился владелец организации');ocAiOf(o,u).forEach(c=>{aiConnOff(c,'Сменился владелец организации');ai++});
    AI_PROPS.filter(p=>p.uid===u.login&&p.org===o.id&&p.st==='wait').forEach(p=>{p.st='rej';p.note='Отменено: сменился владелец организации';pr++})});
  const rev=st.revoke?[...iss.tok,...iss.lnk]:[];rev.forEach(k=>{k.revoked={at,by:S.me,adm:true,why:'Отозван при смене владельца'}});
  if(st.head)o.req=Object.assign({},o.req,{head:next.fio});
  delete OCD[o.id];[o,prev,next].forEach(touch);
  const w=`Владелец организации сменён: ${ocWho(prev)} → ${ocWho(next)}. Основание: ${st.why}. Прежний владелец: ${off?'отключён':'оставлен сотрудником'}, роль «${st.role}»${h?`; новому владельцу переданы контрагенты — ${h.cps}, незавершённые отчёты — ${h.reps}, открытые задачи — ${h.tasks}, серии задач — ${h.series}, остаток на налоги — ${som(h.money)}`:''}. Закрыто сеансов — ${ses}, подключений ИИ — ${ai}, отменено предложений ИИ — ${pr}, отозвано токенов — ${st.revoke?iss.tok.length:0}, ссылок — ${st.revoke?iss.lnk.length:0}`;
  log('porg',o.id,w);log('acc',prev.login,w);log('acc',next.login,emp?`${w}. Прежняя роль: ${was}`:w);if(st.head&&oldHead!==next.fio)log('porg',o.id,`Реквизиты, «Руководитель»: ${oldHead||'не указан'} → ${next.fio}`);
  // Прежнему владельцу сообщение уходит всегда: защита от смены по обману. Нового человека бот ещё не знает
  const say=(u,k,v)=>{const t=tplFill(k,v);if(ocTgOf(u)){tgSvc({fio:u.fio,login:u.login,tg:ocTgOf(u)},'Смена владельца',{org:o.name});TG_LOG[0].txt=t}bellPut(u.login,{kind:'other',ev:'owner_changed',text:t,key:bellOnce('owner_changed')})};
  say(prev,'tgOwnerOld',{организация:o.name,новый:next.fio});if(emp)say(next,'tgOwnerNew',{организация:o.name});
  dbSoon();return {next,pass}}
