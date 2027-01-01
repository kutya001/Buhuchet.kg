'use strict';
// Одобрение изменений ИИ прямо в чате (доработки 27.12.2026, П1), метка тестового стенда (П2) и кнопка «Как подключить: видео» (П3).
// Окно рисует сама программа Claude, поэтому здесь оно показано примером; проверки, запись и журнал — настоящие, те же, что у «Принять» на сайте.
/* ═════════════ Одобрение в чате ═════════════ */
const AIW_ROWS=20,AIW_TEXT=30000;// карточка прокручивается: запрос шаблона и новость видны целиком
// Вид примера — только на экране, в данные не пишется: test — как на тестовом стенде, win — умеет ли программа показывать окно
const AIV={test:false,win:true};
const AI_URL_TEST='https://test.buhuchet.kg/api/mcp';
const aiSrv=()=>AIV.test?'Buhuchet.kg ТЕСТ':'Buhuchet.kg',aiUrl=()=>AIV.test?AI_URL_TEST:AI_URL;
const aiTestTag=()=>AIV.test?`<span class="pill sm yellow">${ic('alert')}Тестовый стенд</span>`:'';
// Название сервера в шагах подключения; адрес (маленькими буквами) не трогаем
const aiSrvIn=h=>AIV.test?String(h).replace(/Buhuchet\.kg/g,'Buhuchet.kg ТЕСТ').replace(/buhuchet\.kg\/api/g,'test.buhuchet.kg/api'):h;
const aiChatOn=()=>isAdmin()?AI_PLAT.chat!==0:ORG.aiChat!==0;
const aiPropNo=p=>String(p.id).replace(/\D/g,'');
// Виды, которые одобряют только на сайте: нужна форма, второй шаг или готовый вид
const AI_SITE={cp_fee:'Стоимость обслуживания одобряют только на сайте',msg:'Сообщение клиенту проходит два шага на сайте',cp_new:'Нового контрагента заводят в форме на сайте',dict:'Правку справочника одобряют только на сайте',art:'Правку статьи одобряют на сайте: там виден её готовый вид'};
const aiWinRows=p=>{const D=aiRowDef(p);return p.rows.map((r,i)=>i).filter(i=>{const r=p.rows[i];return !r.ok&&!r.skip&&!D.why(r,p)&&!(D.need&&D.need(r))})};
// Почему предложение одобряют на сайте; пусто — можно окном в чате
function aiSiteWhy(p){if(AI_SITE[p.kind])return AI_SITE[p.kind];if(!aiChatOn())return isAdmin()?'Одобрение в чате выключено в «ИИ» → «Доступы»':'Владелец организации выключил одобрение в чате';
  if(!AIV.win)return 'Эта программа не умеет показывать кнопки одобрения';const L=p.rows.filter(r=>!r.ok&&!r.skip);if(L.length>AIW_ROWS)return `Больше ${AIW_ROWS} строк одобряют на сайте`;
  const ids=aiWinRows(p),D=aiRowDef(p);if(!ids.length)return D.need&&L.some(r=>D.need(r))?`На сайте: ${D.need(L.find(r=>D.need(r))).w}`:L.length&&D.why(L[0],p)||'Строки уже изменились';
  return ids.reduce((n,i)=>n+aiWinTxt(p,i).length,0)>AIW_TEXT?'Список не помещается в карточку целиком':''}
const AI_HID=/телефон|почт|e-?mail|whatsapp/i;
function aiWinTxt(p,i){const D=aiRowDef(p),r=p.rows[i];if(D.win)return D.win(r);const c=D.cells(r,p).map(x=>String(x??'')),b=D.head.findIndex(h=>/^(Было|Был|Сейчас)/.test(h));
  if(b<0||b+1>=c.length)return c.filter(Boolean).join(' · ');// Прежний телефон и почту ИИ не получает: в чате видно только новое значение, на сайте — оба
  if(b&&AI_HID.test(c[b-1])&&/[\d@]/.test(c[b]))c[b]='прежнее значение скрыто';return [`${c.slice(0,b).join(', ')}: ${c[b]} → ${c[b+1]}`,...c.slice(b+2)].filter(Boolean).join(' · ')}
