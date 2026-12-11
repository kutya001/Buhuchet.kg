'use strict';
/* Дашборды по ссылке с кодом и журнал открытий (доработки 11.12.2026: идеи 5–7, решения заказчика 11.12.2026; прототип v207).
   Ссылка — не токен: токен отдаёт данные программе, ссылка показывает дашборд человеку в браузере. Главный секрет — сама ссылка (22 случайных знака),
   код из 2 цифр и 2 латинских букв в любом порядке, с учётом регистра (вопрос 5) — второй замок: 6 × 10² × 52² = 1 622 400 вариантов.
   Ссылку и код можно показать снова (окно ссылки, блок «Дашборды» на странице контрагента), поэтому в базе продукта они хранятся зашифрованными, как код страницы контрагента;
   для проверки — хеш (по умолчанию). Выдаёт, меняет код и отзывает сотрудник с правом «Выдавать ссылки на дашборды» и областью «Все контрагенты» (вопрос 6);
   администратор платформы — только отзывает. */
const DM_LNK=DB.dmLinks,DM_LLOG=DB.dmLinkLog;
const DL_TERMS=[7,30,90,180],DL_MAX=20,DL_TRY=5,DL_LOCK=15*60e3,DL_DAY=10,DL_IP=3,DL_IPMS=36e5,DL_KEEP=864e5,DL_RATE=30;
const DL_ST={Действует:['green','check'],Истекла:['faint','clock'],Отозвана:['faint','ban'],Закрыта:['red','lock']};
const DL_RES={Открыто:['green','check'],'Неверный код':['yellow','alert'],'Закрыто после неверных кодов':['red','lock'],'Ссылка отозвана или истекла':['faint','ban'],'Смена параметра':['blue','sliders'],'Обновить данные':['blue','refresh']};
const DL_HOST='buhuchet.kg/d/';
const DL_CODE_RE=/^(?=(?:[^0-9]*[0-9]){2}[^0-9]*$)(?=(?:[^A-Za-z]*[A-Za-z]){2}[^A-Za-z]*$)[0-9A-Za-z]{4}$/;
const dlUrl=k=>DL_HOST+k.slug;
function dlSt(k){if(k.revoked)return 'Отозвана';if(k.till+' 23:59'<nowStamp())return 'Истекла';if(k.closed)return 'Закрыта';return 'Действует'}
const dlLive=k=>dlSt(k)==='Действует';
const dlOrgOn=id=>id===ORG.id?!!ORG.dashOn:!!(ORGS.find(o=>o.id===id)||{}).dashOn;
const dlMine=k=>!isAdmin()&&k.org===ORG.id;
const dlWho=k=>k.org===ORG.id&&EM[k.by]?EM[k.by].short+(EM[k.by].active===false?' (уволен)':''):whoName(k.by)||'—';
const dlN30=k=>{const f=addDays(TODAY,-30);return DM_LLOG.filter(x=>x.link===k.id&&x.res==='Открыто'&&x.at.slice(0,10)>=f).length};
// Код: две цифры и две буквы из криптографически стойкого генератора без смещения, порядок знаков перемешивается
function dlCode(){const r=n=>{const a=new Uint32Array(1),lim=Math.floor(4294967296/n)*n;let x;do{crypto.getRandomValues(a);x=a[0]}while(x>=lim);return x%n};
  const D='0123456789',L='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',s=[D[r(10)],D[r(10)],L[r(52)],L[r(52)]];for(let i=3;i>0;i--){const j=r(i+1);[s[i],s[j]]=[s[j],s[i]]}return s.join('')}
// Шаблоны для ссылки: виден сотруднику, есть опубликованный дашборд, у сотрудника область «Все контрагенты» в группе прав модуля — иначе по ссылке ушли бы чужие для него контрагенты
const dlTpls=()=>DM_TPL.filter(t=>dmSee(t)&&ddHas(t)&&(!SCOPE_GROUPS.includes(t.mod)||seeAll(t.mod)));
// Данные ссылки — как у сотрудника с областью «Все контрагенты», номер организации — из самой ссылки
function ddRunAll(t,p,orgId){const f=DM_RUN[t.run||t.code];if(!f||t.state==='Сломан')return null;const t0=performance.now(),D=dmCtx(orgId);const rows=isAdmin()&&D.self?asOrg(()=>f(D,p)):f(D,p);rows.forEach((r,i)=>r._i=i);return {rows,ms:Math.max(1,Math.round(performance.now()-t0))}}
function dlPars(k,t){if(!k.par)return '<span class="faint">выбирает тот, кто открыл</span>';return esc(t.params.map(x=>{const v=k.par[x.k];return `${x.label}: ${v==null||v===''?'—':x.type==='date'?fmtD(v):x.type==='month'?ymLabel(v):v}`}).join(' · ')||'нет')}

