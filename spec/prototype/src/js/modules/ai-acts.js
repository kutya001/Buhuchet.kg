'use strict';
// ИИ создаёт и изменяет данные (доработки 25.12.2026, П13–П16): какие действия владелец открыл ролям, предел в день, запись и отмена каждого действия.
// Коды действий те же, что в продукте. ORG.aiActs = {код: [роли]}, пусто — «Никому»; ORG.aiDayLimit — строк в сутки на сотрудника.
/* ═════════════ Действия ИИ ═════════════ */
// own — только владелец организации, другой роли открыть нельзя; must — ждёт «Принять» и в режиме «Делать сразу»; st — отмена как откат: право «Откат статусов» и причина
const AI_ACTS=[
  {id:'cp_new',g:'Контрагенты',t:'Создать контрагента',sec:'cps',perm:['createCp'],must:1,i:'building'},
  {id:'cp_edit',g:'Контрагенты',t:'Изменить название, контакты, договор, примечание',sec:'cps',perm:['createCp'],i:'edit'},
  {id:'cp_tax',g:'Контрагенты',t:'Изменить режим, льготы, статусы, ГКЭД',sec:'cps',perm:['createCp'],must:1,i:'star'},
  {id:'cp_resp',g:'Контрагенты',t:'Сменить ответственного за контрагента',sec:'cps',perm:['createCp','assign'],i:'user'},
  {id:'cp_types',g:'Контрагенты',t:'Назначить или снять вид отчёта',sec:'cps',perm:['assign'],must:1,i:'matrix'},
  {id:'cp_pause',g:'Контрагенты',t:'Приостановить или возобновить обслуживание',sec:'cps',perm:['cpPause'],must:1,st:1,i:'pause'},
  {id:'cp_fee',g:'Контрагенты',t:'Изменить стоимость обслуживания',sec:'fee',perm:['tariff'],must:1,own:1,i:'cc'},
  {id:'rep_sum',g:'Отчёты',t:'Изменить сумму к уплате',sec:'rep',perm:['changeSum'],i:'coins'},
  {id:'rep_work',g:'Отчёты',t:'Отметить «В работе» или «Требует исправления»',sec:'rep',perm:['changeStatus'],st:1,i:'clock'},
  {id:'rep_done',g:'Отчёты',t:'Отметить «Сдан»',sec:'rep',perm:['changeStatus'],must:1,st:1,i:'send'},
  {id:'rep_none',g:'Отчёты',t:'Отметить «Не требуется»',sec:'rep',perm:['changeStatus'],must:1,st:1,i:'ban'},
  {id:'rep_due',g:'Отчёты',t:'Изменить срок отчёта с причиной',sec:'rep',perm:['repDue'],must:1,i:'calendar'},
  {id:'rep_resp',g:'Отчёты',t:'Сменить ответственного за отчёт',sec:'rep',perm:['assign'],i:'user'},
  {id:'rep_make',g:'Отчёты',t:'Создать разовый или уточнённый отчёт',sec:'rep',perm:['changeStatus'],must:1,i:'file'},
  {id:'kpi',g:'Остальное',t:'Внести показатели за месяц',sec:'kpi',perm:['kpiEdit'],i:'gauge'},
  {id:'tasks',g:'Остальное',t:'Создать задачу',sec:'tasks',perm:['tasksCreate'],i:'task'},
  {id:'comments',g:'Остальное',t:'Добавить комментарий к задаче',sec:'tasks',perm:[],i:'chat'},
  {id:'message',g:'Остальное',t:'Написать сообщение клиенту',sec:'msg',perm:['cpPage'],two:1,i:'tg'}];
const AI_AM=Object.fromEntries(AI_ACTS.map(a=>[a.id,a])),AI_NEVER='приём и оплата денег клиентов, условия оплаты сотрудников, удаление, архив, права и настройки, подтверждение сдачи за другого сотрудника';
Object.assign(AI_KIND.sum,{act:'rep_sum'});Object.assign(AI_KIND.kpi,{act:'kpi'});Object.assign(AI_KIND.task,{act:'tasks'});Object.assign(AI_KIND.cmt,{act:'comments'});Object.assign(AI_KIND.msg,{act:'message'});
Object.entries({cp_new:'Новые контрагенты',cp_edit:'Данные контрагента',cp_tax:'Режим, статусы и ГКЭД',cp_resp:'Ответственный за контрагента',cp_types:'Виды отчётов контрагента',cp_pause:'Обслуживание контрагента',cp_fee:'Стоимость обслуживания',rep_work:'Статус отчёта',rep_done:'Отметка «Сдан»',rep_none:'Отметка «Не требуется»',rep_due:'Срок отчёта',rep_resp:'Ответственный за отчёт',rep_make:'Новый отчёт'})
  .forEach(([k,t])=>AI_KIND[k]={t,i:AI_AM[k].i,sec:AI_AM[k].sec,act:k});
const aiActRoles=id=>((ORG.aiActs||{})[id]||[]).filter(r=>ROLES.some(x=>x.id===r));
const aiPermWhy=ps=>`Нет права ${ps.map(p=>`«${aiPermName(p)}»`).join(' или ')}: его выдаёт владелец организации`;
const AI_OWN='Это действие доступно только владельцу организации';
const aiActCan=(u,a)=>!a.perm.length||a.perm.some(p=>aiAskSee(u,p));
// Почему действие сейчас не работает; пусто — можно. Смотрится при запросе и ещё раз при «Принять»
function aiActWhy(u,id){const a=AI_AM[id],s=aiSecWhy(u,a.sec);if(a.own&&u.role!=='owner')return AI_OWN;if(s)return s;
  if(!aiActRoles(id).includes(u.role))return `Действие не включено: «${a.t}». Его включает владелец организации`;
  return aiActCan(u,a)?'':aiPermWhy(a.perm)}
const aiActsOf=u=>AI_ACTS.filter(a=>!aiActWhy(u,a.id));

/* Предел изменений в день: считаются записанные строки, и через «Принять», и в режиме «Делать сразу». Сообщения клиентам — по своему пределу */
const AI_LIMIT=200,AI_ROWS_MAX=50,aiLim=()=>ORG.aiDayLimit>0?ORG.aiDayLimit:AI_LIMIT;
const aiTodayN=uid=>AI_PROPS.reduce((n,p)=>n+(p.uid===uid&&p.org===ORG.id&&p.kind!=='msg'?p.rows.filter(r=>r.ok&&String(r.at||'').startsWith(TODAY)).length:0),0);
const aiLeft=()=>isAdmin()?Infinity:Math.max(0,aiLim()-aiTodayN(S.me));
const aiLimTxt=()=>`Предел изменений на сегодня исчерпан: ${aiLim()} ${plural(aiLim(),'строка','строки','строк')} на сотрудника. Остальное можно принять завтра`;

/* ── П13. Предел изменений в день — «Моя организация» → «Настройки» ── */
const aiActTag=a=>`${a.own?'<span class="tag">только владелец</span>':''}${a.must?'<span class="tag">всегда «Принять»</span>':a.two?'<span class="tag">всегда два шага</span>':''}`;
const aiLimHtml=()=>`<label class="row ai-lim" for="ai-lim"><span class="grow"><b>Предел изменений в день на сотрудника</b><span class="hint">Считаются записанные строки, сутки по Бишкеку. От 1 до 1000</span></span><input class="inp tnum" id="ai-lim" type="number" min="1" max="1000" value="${aiLim()}"></label>`;
function aiLimMount(body){const l=$('#ai-lim',body);
  if(l)l.onchange=()=>{const n=+l.value,o=aiLim();if(!Number.isInteger(n)||n<1||n>1000){l.value=o;return toast('Предел — целое число от 1 до 1000','alert',true)}if(n===o)return;
    ORG.aiDayLimit=n;log('org','ai',`Предел изменений ИИ в день на сотрудника: ${o} → ${n}`);dbSoon();toast(`Предел изменений: ${n} в день`)}}

