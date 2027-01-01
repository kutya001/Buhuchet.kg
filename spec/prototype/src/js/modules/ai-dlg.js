'use strict';
// Предложения от ИИ (доработки 25.12.2026, П6) и сообщение клиенту в два шага (П11). Запись меняется только здесь, на стороне платформы:
// «Принять» ещё раз проверяет право, доступ раздела и то, что запись с тех пор не изменили. Второе нажатие ничего не меняет.
/* ═════════════ Предложение от ИИ ═════════════ */
const AI_KIND={sum:{t:'Суммы к уплате',i:'coins',sec:'rep'},kpi:{t:'Показатели за месяц',i:'gauge',sec:'kpi'},task:{t:'Новые задачи',i:'task',sec:'tasks'},cmt:{t:'Комментарии к задачам',i:'chat',sec:'tasks'},msg:{t:'Сообщение клиенту',i:'tg',sec:'msg'},
  rq:{t:'Ответ на запрос',i:'msg',sec:'reqs',adm:1},lead:{t:'Заметка к заявке',i:'user',sec:'leads',adm:1},news:{t:'Черновик новости',i:'edit',sec:'kb',adm:1},dict:{t:'Правка справочника',i:'book',sec:'dicts',adm:1}};
const aiPropSt=p=>p.st==='wait'&&aiDays(p.at)>=AI_PROP_DAYS?'exp':p.st;
const AI_PST={wait:'Ждёт ответа',done:'Принято',rej:'Отклонено',exp:'Срок вышел'},AI_PSC={'Ждёт ответа':['yellow','hourglass'],'Принято':['green','check'],'Отклонено':['gray','x'],'Срок вышел':['orange','clock']};
const aiWaitList=()=>AI_PROPS.filter(p=>p.uid===S.me&&(p.uid==='admin'||p.org===ORG.id)&&aiPropSt(p)==='wait');
const aiPropTill=p=>addDays(p.at.slice(0,10),AI_PROP_DAYS);
const aiWaitTxt=p=>p.kind==='msg'&&p.rows.some(r=>!r.off&&r.st==='ok')?'Текст принят, осталось отправить клиенту':`Предложение от ИИ: ${AI_KIND[p.kind].t.toLowerCase()} · до ${fmtD(aiPropTill(p))}`;
const aiVia=run=>{const n=HIST.length,r=run();for(let i=n;i<HIST.length;i++)HIST[i].via='ai';return r};