const AIW_T={sum:'записать суммы',kpi:'внести показатели',task:'создать задачи',cmt:'добавить комментарий',cp_edit:'изменить данные контрагента',cp_tax:'изменить налоговые данные',cp_resp:'сменить ответственного',cp_types:'изменить виды отчётов',cp_pause:'изменить обслуживание',rep_work:'изменить статус отчёта',rep_done:'отметить «Сдан»',rep_none:'отметить «Не требуется»',rep_due:'изменить срок отчёта',rep_resp:'сменить ответственного за отчёт',rep_make:'создать отчёт',rq:'ответить на запрос',lead:'записать заметку к заявке',news:'сохранить черновик новости',cast:'отправить рассылку в Telegram'};

/* Показ окна: какие строки, кому и через какое подключение. Ответ принимается один раз и только от того же человека и подключения */
function aiWinNew(p){const c=aiConnOf(S.me);return {p:p.id,uid:S.me,conn:c?c.id:'',ids:aiWinRows(p),n:p.kind==='cast'?tgCastCount(p.rows[0].to):null,used:false}}
function aiWinWhy(w){const p=AI_PROPS.find(x=>x.id===w.p),c=aiConnOf(S.me);return w.used?'Ответ уже получен: второй раз ничего не записывается':!p||w.uid!==S.me||p.uid!==S.me?'Одобрить может только тот, кому показали окно':!c||c.id!==w.conn?'Подключение другое или отключено: попросите показать предложение снова':aiWhy(me())||(!aiChatOn()?'Одобрение в чате выключено':aiPropSt(p)!=='wait'?'Предложение уже закрыто':aiPropWhy(p))}
// Ответ окна: on — отмеченные строки. Всё проверяется заново в момент записи
function aiWinYes(w,on){const no=t=>({t:`Ничего не записано. ${t}.`,no:1}),y=aiWinWhy(w);if(y)return no(y);const p=AI_PROPS.find(x=>x.id===w.p),D=aiRowDef(p),L=on.filter(i=>w.ids.includes(i));
  if(!w.ids.length)return no(aiSiteWhy(p)||'Строки уже изменились');if(!L.length)return aiWinNo(w);
  if(p.kind==='cast'&&tgCastCount(p.rows[0].to)!==w.n){w.used=true;return {again:1,t:`Число получателей изменилось: было ${w.n}, стало ${tgCastCount(p.rows[0].to)}. Ничего не отправлено, показываю окно заново.`}}
  // Ведомость или выплата изменились после показа: ничего не записывается, показывается новая (доработки 01.01.2027, П14)
  const rd=D.redo&&D.redo(p.rows[w.ids[0]]);if(rd){w.used=true;aiPropRej(p,'Данные изменились после показа');const q=aiPropNew(...rd.prop,{note:p.note||''});return {again:1,p:q,t:rd.t}}
  const bad=L.map(i=>({i,w:D.why(p.rows[i],p)})).filter(x=>x.w);w.used=true;
  const n=aiPropApply(p,L,false,true),late=L.filter(i=>!p.rows[i].ok&&!bad.some(b=>b.i===i)).length,name=i=>aiWinTxt(p,i).slice(0,90);
  const x=[...bad.map(b=>`Не записано: ${name(b.i)}. Причина: ${b.w}`),late?`Ждут до завтра строк: ${late}. ${aiLimTxt()}`:'',p.rows.some(r=>!r.ok&&!r.skip)&&!late&&p.st==='wait'?`Остались строки, которые дополняют на сайте: ${p.rows.filter(r=>!r.ok&&!r.skip).length}`:''].filter(Boolean).join('. ');
  if(!n)return {no:1,t:'Ничего не записано.',x};
  return {t:p.kind==='cast'?`Рассылка поставлена в очередь, получателей: ${w.n}.`:D.done?D.done(p.rows[L[0]]):`Записано: ${n}.`,x,links:[D.next&&D.next(p.rows[L[0]]),{l:'Посмотреть, что изменено',o:{k:'prop',id:p.id}}].filter(Boolean)}}