/* ── Доступы ИИ в правах роли (доработки 25.12.2026, ч. 2, П1): «Сотрудники» → «Роли». Видит тот, кто видит роль, меняет только владелец ── */
// o.ai = {r: Set разделов «Читать», a: Set действий}; права роли берутся из формы (o.sel), поэтому предупреждения меняются вместе с галочками
const aiOwner=()=>!isAdmin()&&!!me()&&me().role==='owner';
const aiRoleSt=id=>({r:new Set(AI_SECS.filter(s=>aiAccOf(id,s.id).r).map(s=>s.id)),a:new Set(AI_ACTS.filter(a=>aiActRoles(a.id).includes(id)).map(a=>a.id))});
const aiHas=(o,p)=>o.role==='owner'||o.sel.has(p),aiNoPerm=ps=>`Нет права ${ps.map(p=>`«${aiPermName(p)}»`).join(' или ')}: ИИ откажет`;
const aiSecNote=(o,s)=>s.perm&&!aiHas(o,s.perm)?aiNoPerm([s.perm]):'';
const aiActNote=(o,a)=>a.perm.length&&!a.perm.some(p=>aiHas(o,p))?aiNoPerm(a.perm):!o.ai.r.has(a.sec)?`Раздел «${AI_SM[a.sec].t}» закрыт для чтения: ИИ откажет`:'';
function aiPgHtml(o){if(!o.ai)return '';const q=norm(o.q||''),ro=o.aiRo,hit=t=>!q||norm(t).includes(q),off=!ORG.aiOn?'Подключение ИИ выключено: доступы сохранятся и начнут действовать после включения':!aiHas(o,'aiOwn')?'У роли нет права «Подключать свой ИИ»: доступы начнут действовать, когда его дадут':'';
  const G=[{id:'ai_r',set:o.ai.r,name:'Что ИИ может читать',l:AI_SECS.map(s=>({id:s.id,t:s.t,x:s.x,why:o.ai.r.has(s.id)?aiSecNote(o,s)||(s.warn||''):''}))},
    {id:'ai_a',set:o.ai.a,name:'Что ИИ может менять',l:AI_ACTS.map(a=>({id:a.id,g:a.g,t:a.t,tag:aiActTag(a),no:a.own&&o.role!=='owner',why:a.own&&o.role!=='owner'?'Может только владелец организации':o.ai.a.has(a.id)?aiActNote(o,a):''}))}];
  return G.map(g=>{const L=g.l.filter(x=>hit(x.t+' '+(x.x||'')+' '+g.name));if(!L.length)return '';const free=g.l.filter(x=>!x.no),n=g.l.filter(x=>g.set.has(x.id)).length,open=q?true:isMobile()?o.tog.has(g.id):!o.tog.has(g.id),all=free.every(x=>g.set.has(x.id));let h='';
    return `<section class="pg pg-ai ${open?'open':''}" data-pg="${g.id}"><div class="pg-h"><button type="button" class="pg-t" data-pgt="${g.id}" aria-expanded="${open}"><span class="pg-chev">${ic('right','sm')}</span>${ic('spark','sm')}<b>${g.name}</b></button><span class="pg-n">Выбрано ${n} из ${g.l.length}</span>${ro?'':`<button type="button" class="btn sm" data-aiall="${g.id}">${all?'Снять все':'Выбрать все'}</button>`}${off?`<span class="pg-off">${ic('info','sm')} ${off}</span>`:''}</div>
      <div class="pg-b">${L.map(x=>{const on=g.set.has(x.id)&&!x.no,gh=x.g&&x.g!==h?`<div class="ai-ag">${h=x.g}</div>`:'',tx=`<b>${esc(x.t)}</b>${x.tag?` ${x.tag}`:''}${x.x?`<span class="pg-d">${esc(x.x)}</span>`:''}${x.why?`<span class="pg-why">${ic(x.no?'lock':'alert','sm')} ${esc(x.why)}</span>`:''}`;
        return gh+(ro?`<div class="pg-p ro ${on?'':'no'}"><span class="pg-x ${on?'green':'faint'}">${ic(on?'check':'x','sm')}</span><span>${tx}</span></div>`:`<label class="pg-p"><input type="checkbox" data-aic="${g.id}|${x.id}" ${on?'checked':''} ${x.no?'disabled':''} aria-label="${esc(x.t)}"><span>${tx}</span></label>`)}).join('')}
      <div class="hint ai-pgh">${g.id==='ai_r'?'Настройка только сужает права: чего сотрудник не видит на экране, ИИ ему не покажет.':`Включить нельзя никому: ${AI_NEVER}.`}</div></div></section>`}).join('')}
function aiPgBind(el,o,draw){const S_=g=>g==='ai_r'?o.ai.r:o.ai.a;$$('[data-aic]',el).forEach(c=>c.onchange=()=>{const[g,id]=c.dataset.aic.split('|');c.checked?S_(g).add(id):S_(g).delete(id);draw()});
  $$('[data-aiall]',el).forEach(b=>b.onclick=()=>{const g=b.dataset.aiall,L=(g==='ai_r'?AI_SECS:AI_ACTS.filter(a=>!a.own||o.role==='owner')).map(x=>x.id),all=L.every(x=>S_(g).has(x));L.forEach(x=>all?S_(g).delete(x):S_(g).add(x));draw()})}
// Запись доступов роли: в историю — каждая перемена, сотрудникам с подключённым ИИ — уведомление об открытом действии. Возвращает число перемен
function aiRoleSave(r,o){if(!o.ai||o.aiRo||!aiOwner())return 0;const was=aiRoleSt(r.id);let n=0;
  AI_SECS.forEach(s=>{const on=o.ai.r.has(s.id);if(on!==was.r.has(s.id)){aiAccSet(r.id,s.id,on);n++}});
  AI_ACTS.forEach(a=>{const on=o.ai.a.has(a.id)&&!(a.own&&r.id!=='owner');if(on===was.a.has(a.id))return;n++;const L=aiActRoles(a.id).filter(x=>x!==r.id);if(on)L.push(r.id);ORG.aiActs=Object.assign({},ORG.aiActs,{[a.id]:L});if(!L.length)delete ORG.aiActs[a.id];
    log('role',r.id,`${r.name}: ИИ может «${a.t}» — ${on?'да':'нет'}`);
    if(on)EMP.filter(e=>e.active&&e.id!==S.me&&e.role===r.id&&aiConnOf(e.id)).forEach(e=>bellPut(e.id,{kind:'other',ev:'ai_act',open:{k:'ai_act'},text:`Ваш ИИ теперь может: ${a.t[0].toLowerCase()+a.t.slice(1)}`,key:`ai_act:${a.id}:${nowStamp()}`}))});
  if(n)dbSoon();return n}