/* Строка предложения: что было сейчас, почему её нельзя принять, как записать */
const aiRepOf=r=>REPORTS.find(x=>x.id===r.r),aiSame=(a,b)=>(a==null?null:a)===(b==null?null:b);
const aiMoney=v=>v==null?'не указана':som(v);
const AI_ROW={
  sum:{head:['Контрагент','Отчёт','Было','Станет'],
    cells:r=>{const x=aiRepOf(r);return x?[CPM[x.cp].name,`${repTitle(x)}, ${x.phuman}`,aiMoney(r.was),som(r.to)]:['—','Отчёт удалён',aiMoney(r.was),som(r.to)]},
    why:r=>{const x=aiRepOf(r);return !x||!visReports().includes(x)?'Отчёт вам больше не доступен':!can('changeSum')?`Нет права «${aiPermName('changeSum')}»`:!OPEN.has(x.status)?`Отчёт уже в статусе «${x.status}»`:mcRep(x)?mcRep(x):!aiSame(x.sum,r.was)?`изменилось: сейчас ${aiMoney(x.sum)}`:''},
    run:r=>{const x=aiRepOf(r),o=x.sum;x.sum=r.to;x.auto=false;delete x.lines;log('r',x.id,`Сумма к уплате: ${o==null?'не указана':som(o)} → ${som(x.sum)}`,x.cp)},open:r=>({k:'report',id:r.r})},
  kpi:{head:['Контрагент','Показатель','Было','Станет'],
    cells:r=>{const i=IND.find(y=>y.id===r.ind)||{name:'—'};return [(CPM[r.cp]||{name:'—'}).name,`${i.name}, ${ymLabel(r.m)}`,r.was==null?'пусто':kFmt(i,r.was),kFmt(i,r.to)]},
    why:r=>{const c=CPM[r.cp],v=c&&kVal(c.id,r.ind,r.m);return !c||!visCps(false,'kpi').includes(c)?'Контрагент вам больше не доступен':!can('kpiEdit')?`Нет права «${aiPermName('kpiEdit')}»`:mcKpi(v,r.m)?mcKpi(v,r.m):!aiSame(v?v.v:null,r.was)?`изменилось: сейчас ${v?kFmt(IND.find(y=>y.id===r.ind),v.v):'пусто'}`:''},
    run:r=>kSet(CPM[r.cp],IND.find(y=>y.id===r.ind),r.m,r.to,null,null,'ai'),open:r=>({k:'cp',id:r.cp,tab:'kpi'})},
  task:{head:['Задача','Контрагент','Исполнитель','Срок'],
    cells:r=>[r.title,r.cp?(CPM[r.cp]||{name:'—'}).name:'Без контрагента',empName(r.exec),fmtD(r.date)],
    why:r=>!can('tasksCreate')?`Нет права «${aiPermName('tasksCreate')}»`:r.cp&&!visCps(false,'cps').some(c=>c.id===r.cp)?'Контрагент вам больше не доступен':mcDate(r.date,'task'),
    run:r=>{const n=born({id:'t'+(TID++),by:S.me,status:'К выполнению',file:null,reason:'',created:TODAY,doneAt:null,comments:[],title:r.title,desc:r.desc||'',cat:'',cp:r.cp||null,proj:null,exec:r.exec,kind:'day',date:r.date,needFile:false,confirm:false});TASKS.push(n);r.t=n.id;log('t',n.id,'Задача поставлена');bellTask(n,'new',n.exec)},open:r=>r.t?{k:'task',id:r.t}:null},
  cmt:{head:['Задача','Комментарий'],
    cells:r=>[(TASKS.find(t=>t.id===r.t)||{title:'Задача удалена'}).title,r.text],
    why:r=>!taskScope().some(t=>t.id===r.t)?'Задача вам больше не доступна':'',
    run:r=>{const t=TASKS.find(y=>y.id===r.t);t.comments.push({who:S.me,at:nowStamp(),text:r.text,via:'ai'});log('t',t.id,'Комментарий: '+r.text.slice(0,120))},open:r=>({k:'task',id:r.t})}};
const aiRowDef=p=>AI_ROW[p.kind]||AIA_ROW[p.kind];

function aiPropNew(kind,title,rows,o={}){const p=Object.assign({id:aiNum(AI_PROPS,'ap'),uid:S.me,org:isAdmin()?null:ORG.id,kind,title,at:nowStamp(),st:'wait',rows},o);AI_PROPS.unshift(p);
  if(!o.quiet)bellPut(S.me,{kind:kind==='rq'?'req':{rep:'reports',kpi:'reports',tasks:'tasks'}[AI_KIND[kind].sec]||'other',ev:'ai_prop',open:{k:'ai_prop',id:p.id},text:`Предложение от ИИ: ${title}`,key:'ai_prop:'+p.id});return p}
// Действие, право и раздел проверяются и при «Принять»: владелец мог закрыть их после предложения.
// Отключённое подключение и выключенный вход уже присланному предложению не мешают
function aiPropWhy(p){if(AI_KIND[p.kind].adm)return aiaAcc(AI_KIND[p.kind].sec).w?'':'Предложения этого вида выключены на вкладке «Доступы»';return aiActWhy(me(),AI_KIND[p.kind].act)}
// Записать отмеченные строки; возвращает число записанных. Строки сверх предела в день и те, что нужно дополнить, остаются ждать
function aiPropApply(p,ids,fast,chat){if(aiPropSt(p)!=='wait'||aiPropWhy(p))return 0;const D=aiRowDef(p),done=[],left=aiLeft();
  aiVia(()=>p.rows.forEach((r,i)=>{if(r.ok||r.skip)return;if(!ids.includes(i)){if(!(D.need&&D.need(r)))r.skip=1;return}if(D.why(r,p)){r.skip=1;return}if(D.need&&D.need(r)||done.length>=left)return;
    try{aiRowRun(p,r);done.push(i)}catch(e){console.error(e);r.skip=1}}));const n=done.length;if(!n){p.rows.forEach(r=>{delete r.skip});return 0}
  if(fast)p.fast=1;aiPropDone(p);if(!AI_KIND[p.kind].adm){aiPropLog(p,done,fast?'Режим «Делать сразу»':chat?'Кнопка в чате':'Нажато «Принять»',fast,chat);return n}const f=p.rows.find(r=>r.ok);
  aiWrite({sec:AI_KIND[p.kind].sec,q:`${fast?'Изменение':'Предложение'}: ${p.title}`,args:fast?'Режим «Делать сразу»':chat?'Кнопка в чате':'Нажато «Принять»',rows:n,res:fast?'Сделано сразу':chat?'Одобрено в чате':'Принято на сайте',ans:{t:`Записано строк: ${n} из ${p.rows.length}`,head:D.head,rows:p.rows.filter(r=>r.ok).map(D.cells)},open:n===1&&f&&D.open(f)||{k:'prop',id:p.id}});return n}
