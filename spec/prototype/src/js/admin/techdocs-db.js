'use strict';
// Админка: «Документация платформы» (доработки 29.11.2026, пункты 2–4) — вкладки «О платформе», «Модули», «Таблицы», «Схема связей»,
// «Значения полей», «Устройство базы», «API». Холст связей — страница db/index.html в рамке (только холст), остальное — экраны программы
// по тем же db/schema.json и data/apiDocs.json. Только просмотр: из модуля ничего не меняется в базе и не вызывается ни один метод API.
function tdTabs(){return [
  {id:'about',label:'О платформе',icon:'info',group:'Платформа'},
  {id:'mods',label:'Модули',icon:'layers',group:'Платформа'},
  {id:'tables',label:'Таблицы',icon:'table',group:'База данных'},
  {id:'erd',label:'Схема связей',icon:'db',group:'База данных'},
  {id:'enums',label:'Значения полей',icon:'list',group:'База данных'},
  {id:'base',label:'Устройство базы',icon:'book',group:'База данных'},
  {id:'api',label:'API',icon:'code',group:'Для разработчиков'}]}
const TD_TABS=['about','mods','tables','erd','enums','base','api'];
const TD_NAME=/^[a-z_][a-z0-9_]{0,62}$/;
// Связи таблиц: входящие ссылки, чьи данные, первая фраза описания
function tdRel(){const s=tdSchema();if(s._r)return s._r;const inn=new Map(s.tables.map(t=>[t.name,[]]));
  s.tables.forEach(t=>t.columns.forEach(c=>{if(c.fk){const to=c.fk.split('.')[0];if(inn.has(to))inn.get(to).push({t,c})}}));
  Object.defineProperty(s,'_r',{value:{inn,grp:new Map(s.groups.map(g=>[g.id,g])),en:new Map(s.enums.map(e=>[e.name,e]))}});return s._r}
const tdGrp=t=>(tdRel().grp.get(t.group)||{ru:t.group}).ru;
const tdGrpOrd=t=>{const i=tdSchema().groups.findIndex(g=>g.id===t.group);return i<0?99:i};
const tdOwn=t=>t.columns.some(c=>c.name==='org_id')?'Организации':'Платформа';
const tdFirst=s=>{const x=String(s||'').replace(/\s+/g,' ').trim();const m=/^(.{20,}?[.!?])(\s|$)/.exec(x);return m?m[1]:x};
const tdStRu=t=>t.status==='actual'?'Есть в базе':'Спроектировано';
const tdStPill=t=>`<span class="pill sm ${t.status==='actual'?'green':'faint'}">${tdStRu(t)}</span>`;
const tdOut=t=>[...new Set(t.columns.filter(c=>c.fk).map(c=>c.fk.split('.')[0]))];
const tdApiOf=n=>{const i=tdIdx();return i?(i.t[n]||[]):[]};
const tdEnumRu=n=>{const e=tdRel().en.get(n);return e?e.ru:''};
const tdTblBtn2=n=>{const t=tdTbl(n);return `<button type="button" class="td-tb" data-tdtb="${esc(n)}">${ic('table','sm')}<span><b>${esc(t?t.ru:n)}</b><span class="mono faint">${esc(n)}</span></span></button>`};

/* ── шапка вкладки: строка версии и одна кнопка «На весь экран» на весь модуль (пункт 3) ── */
function tdHead(){return tdVer(`<button class="btn sm td-fbtn" id="td-full" aria-pressed="${TDOC.full}" title="${TDOC.full?'Вернуться к обычному виду (Esc)':'Модуль на весь экран: вкладки остаются, Esc — обычный вид'}">${ic(TDOC.full?'minimize':'maximize','sm')}${TDOC.full?'Обычный вид':'На весь экран'}</button>`)}
function tdHeadBind(body){const b=$('#td-full',body);if(b)b.onclick=()=>tdFull(!TDOC.full)}

/* ── «О платформе» ── */
function tdAboutTab(body){const a=KB_ARTS.find(x=>x.id==='a_about');const s=tdSchema(),api=tdApi();const act=s.tables.filter(t=>t.status==='actual').length;
  body.innerHTML=`${tdHead()}<div class="af-pl td-pl">${plate({id:'biz',icon:'building',color:'blue',label:'Модули организаций',value:BIZ.length,sub:'что видят сотрудники фирмы'})}${plate({id:'adm',icon:'shield',color:'purple',label:'Модули Админки',value:ADM.length,sub:'для администратора платформы'})}${plate({id:'tbl',icon:'db',color:'green',label:'Таблицы базы',value:s.tables.length,sub:`${act} уже в базе`})}${plate({id:'api',icon:'code',color:'orange',label:'Методы API',value:api.methods.length,sub:'по коду продукта'})}${plate({id:'perm',icon:'key',color:'yellow',label:'Права ролей',value:PERM_REF.length,sub:'с областью «Свои / Все»'})}</div>
    <div class="box td-about">${a?`<div class="kb-art">${kbArtHtml(a)}</div>`:'<p class="muted" style="margin:0">Статьи «Что такое Buhuchet.kg» нет или она выключена.</p>'}
    <div class="row td-acts"><button class="btn" data-tdgo="mods">${ic('layers','sm')}Все модули</button><button class="btn" data-tdgo="tables">${ic('table','sm')}Таблицы базы</button>${a?`<button class="btn ghost" id="td-aed">${ic('edit','sm')}Изменить статью</button>`:''}<span class="hint" style="margin:0">Тот же текст — в «Базе знаний» → «Статьи» → «О платформе» у всех пользователей. Версия прототипа ${esc(PROTO_VER)}.</span></div></div>`;
  tdHeadBind(body);tdGoBind(body);
  body.querySelector('.td-pl').onclick=e=>{const b=e.target.closest('[data-plate]');if(!b)return;const k=b.dataset.plate;if(k==='biz'||k==='adm'){TDOC.modf=k;go('tdocs','mods')}else if(k==='perm')go('kb','arts');else go('tdocs',k==='tbl'?'tables':'api')};
  const ed=$('#td-aed',body);if(ed)ed.onclick=()=>kbArtEditDlg(a)}