/* Вкладка «Ссылки» (идея 5): у организации — свои ссылки, в Админке — ссылки всех организаций, только отзыв */
function renderDmLinks(body){const adm=isAdmin(),L=adm?DM_LNK:DM_LNK.filter(k=>k.org===ORG.id),own=me()&&me().role==='owner';
  const live=L.filter(k=>k.org===ORG.id&&dlLive(k)).length;
  body.innerHTML=`${adm?`<div class="note">${ic('info')}<span>Ссылки на дашборды всех организаций. Код и ссылку видит только организация; администратор платформы может отозвать ссылку при утечке — организация увидит, кто отозвал.</span></div>`
    :!ORG.dashOn?`<div class="note warn">${ic('lock')}<span>«Дашборды по ссылке» выключены: выдать ссылку нельзя, выданные не открываются. Включает владелец в «Моя организация» → «Настройки».</span>${own?`<button type="button" class="btn sm" id="dl-set">${ic('sliders','sm')}Открыть настройки</button>`:''}</div>`
    :`<div class="note">${ic('info')}<span>Ссылка открывает дашборд в браузере без входа — после кода из 2 цифр и 2 букв. Отправляйте код отдельным сообщением. Каждое открытие пишется в журнал ссылки. Действующих ссылок: ${live} из ${DL_MAX}.</span></div>`}<div id="dl-g"></div>`;
  const s=$('#dl-set',body);if(s)s.onclick=()=>go('org','settings');
  grid($('#dl-g',body),{id:'dm-links',audit:false,sort:{key:'at',dir:-1},noun:['ссылка','ссылки','ссылок'],cols:[
    {key:'name',label:'Название',type:'text',w:220,val:k=>k.name,html:k=>`<span class="strong">${esc(k.name)}</span>${k.notify?` ${ic('bell','sm')}`:''}`},
    adm&&{key:'org',label:'Организация',type:'enum',w:200,val:k=>dmOrgN(k.org)},
    {key:'tpl',label:'Шаблон',type:'enum',w:220,val:k=>(dmTpl(k.tpl)||{name:k.tpl}).name},
    {key:'cp',label:'Контрагент',type:'text',w:200,val:k=>k.cp?(k.org===ORG.id&&CPM[k.cp]?CPM[k.cp].name:'закреплён'):'Все контрагенты',html:k=>k.cp?`${ic('lock','sm')} ${esc(k.org===ORG.id&&CPM[k.cp]?CPM[k.cp].name:'закреплён')}`:'<span class="faint">Все контрагенты</span>'},
    {key:'st',label:'Состояние',type:'enum',w:140,val:k=>dlSt(k),html:k=>pill(dlSt(k),DL_ST)},
    {key:'till',label:'Действует до',type:'date',w:130,val:k=>k.till},
    {key:'last',label:'Последнее открытие',type:'datetime',w:170,val:k=>k.last?k.last.at:'',html:k=>k.last?`${fmtDT(k.last.at)}<div class="faint">${esc(k.last.name||'')}</div>`:'<span class="faint">не открывали</span>'},
    {key:'n30',label:'Открытий за 30 дней',type:'int',w:110,num:true,val:dlN30},
    {key:'by',label:'Выдал',type:'text',w:150,val:dlWho},{key:'at',label:'Выдана',type:'datetime',w:150,hide:true,val:k=>k.at}].filter(Boolean),
    rows:()=>adm?DM_LNK:DM_LNK.filter(k=>k.org===ORG.id),open:k=>dlDlg(k),
    actions:k=>[{label:'Открыть',icon:'eye',run:()=>dlDlg(k)},dlMine(k)&&can('dmLinks')&&!k.revoked&&dlSt(k)!=='Истекла'&&{label:'Сменить код',icon:'refresh',run:()=>dlRecode(k)},
      (adm||dlMine(k)&&can('dmLinks'))&&!k.revoked&&dlSt(k)!=='Истекла'&&{label:'Отозвать',icon:'ban',danger:true,run:()=>dlRevoke(k)}].filter(Boolean)})}