function aiWinNo(w){const y=aiWinWhy(w);if(y)return {no:1,t:`Ничего не записано. ${y}.`};w.used=true;const p=AI_PROPS.find(x=>x.id===w.p);aiPropRej(p,'Отказ в чате');return {t:`Предложение № ${aiPropNo(p)} отклонено, ничего не записано.`}}

/* Окно Claude (пример). Подписи кнопок рисует сама программа, поэтому здесь они условные */
function aiWinDlg(p,done){const w=aiWinNew(p),D=aiRowDef(p),cast=p.kind==='cast',off=new Set();let fin=false;const end=r=>{fin=true;m.close();refreshAll();done(r)};
  const m=openModal({size:'mid',kb:'aiWin',noMax:true,onClose(){if(!fin){fin=true;done({t:`Ответа нет, поэтому ничего не записано. Предложение № ${aiPropNo(p)} ждёт до ${fmtD(aiPropTill(p))}.`,links:[{l:'Показать карточку ещё раз',o:{k:'say',ask:'show',q:`Покажи предложение № ${aiPropNo(p)}`}},{l:'Открыть «Предложение от ИИ»',o:{k:'prop',id:p.id}}]})}},render:()=>({title:'Пример: карточка в Claude',sub:'Так программа спрашивает разрешение прямо в чате',body:`<div class="cl aiw"><div class="cl-card"><b class="aiw-t">${AIV.test?'ТЕСТ. ':''}${aiSrv()}: ${esc(AIW_T[p.kind]||p.title)}</b>
      <p>${esc(p.title)}${D.htm?'':` · ${cast?`получателей: ${w.n}`:`строк: ${w.ids.length}`}`}</p>${p.note?`<p>${esc(p.note)}</p>`:''}
      ${D.htm?D.htm(p):cast||D.win?`<div class="aiw-x">${esc(aiWinTxt(p,w.ids[0]))}</div>`:`<div class="aiw-l">${w.ids.map(i=>`<label class="aiw-r"><input type="checkbox" class="ck" data-aiw="${i}" ${off.has(i)?'':'checked'}><span>${esc(aiWinTxt(p,i))}</span></label>`).join('')}</div>`}
      <div class="row aiw-f"><button type="button" class="btn" id="aw-no">Отклонить</button><button type="button" class="btn cl-b" id="aw-ok">Одобрить</button></div></div></div>
      <div class="note">${ic('info')}<span>Иногда ${AI_NAME} показывает вместо карточки своё окно, подписи кнопок в нём другие. Нажали «Одобрить» — ${cast?'сообщение уйдёт один раз':'отмеченные строки запишутся, остальные отклонятся'}. Ничего не нажали — предложение подождёт ${AI_PROP_DAYS} дней.</span></div>`,
    foot:'<div class="grow"></div><button class="btn ghost" data-close>Закрыть без ответа</button>',
    mount(el){$$('[data-aiw]',el).forEach(b=>b.onchange=()=>b.checked?off.delete(+b.dataset.aiw):off.add(+b.dataset.aiw));$('#aw-no',el).onclick=()=>end(aiWinNo(w));$('#aw-ok',el).onclick=()=>end(aiWinYes(w,w.ids.filter(i=>!off.has(i))))}})});return m}

