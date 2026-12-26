'use strict';
/* Доработки 26.12.2026, П10: контакты и договоры контрагента списком.
   c.contacts = [{id, name, pos, phone, email, main}] — до 10, основной не больше одного; c.contracts = [{id, no, date, till, files, act}] — до 20, действующий не больше одного.
   c.contact, c.phone и c.contract — копия основного контакта и действующего договора: ими пользуются столбцы, поиск, выгрузка, шаблоны, WhatsApp и Витрина.
   Правят списки только cplSet*: после них cplOut обновляет копию; правка копии (форма, загрузка из Excel, ИИ) возвращается в список через cplIn (derive) */
const CPL_CT=10,CPL_DG=20,CPL_SOON=30;
const cplId=l=>(l.reduce((a,x)=>Math.max(a,+x.id||0),0)+1);
const cplMain=c=>(c.contacts||[]).find(x=>x.main)||null;
const cplAct=c=>(c.contracts||[]).find(x=>x.act)||null;
const cplNo=x=>`${x.no?'№ '+x.no:'Без номера'}${x.date?' от '+fmtD(x.date):''}`;
function cplParse(s){s=String(s||'').trim();if(!s||s==='—')return null;const m=s.match(/^(?:№\s*(.+?)|Без номера)(?:\s+от\s+(\d\d)\.(\d\d)\.(\d{4}))?$/);
  return m?{no:(m[1]||'').trim(),date:m[2]?`${m[4]}-${m[3]}-${m[2]}`:''}:{no:s.replace(/^№\s*/,''),date:''}}
const cplSig=c=>JSON.stringify([c.contact||'',c.phone&&c.phone.digits?c.phone:null,c.contract&&c.contract!=='—'?c.contract:'']);
function cplOut(c){const m=cplMain(c),a=cplAct(c);c.contact=m?m.name||'':'';c.phone=m&&m.phone&&m.phone.digits?m.phone:null;c.contract=a?cplNo(a):'—';c.cplS=cplSig(c)}
// Прежние телефон, контактное лицо и договор — первыми строками; правка копии — в основной контакт и действующий договор
function cplIn(c){if(c.contacts&&c.contracts&&c.cplS===cplSig(c))return;
  if(!c.contacts)c.contacts=[];if(!c.contracts)c.contracts=[];const ph=c.phone&&c.phone.digits?c.phone:null,nm=c.contact||'',m=cplMain(c),k=cplParse(c.contract),a=cplAct(c);
  if(m){m.name=nm;m.phone=ph}else if(ph||nm)c.contacts.unshift({id:cplId(c.contacts),name:nm,pos:'',phone:ph,email:'',main:true});
  if(a){if(k){a.no=k.no;a.date=k.date}else a.act=false}else if(k)c.contracts.unshift({id:cplId(c.contracts),no:k.no,date:k.date,till:'',files:[],act:true});
  cplOut(c)}
const cplPhones=c=>(c.contacts||[]).map(x=>fmtPhone(x.phone)).filter(Boolean);
const cplCtTxt=x=>[x.name,x.pos,fmtPhone(x.phone),x.email].filter(Boolean).join(', ')||'без имени';
/* Срок действующего договора */
const cplLeft=c=>{const a=cplAct(c);return a&&a.till?diffDays(a.till,TODAY):null};
const cplEnds=c=>{if(c.archived)return false;const n=cplLeft(c);return n!=null&&n<=CPL_SOON};
const cplEndTxt=c=>{const n=cplLeft(c);return n==null?'':n<0?`закончился ${fmtD(cplAct(c).till)}`:n===0?'заканчивается сегодня':`до ${fmtD(cplAct(c).till)}`};
// Напоминание ответственному: за 30 дней и в последний день; в продукте — ночной запуск, здесь — при открытии и смене дня
function cplTick(){if(typeof bellPut!=='function')return;CPS.forEach(c=>{if(c.archived||!c.resp)return;const a=cplAct(c);if(!a||!a.till)return;const n=diffDays(a.till,TODAY);if(n<0||n>CPL_SOON)return;
  const k=n===0?'0':'30',to=depNow(c.resp),u=EM[to];if(!u||u.active===false)return;
  const text=tplFill('tgContrEnd',{договор:cplNo(a),контрагент:c.name,дата:fmtD(a.till)});
  if(bellPut(to,{kind:'other',ev:'contract_end',cp:c.id,open:{k:'contractor',id:c.id},text,key:`contract_end:${c.id}:${a.id}:${a.till}:${k}`},true)&&tgLive(u))TG_LOG.unshift({id:TG_LOG.length+1,at:nowStamp(),to:u.short+' '+u.tg,org:ORG.name,kind:'Договор заканчивается',st:'Ожидает',tries:0,err:'',txt:text})})}