/* «+ Ссылка» (идея 5; с карточки контрагента — с закреплённым «Только этот контрагент», идея 7) */
function dlNewDlg(pre={}){if(dmDemo())return toast('В демо-версии ссылки не выдаются: демо-организация открыта всем','alert',true);
  if(!ORG.dashOn)return toast('Сначала владелец включает «Дашборды по ссылке»: «Моя организация» → «Настройки»','lock',true);
  if(!can('dmLinks'))return toast('Нужно право «Выдавать ссылки на дашборды»','lock',true);
  const L=dlTpls().filter(t=>!pre.cp||t.cpCol);if(!L.length)return toast(pre.cp?'Нет шаблона с дашбордом и столбцом «Контрагент», который вы видите с областью «Все контрагенты»':'Нет шаблона с дашбордом, который вы видите с областью «Все контрагенты»','alert',true);
  if(DM_LNK.filter(k=>k.org===ORG.id&&dlLive(k)).length>=DL_MAX)return toast(`Действующих ссылок уже ${DL_MAX}: отзовите ненужную во вкладке «Ссылки»`,'alert',true);
  const st={tpl:(L.find(t=>t.code===pre.tpl)||L.find(t=>t.code==='reports-due')||L[0]).code,cp:pre.cp||'',term:30,fix:false,code:dlCode(),own:false,notify:false,name:''};
  openModal({form:true,size:'wide',render:m=>{const t=dmTpl(st.tpl),p=st.p&&st.p.code===t.code?st.p.v:dmPar(t),cps=CPS.filter(c=>!c.archived).sort((a,b)=>a.name.localeCompare(b.name,'ru'));
    return {title:'Новая ссылка на дашборд',sub:'Ссылка открывает дашборд без входа, после кода. Каждое открытие записывается в журнал',
      body:`<div class="form">${fld('Шаблон с дашбордом',`<select class="inp" id="dl-t">${dmOptHtml(L,st.tpl)}</select>`,{req:true,id:'dl-t'})}${fld('Название',inp('dl-n',st.name,'placeholder="Например, «Для директора»" maxlength="80"'),{req:true,id:'dl-n',hint:'Видите только вы и коллеги: в списке ссылок и в журнале'})}
        ${fld('Срок',`<div class="seg" role="radiogroup" aria-label="Срок">${DL_TERMS.map(d=>`<button type="button" role="radio" aria-checked="${st.term===d}" class="${st.term===d?'on':''}" data-dlterm="${d}">${d} ${plural(d,'день','дня','дней')}</button>`).join('')}</div>`,{hint:`Действует до ${fmtD(addDays(TODAY,st.term))} включительно. Продлить нельзя: срок вышел — новая ссылка`})}
        ${fld('Контрагент',t.cpCol?`<select class="inp" id="dl-cp"><option value="">Все контрагенты</option>${cps.map(c=>`<option value="${c.id}" ${String(st.cp)===String(c.id)?'selected':''}>${esc(c.name)}</option>`).join('')}</select>`:'<div class="faint" style="padding:8px 0">У шаблона нет столбца «Контрагент»: закрепить контрагента нельзя</div>',{id:'dl-cp',hint:st.cp?'По ссылке видны только строки этого контрагента, снять фильтр нельзя. Ссылка появится в блоке «Дашборды» на его странице':''})}
        ${!st.cp?`<div class="note warn full">${ic('alert')}<span>По ссылке видны все контрагенты. Не отправляйте её клиенту: для клиента выберите его в «Контрагент».</span></div>`:''}
        <div class="fld full">${t.params.length?`<label class="check-row"><input type="checkbox" id="dl-fix" ${st.fix?'checked':''}><span>Закрепить параметры шаблона <span class="hint">иначе их выбирает тот, кто открыл ссылку</span></span></label>${st.fix?`<div class="dm-pars dl-pars">${dmParHtml(t,p)}</div>`:''}`:'<span class="faint">У шаблона нет параметров</span>'}</div>
        ${fld('Код',`<div class="row dl-code-r">${st.own?inp('dl-c',st.code,'class="inp mono" maxlength="4" autocomplete="off" spellcheck="false" style="max-width:120px"'):`<b class="mono dl-code">${esc(st.code)}</b><button type="button" class="btn sm" id="dl-re">${ic('refresh','sm')}Другой</button>`}<button type="button" class="linkbtn" id="dl-own">${st.own?'Создать случайный':'Ввести свой'}</button></div>`,{id:'dl-c',hint:'2 цифры и 2 латинские буквы в любом порядке; большие и маленькие буквы различаются, например 34df или d3F4'})}
        <label class="check-row full"><input type="checkbox" id="dl-nt" ${st.notify?'checked':''}><span>Сообщать мне об открытиях <span class="hint">в Telegram и колокольчик; иначе — только когда ссылку закрыли неверные коды и за 7 дней до конца срока</span></span></label></div>`,
      foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="dl-ok">${ic('link','sm')}Создать ссылку</button>`,
      mount(el){const q=s=>$(s,el),rd=()=>{st.name=q('#dl-n').value.trim();if(q('#dl-cp')){const v=q('#dl-cp').value;st.cp=v?(CPS.find(c=>String(c.id)===v)||{}).id??'':''}if(q('#dl-c'))st.code=q('#dl-c').value.trim();st.notify=q('#dl-nt').checked;if(st.fix){const v=dmParRead(el,t);if(v)st.p={code:t.code,v}}};
        q('#dl-t').onchange=e=>{rd();st.tpl=e.target.value;if(!dmTpl(st.tpl).cpCol)st.cp='';st.p=null;m.draw()};if(q('#dl-cp'))q('#dl-cp').onchange=()=>{rd();m.draw()};
        $$('[data-dlterm]',el).forEach(b=>b.onclick=()=>{rd();st.term=+b.dataset.dlterm;m.draw()});
        if(q('#dl-fix'))q('#dl-fix').onchange=e=>{rd();st.fix=e.target.checked;m.draw()};
        if(q('#dl-re'))q('#dl-re').onclick=()=>{rd();st.code=dlCode();m.draw()};q('#dl-own').onclick=()=>{rd();st.own=!st.own;if(!st.own)st.code=dlCode();m.draw()};
        q('#dl-ok').onclick=()=>{rd();let bad=!setErr(el,'dl-n',st.name?'':'Введите название');
          if(st.own&&!setErr(el,'dl-c',DL_CODE_RE.test(st.code)?'':'Ровно 4 знака: 2 цифры и 2 латинские буквы'))bad=true;
          let par=null;if(st.fix&&t.params.length){par=dmParRead(el,t);if(!par)bad=true}if(bad)return;
          const k={id:'dl'+Date.now().toString(36),org:ORG.id,tpl:t.code,name:st.name,by:S.me,at:nowStamp(),till:addDays(TODAY,st.term),term:st.term,slug:dmRand('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',22),
            code:st.code,codeAt:nowStamp(),par,cp:st.cp||null,notify:st.notify,revoked:null,closed:false,fails:0,lock:0,day:[],last:null};
          DM_LNK.push(k);const what=`Выдана ссылка на дашборд «${k.name}» (шаблон «${t.name}») на ${k.term} ${plural(k.term,'день','дня','дней')}${k.cp?`, только контрагент «${CPM[k.cp].name}»`:', все контрагенты'}`;
          log('org','dash',what);if(k.cp)log('cp',k.cp,`Выдана ссылка на дашборд «${k.name}»`,k.cp);dbSoon();m.close();renderPage();dlReady(k,true)}}}}})}
// Окно «Ссылка готова»: ссылка и код с копированием, совет отправить код отдельно
function dlReady(k,isNew){const t=dmTpl(k.tpl);openModal({noMax:true,render:()=>({title:isNew?'Ссылка готова':'Новый код',sub:`${esc(k.name)} · ${esc(t?t.name:k.tpl)} · до ${fmtD(k.till)}`,
  body:`<div class="kv dl-kv"><div><span class="k">Ссылка</span><span class="v">${dmCp('https://'+dlUrl(k),dlUrl(k))}</span></div><div><span class="k">Код</span><span class="v">${dmCp(k.code)}</span></div></div>
    <div class="note">${ic('info')}<span>Отправьте код отдельным сообщением: тот, у кого только ссылка, ничего не увидит. ${isNew?'':'Старый код больше ничего не открывает, браузеры с запомненным кодом снова его попросят.'}${k.cp?' Ссылка с кодом видна и на странице контрагента в блоке «Дашборды».':''}</span></div>`,
  foot:`<a class="btn" href="#/d/${esc(k.slug)}" data-dlvis>${ic('eye','sm')}Открыть как посетитель</a><button class="btn cta" data-close>Готово</button>`,mount(el,m){const a=$('[data-dlvis]',el);if(a)a.onclick=()=>m.close(true)}})})}
// Окно ссылки: состояние, срок, «Сменить код», «Отозвать», журнал открытий
function dlDlg(k){const t=dmTpl(k.tpl),adm=isAdmin(),mine=dlMine(k),cp=k.cp&&k.org===ORG.id?CPM[k.cp]:null;
  openModal({size:'wide',render:m=>{const s=dlSt(k),act=!k.revoked&&s!=='Истекла',L=DM_LLOG.filter(x=>x.link===k.id);
    return {title:esc(k.name),sub:`${pill(s,DL_ST)} ${esc(t?t.name:k.tpl)}${adm?` · ${esc(dmOrgN(k.org))}`:''}`,
      body:`${s==='Закрыта'?`<div class="note bad">${ic('lock')}<span>За сутки было ${DL_DAY} неверных кодов: ссылка закрыта. Нажмите «Сменить код» и отправьте новый код отдельно.</span></div>`:''}${!adm&&!ORG.dashOn?`<div class="note warn">${ic('lock')}<span>«Дашборды по ссылке» выключены в настройках организации: ссылка сейчас не открывается.</span></div>`:''}
        <div class="kv dl-kv">${mine?`<div><span class="k">Ссылка</span><span class="v">${dmCp('https://'+dlUrl(k),dlUrl(k))}</span></div><div><span class="k">Код</span><span class="v">${dmCp(k.code)} <span class="hint">с ${fmtDT(k.codeAt)}</span></span></div>`:`<div><span class="k">Ссылка и код</span><span class="v faint">видны только организации</span></div>`}
          <div><span class="k">Контрагент</span><span class="v">${k.cp?`${ic('lock','sm')} ${esc(cp?cp.name:'закреплён')} <span class="hint">только его строки, снять нельзя</span>`:'Все контрагенты'}</span></div>
          <div><span class="k">Параметры</span><span class="v">${t?dlPars(k,t):''}</span></div>
          <div><span class="k">Действует до</span><span class="v">${fmtD(k.till)} <span class="hint">· выдана ${fmtDT(k.at)}, ${esc(dlWho(k))}</span></span></div>
          ${k.revoked?`<div><span class="k">Отозвана</span><span class="v">${fmtDT(k.revoked.at)}, ${esc(k.revoked.adm?'администратор платформы':whoName(k.revoked.by))}</span></div>`:''}
          ${mine&&k.by===S.me&&act?`<div><span class="k">Сообщения</span><span class="v"><label class="check-row"><input type="checkbox" id="dl-ntf" ${k.notify?'checked':''}><span>Сообщать мне об открытиях</span></label></span></div>`:''}</div>
        <h3 class="dm-h">Журнал открытий <span class="faint">${L.length}</span></h3><div id="dl-lg"></div><span class="hint">Хранится 1 год. Пишутся открытия, неверные коды, смена параметра и «Обновить данные»; нажатия на диаграммы и срезы — нет.</span>`,
      foot:`<button class="btn ghost" data-close>Закрыть</button>${mine&&act?`<a class="btn" href="#/d/${esc(k.slug)}" data-dlvis>${ic('eye','sm')}Открыть как посетитель</a>`:''}${mine&&can('dmLinks')&&act?`<button class="btn" id="dl-rc">${ic('refresh','sm')}Сменить код</button>`:''}${(adm||mine&&can('dmLinks'))&&act?`<button class="btn danger" id="dl-rv">${ic('ban','sm')}Отозвать</button>`:''}`,
      mount(el){dlLogGrid($('#dl-lg',el),()=>DM_LLOG.filter(x=>x.link===k.id),'dl-log1');const q=s=>$(s,el);
        if(q('[data-dlvis]'))q('[data-dlvis]').onclick=()=>m.close(true);if(q('#dl-rc'))q('#dl-rc').onclick=()=>dlRecode(k,()=>m.draw());if(q('#dl-rv'))q('#dl-rv').onclick=()=>dlRevoke(k,()=>m.draw());
        if(q('#dl-ntf'))q('#dl-ntf').onchange=e=>{k.notify=e.target.checked;log('org','dash',`Ссылка на дашборд «${k.name}»: сообщать об открытиях — ${k.notify?'да':'нет'}`);dbSoon();toast(k.notify?'Об открытиях придёт сообщение':'Сообщений об открытиях не будет','bell')}}}}})}
function dlLogGrid(host,rows,id){grid(host,{id,audit:false,sort:{key:'at',dir:-1},size:'all',noun:['запись','записи','записей'],empty:{icon:'history',title:'Открытий пока не было',text:'Здесь появится каждое открытие ссылки и каждый неверный код.'},cols:[
  {key:'at',label:'Когда',type:'datetime',w:150,val:x=>x.at},{key:'res',label:'Итог',type:'enum',w:220,val:x=>x.res,html:x=>pill(x.res,DL_RES)},
  {key:'name',label:'Кто',type:'text',w:190,val:x=>x.name||'',html:x=>`${esc(x.name||'—')}${x.from==='cp'?'<div class="faint">со страницы контрагента</div>':''}`},
  {key:'ip',label:'Адрес IP',type:'text',w:140,val:x=>x.ip,cls:'mono'},{key:'city',label:'Город',type:'text',w:150,val:x=>[x.city,x.country].filter(Boolean).join(', ')},
  {key:'dev',label:'Устройство и браузер',type:'text',w:220,val:x=>[x.dev,x.br,x.os].filter(Boolean).join(' · ')},{key:'note',label:'Подробно',type:'text',w:220,val:x=>x.note||''}],rows})}
function dlRecode(k,done){confirmDlg({title:'Сменить код?',text:'Новый код действует сразу, старый больше ничего не открывает. Браузеры с запомненным кодом снова его попросят. Если ссылка закрыта неверными кодами — она откроется.',ok:'Сменить код',
  run:()=>{Object.assign(k,{code:dlCode(),codeAt:nowStamp(),closed:false,fails:0,lock:0,day:[]});log('org','dash',`Ссылка на дашборд «${k.name}»: код изменён`);dbSoon();renderPage();done&&done();dlReady(k,false)}})}
function dlRevoke(k,done){const oth=isAdmin()&&k.org!==ORG.id;confirmDlg({title:'Отозвать ссылку?',text:`Ссылка «${esc(k.name)}» перестанет открываться сразу и навсегда${k.cp?' и пропадёт со страницы контрагента':''}${oth?`; организация «${esc(dmOrgN(k.org))}» увидит, что её отозвал администратор платформы`:''}. Понадобится снова — выдайте новую.`,ok:'Отозвать',danger:true,
  run:()=>{k.revoked={at:nowStamp(),by:S.me,adm:isAdmin()};const w=`Отозвана ссылка на дашборд «${k.name}»`;if(isAdmin())pdLog('Витрина данных: '+w+` организации «${dmOrgN(k.org)}»`,'dm');else{log('org','dash',w);if(k.cp)log('cp',k.cp,w,k.cp)}dbSoon();renderPage();done&&done();toast('Ссылка отозвана','ban')}})}

/* Сообщения: выдавшему и владельцам — ссылку закрыли неверные коды, до конца срока 7 дней; выдавшему — открытие, если он просил */
function dlTell(k,tplKey,kind,vars,key,onlyBy){if(typeof subOwners!=='function')return;const t=dmTpl(k.tpl),txt=subTpl(tplKey,Object.assign({организация:dmOrgN(k.org),название:k.name,шаблон:t?t.name:k.tpl,дата:fmtD(k.till)},vars));
  const by=k.org===ORG.id?EM[k.by]:null,to=[...new Set([by,...(onlyBy?[]:subOwners(k.org))].filter(u=>u&&u.active!==false))];
  to.forEach(u=>{if(typeof tgSvc==='function')tgSvc(tgOf(u),kind,{org:dmOrgN(k.org)});if(typeof bellPut==='function'&&EMP.includes(u))bellPut(u.id,{kind:'other',ev:'dm_link',open:{k:'dm_link',id:k.id},text:txt,key})})}
function dlDaily(){let n=0;DM_LNK.forEach(k=>{if(k.soon||k.term<=7||!dlLive(k))return;const d=diffDays(k.till,TODAY);if(d<1||d>7)return;k.soon=TODAY;n++;dlTell(k,'tgDlSoon','Ссылка на дашборд истекает',{дней:d},'dlSoon:'+k.id)});if(n)dbSoon()}
function dlBellGo(o){const k=DM_LNK.find(x=>x.id===o.id);if(!k)return toast('Запись удалена или больше вам не доступна','alert');go('dm','lnk');dlDlg(k)}

/* Журнал: время, итог, адрес IP, город, браузер, система, устройство, имя (вопрос 7); в прототипе адрес и город — образец, в продукте — из заголовков хостинга */
function dlVisitor(){let ip=store.get('dl.ip.me','');if(!ip){ip=`212.42.${100+Math.floor(Math.random()*20)}.${2+Math.floor(Math.random()*250)}`;store.set('dl.ip.me',ip)}const u=navigator.userAgent||'',d=pgDev().split(' · ');
  return {ip,city:'Бишкек',country:'Кыргызстан',dev:d[0],br:d[1]||'',os:/Windows/.test(u)?'Windows':/Android/.test(u)?'Android':/iPhone|iPad|iOS/.test(u)?'iOS':/Mac OS/.test(u)?'macOS':/Linux/.test(u)?'Linux':''}}
function dlLog(k,res,o={}){const x=Object.assign({id:'ll'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),at:nowStamp(),link:k?k.id:null,org:k?k.org:null,res},dlVisitor(),o);DM_LLOG.unshift(x);dbSoon();return x}

/* Страница по ссылке (прототип: #/d/<22 знака>, поверх программы): код и имя → дашборд, который видел бы сотрудник с областью «Все контрагенты» */
const DLP={open:null,back:'',V:null};
const dlMem=()=>{const m=store.get('dlmem',{});return m&&typeof m==='object'?m:{}};
const dlIpLeft=()=>{const now=Date.now(),a=(store.get('dl.ipfail',[])||[]).filter(t=>now-t<DL_IPMS);store.set('dl.ipfail',a);return a};
function dlRoute(){const m=location.hash.match(/^#\/d\/([A-Za-z0-9]{22})\/?$/);if(!m){if(DLP.open)dlHide();return false}dlShow(m[1]);return true}
{const pr=pubRoute;pubRoute=function(){return dlRoute()||pr()}}
function dlShow(slug){let el=$('#dlpub');if(!el){el=document.createElement('div');el.id='dlpub';el.className='dd-ov dl-pub';el.setAttribute('role','dialog');el.setAttribute('aria-modal','true');el.setAttribute('aria-label','Дашборд по ссылке');document.body.append(el)}
  if(!DLP.open)DLP.back=S.mod?'#'+S.mod+(S.tab?'.'+S.tab:''):'#home';DLP.open=slug;DLP.p=null;el.hidden=false;document.body.classList.add('dd-ov-on');dlDraw()}
function dlHide(){const el=$('#dlpub');if(el){el.hidden=true;el.innerHTML=''}if(DLP.V)DD_LIVE.delete(DLP.V);DLP.V=null;DLP.open=null;document.body.classList.remove('dd-ov-on','dd-fs-on')}
function dlClose(){const b=DLP.back||'#home';dlHide();DLP.back='';if(location.hash!==b)location.hash=b;else route();refreshAll()}
function dlDraw(){const el=$('#dlpub');if(!el||!DLP.open)return;const slug=DLP.open,k=DM_LNK.find(x=>x.slug===slug)||null,mem=dlMem()[slug],t=k&&dmTpl(k.tpl);
  const bar=`<div class="dl-bar"><span class="dl-proto">${ic('eye','sm')}<span>Прототип: страница, которую человек откроет по ссылке</span></span><span class="dl-url">${ic('lock','sm')}<span class="mono">${esc(DL_HOST+slug)}</span></span><button type="button" class="btn sm" id="dl-x">${ic('x','sm')}Вернуться в программу</button></div>`;
  const brand=`<div class="pub-brand">${ic('book')}<b>Buhuchet.kg</b></div>`,gate=(h,p,form='')=>`<div class="dl-gate">${brand}<h1>${h}</h1>${p?`<p class="muted">${p}</p>`:''}${form}</div>`;
  const ok=k&&mem&&mem.code===k.code&&mem.until>Date.now()&&dlLive(k);let main;
  if(ok){const broken=!dlOrgOn(k.org)||typeof subClosed==='function'&&!!subClosed(k.org)||!t||t.state==='Отключён'||t.state==='Сломан'||!ddHas(t);
    if(broken)main=gate('Ссылка временно не работает','Обратитесь к тому, кто дал вам ссылку.');
    else{const p=k.par||(DLP.p&&DLP.p.code===t.code?DLP.p.v:(()=>{const o={};t.params.forEach(x=>{o[x.k]=dmDef(x.def)});return o})());DLP.p={code:t.code,v:p};
      main=`<div class="dl-body"><header class="dl-h"><div class="pub-org"><span class="pub-logo">${esc(initials(dmOrgN(k.org).replace(/^(ОсОО|ИП|ОАО|ЗАО)\s+/,'').replace(/[«»"]/g,'')))}</span><b>${esc(dmOrgN(k.org))}</b></div><span class="grow"></span><span class="hint">${esc(mem.name)} · до ${fmtD(k.till)}</span><button type="button" class="btn sm ghost" id="dl-out">Выйти</button></header>
        <h1 class="dl-t">${esc(t.name)}</h1>${k.cp?`<div class="hint">${ic('lock','sm')} Только контрагент: ${esc(dlCpName(k))}</div>`:''}
        ${!k.par&&t.params.length?`<div class="box dm-q"><div class="dm-pars">${dmParHtml(t,p)}<button class="btn" id="dl-go">${ic('play','sm')}Показать</button></div></div>`:''}<div class="dd-h" id="dl-dd"></div>
        <p class="hint dl-foot">Открытие записано в журнал организации «${esc(dmOrgN(k.org))}». Только просмотр: изменить дашборд или выгрузить данные по ссылке нельзя.</p></div>`}}
  else{const ipf=dlIpLeft();
    if(ipf.length>=DL_IP)main=gate('Слишком много неверных кодов',`С вашего адреса было ${DL_IP} неверных кода за час. Попробуйте снова через час.`);
    else if(k&&k.lock>Date.now())main=gate('Ввод кода временно закрыт',`Было ${DL_TRY} неверных кодов подряд. Попробуйте снова после ${pgHm(k.lock)}.`);
    else if(k&&k.closed&&mem&&mem.code===k.code)main=gate('Ссылка закрыта','Было много неверных кодов. Попросите новый код у того, кто дал вам ссылку.');
    else main=gate('Дашборд по ссылке','Введите код, который вам прислали отдельным сообщением, и ваше имя.',`<form class="form dl-form" id="dl-f" autocomplete="off" novalidate>${fld('Код',`<input class="inp mono dl-in" id="dl-k" maxlength="4" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="text" aria-describedby="dl-kh">`,{req:true,id:'dl-k',hint:'2 цифры и 2 латинские буквы, большие и маленькие буквы различаются'})}
      ${fld('Как вас зовут',`<input class="inp" id="dl-nm" maxlength="60" autocomplete="name" value="${esc(mem&&mem.name||'')}">`,{req:true,id:'dl-nm'})}
      <button class="btn cta" type="submit">${ic('eye','sm')}Открыть</button><p class="hint">${ic('info','sm')} Открытие записывается в журнал организации, которая дала вам ссылку: время, адрес IP, город, браузер, устройство и ваше имя.</p></form>`)}
  el.innerHTML=`${bar}<div class="dl-page">${main}</div>`;$('#dl-x',el).onclick=dlClose;
  const f=$('#dl-f',el);if(f){f.onsubmit=e=>{e.preventDefault();dlSubmit(k,slug,f)};setTimeout(()=>{const i=$('#dl-k',el);if(i)i.focus()},50)}
  const out=$('#dl-out',el);if(out)out.onclick=()=>{const m=dlMem();delete m[slug];store.set('dlmem',m);dlDraw()};
  const host=$('#dl-dd',el);if(host){const p=DLP.p.v;if(DLP.V)DD_LIVE.delete(DLP.V);
    DLP.V=ddMount(host,{t,mode:'link',dash:t.dash,p,cp:k.cp,cpName:dlCpName(k),run:q=>ddRunAll(t,q,k.org),onRefresh:()=>dlLog(k,'Обновить данные',{name:mem.name})});
    const g=$('#dl-go',el);if(g)g.onclick=()=>{const v=dmParRead(el,t);if(!v)return;const ch=t.params.filter(x=>String(v[x.k]??'')!==String(p[x.k]??'')).map(x=>`${x.label}: ${v[x.k]??'—'}`);DLP.p={code:t.code,v};if(ch.length)dlLog(k,'Смена параметра',{name:mem.name,note:ch.join(', ')});dlDraw()}}}
const dlCpName=k=>{if(!k.cp)return '';const c=k.org===ORG.id?CPM[k.cp]:null;return c?c.name:'контрагент организации'};
function dlSubmit(k,slug,f){const code=$('#dl-k',f).value.trim(),name=$('#dl-nm',f).value.trim().replace(/\s+/g,' ');
  if(!setErr(f,'dl-k',code?'':'Введите код')|!setErr(f,'dl-nm',name?'':'Введите имя: оно попадёт в журнал'))return;
  const ipf=dlIpLeft();if(ipf.length>=DL_IP){dlDraw();return}
  if(!k||k.code!==code){if(k){k.fails=(k.fails||0)+1;const now=Date.now();k.day=(k.day||[]).filter(x=>now-x<864e5);k.day.push(now);dlLog(k,'Неверный код',{name,note:`Попытка ${k.fails} подряд`});
      if(k.day.length>=DL_DAY&&!k.closed){k.closed=true;k.fails=0;dlLog(k,'Закрыто после неверных кодов',{name,note:`${DL_DAY} неверных кодов за сутки`});log('org','dash',`Ссылка на дашборд «${k.name}» закрыта: ${DL_DAY} неверных кодов за сутки`);dlTell(k,'tgDlClosed','Ссылка на дашборд закрыта',{попыток:DL_DAY},'dlClosed:'+k.id+':'+TODAY)}
      else if(k.fails>=DL_TRY){k.fails=0;k.lock=Date.now()+DL_LOCK}}
    ipf.push(Date.now());store.set('dl.ipfail',ipf);dbSoon();
    if(ipf.length>=DL_IP||k&&(k.lock>Date.now()||k.closed)){if(k&&k.closed){const m=dlMem();m[slug]={code:k.code,until:0,name};store.set('dlmem',m)}dlDraw();return}
    setErr(f,'dl-k',`Неверный код. Осталось попыток с вашего адреса: ${DL_IP-ipf.length}`);$('#dl-k',f).select();return}
  if(!dlLive(k)){dlLog(k,'Ссылка отозвана или истекла',{name});setErr(f,'dl-k','Ссылка больше не действует: попросите новую у того, кто её дал');return}
  k.fails=0;const m=dlMem();m[slug]={code,until:Date.now()+DL_KEEP,name};store.set('dlmem',m);const x=dlLog(k,'Открыто',{name});k.last={at:x.at,ip:x.ip,name};
  if(k.notify)dlTell(k,'tgDlOpened','Открыт дашборд по ссылке',{имя:name,устройство:[x.dev,x.br].join(', '),город:x.city,время:fmtDT(x.at)},'dlOpen:'+x.id,true);dbSoon();dlDraw()}

/* Блок «Дашборды» на странице контрагента (идея 7, решение заказчика 11.12.2026): действующие ссылки с закреплённым этим контрагентом;
   «Открыть» — прямо в блоке без второго кода (страница уже открыта по коду из 6 цифр), «На весь экран», «Открыть отдельно» — ссылка и её код */
const dlForCp=c=>ORG.dashOn?DM_LNK.filter(k=>k.org===ORG.id&&k.cp===c.id&&dlLive(k)&&ddHas(dmTpl(k.tpl))&&dmTpl(k.tpl).state==='Опубликован'):[];
function dlCpSec(c){const L=dlForCp(c);if(!L.length)return '';
  return pubSec('dash','Дашборды',`${L.length} ${plural(L.length,'дашборд','дашборда','дашбордов')}`,`<div class="pub-list dl-cpl">${L.map(k=>{const t=dmTpl(k.tpl),o=PUB.dl===k.id;
    return `<div class="dl-cpi${o?' open':''}"><div class="pub-r1"><span class="grow"><b>${esc(t.name)}</b><br><span class="hint">${esc(k.name)} · действует до ${fmtD(k.till)}</span></span></div>
      <div class="row dl-cpb"><button type="button" class="btn sm${o?' on':''}" data-dlo="${k.id}" aria-expanded="${o}">${ic(o?'up':'eye','sm')}${o?'Свернуть':'Открыть'}</button><button type="button" class="btn sm" data-dlf="${k.id}">${ic('maximize','sm')}На весь экран</button>
        <a class="btn sm" href="#/d/${esc(k.slug)}" title="Отдельная ссылка: на другом устройстве её откроет код">${ic('link','sm')}Открыть отдельно</a><span class="hint">код ${dmCp(k.code)}</span></div>
      ${o?`<div class="dl-cph" data-dlh="${k.id}"></div>`:''}</div>`}).join('')}</div>`,{fold:true,q:'Отчёты-дашборды, которые бухгалтер выдал вам по ссылке. Срезы и фильтры работают; изменить дашборд нельзя.'})}
function dlCpMount(fs){const id=PUB.dl,h=id&&$(`#pub [data-dlh="${id}"]`);if(!h)return;const k=DM_LNK.find(x=>x.id===id),t=k&&dmTpl(k.tpl),c=k&&CPM[k.cp];if(!t||!c)return;const p=k.par||(()=>{const o={};t.params.forEach(x=>{o[x.k]=dmDef(x.def)});return o})();
  const V=ddMount(h,{t,mode:'cp',dash:t.dash,p,cp:k.cp,cpName:c.name,run:q=>ddRunAll(t,q,k.org),onRefresh:()=>dlLog(k,'Обновить данные',{name:c.name,from:'cp'})});if(fs){V.fs=true;document.body.classList.add('dd-fs-on');ddDraw(V)}}
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('#pub [data-dlo],#pub [data-dlf]');if(!b)return;const id=b.dataset.dlo||b.dataset.dlf,fs=!!b.dataset.dlf,k=DM_LNK.find(x=>x.id===id);if(!k)return;
  if(PUB.dl===id&&!fs){PUB.dl=null;pubSecDraw('dash');return}const was=PUB.dl===id;PUB.dl=id;if(!was){const c=CPM[k.cp];const x=dlLog(k,'Открыто',{name:c?c.name:'',from:'cp',note:'Со страницы контрагента'});k.last={at:x.at,ip:x.ip,name:c?c.name:''};if(k.notify)dlTell(k,'tgDlOpened','Открыт дашборд по ссылке',{имя:(c?c.name:'')+' (страница контрагента)',устройство:[x.dev,x.br].join(', '),город:x.city,время:fmtDT(x.at)},'dlOpen:'+x.id,true)}
  pubSecDraw('dash');dlCpMount(fs)});
{const pd=pubDraw;pubDraw=function(keep){pd(keep);if(PUB.dl)dlCpMount()};const ps=pubSecDraw;pubSecDraw=function(k){ps(k);if(k==='dash'&&PUB.dl)dlCpMount()};const ph=pubHide;pubHide=function(){PUB.dl=null;ph()}}

/* «Моя организация» → «Настройки»: выключатель «Дашборды по ссылке» (вопрос 10): сначала выключен, включает владелец, пишется в историю организации */
function dlBox(){const own=me()&&me().role==='owner',n=DM_LNK.filter(k=>k.org===ORG.id&&dlLive(k)).length;
  return `<div class="box" id="org-dl"><h3>Дашборды по ссылке</h3><label class="check-row"><input type="checkbox" class="sw" id="st-dl" ${ORG.dashOn?'checked':''} ${own&&!dmDemo()?'':'disabled'}><span class="grow"><b>Показывать дашборды «Витрины данных» по ссылке с кодом</b> ${tipI('Ссылки выдают в «Витрина данных» → «Ссылки» сотрудники с правом «Выдавать ссылки на дашборды». Человек открывает ссылку без входа, вводит код из 2 цифр и 2 букв и своё имя; каждое открытие пишется в журнал. Пока выключено, выдать ссылку нельзя, а выданные не открываются и пропадают со страниц контрагентов; после включения снова работают.')}<div class="hint">${dmDemo()?'В демо-версии ссылки не выдаются':own?'Включает и выключает только владелец':'Включает и выключает владелец организации'}${n?` · действующих ссылок: ${n}`:''}</div></span></label></div>`}
function dlMount(body){const x=$('#st-dl',body);if(!x)return;x.onchange=()=>{if(!(me()&&me().role==='owner')){x.checked=!!ORG.dashOn;return}
  const set=on=>{ORG.dashOn=on;log('org','dash',`Дашборды по ссылке: ${on?'включены':'выключены'}`);dbSoon();renderPage();toast(on?'Дашборды по ссылке включены':'Дашборды по ссылке выключены: ссылки не открываются','link')};
  const n=DM_LNK.filter(k=>k.org===ORG.id&&dlLive(k)).length;
  if(!x.checked&&n){x.checked=true;confirmDlg({title:'Выключить дашборды по ссылке?',text:`Действующих ссылок: ${n}. Они перестанут открываться и пропадут со страниц контрагентов, пока доступ снова не включат; отзывать их не нужно.`,ok:'Выключить',danger:true,run:()=>set(false)});return}
  set(x.checked)}}