/* Действие «Показать предложение»: по номеру или последнее ждущее. Словом «окей» ничего не записывается — окно показывается снова */
const AI_SHOW={sec:'',q:'Показать предложение',run(x){const t=String(x.text||''),no=(/(?:№|номер|предложени\S*)\s*(\d+)/i.exec(t)||[])[1],L=aiWaitList();let p=no?L.find(y=>aiPropNo(y)===no):L[0];{const D=p&&aiRowDef(p),r=D&&D.redo&&p.rows[0]&&!p.rows[0].ok&&!aiPropWhy(p)&&D.redo(p.rows[0]);if(r){aiPropRej(p,'Данные изменились после показа');p=aiPropNew(...r.prop,{note:p.note||''})}}
  if(!p)return {args:t,rows:[],n:0,t:no?`Предложения № ${no} среди ждущих нет: оно записано, отклонено или срок вышел.`:'Ждущих предложений нет.'};
  const s=aiSiteWhy(p);return {args:`Предложение № ${aiPropNo(p)}`,rows:[],n:1,p:s?null:p,t:s?`Предложение № ${aiPropNo(p)}: ${p.title}. ${s}.`:`Показываю предложение № ${aiPropNo(p)} ещё раз. Одобряет только кнопка в карточке, словом «окей» ничего не записывается.`,links:s?[{l:p.kind==='msg'?'Открыть «Сообщение клиенту»':'Открыть «Предложение от ИИ»',o:{k:'prop',id:p.id},cta:1}]:null}}};
const AI_OKEY=/^(ок|окей|окay|okay|ok|да|давай|хорошо|согласен|согласна|одобряю|подтверждаю|записывай|отправляй)([ ,.!]|$)|(покажи|открой).*предложени/;

/* Переключатель «Одобрять изменения прямо в чате»: у владельца и у администратора платформы, сначала включён */
const aiChatHtml=()=>`<label class="check-row"><input type="checkbox" class="sw" id="ai-chat" ${aiChatOn()?'checked':''}><span class="grow"><b>Одобрять изменения прямо в чате</b><div class="hint">${isAdmin()?'Ответы на запросы, заметки, черновики новостей, статей и шаблонов «Витрины данных» одобряются карточкой с кнопками в чате Claude, рассылка отправляется ею же. Правка справочников и опубликованных статей — только на сайте':'Claude покажет карточку со строками и кнопкой одобрения. Стоимость обслуживания, сообщения клиентам, новые контрагенты, «Сдан» с обязательным файлом и больше 20 строк — только на сайте'}. Выключено — всё одобряется на сайте</div></span></label>`;
function aiChatMount(body){const x=$('#ai-chat',body);if(!x)return;x.onchange=()=>{const on=x.checked,t=`Одобрение изменений ИИ в чате: ${on?'включено':'выключено'}`;if(isAdmin()){on?delete AI_PLAT.chat:AI_PLAT.chat=0;pdLog(t,'ai')}else{if(!aiOwner()){x.checked=!on;return}on?delete ORG.aiChat:ORG.aiChat=0;log('org','ai',t)}
  dbSoon();toast(on?'Изменения можно одобрять в чате':'Изменения одобряются только на сайте')}}
// Вид примера: в прототипе показывает, как всё выглядит на стенде и в программе без кнопок
const aiViewHtml=()=>`<div class="aiv"><span class="hint">Показать пример как:</span><label class="row"><input type="checkbox" class="ck" data-aiv="test" ${AIV.test?'checked':''}>на тестовом стенде</label><label class="row"><input type="checkbox" class="ck" data-aiv="win" ${AIV.win?'':'checked'}>в программе без кнопок</label></div>`;
const aiViewBind=(el,done)=>$$('[data-aiv]',el).forEach(b=>b.onchange=()=>{AIV[b.dataset.aiv]=b.dataset.aiv==='win'?!b.checked:b.checked;done()});

/* ── П3. «Как подключить: видео»: работает и при выключенном ИИ ── */
const aiVidHtml=()=>`<div class="row ai-vid">${vidLive(vidById('vd-claude'))?`<button type="button" class="btn sm" data-vopen="vd-claude">${ic('pl','sm')}Как подключить: видео</button>`:''}<button type="button" class="linkbtn" data-aiart>${ic('book','sm')}Статья «Подключение ИИ»</button></div>`;
document.addEventListener('click',e=>{const b=e.target.closest('[data-aiart]');if(!b)return;const a=KB_ARTS.find(x=>x.id==='a_ai');if(a)kbArtDlg(a)});