/* Карточка: блоки «Контакты» и «Договоры» */
function cplHtml(c){const ed=can('createCp')&&!c.archived,L=c.contacts||[],D_=c.contracts||[],n=cplLeft(c),mb=(k,x)=>`<button type="button" class="icon-btn sm" data-cplm="${k}:${x.id}" aria-label="Действия">${ic('more','sm')}</button>`;
  return `<div class="box cpl"><h3>Контакты · ${L.length}<span class="grow"></span>${ed?`<button class="btn sm" data-cpla="ct" ${L.length>=CPL_CT?`disabled title="Не больше ${CPL_CT} контактов"`:''}>${ic('plus','sm')}Добавить</button>`:''}</h3>
    ${L.length?`<div class="list">${L.slice().sort((a,b)=>(b.main?1:0)-(a.main?1:0)).map(x=>`<div class="li cpl-li"><div class="grow"><div class="t1">${esc(x.name||'Без имени')}${x.main?' <span class="tag">основной</span>':''}${x.pos?` <span class="faint">${esc(x.pos)}</span>`:''}</div>
      <div class="t2 cpl-s">${x.phone&&x.phone.digits?`${phoneHtml(x.phone)}`:'<span class="faint">телефон не указан</span>'}${x.email?`<a href="mailto:${esc(x.email)}">${esc(x.email)}</a>`:''}</div></div>${ed||x.phone&&x.phone.digits?mb('ct',x):''}</div>`).join('')}</div>`:'<span class="faint">Контактов нет</span>'}</div>
  <div class="box cpl"><h3>Договоры · ${D_.length}<span class="grow"></span>${ed?`<button class="btn sm" data-cpla="dg" ${D_.length>=CPL_DG?`disabled title="Не больше ${CPL_DG} договоров"`:''}>${ic('plus','sm')}Добавить</button>`:''}</h3>
    ${cplEnds(c)?`<div class="note warn">${ic('alert')}<span>Действующий договор ${esc(cplEndTxt(c))}. Внесите новый договор или измените срок.</span></div>`:''}
    ${D_.length?`<div class="list">${D_.slice().sort((a,b)=>(b.act?1:0)-(a.act?1:0)||((a.date||'')<(b.date||'')?1:-1)).map(x=>{const fs=(x.files||[]).filter(f=>(c.files||[]).includes(f));return `<div class="li cpl-li"><div class="grow"><div class="t1">${esc(cplNo(x))}${x.act?' <span class="tag green">действующий</span>':''}</div>
      <div class="t2 cpl-s">${x.till?`<span class="${x.act&&n<=CPL_SOON?'red':''}">до ${fmtD(x.till)}</span>`:'<span>без срока</span>'}${fs.map(f=>`<button type="button" class="linkbtn" data-cplf="${esc(f)}">${ic('file','sm')}${esc(f)}</button>`).join('')}</div></div>${ed?mb('dg',x):''}</div>`}).join('')}</div>`:'<span class="faint">Договоров нет</span>'}</div>`}