function aiPropRej(p,why){if(aiPropSt(p)!=='wait')return;const ok=p.rows.filter(r=>r.ok).length;p.st=ok?'done':'rej';p.doneAt=nowStamp();aiWrite({sec:AI_KIND[p.kind].sec,q:`Предложение: ${p.title}`,args:why||(ok?'Отклонены оставшиеся строки':'Нажато «Отклонить»'),res:'Отклонено',ans:{t:ok?`Записано раньше строк: ${ok}, остальные не записаны`:'Ничего не записано'},open:{k:'prop',id:p.id}})}
function aiPropOpen(p){if(!p)return toast('Предложение не найдено','alert',true);if(p.uid!==S.me)return toast('Предложение видит только тот, чей ИИ его прислал','lock',true);
  // Один новый контрагент открывается сразу обычной формой: таблица «Было / Станет» для него лишняя
  if(p.kind==='cp_new'&&p.rows.length===1&&aiPropSt(p)==='wait'&&!p.rows[0].ok&&!aiPropWhy(p)&&!aiRowDef(p).why(p.rows[0],p)&&aiLeft()>0)return aiRowForm(p,0);
  return p.kind==='msg'?aiMsgDlg(p):aiPropDlg(p)}
function aiPropDlg(p){const D=aiRowDef(p);
  openModal({size:'mid',kb:'aiProp',live:true,render:m=>{const st=aiPropSt(p),wait=st==='wait',sw=wait?aiPropWhy(p):'',W=p.rows.map(r=>wait&&!r.ok?sw||D.why(r,p):''),N=p.rows.map((r,i)=>wait&&!r.ok&&!W[i]&&D.need?D.need(r):null),on=p.rows.map((r,i)=>i).filter(i=>!W[i]&&!N[i]&&!p.rows[i].ok&&!p.rows[i].off&&!p.rows[i].skip),nw=N.filter(Boolean).length,adm=AI_KIND[p.kind].adm,left=adm?Infinity:aiLeft(),lim=wait&&!sw&&on.length+nw>left,two=D.head.length>3&&D.head[2]==='Было',X=D.extra?D.extra(p,m):D.redo&&wait&&!sw&&D.why(p.rows[0],p)?[{icon:'refresh',label:'Показать заново',run(){const r=D.redo(p.rows[0]);if(!r)return toast('Показать нечего: посмотрите ведомость в модуле','alert');aiPropRej(p,'Данные изменились после показа');const q=aiPropNew(...r.prop,{quiet:true});m.close();refreshAll();aiPropOpen(q)}}]:[];
    return {title:'Предложение от ИИ',sub:esc(`№ ${aiPropNo(p)} · ${p.title} · ${fmtDT(p.at)}`),body:`${wait?`<div class="hint">Отметьте строки, которые нужно записать. Без ответа предложение закроется ${fmtD(aiPropTill(p))}.</div>`:`<div class="row">${pill(AI_PST[st],AI_PSC)}<span class="hint">${st==='exp'?`Без ответа ${AI_PROP_DAYS} дней предложение закрывается, ничего не записано`:st==='rej'?'Ничего не записано':`Записано строк: ${p.rows.filter(r=>r.ok).length} из ${p.rows.length} · ${fmtDT(p.doneAt)}${p.fast?' · режим «Делать сразу»':''}`}</span></div>`}
      ${lim?`<div class="note warn">${ic('clock')}<span>${esc(left?`Сегодня можно записать ещё строк: ${left} из ${aiLim()}. Остальные подождут до завтра`:aiLimTxt())}.</span></div>`:''}${sw?`<div class="note bad">${ic('lock')}<span>${esc(sw)}</span></div>`:''}
      ${D.htm&&wait?D.htm(p):''}<div class="tbl-wrap"><table class="mini m-cards ai-prop" data-mt="${wait?1:0}"><thead><tr>${wait?'<th></th>':''}${D.head.map(h=>`<th>${h}</th>`).join('')}<th></th></tr></thead><tbody>${p.rows.map((r,i)=>{const c=D.cells(r),w=W[i],nd=N[i],l=r.ok&&D.open(r);
        return `<tr class="${wait&&!r.ok&&(w||r.off)?'ai-off':''}">${wait?`<td class="ai-ck" data-l=""><input type="checkbox" class="ck" data-apr="${i}" aria-label="Принять: ${esc(c.slice(0,2).join(', '))}" ${r.ok?'checked disabled':w||nd||r.skip?'disabled':r.off?'':'checked'}></td>`:''}${c.map((x,k)=>`<td data-l="${D.head[k]}" class="${k===0?'m-t':''}${two&&k===3?' ai-to':two&&k===2?' ai-was':''}">${esc(x)}</td>`).join('')}<td class="ai-stt" data-l="">${w&&!sw?`<span class="pill orange">${ic('alert')}${esc(w)}</span>`:nd?`<button type="button" class="btn sm" data-apf="${i}">${esc(nd.t)}</button>${p.kind==='cp_new'?'':` <span class="hint">${esc(nd.w)}</span>`}`:!wait||r.ok?r.ok?`${pill('Записано',{Записано:['green','check']})}${l&&aiCanOpen(l)?` <button type="button" class="linkbtn" data-apo="${i}">Открыть</button>`:''}`:'<span class="faint">не записано</span>':''}</td></tr>`}).join('')}</tbody></table></div>
      ${wait&&!sw&&D.hint?(t=>t?t.split('\n').map(y=>`<div class="note">${ic('info')}<span>${esc(y)}</span></div>`).join(''):'')(D.hint(p)):''}${p.note?`<div class="note">${ic('info')}<span>${esc(p.note)}</span></div>`:''}${X.length?`<div class="row ai-xb">${X.map((x,i)=>`<button type="button" class="btn sm" data-apx="${i}">${ic(x.icon,'sm')}${esc(x.label)}</button>`).join('')}</div>`:''}`,
      foot:wait?`<button class="btn ghost" id="ap-no">Отклонить</button><div class="grow"></div><button class="btn cta" id="ap-ok" ${on.length&&left>0?'':'disabled'}>Принять${on.length===p.rows.length?'':`: ${on.length} из ${p.rows.length}`}</button>`:'<button class="btn cta" data-close>Готово</button>',
      mount(el){$$('[data-apx]',el).forEach(b=>b.onclick=()=>X[+b.dataset.apx].run());$$('[data-apr]',el).forEach(b=>b.onchange=()=>{const r=p.rows[+b.dataset.apr];b.checked?delete r.off:r.off=1;dbSoon();m.draw()});$$('[data-apf]',el).forEach(b=>b.onclick=()=>aiRowForm(p,+b.dataset.apf,()=>{if(!m.closed)m.draw()}));$$('[data-apo]',el).forEach(b=>b.onclick=()=>{const o=D.open(p.rows[+b.dataset.apo]);m.close();aiOpen(o)});
        if($('#ap-no',el))$('#ap-no',el).onclick=()=>{aiPropRej(p);refreshAll();toast('Предложение отклонено','x')};
        if($('#ap-ok',el))$('#ap-ok',el).onclick=()=>{const n=aiPropApply(p,on);refreshAll();if(!n)return toast('Записать нечего: записи уже изменились','alert',true);toast(`Записано: ${n}${p.st==='wait'?'. Остальные строки ждут':''}. В истории — «через ИИ»`)}}}}})}