const tdGoBind=el=>$$('[data-tdgo]',el).forEach(b=>b.onclick=()=>go('tdocs',b.dataset.tdgo));

/* ── «Модули»: описание каждого модуля, его таблицы и методы API ── */
// Методы API модуля: по разделу API и началу адреса (адреса Админки — /admin/…)
const TD_ADM=p=>/^\/admin\//.test(p);
const TD_MOD_API={
  biz:{home:x=>x.sec==='home',cps:x=>['contractors','contractor-page','fees'].includes(x.sec)&&!TD_ADM(x.p),reports:x=>['reports','money'].includes(x.sec),fin:x=>x.sec==='finance',
    projects:x=>x.sec==='projects',kpi:x=>x.sec==='kpi',tasks:x=>x.sec==='tasks',files:x=>x.sec==='files',dm:x=>x.sec==='datamart'&&!TD_ADM(x.p),staff:x=>['staff','roles'].includes(x.sec),
    dicts:x=>x.sec==='dicts'||(x.sec==='platform-dicts'&&!TD_ADM(x.p)),org:x=>['org','onboarding'].includes(x.sec),kb:x=>/^\/(kb|news|landing)\//.test(x.p)},
  adm:{accounts:x=>/^\/admin\/users\b/.test(x.p),orgs:x=>/^\/admin\/(organizations|leads|org-activity|subscription)/.test(x.p)||/^\/leads\//.test(x.p),reqs:x=>/^\/admin\/requests\b/.test(x.p),
    afiles:x=>/^\/admin\/files\b/.test(x.p),dm:x=>/^\/admin\/dm\b/.test(x.p),pdicts:x=>/^\/admin\/(platform-|tax-ref|dict-requests)/.test(x.p),l10n:x=>/^\/admin\/ui-/.test(x.p)||/^\/l10n\//.test(x.p),
    kb:x=>/^\/(kb|news|landing)\//.test(x.p),kbadm:x=>/^\/admin\/(kb|news|videos|video-views)\b/.test(x.p),tdocs:x=>/^\/admin\/tech-docs\b/.test(x.p),runs:x=>/^\/admin\/runs\b/.test(x.p),tg:x=>/^\/admin\/telegram\b/.test(x.p)}};
// Раздел ТЗ модуля: «модуль → раздел ТЗ» — единственное, что ведётся вручную (блок 5, пункт 4)
const TD_TZ_B='Функционал Бизнес → ',TD_TZ_A='Админка → ';
const TD_TZ={biz:{home:'Модуль «Главная»',cps:'Модуль «Контрагенты»',reports:'Модуль «Отчеты для сдачи»',fin:'Модуль «Финансовые операции по контрагентам»',projects:'Модуль «Проекты контрагентов»',
    kpi:'Модуль «Показатели контрагентов»',tasks:'Модуль «Задачи»',files:'Модуль «Файловый менеджер»',dm:'Модуль «Витрина данных»',staff:'Модуль «Сотрудники»',dicts:'Модуль «Справочники»',org:'Модуль «Моя организация»',kb:'Модуль «База знаний»'},
  adm:{accounts:'Модуль учётных записей',orgs:'Модуль организаций',afiles:'Модуль «Файлы»',dm:'Модуль «Витрина данных»',pdicts:'Модуль «Справочники платформы»',l10n:'Модуль «Локализация»',
    kbadm:'Модуль «База знаний (содержимое)»; Доработки 29.11.2026, блок 6',tdocs:'Модуль «Техническая документация»; Доработки 29.11.2026, блоки 1–5',runs:'Модуль «Запуски»',tg:'Модуль Телеграмм',ai:'Модуль «ИИ»; Доработки 25.12.2026, П12'}};
const tdTzOf=x=>x.mode==='adm'&&x.m.id==='reqs'?'Доработки 28.11.2026: запросы пользователей администратору':x.mode==='adm'&&x.m.id==='kb'?TD_TZ_B+TD_TZ.biz.kb:(TD_TZ[x.mode]||{})[x.m.id]?(x.mode==='adm'?TD_TZ_A:TD_TZ_B)+TD_TZ[x.mode][x.m.id]:'';
function tdMods(){if(TDOC.mods)return TDOC.mods;const a=tdApi();
  const one=(m,mode)=>{const f=(TD_MOD_API[mode]||{})[m.id];const ms=f?a.methods.filter(f):[];const tb=[...new Set(ms.flatMap(x=>[...x.r,...x.w]))].sort((p,q)=>COLL.compare((tdTbl(p)||{ru:p}).ru,(tdTbl(q)||{ru:q}).ru));
    let tabs=[];try{tabs=modTabs(m)}catch(e){tabs=[]}
    const art=KB_ARTS.find(x=>x.mod===m.id&&x.active!==false&&(x.aud==='all'||x.aud===(mode==='adm'?'adm':'biz')));
    const ft=m.feature&&FEATURES.find(x=>x[0]===m.feature);const x0={m,mode};
    const steps=KBS.filter(i=>i.active!==false&&kbMod(i)===m.id),vids=VIDEOS.filter(v=>!v.del&&v.mod===m.id&&(v.aud==='all'||v.aud===(mode==='adm'?'adm':'biz')||!v.aud));
    return {k:mode+'.'+m.id,m,mode,steps,vids,modeRu:mode==='adm'?'Админка платформы':'Программа организации',ms,tb,tabs,art,perm:m.perm?tdPermName(m.perm):'',feat:ft?ft[1]:'',tz:tdTzOf(x0)}};
  return TDOC.mods=[...BIZ.map(m=>one(m,'biz')),...ADM.map(m=>one(m,'adm'))]}
function tdModsTab(body,fresh){const L=tdMods();const f=TDOC.modf;TDOC.modf='';
  body.innerHTML=`${tdHead()}<div class="note">${ic('info')}<span>Каждый модуль: что в нём делают, какие вкладки, какое право нужно, какие таблицы базы и методы API за ним стоят. Нажмите на строку — откроется описание модуля из «Базы знаний» вместе с технической частью.</span></div><div id="tdg"></div>`;
  tdHeadBind(body);
  grid($('#tdg',body),{id:'adm-td-mods',rid:x=>x.k,audit:false,exportable:true,defGroup:['mode'],ordered:true,
    cols:[{key:'mode',label:'Где',type:'enum',w:180,hide:true,val:x=>x.modeRu,sortVal:x=>x.mode==='biz'?0:1},
      {key:'t',label:'Модуль',type:'text',w:230,val:x=>x.m.title,html:x=>`<span class="td-mn">${ic(x.m.icon||'right','sm')}<b>${esc(x.m.title)}</b></span>`},
      {key:'d',label:'Назначение',type:'text',w:380,val:x=>x.m.desc||''},
      {key:'tabs',label:'Вкладок',type:'int',w:90,num:true,agg:'',val:x=>x.tabs.length},
      {key:'perm',label:'Нужное право',type:'enum',w:180,val:x=>x.perm||(x.mode==='adm'?'Администратор платформы':'Без отдельного права')},
      {key:'feat',label:'Включается функцией',type:'enum',w:200,hide:true,val:x=>x.feat||'—'},
      {key:'tb',label:'Таблиц',type:'int',w:80,num:true,agg:'',val:x=>x.tb.length},
      {key:'api',label:'Методов API',type:'int',w:110,num:true,agg:'',val:x=>x.ms.length},
      {key:'art',label:'Статья в Базе знаний',type:'text',w:240,val:x=>x.art?x.art.t:'',html:x=>x.art?esc(x.art.t):'<span class="pill sm yellow">Нет статьи</span>'},
      {key:'artu',label:'Статья изменена',type:'datetime',w:150,val:x=>x.art&&x.art._ua||null,html:x=>!x.art?'':x.art._ua?esc(fmtDT(x.art._ua)):'<span class="faint" title="Статья не менялась с первой версии описания">с начала</span>'},
      {key:'less',label:'Уроков',type:'int',w:90,num:true,agg:'',hide:true,val:x=>x.steps.length},
      {key:'vid',label:'Видео',type:'int',w:80,num:true,agg:'',hide:true,val:x=>x.vids.length},
      {key:'tz',label:'Раздел ТЗ',type:'text',w:280,hide:true,val:x=>x.tz},
      {key:'code',label:'Код',type:'text',w:90,hide:true,cls:'mono',val:x=>x.m.id}],
    rows:()=>f?L.filter(x=>x.mode===f):L,searchText:x=>[x.m.title,x.m.short,x.m.desc,x.art?stripTags(x.art.html):''].join(' '),
    title:'t',noun:['модуль','модуля','модулей'],simulateLoad:fresh,open:x=>tdModDlg(x.k),
    actions:x=>[{label:'Открыть описание',icon:'book',run:()=>tdModDlg(x.k)},x.mode==='adm'?{label:'Перейти в модуль',icon:'right',run:()=>go(x.m.id)}:null,x.art?{label:'Изменить статью',icon:'edit',run:()=>kbArtEditDlg(x.art)}:null].filter(Boolean)})}
function tdModDlg(k,tab){const x=tdMods().find(y=>y.k===k);if(!x)return;MODALS.filter(m=>m.o.td).forEach(m=>m.close());
  openModal({size:'wide',td:1,state:{tab:tab||'about'},render:mm=>{const st=mm.state;
    const tabs=[['about','Описание','book'],['screen','Экран','layers',x.tabs.length||''],['learn','Уроки и видео','grad',(x.steps.length+x.vids.length)||''],['tbl','Таблицы','db',x.tb.length],['api','API','code',x.ms.length]];
    const scr=kbScreenHtml(x.m.id);
    const b=st.tab==='about'?(x.art?`<div class="kb-art">${kbArtHtml(x.art)}</div>`:`<p style="margin:0;line-height:1.6">${esc(x.m.desc||'')}</p><div class="note yellow">${ic('alert')}<span>Отдельной статьи об этом модуле в «Базе знаний» пока нет. Её можно добавить в «Материалы» → «Статьи».</span></div>`)
      :st.tab==='screen'?(scr?`<div class="kb-art">${scr}</div>`:'<p class="muted" style="margin:0">Описания вкладок и кнопок этого модуля нет.</p>')
      :st.tab==='learn'?tdModLearn(x)
      :st.tab==='tbl'?(x.tb.length?`<p class="muted" style="margin:0">Таблицы, которые читают и меняют методы API модуля. Нажмите — откроются поля и связи таблицы.</p><div class="td-tbg">${x.tb.map(tdTblBtn2).join('')}</div>`:'<p class="muted" style="margin:0">Методов API, которые обращаются к таблицам, у модуля нет.</p>')
      :(x.ms.length?tdMthList(x.ms.map(m=>[m.id,m.w.length?'w':'r'])):'<p class="muted" style="margin:0">Методов API у модуля в описании нет.</p>');
    return {title:`${ic(x.m.icon||'right')} ${esc(x.m.title)}`,sub:esc(x.m.desc||''),
      body:`<div class="kv td-kv"><div><span class="k">Где</span><span class="v">${esc(x.modeRu)}</span></div><div><span class="k">Нужное право</span><span class="v">${esc(x.perm||(x.mode==='adm'?'Администратор платформы':'Без отдельного права'))}</span></div>${x.feat?`<div><span class="k">Включается функцией</span><span class="v">${esc(x.feat)}</span></div>`:''}<div><span class="k">Раздел ТЗ</span><span class="v">${esc(x.tz||'—')}</span></div></div>${cardTabs(tabs,st.tab,'tdmt')}<div class="td-b">${b}</div>`,
      foot:`${x.art?`<button class="btn ghost" id="tdm-ed">${ic('edit','sm')}Изменить статью</button>`:''}<div class="grow"></div>${x.mode==='adm'?`<button class="btn" id="tdm-go">${ic('right','sm')}Перейти в модуль</button>`:''}<button class="btn cta" data-close>Готово</button>`,
      mount(el){bindCardTabs(el,'tdmt',t=>{st.tab=t;mm.draw();const y=el.querySelector('.mb');if(y)y.scrollTop=0});tdDlgBind(el);
        const g=$('#tdm-go',el);if(g)g.onclick=()=>{mm.close();go(x.m.id)};const e=$('#tdm-ed',el);if(e)e.onclick=()=>kbArtEditDlg(x.art)}}}})}
// Уроки модуля (шаги «Базы знаний») и его видеоинструкции
function tdModLearn(x){const vs=x.vids;
  return `<h4>Шаги уроков · ${x.steps.length}</h4>${x.steps.length?`<ol class="td-ul">${x.steps.map(i=>`<li><b>${esc(i.t)}</b> <span class="pill sm ${i.learn?'blue':'faint'}">${i.learn?'Посмотреть':'Сделать'}</span>${i.perm?` <span class="faint">право «${esc(permT(i.perm)||i.perm)}»</span>`:''}${i.w?`<div class="faint">${esc(i.w)}</div>`:''}</li>`).join('')}</ol>`:'<p class="muted" style="margin:0">Шагов уроков по этому модулю нет.</p>'}
    <h4>Видео · ${vs.length}</h4>${vs.length?`<div class="td-vl">${vs.map(v=>`<div class="row" style="gap:8px;align-items:center">${vidMdBtn(v.id)}<span class="pill sm ${v.status==='Опубликовано'?'green':'faint'}">${esc(v.status||'')}</span></div>`).join('')}</div>`:'<p class="muted" style="margin:0">Видеоинструкций по этому модулю нет.</p>'}
    <span class="hint">Шаги и видео ведутся в «Материалах» → «Уроки» и «Видео».</span>`}
// Список методов API: [id, 'r'|'w'|'rw'] → кнопки, открывают карточку метода
const TD_RW={r:['читает','blue'],w:['меняет','orange'],rw:['читает и меняет','orange']};
function tdMthList(l){const i=tdIdx();return `<div class="td-ml">${l.map(([id,rw])=>{const m=i.m[id];if(!m)return '';const r=TD_RW[rw]||TD_RW.r;return `<button type="button" class="td-mi" data-tdm="${esc(id)}">${tdMth(m.m)}<span class="mono td-p">${esc(m.p)}</span><span class="pill sm ${r[1]}">${r[0]}</span><span class="faint td-ms">${esc(m.s||'')}</span></button>`}).join('')}</div>`}
// Общие нажатия в окнах документации: таблица, метод, значения поля, функция базы
function tdDlgBind(el){$$('[data-tdtb]',el).forEach(b=>b.onclick=()=>tdTblDlg(b.dataset.tdtb));$$('[data-tdm]',el).forEach(b=>b.onclick=()=>tdMethod(b.dataset.tdm));
  $$('[data-tden]',el).forEach(b=>b.onclick=()=>tdEnumDlg(b.dataset.tden));$$('[data-tdfn]',el).forEach(b=>b.onclick=()=>tdFnDlg(b.dataset.tdfn))}

/* ── «Таблицы»: все таблицы списком (пункт 4) и переключатель «Таблицы / Все поля» ── */
function tdTablesTab(body,fresh){const s=tdSchema(),R=tdRel();const v=TDOC.view==='fields'?'fields':'tables';
  const nf=s.tables.reduce((n,t)=>n+t.columns.length,0);
  body.innerHTML=`${tdHead()}<div class="row kba-sub"><div class="seg" role="group" aria-label="Что показать"><button type="button" data-tdv="tables" class="${v==='tables'?'on':''}" aria-pressed="${v==='tables'}">Таблицы · ${s.tables.length}</button><button type="button" data-tdv="fields" class="${v==='fields'?'on':''}" aria-pressed="${v==='fields'}">Все поля · ${nf.toLocaleString('ru-RU')}</button></div><span class="hint" style="margin:0">${v==='tables'?'Каждая строка — таблица базы: группа, сколько полей, назначение, связи. Нажмите — откроются поля, связи, логика и методы API. Отметьте до '+DMC_BUILD_MAX+' таблиц — «Собрать запрос» в «Витрине данных».':'Каждая строка — поле таблицы: тип, обязательное ли, на что ссылается. Поиск — по названию, коду и описанию поля.'}</span></div><div id="tdg"></div>`;
  tdHeadBind(body);
  $$('[data-tdv]',body).forEach(b=>b.onclick=()=>{if(TDOC.view===b.dataset.tdv)return;TDOC.view=b.dataset.tdv;renderPage(true)});
  if(v==='tables')grid($('#tdg',body),{id:'adm-td-tables',rid:t=>t.name,audit:false,exportable:true,defGroup:['grp'],sort:{key:'ru',dir:1},
    cols:[{key:'grp',label:'Группа',type:'enum',w:220,hide:true,val:t=>tdGrp(t),sortVal:tdGrpOrd},
      {key:'ru',label:'Таблица',type:'text',w:230,val:t=>t.ru,html:t=>`<b>${esc(t.ru)}</b>`},
      {key:'name',label:'Код',type:'text',w:200,cls:'mono',val:t=>t.name},
      {key:'n',label:'Полей',type:'int',w:80,num:true,val:t=>t.columns.length},
      {key:'purp',label:'Назначение',type:'text',w:380,val:t=>tdFirst(t.desc)},
      {key:'st',label:'Состояние',type:'enum',w:140,val:t=>tdStRu(t),html:tdStPill},
      {key:'own',label:'Чьи данные',type:'enum',w:130,val:tdOwn},
      {key:'out',label:'Ссылается на',type:'text',w:260,val:t=>tdOut(t).map(n=>(tdTbl(n)||{ru:n}).ru).join(', ')},
      {key:'inn',label:'На неё ссылаются',type:'int',w:130,num:true,agg:'',val:t=>new Set((R.inn.get(t.name)||[]).map(x=>x.t.name)).size},
      {key:'api',label:'Методов API',type:'int',w:110,num:true,agg:'',val:t=>tdApiOf(t.name).length},
      {key:'mig',label:'Миграция',type:'text',w:200,cls:'mono',val:t=>t.migration||''},
      {key:'desc',label:'Описание',type:'text',w:420,hide:true,val:t=>t.desc||''},
      {key:'rls',label:'Защита (RLS)',type:'text',w:320,hide:true,val:t=>t.rls||''},
      {key:'issue',label:'Задача',type:'text',w:260,hide:true,val:t=>t.issue||''}],
    rows:()=>s.tables,searchText:t=>[t.ru,t.name,t.desc,...t.columns.map(c=>c.ru+' '+c.name)].join(' '),
    title:'ru',noun:['таблица','таблицы','таблиц'],simulateLoad:fresh,open:t=>tdTblDlg(t.name),
    bulk:[{label:'Собрать запрос',icon:'layers',run:(rs,done)=>{const n=rs.filter(t=>t.status==='actual').map(t=>t.name);
      if(!n.length)return toast('Отмеченных таблиц ещё нет в базе: по ним запрос не собрать','alert',true);if(n.length>DMC_BUILD_MAX)return toast(`Не больше ${DMC_BUILD_MAX} таблиц: снимите отметку с лишних`,'alert',true);if(done)done();dmcBuild(n)}}],
    actions:t=>[{label:'Открыть',icon:'table',run:()=>tdTblDlg(t.name)},{label:'Показать на схеме связей',icon:'db',run:()=>tdGoErd('#/d/='+encodeURIComponent(t.name))},t.status==='actual'?{label:'Собрать запрос',icon:'layers',run:()=>dmcBuild([t.name])}:null,{label:'Скопировать код',icon:'copy',run:()=>copyText(t.name,'Код таблицы скопирован')}].filter(Boolean)});
  else{const rows=s.tables.flatMap(t=>t.columns.map((c,i)=>({t,c,id:t.name+'.'+c.name,i})));
    grid($('#tdg',body),{id:'adm-td-fields',rid:x=>x.id,audit:false,exportable:true,defGroup:['tbl'],ordered:true,
      cols:[{key:'grp',label:'Группа',type:'enum',w:200,hide:true,val:x=>tdGrp(x.t)},
        {key:'tbl',label:'Таблица',type:'enum',w:220,val:x=>x.t.ru+' · '+x.t.name,sortVal:x=>tdGrpOrd(x.t)*1000+tdSchema().tables.indexOf(x.t)},
        {key:'ru',label:'Поле',type:'text',w:220,val:x=>x.c.ru,html:x=>`<b>${esc(x.c.ru)}</b>`},
        {key:'name',label:'Код',type:'text',w:190,cls:'mono',val:x=>x.c.name},
        {key:'type',label:'Тип',type:'enum',w:170,val:x=>tdEnumRu(x.c.type)?'Список: '+tdEnumRu(x.c.type):x.c.type},
        {key:'key',label:'Ключ',type:'enum',w:110,val:x=>[x.c.pk?'PK':'',x.c.fk?'FK':'',x.c.unique?'UQ':''].filter(Boolean).join(' ')},
        {key:'req',label:'Обязательное',type:'enum',w:120,val:x=>x.c.null?'Нет':'Да'},
        {key:'fk',label:'Ссылка на',type:'text',w:220,val:x=>x.c.fk?((tdTbl(x.c.fk.split('.')[0])||{ru:x.c.fk}).ru):''},
        {key:'def',label:'По умолчанию',type:'text',w:160,hide:true,cls:'mono',val:x=>x.c.default||''},
        {key:'desc',label:'Описание',type:'text',w:380,val:x=>x.c.desc||''},
        {key:'st',label:'Состояние',type:'enum',w:140,hide:true,val:x=>(x.c.status||x.t.status)==='actual'?'Есть в базе':'Спроектировано'}],
      rows:()=>rows,searchText:x=>[x.c.ru,x.c.name,x.c.desc,x.t.ru,x.t.name].join(' '),
      title:'ru',noun:['поле','поля','полей'],simulateLoad:fresh,open:x=>tdTblDlg(x.t.name,'cols',x.c.name),
      actions:x=>[{label:'Открыть таблицу',icon:'table',run:()=>tdTblDlg(x.t.name,'cols',x.c.name)},tdEnumRu(x.c.type)?{label:'Значения списка',icon:'list',run:()=>tdEnumDlg(x.c.type)}:null,x.c.fk?{label:'Открыть связанную таблицу',icon:'link',run:()=>tdTblDlg(x.c.fk.split('.')[0])}:null].filter(Boolean)})}}
// Карточка таблицы: поля, связи, логика и защита, методы API
function tdTblDlg(n,tab,col){const t=tdTbl(n);if(!t){toast('Таблица не найдена в описании базы','alert',true);return}MODALS.filter(m=>m.o.td).forEach(m=>m.close());const R=tdRel();
  const inn=R.inn.get(n)||[],out=t.columns.filter(c=>c.fk),api=tdApiOf(n);const lst=v=>Array.isArray(v)?v:v?[v]:[];
  openModal({size:'wide',td:1,state:{tab:tab||'cols'},render:mm=>{const st=mm.state;
    const tabs=[['cols','Поля','list',t.columns.length],['rel','Связи','link',out.length+inn.length],['logic','Логика и защита','shield'],['api','API','code',api.length]];
    const b=st.tab==='cols'?`<div class="tbl-wrap"><table class="mini td-f td-cols"><thead><tr><th>Поле</th><th>Тип</th><th>Ключ</th><th>Обязательное</th><th>Описание</th></tr></thead><tbody>${t.columns.map(c=>{const en=R.en.get(c.type);
        return `<tr${c.name===col?' class="td-hl"':''} id="tdc-${esc(c.name)}"><td><b>${esc(c.ru)}</b><div class="mono faint">${esc(c.name)}</div></td><td>${en?`<button type="button" class="linkbtn" data-tden="${esc(en.name)}" title="Какие значения бывают">Список «${esc(en.ru)}»</button><div class="faint td-ev">${en.values.slice(0,6).map(v=>esc(v.ru)).join(', ')}${en.values.length>6?' …':''}</div>`:`<span class="mono">${esc(c.type)}</span>`}${c.default?`<div class="faint mono" title="Значение по умолчанию">= ${esc(c.default)}</div>`:''}</td>
          <td>${c.pk?'<span class="pill sm blue">PK</span> ':''}${c.fk?`<button type="button" class="linkbtn" data-tdtb="${esc(c.fk.split('.')[0])}">→ ${esc((tdTbl(c.fk.split('.')[0])||{ru:c.fk}).ru)}</button>`:''}${c.unique?' <span class="pill sm faint">UQ</span>':''}</td><td>${c.null?'<span class="faint">нет</span>':'да'}</td><td>${esc(c.desc||'')}${c.status&&c.status!=='actual'&&t.status==='actual'?' <span class="pill sm faint">Спроектировано</span>':''}</td></tr>`}).join('')}</tbody></table></div>`
      :st.tab==='rel'?`<div class="td-tbs"><div><h4>Ссылается на · ${out.length}</h4>${out.length?out.map(c=>`<div class="td-rl"><span class="faint">${esc(c.ru)} <span class="mono">${esc(c.name)}</span> →</span>${tdTblBtn2(c.fk.split('.')[0])}${c.onDelete?`<span class="faint td-od">при удалении: ${esc(c.onDelete)}</span>`:''}</div>`).join(''):'<span class="faint">—</span>'}</div>
          <div><h4>На неё ссылаются · ${inn.length}</h4>${inn.length?inn.map(x=>`<div class="td-rl"><span class="faint">${esc(x.c.ru)} <span class="mono">${esc(x.c.name)}</span> в</span>${tdTblBtn2(x.t.name)}</div>`).join(''):'<span class="faint">—</span>'}</div></div>
        <div class="row" style="margin-top:10px"><button class="btn sm" id="tdt-erd">${ic('db','sm')}Показать на схеме связей</button><span class="hint" style="margin:0">Таблица и её соседи на холсте</span></div>`
      :st.tab==='logic'?`<div class="box"><h4>Описание</h4><p style="margin:4px 0 0;line-height:1.6">${esc(t.desc||'—')}</p></div>
        ${lst(t.logic).length?`<div class="box"><h4>Правила и логика</h4><ul class="td-ul">${lst(t.logic).map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>`:''}
        <div class="box"><h4>Защита данных</h4><p style="margin:4px 0 0">${tdOwn(t)==='Организации'?'Данные организаций: у каждой строки org_id, другая организация их не видит. ':'Данные платформы: общие для всех организаций. '}${esc(t.rls||'')}</p></div>
        ${lst(t.uniques).length?`<div class="box"><h4>Уникальные ключи</h4><ul class="td-ul mono-l">${lst(t.uniques).map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>`:''}
        ${lst(t.indexes).length?`<div class="box"><h4>Индексы</h4><ul class="td-ul mono-l">${lst(t.indexes).map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>`:''}
        <div class="box"><h4>Откуда</h4><ul class="td-ul">${t.migration?`<li>Миграция: <span class="mono">${esc(t.migration)}</span></li>`:''}${t.issue?`<li>Задача: ${esc(t.issue)}</li>`:''}${t.source?`<li>Источник описания: ${esc(t.source)}</li>`:''}</ul></div>`
      :(api.length?`<p class="muted" style="margin:0">Методы API продукта, которые читают или меняют эту таблицу.</p>${tdMthList(api)}`:'<p class="muted" style="margin:0">Методов API, которые читают или меняют эту таблицу, в описании API нет.</p>');
    return {title:`${esc(t.ru)} <span class="mono td-tp faint">${esc(t.name)}</span>`,sub:esc(tdFirst(t.desc)),
      body:`<div class="kv td-kv"><div><span class="k">Группа</span><span class="v">${esc(tdGrp(t))}</span></div><div><span class="k">Состояние</span><span class="v">${tdStPill(t)}</span></div><div><span class="k">Чьи данные</span><span class="v">${tdOwn(t)}</span></div><div><span class="k">Полей</span><span class="v">${t.columns.length}</span></div></div>${cardTabs(tabs,st.tab,'tdtt')}<div class="td-b">${b}</div>`,
      foot:`<span class="hint" style="margin:0">Только просмотр</span><div class="grow"></div>${t.status==='actual'?`<button class="btn" id="tdt-bld">${ic('layers','sm')}Собрать запрос</button>`:''}<button class="btn cta" data-close>Готово</button>`,
      mount(el){bindCardTabs(el,'tdtt',k=>{st.tab=k;mm.draw();const y=el.querySelector('.mb');if(y)y.scrollTop=0});tdDlgBind(el);
        const e=$('#tdt-erd',el);if(e)e.onclick=()=>tdGoErd('#/d/='+encodeURIComponent(n));const bb=$('#tdt-bld',el);if(bb)bb.onclick=()=>{mm.close();dmcBuild([n])};
        if(col&&st.tab==='cols'&&!mm.scrolled){mm.scrolled=1;const r=el.querySelector('.td-hl');if(r)setTimeout(()=>r.scrollIntoView({block:'center'}),30)}}}}})}

/* ── «Значения полей»: списки допустимых значений (перечисления) понятными словами ── */
function tdEnumUse(){const s=tdSchema();if(s._eu)return s._eu;const u=new Map();s.tables.forEach(t=>t.columns.forEach(c=>{if(tdRel().en.has(c.type)){if(!u.has(c.type))u.set(c.type,[]);u.get(c.type).push({t,c})}}));
  Object.defineProperty(s,'_eu',{value:u});return u}
function tdEnumsTab(body,fresh){const s=tdSchema(),U=tdEnumUse();
  body.innerHTML=`${tdHead()}<div class="note">${ic('info')}<span>Некоторые поля можно заполнить только значением из короткого списка. Например, поле «Статус сдачи» в таблице «Отчёты» принимает только значения из списка «Статус сдачи отчёта»: «К сдаче», «В работе», «Сдан» и другие. Здесь — все такие списки: какие значения в них есть, что каждое значит и в каких полях список используется. В базе такой список называется перечислением (enum).</span></div><div id="tdg"></div>`;
  tdHeadBind(body);
  grid($('#tdg',body),{id:'adm-td-enums',rid:e=>e.name,audit:false,exportable:true,sort:{key:'ru',dir:1},
    cols:[{key:'ru',label:'Список',type:'text',w:240,val:e=>e.ru,html:e=>`<b>${esc(e.ru)}</b>`},
      {key:'name',label:'Код',type:'text',w:190,cls:'mono',val:e=>e.name},
      {key:'n',label:'Значений',type:'int',w:100,num:true,agg:'',val:e=>e.values.length},
      {key:'v',label:'Значения',type:'text',w:360,val:e=>e.values.map(v=>v.ru).join(', ')},
      {key:'use',label:'Где используется',type:'text',w:320,val:e=>(U.get(e.name)||[]).map(x=>`${x.t.ru} → ${x.c.ru}`).join('; ')},
      {key:'desc',label:'Описание',type:'text',w:320,hide:true,val:e=>e.desc||''}],
    rows:()=>s.enums,searchText:e=>[e.ru,e.name,e.desc,...e.values.map(v=>v.ru+' '+v.v+' '+(v.desc||''))].join(' '),
    title:'ru',noun:['список','списка','списков'],simulateLoad:fresh,open:e=>tdEnumDlg(e.name),
    actions:e=>[{label:'Открыть',icon:'list',run:()=>tdEnumDlg(e.name)}]})}
function tdEnumDlg(n){const e=tdRel().en.get(n);if(!e){toast('Список значений не найден','alert',true);return}MODALS.filter(m=>m.o.td).forEach(m=>m.close());const u=tdEnumUse().get(n)||[];
  openModal({size:'mid',td:1,render:()=>({title:esc(e.ru),sub:`Список значений · <span class="mono">${esc(e.name)}</span>`,
    body:`${e.desc?`<p style="margin:0 0 10px;line-height:1.6">${esc(e.desc)}</p>`:''}<div class="tbl-wrap"><table class="mini td-f"><thead><tr><th>Значение</th><th>Код в базе</th><th>Что значит</th></tr></thead><tbody>${e.values.map(v=>`<tr><td><b>${esc(v.ru)}</b></td><td class="mono">${esc(v.v)}</td><td>${esc(v.desc||'')}</td></tr>`).join('')}</tbody></table></div>
      <h4 style="margin:14px 0 6px">Где используется · ${u.length}</h4>${u.length?`<div class="td-tbg">${u.map(x=>`<button type="button" class="td-tb" data-tdtb="${esc(x.t.name)}">${ic('table','sm')}<span><b>${esc(x.t.ru)} → ${esc(x.c.ru)}</b><span class="mono faint">${esc(x.t.name)}.${esc(x.c.name)}</span></span></button>`).join('')}</div>`:'<span class="faint">Ни одно поле этот список пока не использует</span>'}`,
    foot:'<button class="btn cta" data-close>Готово</button>',mount(el){tdDlgBind(el)}})})}

/* ── «Устройство базы»: общие правила, как читать схему, типы данных, функции базы, откуда описание ── */
function tdBaseTab(body,fresh){const s=tdSchema(),m=s.meta;
  body.innerHTML=`${tdHead()}<div class="td-base">
    <div class="box"><h3>Главные правила хранения</h3><p class="muted" style="margin:0 0 8px">Как устроены все таблицы сразу — то, что не повторяется в описании каждой таблицы.</p><ul class="td-ul">${m.rules.map(r=>`<li>${esc(r)}</li>`).join('')}</ul></div>
    <div class="box"><h3>Как читать описание таблиц</h3><div class="td-lg">
      <span class="pill sm green">${esc(m.statuses.actual.ru)}</span><span>${esc(m.statuses.actual.desc)}</span>
      <span class="pill sm faint">${esc(m.statuses.planned.ru)}</span><span>${esc(m.statuses.planned.desc)}</span>
      <span class="pill sm blue">PK</span><span>Первичный ключ: по нему находят запись. Если PK у нескольких полей — ключ составной.</span>
      <span class="pill sm faint">FK →</span><span>Ссылка на запись другой таблицы. На «Схеме связей» это линия между таблицами.</span>
      <span class="pill sm faint">UQ</span><span>Значение не повторяется в таблице.</span>
      <span class="pill sm faint">нет</span><span>«Обязательное: нет» — поле может быть пустым (NULL).</span>
      <span class="pill sm faint">Список</span><span>Поле заполняется значением из короткого списка — вкладка «Значения полей».</span></div>
      <p class="muted" style="margin:12px 0 0">На «Схеме связей» у поля-ссылки «лапка» — таких записей может быть много, черта — не больше одной. У таблицы, на которую ссылаются, две черты — ссылка обязательна, черта с кружком — поле может быть пустым. Зелёная точка в заголовке — таблица уже есть в базе.</p></div>
    <div class="box"><h3>Типы данных</h3><div class="td-lg">${Object.entries(s.types).map(([k,v])=>`<code>${esc(k)}</code><span>${esc(v)}</span>`).join('')}</div></div>
    <div class="box"><h3>Функции базы · ${(s.functions||[]).length}</h3><p class="muted" style="margin:0 0 8px">Функции в схеме app, которые вызывает приложение. Метка SECURITY DEFINER — функция работает с правами владельца схемы и обходит RLS, поэтому отдаёт только узко нужное.</p><div id="tdfg"></div></div>
    <div class="box"><h3>Откуда это описание и как обновляется</h3><ul class="td-ul">${m.sources.map(x=>`<li><b>${esc(x.name)}</b> <span class="muted">(${esc(x.ref)})</span> — ${esc(x.what)}</li>`).join('')}${m.maintain.map(r=>`<li>${esc(r)}</li>`).join('')}</ul><p class="faint" style="margin:10px 0 0;font-size:13px">Версия описания ${esc(m.schemaVersion)} от ${fmtD(m.updated)}.</p></div></div>`;
  tdHeadBind(body);
  grid($('#tdfg',body),{id:'adm-td-fns',rid:f=>f.name,audit:false,exportable:true,sort:{key:'name',dir:1},
    cols:[{key:'name',label:'Функция',type:'text',w:280,cls:'mono',val:f=>f.name},
      {key:'ru',label:'Название',type:'text',w:240,val:f=>f.ru||''},
      {key:'def',label:'SECURITY DEFINER',type:'enum',w:150,val:f=>f.definer?'Да':'Нет',html:f=>f.definer?'<span class="pill sm orange">Да</span>':'<span class="faint">Нет</span>'},
      {key:'desc',label:'Что делает',type:'text',w:420,val:f=>f.desc||''},
      {key:'mig',label:'Миграция',type:'text',w:200,hide:true,cls:'mono',val:f=>f.migration||''}],
    rows:()=>s.functions||[],searchText:f=>[f.name,f.ru,f.desc].join(' '),title:'name',noun:['функция','функции','функций'],simulateLoad:fresh,open:f=>tdFnDlg(f.name)});
  if(TDOC.fn){const n=TDOC.fn;TDOC.fn='';setTimeout(()=>tdFnDlg(n),0)}}
const tdFnKey=n=>String(n).replace(/\(.*$/,'').replace(/^app\./,'');
function tdFnDlg(n){const s=tdSchema(),k=tdFnKey(n);const f=(s.functions||[]).find(x=>tdFnKey(x.name)===k);if(!f){toast('Функция не найдена в описании базы','alert',true);return}MODALS.filter(m=>m.o.td).forEach(m=>m.close());
  const ms=tdApi().methods.filter(m=>(m.fns||[]).includes(k)).map(m=>[m.id,m.w.length?'w':'r']);
  openModal({size:'mid',td:1,render:()=>({title:`<span class="mono">${esc(f.name)}</span>`,sub:esc(f.ru||'Функция базы'),
    body:`<div class="kv td-kv"><div><span class="k">SECURITY DEFINER</span><span class="v">${f.definer?'да — обходит RLS':'нет'}</span></div><div><span class="k">Миграция</span><span class="v mono">${esc(f.migration||'—')}</span></div></div><p style="margin:0;line-height:1.6">${esc(f.desc||'')}</p>
      <h4 style="margin:14px 0 6px">Вызывают методы API · ${ms.length}</h4>${ms.length?tdMthList(ms):'<span class="faint">В описании API методов с этой функцией нет</span>'}`,
    foot:'<button class="btn cta" data-close>Готово</button>',mount(el){tdDlgBind(el)}})})}