// Роль владельца не меняется, поэтому её доступы ИИ — отдельным окном
function aiRoleDlg(r){const o={role:r.id,sel:new Set(PERMS.map(p=>p[0])),ai:aiRoleSt(r.id),q:'',tog:new Set()};
  openModal({form:true,size:'wide',live:true,kb:'aiRole',render:m=>({title:'Доступы ИИ',sub:`Роль «${esc(r.name)}»`,body:`<div class="note">${ic('info')}<span>Права владельца не меняются. Здесь выбирают, что может его собственный ИИ.</span></div><div class="pg-grid">${aiPgHtml(o)}</div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="ar-ok">Сохранить</button>',
    mount(el){permGroupsBind(el,o,()=>m.draw());$('#ar-ok',el).onclick=()=>{const n=aiRoleSave(r,o);m.close();refreshAll();toast(n?'Доступы ИИ сохранены':'Изменений нет','spark')}}})})}

/* ── П14. Как записывается и отменяется каждое действие ── */
// cells — строка окна; why — почему нельзя; need — строку сначала дополняют в форме; snap — поля, которые изменятся; back — вернуть их
const aiAll=id=>REPORTS.find(x=>x.id===id),aiRepNm=x=>x?`${repTitle(x)}, ${x.phuman}`:'Отчёт удалён',aiCpNm=id=>(CPM[id]||{name:'Контрагент удалён'}).name;
const aiPickF=(o,ks)=>Object.fromEntries(ks.map(k=>[k,o&&o[k]!=null?structuredClone(o[k]):null]));
const aiPut=(o,s)=>Object.entries(s).forEach(([k,v])=>{if(v==null&&['lines','naWhy','_paused','benDates','dueManual','overSelf'].includes(k))delete o[k];else o[k]=structuredClone(v)});
const aiRepSee=r=>{const x=aiAll(r.r);return !!x&&visReports().includes(x)},aiCpSee=r=>{const c=CPM[r.cp];return !!c&&visCps(false,'cps').includes(c)};
const aiRepWhy=(r,to)=>!aiRepSee(r)?'Отчёт вам больше не доступен':(CPM[aiAll(r.r).cp]||{}).archived?'Контрагент в архиве':mcRej(aiAll(r.r),to)?'':mcRep(aiAll(r.r));
const aiCpWhy=r=>!aiCpSee(r)?'Контрагент вам больше не доступен':'';
const REP_ST=['status','subDate','subAt','subBy','confAt','confBy','confNote','fixWhy','fixBy','fixAt','naWhy','_paused'],AI_BK='отменено изменение ИИ';
const aiRepBack=(ks,txt)=>(r,why)=>{const x=aiAll(r.r),o=aiPickF(x,ks);aiPut(x,r.u0);log('r',x.id,txt(o,x,why),x.cp)};
const aiStBack=aiRepBack(REP_ST,(o,x,why)=>`Статус: ${o.status} → ${x.status} (откат: ${why.replace(/[()]/g,'')}; ${AI_BK})`);
const AI_CPF={name:'Название',phone:'Телефон',email:'Почта',head:'Руководитель',contact:'Контактное лицо',contract:'Договор',note:'Примечание'},AI_TXF={regime:'Режим налогообложения',regime2:'Дополнительный режим',ben:'Льготы и статусы',gked:'Основной ГКЭД',gked2:'Дополнительные ГКЭД'};
const aiCpGet=(c,f)=>f==='email'?(c.reg||{}).email||'':c[f]??'';
const aiCpPut=(c,f,v)=>{if(f==='email')c.reg=Object.assign({},c.reg,{email:v||''});else c[f]=v};
const aiCpTxt=(f,v)=>f==='phone'?fmtPhone(v)||'не указан':Array.isArray(v)?v.join(', ')||'нет':f==='gked'&&v?`${v} ${gkName(v)||''}`.trim():String(v||'')||'не указано';
const aiFeeAt=(c,m)=>{const t=tariffAt(c,m);return t?{n:t.amount,per:t.per||'M'}:null},aiFeeTxt=v=>v?`${som(v.n)} ${feePer(v)}`:'не указана';
const aiEq=(a,b)=>JSON.stringify(a??'')===JSON.stringify(b??'');
// Все изменения режима одного предложения смотрятся вместе: режим и ГКЭД могли поменять одной просьбой
const aiTaxCx=(c,rows)=>{const f=Object.assign({},c);rows.filter(r=>r.cp===c.id&&!r.ok&&!r.off&&!r.skip).forEach(r=>f[r.f]=r.to);return f};
const aiAssigned=c=>new Set(c.assign.filter(a=>!a.to).map(a=>a.t));
const aiMissReps=c=>{if(c.kind==='oneoff')return [];const on=aiAssigned(c);return pkAuto(c).filter(id=>!on.has(id)&&ORG.types[id]&&ORG.types[id].on&&!compatible(T[id],c))};
Object.assign(AI_ROW,{
  cp_edit:{head:['Контрагент','Поле','Было','Станет'],cells:r=>[aiCpNm(r.cp),AI_CPF[r.f],aiCpTxt(r.f,r.was),aiCpTxt(r.f,r.to)],
    // Прежние телефон и почта видны только в окне: в журнал и в ответ ИИ они не попадают
    logCells:r=>[aiCpNm(r.cp),AI_CPF[r.f],...(['phone','email'].includes(r.f)?['скрыто','изменено']:[aiCpTxt(r.f,r.was),aiCpTxt(r.f,r.to)])],
    why:r=>aiCpWhy(r)||(!aiEq(aiCpGet(CPM[r.cp],r.f),r.was)?'изменилось: поле уже поправили':r.f==='name'&&!String(r.to).trim()?'Название пустое':''),
    see:aiCpSee,snap:r=>({v:structuredClone(aiCpGet(CPM[r.cp],r.f)||null)}),run:r=>{const c=CPM[r.cp];aiCpPut(c,r.f,structuredClone(r.to));touch(c);log('cp',c.id,`Изменено: ${AI_CPF[r.f].toLowerCase()}`,c.id)},
    back:r=>{const c=CPM[r.cp];aiCpPut(c,r.f,structuredClone(r.u0.v??''));touch(c);log('cp',c.id,`Изменено: ${AI_CPF[r.f].toLowerCase()} (${AI_BK})`,c.id)},open:r=>({k:'cp',id:r.cp})},
  cp_tax:{head:['Контрагент','Поле','Было','Станет'],cells:r=>[aiCpNm(r.cp),AI_TXF[r.f],aiCpTxt(r.f,r.was),aiCpTxt(r.f,r.to)],
    why:(r,p)=>{const w=aiCpWhy(r);if(w)return w;const c=CPM[r.cp];if(!aiEq(c[r.f]||(Array.isArray(r.was)?[]:''),r.was))return `изменилось: сейчас ${aiCpTxt(r.f,c[r.f])}`;
      const k=gkCheck(aiTaxCx(c,p?p.rows:[r]));return k.block[0]||(k.rwarn[0]&&!(c.gkOk&&c.gkOk.sig===gkEnSig(aiTaxCx(c,p?p.rows:[r])))?`Право на режим «${k.rwarn[0].n}» нужно подтвердить: измените в карточке`:'')},
    see:aiCpSee,snap:r=>aiPickF(CPM[r.cp],r.f==='ben'?['ben','benDates']:[r.f]),
    run:r=>{const c=CPM[r.cp],ov=cpOvMap(c);c[r.f]=structuredClone(r.to);if(r.f==='ben'&&c.benDates)Object.keys(c.benDates).forEach(n=>{if(!c.ben.includes(n))delete c.benDates[n]});touch(c);log('cp',c.id,`Изменено: ${AI_TXF[r.f].toLowerCase()}: ${aiCpTxt(r.f,r.was)} → ${aiCpTxt(r.f,r.to)}`,c.id);cpRedue(c,ov)},
    back:r=>{const c=CPM[r.cp],ov=cpOvMap(c);aiPut(c,r.u0);if(r.f==='ben'&&!c.ben)c.ben=[];if(r.f==='gked2'&&!c.gked2)c.gked2=[];touch(c);log('cp',c.id,`Изменено: ${AI_TXF[r.f].toLowerCase()}: ${aiCpTxt(r.f,r.to)} → ${aiCpTxt(r.f,c[r.f])} (${AI_BK})`,c.id);cpRedue(c,ov)},
    // Подсказка платформы: какие отчёты теперь обязательны, но не назначены, и какие больше не подходят
    hint:p=>[...new Set(p.rows.map(r=>r.cp))].map(id=>CPM[id]).filter(c=>c&&c.kind!=='oneoff').map(c=>{const f=aiTaxCx(c,p.rows),m=aiMissReps(f),b=c.assign.filter(a=>!a.to&&compatible(T[a.t],f)).map(a=>a.t),dot=t=>t.replace(/\.?$/,'.'),nm=L=>[...new Set(L.map(x=>T[x].short))].join(', ');
      return m.length||b.length?`${c.name}: ${m.length?`обязательны, но не назначены: ${dot(nm(m))} `:''}${b.length?`${m.length?'Больше':'больше'} не подходят: ${dot(nm(b))} `:''}Сами отчёты не меняются: попросите ИИ предложить их отдельно или откройте «Подбор отчётов».`:''}).filter(Boolean).join('\n'),open:r=>({k:'cp',id:r.cp})},
  cp_resp:{head:['Контрагент','Что','Было','Станет'],cells:r=>[aiCpNm(r.cp),'Ответственный',empName(r.was)||'не назначен',empName(r.to)],
    why:r=>aiCpWhy(r)||(CPM[r.cp].resp!==r.was?`изменилось: сейчас ${empName(CPM[r.cp].resp)||'не назначен'}`:!EM[r.to]||!EM[r.to].active?'Сотрудник не работает':''),
    see:r=>!!CPM[r.cp],snap:r=>aiPickF(CPM[r.cp],['resp']),run:r=>transferCp(CPM[r.cp],r.to),back:r=>{transferCp(CPM[r.cp],r.u0.resp);HIST[HIST.length-1].what+=` (${AI_BK})`},open:r=>({k:'cp',id:r.cp})},
  cp_types:{head:['Контрагент','Вид отчёта','Было','Станет'],cells:r=>[aiCpNm(r.cp),(T[r.t]||{}).name||'—',r.add?'не назначен':'назначен',r.add?'назначен':'снят'],
    why:r=>{const w=aiCpWhy(r);if(w)return w;const c=CPM[r.cp],t=T[r.t],on=aiAssigned(c).has(r.t);return !t||!ORG.types[r.t]||!ORG.types[r.t].on?'Вид отчёта не подключён в справочнике':on===!!r.add?(on?'изменилось: уже назначен':'изменилось: уже снят'):r.add?t.per==='D'?'Срок в днях указывают в карточке':compatible(t,c):''},
    see:aiCpSee,snap:r=>({on:aiAssigned(CPM[r.cp]).has(r.t)}),run:r=>aiTypeSet(r,r.add,''),back:r=>aiTypeSet(r,r.u0.on,` (${AI_BK})`),open:r=>({k:'cp',id:r.cp,tab:'reports'})},
  cp_pause:{head:['Контрагент','Что','Было','Станет','Причина'],cells:r=>[aiCpNm(r.cp),'Обслуживание',r.on?'приостановлено':'обслуживается',r.on?`возобновлено с ${ymG(r.from)}`:`приостановлено с ${ymG(r.from)}${r.till?`, возобновление с ${ymG(r.till)}`:''}`,r.why||'—'],
    why:r=>{const w=aiCpWhy(r);if(w)return w;const c=CPM[r.cp];return c.kind==='oneoff'?'Разовый контрагент':r.from<ym(TODAY)?'Прошлые месяцы не меняются':r.till&&r.till<=r.from?'Месяц возобновления должен быть позже':r.on?(cpPauseOf(c)?'':'изменилось: контрагент обслуживается'):cpPauseOf(c)?'изменилось: пауза уже стоит':''},
    see:aiCpSee,snap:r=>aiPickF(CPM[r.cp],['periods']),run:r=>r.on?cpResumeDo(CPM[r.cp],r.from):cpPauseDo(CPM[r.cp],r.from,r.till,r.why),
    back:(r,why)=>{const c=CPM[r.cp];c.periods=structuredClone(r.u0.periods);applyService(c);log('cp',c.id,`${r.on?'Возобновление':'Приостановка'} отменен${r.on?'о':'а'} (откат: ${why}; ${AI_BK})`,c.id)},open:r=>({k:'cp',id:r.cp})},
  // Стоимость обслуживания: ставка с месяца — та же запись, что в «Новой ставке»; кто владелец, смотрится при запросе и ещё раз при «Принять»
  cp_fee:{head:['Контрагент','Действует с','Было','Станет','Причина'],cells:r=>[aiCpNm(r.cp),ymG(r.from),aiFeeTxt(r.was),aiFeeTxt(r.to),r.why||'—'],
    why:r=>{const w=aiCpWhy(r);if(w)return w;const c=CPM[r.cp],n=feeMin(c),e=c.tariffs.find(t=>t.from===r.from);return c.kind==='oneoff'?'Разовый контрагент: платы за обслуживание нет':c.archived?'Контрагент в архиве':r.from<n?`Не раньше ${ymG(n)}: с этого месяца идут начисления`:mcFrom(r.from,'fee')?mcFrom(r.from,'fee'):!aiEq(aiFeeAt(c,r.from),r.was)?`изменилось: сейчас ${aiFeeTxt(aiFeeAt(c,r.from))}`:aiEq(r.was,r.to)?'Ставка уже такая':(e||r.from<=ym(TODAY))&&!String(r.why||'').trim()?'Нужна причина: меняется прошлый, текущий месяц или внесённая ставка':''},
    see:aiCpSee,snap:r=>aiPickF(CPM[r.cp],['tariffs','feeLate','feeFromStart']),run:r=>feeRateDo(CPM[r.cp],{n:r.to.n,per:r.to.per,from:r.from,why:String(r.why||'').trim()}),
    back:r=>{const c=CPM[r.cp],o=feeSnap(c),d0=c.feeDebt;aiPut(c,r.u0);if(!c.tariffs)c.tariffs=[];touch(c);derive();log('cp',c.id,`Ставка с ${ymG(r.from)}: ${aiFeeTxt(r.to)} → ${aiFeeTxt(r.was)} (${AI_BK}). Долг за обслуживание: ${som(d0)} → ${som(c.feeDebt)}`,c.id)},
    // Что будет с долгом — до «Принять», как в окне «Новая ставка»
    hint:p=>p.rows.filter(r=>CPM[r.cp]&&!r.ok).map(r=>{const c=CPM[r.cp],I=feeImpact(c,x=>feeRateMut(x,{n:r.to.n,per:r.to.per,from:r.from})),nx=c.tariffs.filter(t=>t.from>r.from).sort((a,b)=>a.from<b.from?-1:1)[0];return `${c.name}: долг за обслуживание ${feeR2(I.d1-I.d0)?`${som(I.d0)} → ${som(I.d1)}`:'не изменится'}.${nx?` С ${ymG(nx.from)} остаётся ставка ${som(nx.amount)}.`:''}`}).join('\n'),open:r=>({k:'cp',id:r.cp,tab:'fee'})},
  rep_work:{head:['Контрагент','Отчёт','Было','Станет'],cells:r=>{const x=aiAll(r.r);return [x?aiCpNm(x.cp):'—',aiRepNm(x),r.was,r.to]},
    why:r=>{const w=aiRepWhy(r,r.to);if(w)return w;const x=aiAll(r.r);return x.status!==r.was?`изменилось: сейчас «${x.status}»`:r.to==='В работе'?repWorkOn()?r.was!=='К сдаче'?'Взять в работу можно только из «К сдаче»':'':'Статус «В работе» выключен в учётной политике':r.was!=='Сдан'?'«Требует исправления» ставится сданному отчёту':''},
    see:aiRepSee,snap:r=>aiPickF(aiAll(r.r),REP_ST),run:r=>{const x=aiAll(r.r);x.status=r.to;log('r',x.id,`Статус: ${r.was} → ${r.to}${mcTag(x)}`,x.cp)},back:aiStBack,open:r=>({k:'report',id:r.r})},
  rep_done:{head:['Контрагент','Отчёт','Дата сдачи','Сумма к уплате'],cells:r=>{const x=aiAll(r.r),s=x&&(x.sum??r.sum);return [x?aiCpNm(x.cp):'—',aiRepNm(x),fmtD(r.d),!x||!tR(x).sum?'без суммы':aiMoney(s)]},
    why:r=>{const w=aiRepWhy(r,'Сдан');if(w)return w;const x=aiAll(r.r);return !OPEN.has(x.status)?`Отчёт уже в статусе «${x.status}»`:tR(x).payOnly?'Этот вид только оплачивается':r.d>TODAY?'Дата сдачи позже сегодняшней':subNeedPay(x)?subPayWhy(x):''},
    // Файл, сумма или возврат переплаты: сдают в обычном окне, дата и сумма уже стоят
    need:r=>{const x=aiAll(r.r),w=needF(x)?'нужен файл или квитанция':subNoSum(x)||tR(x).sum&&x.sum==null?'нужна сумма к уплате':x.ver&&x.paid>(x.sum||0)?'возврат переплаты проверяете вы':'';return w?{t:'Открыть отчёт',w}:null},
    form:(p,r,end)=>{const x=aiAll(r.r),n=HIST.length;r.u0=AI_ROW.rep_done.snap(r);submitDlg([x],()=>{if(x.status!=='Сдан')return;HIST.slice(n).forEach(h=>{if(h.ent==='r'&&h.id===x.id)h.via='ai'});end()},{d:r.d,sum:r.sum})},
    see:aiRepSee,snap:r=>aiPickF(aiAll(r.r),REP_ST),run:r=>repSubDo(aiAll(r.r),r.d),back:aiStBack,open:r=>({k:'report',id:r.r}),
    hint:()=>`«Сдан» — отметка в платформе: в налоговую ИИ ничего не отправляет.${repConfOn()?' После «Принять» отчёт ждёт подтверждения сдачи.':''}`},
  rep_none:{head:['Контрагент','Отчёт','Было','Станет'],cells:r=>{const x=aiAll(r.r);return [x?aiCpNm(x.cp):'—',aiRepNm(x),r.was,'Не требуется']},
    why:r=>{const w=aiRepWhy(r);if(w)return w;const x=aiAll(r.r);return x.status!==r.was?`изменилось: сейчас «${x.status}»`:repFin(x)?'Отчёт сдан':repNaMoney(x)>0?'По отчёту есть оплата: отметьте в карточке':''},
    see:aiRepSee,snap:r=>aiPickF(aiAll(r.r),REP_ST),run:r=>{const x=aiAll(r.r);x.status='Не требуется';log('r',x.id,`Статус: ${r.was} → Не требуется`,x.cp)},back:aiStBack,open:r=>({k:'report',id:r.r})},
  rep_due:{head:['Контрагент','Отчёт','Было','Станет','Причина'],cells:r=>{const x=aiAll(r.r);return [x?aiCpNm(x.cp):'—',aiRepNm(x),fmtD(r.was),fmtD(r.to),r.why||'—']},
    why:r=>{const w=aiRepWhy(r);if(w)return w;const x=aiAll(r.r);return !OPEN.has(x.status)?`Отчёт уже в статусе «${x.status}»`:tR(x).payOnly?'Этот вид только оплачивается':!r.why?'Нет причины изменения срока':mcDate(r.to,'rep')?mcDate(r.to,'rep'):x.due!==r.was?`изменилось: сейчас ${fmtD(x.due)}`:''},
    see:aiRepSee,snap:r=>aiPickF(aiAll(r.r),['due','dueManual']),run:r=>repDueDo(aiAll(r.r),r.to,r.why),
    back:aiRepBack(['due'],(o,x)=>`Срок сдачи: ${fmtD(o.due)} → ${fmtD(x.due)} (${AI_BK})`),open:r=>({k:'report',id:r.r})},
  rep_resp:{head:['Контрагент','Отчёт','Было','Станет'],cells:r=>{const x=aiAll(r.r);return [x?aiCpNm(x.cp):'—',aiRepNm(x),empName(r.was)||'не назначен',empName(r.to)]},
    why:r=>aiRepWhy(r)||(aiAll(r.r).resp!==r.was?`изменилось: сейчас ${empName(aiAll(r.r).resp)||'не назначен'}`:!EM[r.to]||!EM[r.to].active?'Сотрудник не работает':''),
    see:r=>!!aiAll(r.r),snap:r=>aiPickF(aiAll(r.r),['resp']),run:r=>{const x=aiAll(r.r);x.resp=r.to;touch(x);log('r',x.id,`Ответственный: ${empName(r.was)||'—'} → ${empName(r.to)}`,x.cp)},
    back:aiRepBack(['resp'],(o,x)=>`Ответственный: ${empName(o.resp)||'—'} → ${empName(x.resp)||'—'} (${AI_BK})`),open:r=>({k:'report',id:r.r})},
  rep_make:{head:['Контрагент','Отчёт','Что создать','Срок'],cells:r=>{const x=r.rev&&aiAll(r.rev);return r.rev?[x?aiCpNm(x.cp):'—',aiRepNm(x),`уточнённый, версия ${x?(r.ok?aiAll(r.new)||{ver:1}:{ver:x.ver+1}).ver:1}`,x?fmtD(revDue(x)):'—']:[aiCpNm(r.cp),`${(T[r.t]||{}).name||'—'}, ${ymLabel(r.m)}`,'разовый',fmtD(r.d)]},
    why:r=>{if(r.rev){const w=!aiRepSee({r:r.rev})?aiRepWhy({r:r.rev}):(CPM[aiAll(r.rev).cp]||{}).archived?'Контрагент в архиве':'';if(w)return w;return aiAll(r.rev).status!=='Сдан'?'Уточнённый создаётся к сданному отчёту':''}
      const w=aiCpWhy(r);if(w)return w;const t=T[r.t];if(mcDate(r.d,'rep'))return mcDate(r.d,'rep');return !t||t.active===false||!ORG.types[r.t]||!ORG.types[r.t].on?'Вид отчёта не подключён в справочнике':t.oneOff?'Нужна дата события: создайте в «Разовый отчёт»':REPORTS.some(x=>x.cp===r.cp&&x.t===r.t&&x.pkey===pstart(t,perOfYm(t,r.m))&&!x.pl&&!x.superseded)?'Такой отчёт уже есть':''},
    run:r=>{const x=r.rev?revDo(aiAll(r.rev)):adhocDo(CPM[r.cp],T[r.t],{p:perOfYm(T[r.t],r.m),d:r.d,rs:r.why||'Другое'});r.new=x.id},open:r=>r.new?{k:'report',id:r.new}:null},
  cp_new:{head:['Контрагент','ИНН','Режим','Чего не хватает'],cells:r=>{const v=r.c?r.c.c:r.v;return [v.name||'без названия',v.inn||'—',v.regime||'не указан',r.ok?'—':(r.c?[]:aiCpMiss(r.v)).join(', ')||'всё заполнено']},
    why:r=>{const v=r.c?r.c.c:r.v,d=v.inn&&CPS.find(c=>c.inn===v.inn);return d?`Такой ИНН уже есть: ${visCps(true,'cps').includes(d)?d.name:'контрагент вам не доступен'}${d.archived?' (в архиве)':''}`:seatInfo().free<1?seatMsg(seatInfo()).split('.')[0]:''},
    need:r=>{if(r.c)return null;const m=aiCpMiss(r.v);return m.length?{t:'Дополнить',w:m.join(', ')}:null},form:(p,r,end)=>aiCpForm(p,r,end),
    run:r=>{const x=r.c||aiCpAuto(r.v),c=x.c;c.id=undefined;if(!cpCommit(c,x.s,{what:'Контрагент создан'}))throw Error('cp');r.cp=c.id;r.v={name:c.name,inn:c.inn,regime:c.regime};delete r.c},open:r=>r.cp?{k:'cp',id:r.cp}:null}});
Object.assign(AI_ROW.sum,{see:aiRepSee,snap:r=>aiPickF(aiAll(r.r),['sum','auto','lines']),back:aiRepBack(['sum'],(o,x)=>`Сумма к уплате: ${aiMoney(o.sum)} → ${aiMoney(x.sum)} (${AI_BK})`)});
Object.assign(AI_ROW.kpi,{see:r=>visCps(false,'kpi').some(c=>c.id===r.cp),snap:r=>{const v=kVal(r.cp,r.ind,r.m);return {v:v?v.v:null}},back:r=>{kSet(CPM[r.cp],IND.find(y=>y.id===r.ind),r.m,r.u0.v);log('kv',r.cp+'|'+r.m,`Показатель возвращён (${AI_BK})`,r.cp)}});
function aiTypeSet(r,on,tail){const c=CPM[r.cp],n=HIST.length;if(on)assignTypes(c,[r.t]);else{const a=c.assign.find(a=>a.t===r.t&&!a.to);if(a)a.to=TODAY;const x=pkDrop(c,r.t,{cur:true,past:false});log('cp',c.id,`Снято назначение: ${T[r.t].name}${x.del?` (${pkDelTxt(x.del,x.past)})`:''}`,c.id)}
  if(tail)HIST.slice(n).forEach(h=>{if(h.ent==='cp')h.what+=tail});touch(c);derive()}
// Стоит ли пауза: запланирована или уже действует
const cpPauseOf=c=>{const l=lastPeriod(c);return !!planPause(c)||!!l&&!!l.to||!!l&&!l.to&&l.from>ym(TODAY)};

/* ── П15. Новый контрагент из разговора: обычная форма, заполненная ИИ ── */
const aiCpRespOf=v=>v.resp||(me().role==='acc'?S.me:''),aiCpFeeOn=()=>feat('fee')&&can('fee');
function aiCpSt(v){const st={regime:v.regime||'',regime2:v.regime2||'',ben:[...(v.ben||[])],benD:{},bases:[...(v.bases||[])],size:v.size||'small',form:v.form||'',gked:v.gked||'',gked2:[...(v.gked2||[])],ugAdd:[]};st.ugAdd=ugAuto(st,v.ugns||'');return st}
const aiCpCx=(v,st)=>({regime:st.regime,regime2:st.regime2,ben:st.ben,benDates:{},bases:st.bases,size:st.size,form:st.form,gked:st.gked,gked2:st.gked2,sf:{},kind:'regular',ugns:v.ugns||'',reg:v.reg||{},assign:[]});
function aiCpMiss(v){const st=aiCpSt(v),cx=aiCpCx(v,st),k=gkCheck(cx);return [!v.name&&'название',!/^[0-2]\d{13}$/.test(v.inn||'')&&'ИНН',!(v.phone&&v.phone.digits)&&'телефон',!v.gked&&'ГКЭД',!v.form&&'форма собственности',!pkAuto(cx).length&&'виды отчётов',(k.block.length||k.rwarn.length||k.ben.length)&&'проверка режима',!aiCpRespOf(v)&&'ответственный',aiCpFeeOn()&&'стоимость'].filter(Boolean)}
// Строка, где всё есть, создаётся без формы: виды отчётов и ставки — те же, что предлагает форма
function aiCpAuto(v){const st=aiCpSt(v),cx=aiCpCx(v,st),sel=pkAuto(cx),rates={};EN_IDS.forEach(id=>{if(sel.includes(id))rates[id]=enAuto(cx)});const start=v.start||TODAY;
  return {c:{name:v.name,inn:v.inn,phone:v.phone,form:st.form,regime:st.regime,regime2:st.regime2,ben:st.ben,bases:st.bases,size:st.size,gked:st.gked,gked2:st.gked2,resp:aiCpRespOf(v),head:v.head||'',contact:v.contact||'',start,contract:v.contract||'—',note:v.note||'',paysTo:'emp',archived:false,assign:[],tariffs:[],feeDay:1,feePaid:{},first:'full',files:[],kind:'regular',ugns:v.ugns||null,reg:v.reg&&!regEmpty(v.reg)?{...v.reg}:undefined,oneSum:false,needInFile:false,needPayFile:false,periods:[{from:start.slice(0,7),to:null}]},
    s:{sel,rates,forced:{},ugAdd:st.ugAdd,kind:'regular',...sfInit(null)}}}
function aiCpForm(p,r,end){const many=p.rows.length>1;
  addCpDlg('regular',{ai:{v:r.v,many,rej:many?null:()=>{aiPropRej(p);refreshAll();toast('Предложение отклонено','x')},
    // Таблица: форма дополняет строку, контрагент создаётся кнопкой «Принять»; один контрагент — создаётся сразу
    keep:many?x=>{r.c=x;end('keep')}:null,done:c=>{r.cp=c.id;r.v={name:c.name,inn:c.inn,regime:c.regime};end()}}})}
// Начальные значения формы «Новый контрагент» и подсветка того, чего не хватает
function aiCpPrefill(st,v){Object.assign(st,aiCpSt(v),{regOpen:false,reg:{...(v.reg||{})}});const m=String(v.contract||'').match(/№\s*(\S+)(?:\s+от\s+(\d\d)\.(\d\d)\.(\d{4}))?/);
  st.d={name:v.name||'',inn:v.inn||'',ph:v.phone||null,head:v.head||'',contact:v.contact||'',note:v.note||'',ugns:v.ugns||'',resp:aiCpRespOf(v),start:v.start||TODAY,cno:m?m[1]:'',cdate:m&&m[2]?`${m[4]}-${m[3]}-${m[2]}`:''}}
const aiCpHead=ai=>`<div class="note ai-cph">${ic('spark')}<span class="grow">Заполнено из разговора с ИИ: проверьте все поля. <b id="ai-cpm"></b> ${ai.many?'После «Сохранить» вы вернётесь к таблице, контрагент появится после «Принять».':'Сам файл из чата сюда не попадает: прикрепите его в карточке.'}${ai.rej?' <button type="button" class="linkbtn" id="ai-cprej">Отклонить предложение</button>':''}</span></div>`;
function aiCpMarks(el,m,st,ai){const f=()=>{const L=[['nc-name','название',()=>!val(el,'nc-name')],['nc-inn','ИНН',()=>!val(el,'nc-inn')],['nc-ph','телефон',()=>readPhone(el,'nc-ph').empty],['nc-gk','ГКЭД',()=>!st.gked],['nc-form','форма собственности',()=>!st.form],['nc-types','виды отчётов',()=>st.kind==='regular'&&!st.sel.size],['nc-fee','стоимость',()=>!!$('#nc-fee',el)&&val(el,'nc-fee')===''],['nc-resp','ответственный',()=>!val(el,'nc-resp')]].map(([id,t,w])=>{const x=el.querySelector(`[data-f="${id}"]`),on=!!x&&w();if(x)x.classList.toggle('ai-miss',on);return on?t:''}).filter(Boolean);
    const b=$('#ai-cpm',el);if(b)b.textContent=L.length?`Осталось заполнить: ${L.join(', ')}.`:'Всё обязательное заполнено.'};
  f();['input','change'].forEach(e=>el.addEventListener(e,f));const r=$('#ai-cprej',el);if(r)r.onclick=()=>{m.close();ai.rej()}}

/* ── Запись строк предложения ── */
function aiRowRun(p,r){const D=aiRowDef(p);if(D.snap)r.u0=D.snap(r);D.run(r,p);if(D.snap)r.u1=D.snap(r);r.ok=1;r.at=nowStamp()}
// Строка, записанная в обычной форме («Открыть отчёт», «Дополнить»)
function aiRowForm(p,i,back){const D=aiRowDef(p),r=p.rows[i],w=aiPropWhy(p)||D.why(r,p);if(w)return toast(w,'lock',true);if(aiLeft()<1)return toast(aiLimTxt(),'clock',true);
  D.form(p,r,k=>{if(k!=='keep'){if(D.snap)r.u1=D.snap(r);r.ok=1;r.at=nowStamp();aiPropLog(p,[i],'Сохранено в форме');aiPropDone(p)}dbSoon();if(back)setTimeout(back,30)})}
function aiPropLog(p,ids,args,fast,chat){const D=aiRowDef(p),L=ids.map(i=>p.rows[i]),f=L[0];
  aiWrite({sec:AI_KIND[p.kind].sec,q:`${fast?'Изменение':'Предложение'}: ${p.title}`,args,rows:L.length,res:fast?'Сделано сразу':chat?'Одобрено в чате':'Принято на сайте',ans:{t:`Записано строк: ${L.length} из ${p.rows.length}`,head:D.head,rows:L.map(D.logCells||D.cells)},prop:p.id,ids,open:L.length===1&&D.open(f)||{k:'prop',id:p.id}})}
// Закрыто, когда записывать больше нечего
function aiPropDone(p){if(p.rows.every(r=>r.ok||r.skip)){p.st='done';p.doneAt=nowStamp();return true}return false}

/* ── П16. Отмена изменения ИИ ── */
const aiUndoAny=x=>!!x.prop&&x.org===ORG.id&&!isAdmin()&&(x.uid===S.me||me().role==='owner');
function aiRowUndoWhy(p,r){const D=aiRowDef(p),a=AI_AM[AI_KIND[p.kind].act];
  if(r.un)return `Уже отменено ${fmtDT(r.un.at)}, ${empName(r.un.by)||r.un.by}`;
  if(!D||!D.back||!r.u1)return p.kind==='cp_new'?'Созданного контрагента можно только отправить в архив в его карточке':'Созданное убирают обычными действиями на его экране';
  if(!D.see(r))return 'Запись удалена или вам не доступна';if(a.own&&me().role!=='owner')return AI_OWN;if(a.perm.length&&!a.perm.some(can))return aiPermWhy(a.perm);if(a.st&&!can('rollback'))return aiPermWhy(['rollback']);
  if(D.lock&&D.lock(r))return D.lock(r);
  return JSON.stringify(D.snap(r))!==JSON.stringify(r.u1)?'Запись с тех пор изменили':''}
function aiUndoOf(x){const p=aiUndoAny(x)&&AI_PROPS.find(q=>q.id===x.prop);if(!p)return null;const L=(x.ids||[]).map(i=>p.rows[i]).filter(Boolean).map(r=>({r,w:aiRowUndoWhy(p,r)}));return L.length?{p,L,why:L.some(y=>!y.w)?'':L[0].w}:null}
function aiUndoDlg(x,done){const u=aiUndoOf(x);if(!u)return;if(u.why)return toast(u.why,'lock',true);const {p}=u,D=aiRowDef(p),st=AI_AM[AI_KIND[p.kind].act].st,ok=u.L.filter(y=>!y.w),done0=p.kind==='rep_done';
  const now=r=>D.gone?'записано':done0?'Сдан':D.cells(r)[3],to=r=>D.gone?'будет удалено':done0?r.u0.status:D.cells(r)[2];
  openModal({form:true,size:'mid',kb:'aiUndo',render:()=>({title:'Отменить изменение',sub:esc(p.title),body:`<div class="tbl-wrap"><table class="mini m-cards ai-prop"><thead><tr><th>${D.head[0]}</th><th>${D.head[1]}</th><th>Сейчас</th><th>Вернётся</th><th></th></tr></thead><tbody>${u.L.map(({r,w})=>{const c=D.cells(r);return `<tr class="${w?'ai-off':''}"><td class="m-t" data-l="${D.head[0]}">${esc(c[0])}</td><td data-l="${D.head[1]}">${esc(c[1])}</td><td class="ai-was" data-l="Сейчас">${esc(w?'—':now(r))}</td><td class="ai-to" data-l="Вернётся">${esc(w?'—':to(r))}</td><td class="ai-stt" data-l="">${w?`<span class="pill orange">${ic('alert')}${esc(w)}</span>`:''}</td></tr>`}).join('')}</tbody></table></div>
    ${st?fld('Причина отмены','<textarea class="inp" id="au-why" style="min-height:64px" placeholder="Например: отметили по ошибке"></textarea>',{req:true,full:true,id:'au-why'}):''}<div class="note">${ic('info')}<span>${D.gone?'Запись удалится, суммы пересчитаются.':'Вернётся прежнее значение.'} Отмена попадёт в историю записи и в журнал ИИ.${done0?' Приложенные файлы останутся.':''}</span></div>`,
    foot:`<button class="btn ghost" data-close>Не отменять</button><button class="btn danger" id="au-ok">Отменить изменение${ok.length>1||ok.length<u.L.length?`: ${ok.length}`:''}</button>`,
    mount(el,m){$('#au-ok',el).onclick=()=>{const why=st?val(el,'au-why').trim().replace(/[()]/g,''):'';if(st&&!setErr(el,'au-why',why?'':'Укажите причину'))return;let n=0;
      ok.slice().reverse().forEach(({r})=>{if(aiRowUndoWhy(p,r))return;D.back(r,why);r.un={at:nowStamp(),by:S.me};n++});m.close();if(!n)return toast('Отменять нечего: запись уже изменили','alert',true);
      aiWrite({conn:'',sec:x.sec,q:`Отмена: ${p.title}`,args:`Нажато «Отменить изменение»${x.uid!==S.me?`, изменение ИИ сотрудника ${empName(x.uid)}`:''}${why?`. Причина: ${why}`:''}`,rows:n,res:'Отменено',ans:{t:`Возвращено строк: ${n}`},open:x.open});refreshAll();done&&done();toast(`Изменение отменено${n>1?`: ${n}`:''}`,'history')}}})})}

/* ── Просьбы об изменениях и две готовые просьбы (пример разговора) ── */
// Контрагент по имени из просьбы, иначе свой первый подходящий
const aiMineCps=f=>{const L=visCps(false,'cps').filter(c=>c.kind!=='oneoff'&&(!f||f(c)));return L.filter(c=>isMine(c.resp)).concat(L.filter(c=>!isMine(c.resp)))};
const aiNamed=x=>{const t=norm(x.text||'');return t&&visCps(false,'cps').find(c=>aiCore(c.name).length>3&&t.includes(aiCore(c.name)))};
const aiPickCp=(x,f)=>{const c=aiNamed(x);return c?(!f||f(c)?c:null):aiMineCps(f)[0]};
const aiPickReps=(x,f,n=1)=>{const c=aiNamed(x);return aiMineFirst(visReports().filter(r=>!tR(r).payOnly&&!CPM[r.cp].archived&&(!c||r.cp===c.id)&&f(r))).sort((a,b)=>a.due<b.due?-1:1).slice(0,n)};
const aiNone=t=>({t,rows:[],n:0}),aiOther=u=>(EMP.find(e=>e.active&&e.id!==u&&e.role!=='owner')||{}).id;
const aiPh=d=>({cc:'KG',digits:'996'+d});
const AI_DOC={name:'ОсОО «Жаңы Мурас»',inn:'01407202610482',form:'ОсОО',regime:'Единый налог',gked:'47.11.0',head:'Асанова Гүлмира Бакытовна',reg:{full:'Общество с ограниченной ответственностью «Жаңы Мурас»',addr:'г. Бишкек, ул. Примерная, 12'}};
const AI_LIST=[AI_DOC,{name:'ИП Кадыров А. Т.',inn:'21205198900731',form:'ИП',regime:'Единый налог',gked:'96.02.0',phone:aiPh('700112233')},{name:'ОсОО «Сары-Булак Транс»',inn:'02310202610557',form:'ОсОО',regime:'ОНР',phone:aiPh('555445566')}];
const aiDupTxt=v=>{const d=CPS.find(c=>c.inn===v.inn);if(!d)return null;const see=visCps(true,'cps').includes(d);return {args:`ИНН ${v.inn}`,t:see?`Контрагент с ИНН ${v.inn} уже есть: ${d.name}${d.archived?', в архиве. Верните его из архива, а не создавайте заново':''}. Второго не создаю.`:`Контрагент с ИНН ${v.inn} в организации уже есть, но вам не доступен. Обратитесь к владельцу организации.`,rows:[],n:1,links:see?[{l:'Открыть карточку',o:{k:'cp',id:d.id}}]:null}};
const aiSeatNo=()=>seatInfo().free<1?{no:1,args:'',t:`${seatMsg(seatInfo())}. Нового контрагента завести нельзя.`}:null;
const aiAct=(act,q,run,o={})=>({sec:AI_AM[act].sec,act,q,run,...o});
Object.assign(aiTools,{
  cp_new:aiAct('cp_new','Новый контрагент',()=>aiSeatNo()||aiDupTxt(AI_DOC)||{args:`ИНН ${AI_DOC.inn}`,prop:['cp_new',AI_DOC.name,[{v:structuredClone(AI_DOC)}]]},{file:'Свидетельство.pdf'}),
  cp_many:aiAct('cp_new','Новые контрагенты',()=>{const L=AI_LIST.filter(v=>!CPS.some(c=>c.inn===v.inn));return aiSeatNo()||(L.length?{args:`Строк в файле: ${AI_LIST.length}`,note:L.length<AI_LIST.length?'Контрагентов, чей ИНН уже есть, не включил.':'',prop:['cp_new',`Новые контрагенты: ${L.length}`,L.map(v=>({v:structuredClone(v)}))]}:aiNone('Все контрагенты из файла уже есть: заводить некого.'))},{file:'Список клиентов.xlsx'}),
  cp_edit:aiAct('cp_edit','Данные контрагента',x=>{const c=aiPickCp(x);if(!c)return aiNone('Контрагентов нет.');const V={contact:'Осмонова Айжан, бухгалтер',phone:aiPh('555120304'),contract:'№ 14/27 от 25.12.2026'};
    return {args:c.name,prop:['cp_edit',`Данные: ${c.name}`,Object.entries(V).filter(([f,v])=>!aiEq(aiCpGet(c,f),v)).map(([f,v])=>({cp:c.id,f,was:structuredClone(aiCpGet(c,f)),to:v}))]}}),
  cp_tax:aiAct('cp_tax','Режим и статусы',x=>{const c=aiPickCp(x,y=>y.regime==='Единый налог')||aiPickCp(x,y=>y.regime&&y.regime!=='ОНР');return c?{args:c.name,prop:['cp_tax',`Режим: ${c.name}`,[{cp:c.id,f:'regime',was:c.regime||'',to:'ОНР'}]]}:aiNone('Контрагентов, которым можно сменить режим на ОНР, не нашёл.')}),
  cp_resp:aiAct('cp_resp','Ответственный за контрагента',x=>{const c=aiPickCp(x,y=>!!aiOther(y.resp));return c?{args:c.name,note:'Перейдут незавершённые отчёты, открытые задачи и остаток денег на налоги.',prop:['cp_resp',`Ответственный: ${c.name}`,[{cp:c.id,was:c.resp,to:aiOther(c.resp)}]]}:aiNone('Передавать некому.')}),
  cp_types:aiAct('cp_types','Виды отчётов контрагента',x=>{const L=aiMineCps(aiNamed(x)?c=>c===aiNamed(x):null).flatMap(c=>aiMissReps(c).map(t=>({cp:c.id,t,add:1})).concat(c.assign.filter(a=>!a.to&&compatible(T[a.t],c)).map(a=>({cp:c.id,t:a.t,add:0})))).slice(0,AI_ROWS_MAX);
    if(L.length)return {args:'Обязательные и неподходящие',prop:['cp_types',`Виды отчётов, строк: ${L.length}`,L]};
    const c=aiPickCp(x),t=c&&RT.find(t=>ORG.types[t.id]&&ORG.types[t.id].on&&t.active!==false&&t.per!=='D'&&!t.oneOff&&!aiAssigned(c).has(t.id)&&!compatible(t,c));return t?{args:c.name,note:'Обязательные отчёты уже назначены, это пример.',prop:['cp_types',`Виды отчётов: ${c.name}`,[{cp:c.id,t:t.id,add:1}]]}:aiNone('Недостающих и лишних отчётов нет.')}),
  cp_pause:aiAct('cp_pause','Обслуживание контрагента',x=>{const on=/возобнов/i.test(x.text||''),c=aiPickCp(x,y=>cpPauseOf(y)===on),nm=addMonths(ym(TODAY),1);return c?{args:c.name,prop:['cp_pause',`${on?'Возобновить':'Приостановить'}: ${c.name}`,[{cp:c.id,on:on?1:0,from:nm,till:'',why:on?'':'Сезонная деятельность'}]]}:aiNone(on?'Приостановленных контрагентов нет.':'Контрагентов на обслуживании нет.')}),
  cp_fee:aiAct('cp_fee','Стоимость обслуживания',x=>{const c=aiPickCp(x,y=>!!curTariff(y)&&!y.archived),from=addMonths(ym(TODAY),1),was=c&&aiFeeAt(c,from),n=was&&was.per==='M'?was.n+1000:was&&was.n+5000;return c?{args:c.name,note:'Прошлые месяцы не меняются. Деньги я не принимаю и не провожу.',prop:['cp_fee',`Стоимость обслуживания: ${c.name}`,[{cp:c.id,from,was,to:{n,per:was.per},why:'Вырос объём работы'}]]}:aiNone('Контрагентов со ставкой обслуживания не нашёл.')}),
  rep_work:aiAct('rep_work','Статус отчёта',x=>{const fix=!repWorkOn()||/исправ|не принял/i.test(x.text||''),r=aiPickReps(x,y=>y.status===(fix?'Сдан':'К сдаче'))[0];return r?{args:aiRepNm(r),prop:['rep_work',`${fix?'Требует исправления':'В работе'}: ${T[r.t].short}, ${CPM[r.cp].name}`,[{r:r.id,was:r.status,to:fix?'Требует исправления':'В работе'}]]}:aiNone(fix?'Сданных отчётов нет.':'Отчётов «К сдаче» нет.')}),
  rep_done:aiAct('rep_done','Отметка «Сдан»',x=>{const ok=aiPickReps(x,y=>OPEN.has(y.status)&&!subNeedPay(y)&&!needF(y)&&!(tR(y).sum&&y.sum==null),2),nd=aiPickReps(x,y=>OPEN.has(y.status)&&!subNeedPay(y)&&!ok.includes(y),1),L=ok.concat(nd);
    if(!L.length){const w=aiPickReps(x,y=>OPEN.has(y.status))[0];return aiNone(w?`${CPM[w.cp].name}, ${aiRepNm(w)}: ${subPayWhy(w)||'сдать пока нельзя'}.`:'Несданных отчётов нет.')}
    return {args:`Дата сдачи ${fmtD(TODAY)}`,prop:['rep_done',`Отметить «Сдан»: ${L.length} ${plural(L.length,'отчёт','отчёта','отчётов')}`,L.map(r=>({r:r.id,d:TODAY}))]}}),
  rep_none:aiAct('rep_none','Отметка «Не требуется»',x=>{const r=aiPickReps(x,y=>y.status==='К сдаче'&&!repNaMoney(y))[0];return r?{args:aiRepNm(r),prop:['rep_none',`Не требуется: ${T[r.t].short}, ${CPM[r.cp].name}`,[{r:r.id,was:r.status}]]}:aiNone('Подходящих отчётов нет.')}),
  rep_due:aiAct('rep_due','Срок отчёта',x=>{const r=aiPickReps(x,y=>OPEN.has(y.status))[0];return r?{args:aiRepNm(r),prop:['rep_due',`Срок: ${T[r.t].short}, ${CPM[r.cp].name}`,[{r:r.id,was:r.due,to:shiftWork(addDays(r.due<TODAY?TODAY:r.due,5)),why:'Письмо налогового органа о продлении'}]]}:aiNone('Несданных отчётов нет.')}),
  rep_resp:aiAct('rep_resp','Ответственный за отчёт',x=>{const r=aiPickReps(x,y=>OPEN.has(y.status)&&!!aiOther(y.resp))[0];return r?{args:aiRepNm(r),prop:['rep_resp',`Ответственный: ${T[r.t].short}, ${CPM[r.cp].name}`,[{r:r.id,was:r.resp,to:aiOther(r.resp)}]]}:aiNone('Несданных отчётов нет.')}),
  rep_make:aiAct('rep_make','Новый отчёт',x=>{if(!/разов/i.test(x.text||'')){const r=aiPickReps(x,y=>y.status==='Сдан'&&!y.superseded)[0];if(r)return {args:aiRepNm(r),note:'Прежняя версия останется в истории.',prop:['rep_make',`Уточнённый отчёт: ${T[r.t].short}, ${CPM[r.cp].name}`,[{rev:r.id}]]}}
    const m=addMonths(ym(TODAY),-1),c=aiPickCp(x),t=c&&RT.find(t=>!AI_ROW.rep_make.why({cp:c.id,t:t.id,m})&&t.per==='M'&&!compatible(t,c));return t?{args:c.name,prop:['rep_make',`Разовый отчёт: ${t.short}, ${c.name}`,[{cp:c.id,t:t.id,m,d:shiftWork(addDays(TODAY,7)),why:'Запрос органа'}]]}:aiNone('Создавать нечего: отчёты за прошлый месяц уже есть.')}),
  base:{sec:'cps',q:'Проверка базы',run(){const L=aiMineFirst(visCps(false,'cps').filter(c=>c.kind!=='oneoff')).map(c=>{const m=aiMissReps(c);return {c,w:[!c.gked&&'нет ГКЭД',!(c.phone&&c.phone.digits)&&'нет телефона',m.length&&`не назначены: ${[...new Set(m.map(t=>T[t].short))].join(', ')}`].filter(Boolean),m}}).filter(x=>x.w.length),fix=L.some(x=>x.m.length)&&!aiActWhy(me(),'cp_types');
    return {args:'ГКЭД, телефон, обязательные отчёты',...aiPageOf(['Контрагент','Чего не хватает'],L.map(x=>[x.c.name,x.w.join('; ')]),`Нужно дополнить контрагентов: ${L.length}.`,'У всех ваших контрагентов есть ГКЭД, телефон и обязательные отчёты.',fix?[{l:'Подготовить назначение недостающих отчётов',o:{k:'say',ask:'cp_types',q:'Назначь недостающие отчёты'},cta:1}]:null),rl:L.slice(0,AI_PAGE).map(x=>({k:'cp',id:x.c.id}))}}},
  day:{sec:'day',q:'Мой план на день',run(){const R=[],rl=[],no=[],links=[],b=addDays(TODAY,7),part=(sec,t,f)=>{const w=aiSecWhy(me(),sec);w?no.push(`${t}: ${w[0].toLowerCase()+w.slice(1)}`):f()},add=(a,o)=>{R.push(a);rl.push(o)};
    part('rep','Отчёты',()=>{aiMineFirst(visReports().filter(r=>OPEN.has(r.status)&&!tR(r).payOnly&&r.due<=b&&!CPM[r.cp].archived)).sort((x,y)=>x.due<y.due?-1:1).slice(0,15).forEach(r=>add([r.due<TODAY?'Просрочен':tR(r).sum&&r.sum==null?'Нет суммы':'Сдать',`${T[r.t].short}, ${CPM[r.cp].name}`,fmtD(r.due)],{k:'report',id:r.id}));links.push({l:'Отчёты',o:{k:'nav',mod:'reports',tab:'week'}})});
    part('tasks','Задачи',()=>{allTasks().filter(t=>isMine(t.exec)&&taskOpen(t)&&t.date<=b).sort((x,y)=>x.date<y.date?-1:1).slice(0,10).forEach(t=>add(['Задача',t.title,fmtD(t.date)],{k:'task',id:t.id}));links.push({l:'Задачи',o:{k:'nav',mod:'tasks',tab:'mine'}})});
    part('fee','Долги',()=>{const L=visCps(false,'cps').filter(c=>c.feeDebt>0),m=L.filter(c=>isMine(c.resp));(m.length?m:L).sort((x,y)=>y.feeDebt-x.feeDebt).slice(0,5).forEach(c=>add(['Долг',c.name,som(c.feeDebt)],{k:'cp',id:c.id}));links.push({l:'Должники',o:{k:'nav',mod:'cps',tab:'debtors'}})});
    return {args:`Сегодня и до ${fmtD(b)}`,t:R.length?`План на ${fmtD(TODAY)}: дел — ${R.length}.`:'На сегодня дел нет.',head:['Что','Подробно','Срок или сумма'],rows:R,rl,n:R.length,x:no.length?`Не показываю: ${no.join('; ')}.`:'',links}}}});