/* ── П11. «Сообщение клиенту»: текст, затем отправка ── */
const AI_MSG_MAX=1000,AI_MSG_HOUR=5;
const aiMsgTo=c=>(c.tgs||[]).filter(x=>x.st==='on');
const aiMsgHour=c=>AI_PROPS.filter(p=>p.kind==='msg').flatMap(p=>p.rows).filter(r=>r.cp===c.id&&r.st==='sent'&&reqInHour(r.at)).length;
function aiMsgWhy(c){return !c||!visCps(false,'cps').includes(c)?'Контрагент вам больше не доступен':aiActWhy(me(),'message')||(!rmPayTgOn()?'Telegram клиентов выключен в учётной политике':!aiMsgTo(c).length?'У клиента не подключён Telegram':aiMsgHour(c)>=AI_MSG_HOUR?`Одному клиенту — не больше ${AI_MSG_HOUR} сообщений в час`:'')}
const aiMsgView=(c,r)=>({h:'Сообщение от бухгалтера',sub:`${c.name} · ${me().short||me().fio}`,t:r.text,at:(r.at||nowStamp()).slice(11,16),btns:[[{t:tgBtnT('tgBtnCpQ','Вопрос бухгалтеру'),act:'cp-ask',arg:{cp:c.id,tg:(aiMsgTo(c)[0]||{}).id},icon:'chat'}]]});
function aiMsgSend(p,r){const c=CPM[r.cp];if(r.st==='sent'||aiMsgWhy(c))return 0;const to=aiMsgTo(c);r.st='sent';r.at=nowStamp();
  aiVia(()=>{to.forEach(x=>tgSvc({short:c.name},PG_TG_MSG,{chat:x.name}));log('cp',c.id,`Сообщение клиенту отправлено в Telegram, получателей — ${to.length}: ${r.text.replace(/\s+/g,' ').slice(0,200)}`,c.id)});
  aiWrite({sec:'msg',q:`Сообщение клиенту: ${c.name}`,args:'Нажато «Отправить»',rows:to.length,res:'Отправлено',ans:{t:r.text,x:`Получатели: ${to.map(x=>x.name).join(', ')}`},open:{k:'cp',id:c.id,tab:'hist'}});return to.length}
