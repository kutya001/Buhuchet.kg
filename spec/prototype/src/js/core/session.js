'use strict';
// Сессия, права (can), функции учётной политики (feat)
/* ═════════════ Session, rights, features ═════════════ */
const S={me:'e1',search:'',navHidden:store.get('nav',false),open:new Set(store.get('tree',[])),taskView:'day',cal:null,calSel:null,preset:null,loggedIn:true};
const me=()=>S.me==='admin'?PLATFORM_ADMIN:EM[S.me];
const isAdmin=()=>S.me==='admin';
const myRole=()=>ROLES.find(r=>r.id===me().role);
// Право действует, только если в роли есть и «Просматривать …» своей группы (ТЗ «Сотрудники» → «Роли»)
function can(p){if(isAdmin())return false;const u=me();if(u.role==='owner')return true;const r=myRole();if(!r||!r.perms.includes(p))return false;const v=PERM_VIEW[permGroup(p)];return !v||v===p||r.perms.includes(v)}
// Область группы прав: «Свои контрагенты» (где сотрудник ответственный) или «Все контрагенты»; право «Видеть все отчёты и всех контрагентов» даёт «Все» во всех группах
const roleScope=r=>Object.fromEntries(SCOPE_GROUPS.map(g=>[g,(r&&r.scope&&r.scope[g])||'own']));
function seeAll(g){if(isAdmin())return false;if(me().role==='owner'||can('viewAll'))return true;return roleScope(myRole())[g||'cps']==='all'}
const feat=f=>!!ORG.features[f];
// Заместитель (доработки 26.12.2026, П4): кто сегодня замещает сотрудника и чьи дела ведёт человек; проверяется при каждом обращении по датам
const DEPS=DB.deputies||(DB.deputies=[]);
const depFor=(id,day)=>DEPS.find(d=>d.st==='on'&&d.who===id&&d.from<=(day||TODAY)&&d.till>=(day||TODAY)&&EM[d.to]&&EM[d.to].active!==false)||null;
const depWho=id=>{const l=DEPS.filter(d=>d.st==='on'&&d.to===id&&d.from<=TODAY&&d.till>=TODAY);return l.length&&(EM[id]||{}).active!==false?l.map(d=>d.who):[]};
// Кому идут напоминания по делам сотрудника: заместителю, пока он замещает
const depNow=id=>{const d=id&&depFor(id);return d?d.to:id};
const isDep=id=>!!id&&id!==S.me&&depWho(S.me).includes(id);
const isMine=id=>!!id&&(id===S.me||isDep(id));
const depTxt=id=>isDep(id)?`замещаю ${empName(id)}`:'';
const depRep=r=>isDep(r.resp)?r.resp:r.resp!==S.me&&isDep((CPM[r.cp]||{}).resp)?CPM[r.cp].resp:'';
// «Алишер Т..» → «Алишер Т.»: сокращённое имя в конце предложения
const dot1=s=>String(s).replace(/\.\.(?=\s|$)/g,'.');
// В списках — значком впереди названия (полный текст — в столбце «Замещаю» и подсказке), в карточках — словами
const depIc=id=>isDep(id)?`<span class="dep-ic" title="${esc(depTxt(id))}">${ic('users','sm')}</span>`:'';
const depTag=id=>isDep(id)?` <span class="tag dep-tag">${esc(depTxt(id))}</span>`:'';
// Архивный контрагент без напоминаний; у прежней карточки после перерегистрации незавершённые отчёты напоминают о себе (П6)
const cpMute=c=>!!c.archived&&!c.newId;
const visCps=(all,g)=>{const a=seeAll(g||'cps');return CPS.filter(c=>(all||!c.archived)&&(a||(g==='projects'?c.resp===S.me:isMine(c.resp))))};
// «Свои» в «Отчетах для сдачи»: отчёты своих контрагентов (сотрудник — ответственный за контрагента) и отчёты, где он сам ответственный за отчёт (решение заказчика 27.10.2026, продукт п. А-2 «В»)
const visReports=()=>{const a=seeAll('reports');return REPORTS.filter(r=>!r.superseded&&(a||isMine(r.resp)||isMine((CPM[r.cp]||{}).resp)))};
function born(o,who){o._cb=o._ub=who||S.me;o._ca=o._ua=nowStamp();return o}
function touch(o){if(o){o._ub=S.me;o._ua=nowStamp()}return o}
// ext — дополнительные поля записи истории, например sub — оплата внутри проекта или услуги
function log(ent,id,what,cp,ext){HIST.push(Object.assign({at:nowStamp(),who:S.me,ent,id,cp,what},ext));ckSoon();
  touch(ent==='r'?REPORTS.find(r=>r.id===id):ent==='cp'?CPM[id]:ent==='t'?TASKS.find(t=>t.id===id):ent==='emp'?EM[id]:ent==='org'?ORG.types&&ORG.types[id]:ent==='role'?ROLES.find(r=>r.id===id):ent==='p'?PROJECTS.find(p=>p.id===id):ent==='s'?SERVICES.find(s=>s.id===id):null)}
// Смена статуса проекта видна только в «Истории статусов» карточки проекта, в лентах «История» проекта и контрагента её нет (как на стенде, п. 47 отчёта «Сделано не как в прототипе»)
const histFeed=h=>!(h.ent==='p'&&/^Статус: /.test(h.what||''));
const whoName=id=>!id?'':id==='admin'?'Администратор платформы':id==='system'?'Система':id==='client'?'Контрагент (по ссылке)':id==='guest'?'Посетитель сайта':empName(id)||id;
function auditKv(o){return `<div><span class="k">Создал</span><span class="v">${esc(whoName(o._cb)||'—')}<div class="aud">${fmtDT(o._ca)}</div></span></div><div><span class="k">Изменил</span><span class="v">${esc(whoName(o._ub||o._cb)||'—')}<div class="aud">${fmtDT(o._ua||o._ca)}</div></span></div>`}
const BNAV={business:['home','cps','reports','tasks'],admin:['accounts','orgs','pdicts','tg']};