function cplMount(el,c){$$('[data-cpla]',el).forEach(b=>b.onclick=()=>b.dataset.cpla==='ct'?cplCtDlg(c):cplDgDlg(c));
  $$('[data-cplf]',el).forEach(b=>b.onclick=()=>{const f=allFiles().find(x=>x.cp===c.id&&x.name===b.dataset.cplf);if(f)openFile(f)});
  $$('[data-cplm]',el).forEach(b=>b.onclick=()=>{const [k,id]=b.dataset.cplm.split(':'),ed=can('createCp')&&!c.archived;const x=(k==='ct'?c.contacts:c.contracts).find(y=>y.id===+id);if(!x)return;
    menu(b,k==='ct'?[...(x.phone&&x.phone.digits?[{label:'Написать в WhatsApp',icon:'chat',run:()=>window.open(waLink(x.phone),'_blank','noopener')}]:[]),...(ed?[{label:'Изменить',icon:'edit',run:()=>cplCtDlg(c,x)},...(x.main?[]:[{label:'Сделать основным',icon:'star',sub:'WhatsApp и напоминания — на его номер',run:()=>cplSetMain(c,x)}]),{sep:true},
        {label:'Удалить',icon:'trash',danger:true,disabled:!!(x.main&&c.contacts.length>1),reason:'Сначала сделайте основным другой контакт',run:()=>cplDel(c,'ct',x)}]:[])]
      :[{label:'Изменить',icon:'edit',run:()=>cplDgDlg(c,x)},...(x.act?[]:[{label:'Сделать действующим',icon:'check',run:()=>cplSetAct(c,x)}]),{sep:true},{label:'Удалить',icon:'trash',danger:true,run:()=>cplDel(c,'dg',x)}])})}
function cplSave(c,what,msg,i){cplOut(c);touch(c);log('cp',c.id,what,c.id);refreshAll();toast(msg,i||'check')}
function cplSetMain(c,x){const w=cplMain(c);c.contacts.forEach(y=>{y.main=y===x});cplSave(c,`Основной контакт: ${w?cplCtTxt(w):'—'} → ${cplCtTxt(x)}`,'Основной контакт изменён','star')}
function cplSetAct(c,x){const w=cplAct(c);c.contracts.forEach(y=>{y.act=y===x});cplSave(c,`Действующий договор: ${w?cplNo(w):'—'} → ${cplNo(x)}`,'Действующий договор изменён')}
function cplDel(c,k,x){const t=k==='ct'?cplCtTxt(x):cplNo(x);confirmDlg({title:k==='ct'?'Удалить контакт?':'Удалить договор?',text:`${esc(t)}${k==='dg'?`. ${x.act?'Это действующий договор: у контрагента не останется действующего. ':''}Файл договора останется в файлах контрагента`:''}. Запись останется в истории.`,ok:'Удалить',danger:true,run:()=>{
  const l=k==='ct'?c.contacts:c.contracts,i=l.indexOf(x);if(i<0)return;l.splice(i,1);cplSave(c,`${k==='ct'?'Удалён контакт':'Удалён договор'}: ${t}`,k==='ct'?'Контакт удалён':'Договор удалён','trash')}})}
function cplCtDlg(c,x){const only=!c.contacts.length||x&&x.main;
  openModal({form:true,render:()=>({title:x?'Изменить контакт':'Новый контакт',sub:esc(c.name),body:`<div class="form">${fld('Имя',inp('ct-name',x?x.name:'','maxlength="120" placeholder="Например: Осмонова Айжан"'),{req:true,id:'ct-name'})}${fld('Должность',inp('ct-pos',x?x.pos:'','maxlength="80" placeholder="Например: директор"'),{id:'ct-pos'})}
    ${fld('Телефон (звонок и WhatsApp)',phoneInput('ct-ph',x&&x.phone||null),{id:'ct-ph'})}${fld('Электронная почта',inp('ct-mail',x?x.email:'','type="email" maxlength="120"'),{id:'ct-mail'})}
    <label class="check-row full" style="grid-column:1/-1"><input type="checkbox" class="sw" id="ct-main" ${only?'checked disabled':''}><span class="grow">Основной<div class="hint">${x&&x.main&&c.contacts.length>1?'Чтобы сменить, сделайте основным другой контакт':'Сообщения WhatsApp и напоминания идут на его номер'}</div></span></label></div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="ct-ok">${x?'Сохранить':'Добавить'}</button>`,
    mount(el,m){bindPhone(el,'ct-ph');$('#ct-ok',el).onclick=()=>{const p=readPhone(el,'ct-ph'),name=val(el,'ct-name').trim(),email=val(el,'ct-mail').trim(),main=$('#ct-main',el).checked;
      if(![setErr(el,'ct-name',name||x&&!x.name?'':'Введите имя'),setErr(el,'ct-ph',!p.empty&&!p.ok?`Номер для этой страны — ${p.need} цифр`:!p.empty&&c.contacts.some(y=>y!==x&&y.phone&&y.phone.digits===p.ph.digits)?'Такой номер уже есть у другого контакта':''),setErr(el,'ct-mail',email&&!/^\S+@\S+\.\S+$/.test(email)?'Проверьте адрес почты':'')].every(Boolean))return;
      const nv={name,pos:val(el,'ct-pos').trim(),phone:p.empty?null:p.ph,email};
      if(x){const was=cplCtTxt(x),bm=cplMain(c);Object.assign(x,nv);if(main)c.contacts.forEach(y=>{y.main=y===x});if(was===cplCtTxt(x)&&bm===cplMain(c)){m.close();return toast('Изменений нет')}m.close();return cplSave(c,`Контакт изменён: ${was} → ${cplCtTxt(x)}${main&&bm!==x?', теперь основной':''}`,'Контакт сохранён')}
      const n={id:cplId(c.contacts),...nv,main:false};c.contacts.push(n);if(main)c.contacts.forEach(y=>{y.main=y===n});m.close();cplSave(c,`Добавлен контакт: ${cplCtTxt(n)}${n.main?', основной':''}`,'Контакт добавлен')}}})})}