const aiMsgEnd=p=>{const on=p.rows.filter(r=>!r.off);if(on.length&&on.every(r=>r.st==='sent'||r.st==='copy')||!on.length){p.st=on.length?'done':'rej';p.doneAt=nowStamp()}};
function aiMsgDlg(p){const step=()=>p.rows.some(r=>!r.off&&(r.st==='ok'||r.st==='copy'))?2:1;let s=step();
  openModal({size:'mid',kb:'aiMsg',render:m=>{const st=aiPropSt(p),L=p.rows.filter(r=>!r.off),many=p.rows.length>1,wait=st==='wait',sw=wait?aiActWhy(me(),'message'):'';
    const bar=`<ol class="ai-stp"><li class="${s===1?'on':'ok'}">1. Текст</li><li class="${s===2&&wait?'on':st==='done'?'ok':''}">2. Отправка</li></ol>`;
    if(!wait)return {title:'Сообщение клиенту',sub:esc(p.title),body:`<div class="row">${pill(st==='done'?'Готово':AI_PST[st],{...AI_PSC,Готово:['green','check']})}<span class="hint">${fmtDT(p.doneAt||p.at)}</span></div>${p.rows.filter(r=>r.st==='sent'||r.st==='copy').map(r=>`<div class="box flat"><h3>${esc((CPM[r.cp]||{}).name||'')} · ${r.st==='sent'?'отправлено в Telegram':'текст скопирован'}</h3><div class="ai-pre">${esc(r.text)}</div></div>`).join('')}`,foot:'<button class="btn cta" data-close>Готово</button>'};
    if(s===1)return {title:'Сообщение клиенту',sub:'Шаг 1 из 2. Проверьте текст: отправка будет отдельно',body:`${bar}${sw?`<div class="note bad">${ic('lock')}<span>${esc(sw)}</span></div>`:''}${p.rows.map((r,i)=>{const c=CPM[r.cp];return `<div class="box flat ai-msg${r.off?' ai-off':''}"><div class="row">${many?`<input type="checkbox" class="ck" data-amx="${i}" aria-label="Писать: ${esc(c.name)}" ${r.off?'':'checked'}>`:''}<b class="grow">${esc(c.name)}</b><span class="hint">ИНН ${esc(c.inn)}</span></div>${r.off?'':fld('Текст сообщения',`<textarea class="inp" id="am-t${i}" maxlength="${AI_MSG_MAX}" rows="6">${esc(r.text)}</textarea>`,{id:'am-t'+i,full:true,hint:`До ${AI_MSG_MAX} знаков. Под сообщением у клиента будет кнопка «${esc(tgBtnT('tgBtnCpQ','Вопрос бухгалтеру'))}»`})}</div>`}).join('')}`,
      foot:`<button class="btn ghost" id="am-no">Отклонить</button><div class="grow"></div><button class="btn cta" id="am-ok" ${L.length&&!sw?'':'disabled'}>Принять текст${many?`: ${L.length}`:''}</button>`,
      mount(el){const keep=()=>p.rows.forEach((r,i)=>{const t=$('#am-t'+i,el);if(t)r.text=t.value});el.oninput=keep;$$('[data-amx]',el).forEach(b=>b.onchange=()=>{keep();p.rows[+b.dataset.amx].off=!b.checked;m.draw()});
        $('#am-no',el).onclick=()=>{aiPropRej(p);m.close();refreshAll();toast('Сообщение отклонено: клиенту ничего не ушло','x')};
        $('#am-ok',el).onclick=()=>{keep();let ok=true;p.rows.forEach((r,i)=>{if(!r.off){r.text=r.text.trim();ok=setErr(el,'am-t'+i,r.text?'':'Введите текст сообщения')&&ok}});if(!ok)return;p.rows.forEach(r=>{if(!r.off&&r.st!=='sent')r.st='ok'});
          aiWrite({sec:'msg',q:`Сообщение клиенту: ${p.title}`,args:'Нажато «Принять текст»',rows:L.length,res:'Принято на сайте',ans:{t:L.map(r=>`${CPM[r.cp].name}: ${r.text}`).join('\n')},open:{k:'prop',id:p.id}});s=2;dbSoon();renderPage();m.draw()}}};
    const R=L.map(r=>({r,c:CPM[r.cp],w:r.st==='sent'?'':aiMsgWhy(CPM[r.cp])})),can1=R.filter(x=>!x.w&&x.r.st!=='sent');
    return {title:'Сообщение клиенту',sub:'Шаг 2 из 2. Проверьте, кому уйдёт сообщение',body:`${bar}${R.map(({r,c,w})=>`<div class="box flat ai-msg"><div class="ai-to-h"><b>${esc(c.name)}</b><span>ИНН ${esc(c.inn)}</span></div>
      <div class="row ai-tg">${aiMsgTo(c).length?aiMsgTo(c).map(x=>`<span class="pill blue">${ic('tg')}${esc(x.name)}</span>`).join(''):''}${r.st==='sent'?pill('Отправлено',{Отправлено:['green','check']}):w?`<span class="pill orange">${ic('alert')}${esc(w)}</span>`:''}</div>
      ${tgcHtml({who:c.name,list:[aiMsgView(c,r)]})}<div class="row">${w?`<button type="button" class="btn sm" data-amc="${r.cp}">${ic('copy','sm')}Скопировать текст</button>`:''}</div></div>`).join('')}
      <div class="hint">Закроете окно сейчас — принятый текст подождёт на «Главной» в «Ждут моих действий».</div>`,
      foot:`<button class="btn ghost" id="am-back">${ic('edit','sm')}Изменить текст</button><div class="grow"></div><button class="btn cta" id="am-send" ${can1.length?'':`disabled title="${esc((R.find(x=>x.w)||{w:''}).w)}"`}>${ic('send','sm')}Отправить${R.length>1&&can1.length?`: ${can1.length}`:''}</button>`,
      mount(el){$$('.tgc button',el).forEach(b=>{b.tabIndex=-1;b.onclick=e=>{e.stopPropagation();toast('Эту кнопку увидит клиент под сообщением','chat')}});$$('[data-amc]',el).forEach(b=>b.onclick=()=>{const r=L.find(x=>String(x.cp)===b.dataset.amc);copyText(r.text,'Текст скопирован',true);r.st='copy';aiMsgEnd(p);dbSoon();renderPage()});
        $('#am-back',el).onclick=()=>{L.forEach(r=>{if(r.st==='ok'||r.st==='copy')r.st=''});s=1;dbSoon();renderPage();m.draw()};
        $('#am-send',el).onclick=()=>{let n=0;can1.forEach(x=>{if(aiMsgSend(p,x.r))n++});if(!n)return toast('Сообщение уже отправлено','info');aiMsgEnd(p);refreshAll();if(p.st!=='wait')m.close();else m.draw();toast(n===1?`Отправлено: ${can1[0].c.name}`:`Отправлено клиентам: ${n}`,'tg',false,n===1?{label:'История',run:()=>openCp(can1[0].c,'hist')}:null)}}}}})}