function cplDgDlg(c,x){const lk=x?(x.files||[]).filter(f=>(c.files||[]).includes(f)):[];
  openModal({form:true,render:()=>({title:x?'Изменить договор':'Новый договор',sub:esc(c.name),body:`<div class="form">${fld('Номер',inp('dg-no',x?x.no:'','maxlength="60" placeholder="Например: 45/26"'),{req:true,id:'dg-no'})}${fld('Дата',inp('dg-date',x?x.date:TODAY,'type="date"'),{req:true,id:'dg-date'})}
    ${fld('Действует до',inp('dg-till',x?x.till||'':'','type="date"'),{id:'dg-till',hint:'Необязательно. Ответственный получит напоминание за 30 дней и в последний день'})}<div></div>
    ${feat('files')&&can('filesUpload')?fld('Файл договора',`${fPickRow(lk,'dg-lk')}<input class="inp" type="file" id="dg-f" multiple>`,{full:true,id:'dg-f',hint:'Файл появится в файлах контрагента'}):''}
    <label class="check-row full" style="grid-column:1/-1"><input type="checkbox" class="sw" id="dg-act" ${x?x.act?'checked':'':'checked'}><span class="grow">Действующий<div class="hint">${cplAct(c)&&cplAct(c)!==x?`Сейчас действует ${esc(cplNo(cplAct(c)))}: он останется в списке без отметки`:'Показывается в списке контрагентов и подставляется в шаблоны'}</div></span></label></div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="dg-ok">${x?'Сохранить':'Добавить'}</button>`,
    mount(el,m){if($('#dg-lk',el))fPickBind(el,'dg-lk',c.id,lk);$('#dg-ok',el).onclick=()=>{const no=val(el,'dg-no').trim(),date=val(el,'dg-date'),till=val(el,'dg-till'),act=$('#dg-act',el).checked,fi=$('#dg-f',el);
      if(![setErr(el,'dg-no',no||x&&!x.no?'':'Введите номер'),setErr(el,'dg-date',date||x&&!x.date?'':'Укажите дату'),setErr(el,'dg-till',till&&date&&till<date?'Раньше даты договора':'')].every(Boolean))return;
      const up=fi?[...fi.files].map(f=>f.name):[];up.forEach(f=>FUP.add(f));if(up.length)(c.files||(c.files=[])).push(...up.filter(f=>!(c.files||[]).includes(f)));
      lk.forEach(f=>{if(!(c.files||[]).includes(f))(c.files||(c.files=[])).push(f)});
      const t=y=>cplNo(y)+(y.till?`, до ${fmtD(y.till)}`:', без срока')+(y.act?', действующий':''),was=x?t(x):'',y=x||{id:cplId(c.contracts),act:false},ba=cplAct(c);
      Object.assign(y,{no,date,till,files:feat('files')&&can('filesUpload')?[...new Set([...lk,...up])]:y.files||[],act});if(!x)c.contracts.push(y);if(act)c.contracts.forEach(z=>{z.act=z===y});
      m.close();cplSave(c,x?`Договор изменён: ${was} → ${t(y)}`:`Добавлен договор: ${t(y)}${act&&ba?`. Прежний ${cplNo(ba)} больше не действующий`:''}`,x?'Договор сохранён':'Договор добавлен')}}})})}
