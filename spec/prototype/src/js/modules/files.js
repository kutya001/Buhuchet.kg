'use strict';
// Модуль «Файловый менеджер»
/* ═════════════ Файловый менеджер ═════════════ */
function fsize(n){let h=7;for(const ch of n)h=(h*31+ch.charCodeAt(0))>>>0;return 38000+h%2400000}
function fmtSize(b){return b<1048576?Math.round(b/1024)+' КБ':(b/1048576).toFixed(1).replace('.',',')+' МБ'}
const fext=n=>{const i=n.lastIndexOf('.');return i>0?n.slice(i+1).toUpperCase():'ФАЙЛ'};
const FKIND={'Контрагент':'building','Отчёт':'file','Задача':'task','Поступление':'wallet','Оплата налога':'send','Разовая услуга':'coins','Проект':'briefcase','Загружен вручную':'upload'};
// Показ файла на странице контрагента (решение заказчика 06.11.2026): все файлы контрагента, кроме файлов задач, видны ему в разделе «Файлы»;
// скрытые хранятся у контрагента по названию файла (c.pgHide); скрыть и показать — право «Управлять страницей контрагента», запись в историю записи файла
const PGF_WHY='Нужно право «Управлять страницей контрагента»';
const pgFileOk=f=>feat('cppage')&&!!f.cp&&f.kind!=='Задача';
const pgFileHid=(cp,n)=>{const c=CPM[cp];return !!(c&&(c.pgHide||[]).includes(n))};
const pgFileTxt=f=>!pgFileOk(f)?'—':pgFileHid(f.cp,f.name)?'Скрыт':'Да';
function pgFileSet(cp,n,hide,ent,id){const c=CPM[cp];if(!c)return;const h=new Set(c.pgHide||[]);if(hide===h.has(n))return;hide?h.add(n):h.delete(n);c.pgHide=[...h];
  log(ent||'cp',id??cp,`Файл «${n}» ${hide?'скрыт со страницы контрагента':'снова показывается на странице контрагента'}`,cp);toast(hide?'Файл скрыт со страницы контрагента':'Файл показывается на странице контрагента',hide?'eyeoff':'eye')}
const pgFileAct=f=>{if(!pgFileOk(f))return [];const hd=pgFileHid(f.cp,f.name);return [{label:hd?'Показать на странице контрагента':'Скрыть со страницы контрагента',icon:hd?'eye':'eyeoff',disabled:!can('cpPage'),reason:PGF_WHY,run:()=>{pgFileSet(f.cp,f.name,!hd,f.h&&f.h[0],f.h&&f.h[1]);refreshAll()}}]};
// Кнопка «глаз» в блоке «Файлы» записи: открытый — файл виден контрагенту, перечёркнутый — скрыт
function pgFileBtn(cp,n,ent,id){if(!feat('cppage')||!cp||!can('cpPage'))return '';const hd=pgFileHid(cp,n),t=hd?'Скрыт со страницы контрагента. Показать':'Виден на странице контрагента. Скрыть';
  return `<button class="icon-btn sm${hd?' pgf-off':''}" data-pgf="${esc(JSON.stringify([cp,n,ent||'cp',id??cp]))}" title="${t}" aria-label="${t}: ${esc(n)}">${ic(hd?'eyeoff':'eye','sm')}</button>`}
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-pgf]');if(!b)return;e.stopPropagation();e.preventDefault();let a;try{a=JSON.parse(b.dataset.pgf)}catch(_){return}
  pgFileSet(a[0],a[1],!pgFileHid(a[0],a[1]),a[2],a[3]);const m=MODALS[MODALS.length-1];if(m&&m.draw)m.draw();refreshAll()},true);
/* Примечание к прикреплённому файлу и правка прикреплённых файлов (просьба заказчика 13.11.2026, v95).
   Примечание необязательно, до 300 знаков: его видят сотрудники в записи, в карточке контрагента и в Файловом менеджере.
   С 20.11.2026 (ТЗ ed177) примечание к файлу контрагента видно и ему на его странице: под названием в «Файлах», у файлов периода в «Отчётах», в окне просмотра;
   у скрытых со страницы файлов, файлов задач и общих файлов организации — только сотрудникам.
   В прототипе примечание, размер заменённого файла и отметка замены хранятся у контрагента по названию файла (c.fmeta) — как и «скрыт со страницы» (c.pgHide);
   у файлов без контрагента — у организации (ORG.fmeta); у загруженных вручную — в самой записи файла. */
const FNOTE_MAX=300,FNAME_MAX=180,FILE_MAX_MB=20;
const fmOwner=cp=>cp&&CPM[cp]?CPM[cp]:ORG;
const fmGet=(cp,n)=>{const o=fmOwner(cp);return (o.fmeta&&o.fmeta[n])||{}};
function fmSet(cp,n,patch){const o=fmOwner(cp);const s=o.fmeta||(o.fmeta={});const m=Object.assign({},s[n],patch);Object.keys(m).forEach(k=>{if(m[k]==null||m[k]==='')delete m[k]});if(Object.keys(m).length)s[n]=m;else delete s[n]}
const fNoteOf=(cp,n)=>fmGet(cp,n).note||'';
const fNoteClean=s=>String(s||'').replace(/\s+/g,' ').trim().slice(0,FNOTE_MAX);
// Только что прикреплённые файлы (fs — выбранные в поле): размер и примечание — одно на все выбранные
function fNoteAdd(cp,fs,note){note=fNoteClean(note);fs.forEach(x=>fmSet(cp,x.name,{size:x.size,note}))}
const fNoteLog=note=>note?'. Примечание: '+note:'';
// Подсказка под полем «Примечание»: увидит ли его клиент (n — название файла, если он уже есть: скрытый со страницы файл клиент не видит)
const FNOTE_PG='Примечание увидит клиент на своей странице',FNOTE_STAFF='Видно только сотрудникам';
const fNotePg=(cp,n)=>feat('cppage')&&!!cp&&!!CPM[cp]&&!(n&&(CPM[cp].pgHide||[]).includes(n));
const fNoteHint=(cp,n)=>fNotePg(cp,n)?FNOTE_PG:cp&&CPM[cp]&&n&&(CPM[cp].pgHide||[]).includes(n)?'Файл скрыт со страницы контрагента — примечание видно только сотрудникам':FNOTE_STAFF;
const fNoteHtml=(cp,n)=>{const t=fNoteOf(cp,n);return t?`<div class="f-note" title="Примечание к файлу">${esc(t)}</div>`:''};
// Переименование: название меняется в списке файлов записи и везде, где прототип помнит файл по названию
function fRenIn(arr,n,n2){if(!arr)return;const i=arr.indexOf(n);if(i>=0)arr[i]=n2}
function fRenMeta(cp,n,n2){gdRen(n,n2);const o=fmOwner(cp);if(o.fmeta&&o.fmeta[n]){o.fmeta[n2]=o.fmeta[n];delete o.fmeta[n]}if(cp&&CPM[cp]){const c=CPM[cp];if((c.pgHide||[]).includes(n))c.pgHide=c.pgHide.map(x=>x===n?n2:x);fRenIn(c.regFiles,n,n2);fRenIn(c.fromCp,n,n2)}if(FUP.has(n))FUP.add(n2)}
// Окно «Прикрепить файлы»: после выбора файлов — их список и необязательное примечание. files — выбранные в поле файлы, run(примечание) — прикрепить,
// cp — контрагент, если файлы его (не задачи): тогда подсказка, что примечание увидит клиент
function attachDlg(files,run,sub,cp){if(!files.length)return;if(typeof subMemFullDlg==='function'&&subMemFullDlg())return;const big=files.filter(x=>x.size>FILE_MAX_MB*1048576);
  openModal({form:true,noMax:true,render:()=>({title:files.length>1?`Прикрепить файлы: ${files.length}`:'Прикрепить файл',sub:sub?esc(sub):'',
    body:`<div class="list at-l">${files.map(x=>`<div class="li" style="cursor:default">${ic('file')}<div class="grow"><div class="t1">${esc(x.name)}${gdMark(x.name)}</div><div class="t2">${esc(fext(x.name))} · ${fmtSize(x.size)}</div></div></div>`).join('')}</div>${big.length?`<div class="note bad">${ic('alert')}<span>Файл больше ${FILE_MAX_MB} МБ: ${esc(big.map(x=>x.name).join(', '))}. Выберите файлы заново.</span></div>`:''}
    <div class="form">${fld('Примечание',`<textarea class="inp f-note-i" id="at-note" maxlength="${FNOTE_MAX}" placeholder="Необязательно: что это за документ"></textarea>`,{full:true,id:'at-note',hint:`${files.length>1?'Одно на все выбранные файлы. ':''}${fNoteHint(cp)}`})}</div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="at-ok" ${big.length?'disabled':''}>Прикрепить</button>`,
    mount(el,m){$('#at-ok',el).onclick=()=>{const note=fNoteClean(val(el,'at-note'));m.close();run(note)}}})})}
// Заменить файл может тот, кто может его удалить: прежний файл при замене пропадает
const fRepOk=f=>f.manual?can('filesDelete')||f.manual.by===S.me&&diffDays(TODAY,(f.manual.at||'').slice(0,10))<=1:fileDelOk(f.name);
const fEditOk=f=>feat('files')&&can('filesUpload')&&!!f.ren;
const FEDIT_WHY='Нужно право «Загружать файлы»';
const fEditAct=f=>f.ren?[{label:'Изменить',icon:'edit',disabled:!fEditOk(f),reason:FEDIT_WHY,run:()=>fileEditDlg(f)}]:[];
// Окно «Изменить файл»: название (расширение не меняется), примечание, замена файла. f — строка allFiles(); done(новое название) — после сохранения
function fileEditDlg(f,done){const cut=n=>{const i=n.lastIndexOf('.');return i>0?[n.slice(0,i),n.slice(i)]:[n,'']};const [base0,ext0]=cut(f.name);const repOk=fRepOk(f);
  openModal({form:true,render:()=>({title:'Изменить файл',sub:`${esc(f.kind)} · ${esc(f.src)}`,body:`<div class="form">
    ${fld('Название',`<div class="fe-n">${inp('fe-name',base0,`maxlength="${FNAME_MAX}" autocomplete="off"`)}<span class="mono muted" id="fe-ext">${esc(ext0)}</span></div>`,{req:true,full:true,id:'fe-name'})}
    ${fld('Примечание',`<textarea class="inp f-note-i" id="fe-note" maxlength="${FNOTE_MAX}" placeholder="Необязательно: что это за документ">${esc(f.note||'')}</textarea>`,{full:true,id:'fe-note',hint:fNoteHint(f.kind==='Задача'?null:f.cp,f.name)})}
    ${fld('Заменить файл',repOk?`<input class="inp" type="file" id="fe-f">`:`<span class="faint">Замена недоступна</span>`,{full:true,id:'fe-f',hint:repOk?`Необязательно. Сейчас: ${esc(fext(f.name))} · ${fmtSize(f.size)}. Новый файл встанет на место прежнего везде, где он виден; прежний удаляется без возможности вернуть`:'Заменить файл может тот, у кого есть право «Удалять файлы»; свой файл — в течение суток после загрузки'})}
    </div>`,foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="fe-ok">Сохранить</button>',
    mount(el,m){const fi=$('#fe-f',el);if(fi)fi.onchange=()=>{const x=fi.files[0];$('#fe-ext',el).textContent=x?cut(x.name)[1]:ext0};
      $('#fe-ok',el).onclick=()=>{const nf=fi&&fi.files[0]||null;const base=val(el,'fe-name').replace(/\s+/g,' ');const ext=nf?cut(nf.name)[1]:ext0;const n2=base+ext;const note=fNoteClean(val(el,'fe-note'));
        let e=!base?'Укажите название файла':/[\\/:*?"<>|]/.test(base)?'В названии нельзя использовать знаки \\ / : * ? " < > |':n2.length>FNAME_MAX?`Название длиннее ${FNAME_MAX} знаков`:'';
        if(!e&&n2!==f.name&&allFiles().some(x=>x.id!==f.id&&(x.cp||null)===(f.cp||null)&&x.name===n2))e=f.cp?'У этого контрагента уже есть файл с таким названием':'Среди общих файлов организации уже есть файл с таким названием';
        const ok1=setErr(el,'fe-name',e),ok2=setErr(el,'fe-f',nf&&nf.size>FILE_MAX_MB*1048576?`Файл больше ${FILE_MAX_MB} МБ`:'');if(!ok1||!ok2)return;
        const cp=f.cp||null,h=f.h&&f.h[1]!=null?f.h:null,lg=t=>{if(h)log(h[0],h[1],t,cp)};const did=[];
        if(n2!==f.name){f.ren(n2);if(cp&&fOwnKinds.includes(f.kind))fLinkRen(cp,f.name,n2);if(!f.manual){fRenMeta(cp,f.name,n2);if(fmGet(cp,n2).size==null)fmSet(cp,n2,{size:f.size})}lg(`Файл «${f.name}» переименован в «${n2}»`);did.push('ren')}
        if(note!==(f.note||'')){if(f.manual)f.manual.note=note;else fmSet(cp,n2,{note});lg(note?`Примечание к файлу «${n2}»: ${note}`:`Примечание к файлу «${n2}» убрано`);did.push('note')}
        if(nf){ftPush({name:f.name,cp,size:f.size,why:'rep',src:f.kind==='Загружен вручную'?'Загружен вручную':f.base||f.src,loc:null});const rp={at:nowStamp(),by:S.me};if(f.manual){f.manual.size=nf.size;f.manual.rep=rp}else fmSet(cp,n2,{size:nf.size,rep:rp});FUP.add(n2);lg(`Файл «${n2}» заменён: было ${fmtSize(f.size)}, стало ${fmtSize(nf.size)}`);did.push('rep')}
        if(f.manual&&did.length)touch(f.manual);
        m.close();if(!did.length)return;refreshAll();const top=MODALS[MODALS.length-1];if(top&&top.draw)top.draw();toast(did.includes('rep')?'Файл заменён':'Файл изменён','edit');done&&done(n2)}}})})}
/* ── Один файл — несколько ссылок (доработки 16.11.2026, блок 2) ──
   Файл контрагента — в его файлах (c.files: карточка, «Из свидетельства и выписки», «От контрагента») или загруженный вручную с контрагентом (FILES) —
   прикрепляется к записи того же контрагента ссылкой: название файла в списке lk записи, без копии и без новой загрузки.
   Файл один: одна строка в Файловом менеджере, в «Источнике» — все ссылки; «Изменить файл» меняет название и примечание везде;
   «Открепить» убирает только ссылку; удаление файла при ссылках спрашивает «Удалить отовсюду?»; удаление записи файл не трогает.
   Файл, прикреплённый к оплате за обслуживание, виден только с правом «Видеть плату за обслуживание» — везде (пункт 7). У задач ссылок нет. */
const feeSee=()=>feat('fee')&&can('fee');
// Все записи, у которых могут быть ссылки: {lk, cp, nm (как в меню «Перейти к источнику»), gen («также у …»), src (в «Источнике»), open, ent, id, sub, fee, vis}
function fLinkRecs(){const out=[],add=(o,x)=>{x.lk=o.lk||(o.lk=[]);out.push(x)};const dt=d=>fmtD(d);
  OPS.forEach(o=>{const k=opBase(o.kind);if(o.kind.endsWith('_x')||!o.cp)return;const m=OPK[k]||['Операция'],amt=k==='in'?(o.total??o.amount):Math.abs(o.amount);
    const r=k==='pay'&&o.report&&REPORTS.find(y=>y.id===o.report);
    const nm=k==='in'?`Поступление от ${dt(o.date)}`:k==='pay'?`Оплата налога от ${dt(o.date)}`:`${m[0]} от ${dt(o.date)}`;
    add(o,{rec:o,cp:o.cp,nm,gen:k==='in'?`поступления от ${dt(o.date)}`:k==='pay'?`оплаты налога от ${dt(o.date)}`:`операции «${m[0]}» от ${dt(o.date)}`,
      src:k==='in'?`Поступление ${dt(o.date)}, ${som(amt)}`:r?`Оплата ${T[r.t].short} ${r.plabel} — ${som(amt)} от ${dt(o.date)}`:`${m[0]} ${dt(o.date)}, ${som(amt)}`,
      open:()=>opWin({src:'op',ref:o}),ent:k==='in'?'in':'op',id:o.id,vis:taxVis()})});
  FEEPAYS.forEach(f=>{if(f.del)return;add(f,{rec:f,cp:f.cp,nm:`Оплата за обслуживание от ${dt(f.date)}`,gen:`оплаты за обслуживание от ${dt(f.date)}`,src:`Оплата за обслуживание ${dt(f.date)}, ${som(f.amount)}`,
    open:()=>opWin({src:'fee',ref:f}),ent:'fp',id:f.id,fee:true,vis:feeSee()})});
  REPORTS.forEach(r=>{const n=`${T[r.t].short} · ${r.plabel}`;add(r,{rec:r,cp:r.cp,nm:`Отчёт ${n}`,gen:`отчёта ${n}`,src:`Отчёт ${n}`,open:()=>openReport(r),ent:'r',id:r.id,vis:true})});
  SERVICES.forEach(s=>{if(s.del)return;add(s,{rec:s,cp:s.cp,nm:`Разовая услуга «${s.name}»`,gen:`разовой услуги «${s.name}»`,src:`Разовая услуга «${s.name}»`,open:()=>serviceCard(s),ent:'s',id:s.id,vis:true});
    s.pays.forEach(x=>{if(x.del)return;add(x,{rec:x,cp:s.cp,nm:`Оплата разовой услуги от ${dt(x.date)}`,gen:`оплаты разовой услуги «${s.name}» от ${dt(x.date)}`,src:`Оплата разовой услуги «${s.name}» ${dt(x.date)}, ${som(x.amount)}`,open:()=>opWin({src:'sp',ref:x,own:s}),ent:'s',id:s.id,sub:x.id,vis:true})})});
  PROJECTS.forEach(p=>{const v=projVisible(p);add(p,{rec:p,cp:p.cp,nm:`Проект «${p.name}»`,gen:`проекта «${p.name}»`,src:`Проект «${p.name}»`,open:()=>openProject(p),ent:'p',id:p.id,vis:v});
    p.pays.forEach(x=>{if(x.del)return;const k=x.back?['Возврат','возврата']:['Оплата','оплаты'];add(x,{rec:x,cp:p.cp,nm:`${k[0]} по проекту от ${dt(x.date)}`,gen:`${k[1]} по проекту «${p.name}» от ${dt(x.date)}`,src:`${k[0]} по проекту «${p.name}» ${dt(x.date)}, ${som(x.amount)}`,open:()=>opWin({src:'pt',ref:x,own:p}),ent:'p',id:p.id,sub:x.id,vis:v})})});
  return out}
// Ссылки файла контрагента cp с названием n: все (all) или только видимые сотруднику
const fLinksOf=(cp,n,all)=>fLinkRecs().filter(l=>l.cp===cp&&l.lk.includes(n)&&(all||l.vis));
// Файл привязан к оплате за обслуживание — без права «Видеть плату за обслуживание» его не видно нигде
const fFeeHid=(cp,n)=>!feeSee()&&FEEPAYS.some(f=>!f.del&&f.cp===cp&&(f.lk||[]).includes(n));
// Файлы контрагента, которые можно прикрепить ссылкой: его собственные (не файлы записей), видимые сотруднику
const fOwnKinds=['Контрагент','Загружен вручную'];
const fLinkable=cp=>allFiles().filter(x=>x.cp===cp&&fOwnKinds.includes(x.kind));
// Прикрепить ссылкой (без дублей) и записать в историю записи
function fLinkAdd(l,names,cp){const add=names.filter(n=>!l.lk.includes(n));if(!add.length)return [];l.lk.push(...add);
  HIST.push({at:nowStamp(),who:S.me,ent:l.ent,id:l.id,cp,sub:l.sub,what:`Прикреплены из файлов контрагента: ${add.join(', ')}`});ckSoon();return add}
// «Открепить»: убирается только ссылка, файл остаётся у контрагента
function fUnlink(l,n,cp){const i=l.lk.indexOf(n);if(i<0)return;l.lk.splice(i,1);HIST.push({at:nowStamp(),who:S.me,ent:l.ent,id:l.id,cp,sub:l.sub,what:`Откреплён файл «${n}»: он остался в файлах контрагента`});ckSoon()}
// Переименование файла контрагента — во всех ссылках на него
function fLinkRen(cp,n,n2){fLinkRecs().forEach(l=>{if(l.cp===cp)fRenIn(l.lk,n,n2)})}
// «Перейти к источнику»: файлы контрагента и каждая видимая ссылка
function fGoActs(f){const ls=f.links||[];if(!ls.length)return f.open?[{label:'Перейти к источнику',icon:FKIND[f.kind],run:f.open}]:[];
  return [...(f.open?[{label:'Перейти к источнику: файлы контрагента',icon:'building',run:f.open}]:[]),...ls.map(l=>({label:'Перейти к источнику: '+l.nm,icon:'link',run:l.open}))]}
// Ссылки удаляемого файла — для «Вернуть» в Админке (file-trash.js): кладутся сюда перед удалением
let FT_LK=[];
// Удаление файла: при ссылках — «Удалить отовсюду?» со всеми ссылками; файл пропадает из записей и у контрагента
function fDelDlg(f,done){const ls=f.cp?fLinksOf(f.cp,f.name,true):[],seen=ls.filter(l=>l.vis),hid=ls.length-seen.length;
  const lst=[...seen.map(l=>l.nm.charAt(0).toLowerCase()+l.nm.slice(1)),...(hid?[`ещё ${hid} ${plural(hid,'запись','записи','записей')}, которых вам не видно`]:[])].join('; ');
  confirmDlg({title:`Удалить «${esc(f.name)}»?`,text:ls.length?`Файл прикреплён ещё к: ${esc(lst)}. Удалить отовсюду? Файл пропадёт из файлов контрагента, из этих записей и из Файлового менеджера; удаление записывается в историю каждой записи.`
      :f.manual?'Файл загружен вручную и нигде больше не прикреплён.':`Файл пропадёт из записи «${esc(f.src)}» и из файлового менеджера. Удаление записывается в историю записи.`,
    ok:ls.length?'Удалить отовсюду':'Удалить',danger:true,run:()=>{FT_LK=ls.map(l=>({ent:l.ent,id:l.id,sub:l.sub??null}));ls.forEach(l=>{const i=l.lk.indexOf(f.name);if(i>=0)l.lk.splice(i,1);HIST.push({at:nowStamp(),who:S.me,ent:l.ent,id:l.id,cp:f.cp,sub:l.sub,what:`Удалён файл «${f.name}» (был прикреплён из файлов контрагента)`})});
      if(f.manual){ftPush({name:f.name,cp:f.cp,manual:f.manual,links:FT_LK});FT_LK=[];FILES.splice(FILES.indexOf(f.manual),1);if(f.cp)log('cp',f.cp,`Удалён файл: ${f.name}`,f.cp)}else f.rm();FT_LK=[];refreshAll();done&&done();toast(ls.length?'Файл удалён отовсюду':'Файл удалён','trash')}})}
const fDelOk=f=>f.manual?can('filesDelete')||f.manual.by===S.me&&diffDays(TODAY,(f.manual.at||'').slice(0,10))<=1:!!f.rm&&fileDelOk(f.name);
// Окно «Из файлов контрагента»: принятые файлы этого контрагента (название, откуда, когда, примечание), поиск, выбор нескольких; skip — уже прикреплённые к записи
function fPickDlg(cp,skip,done){const st={q:'',sel:new Set()};const c=CPM[cp];
  openModal({form:true,size:'mid',render:m=>{const all=fLinkable(cp).filter(x=>!skip.includes(x.name)),q=st.q.trim().toLowerCase(),fs=q?all.filter(x=>(x.name+' '+x.note+' '+x.base).toLowerCase().includes(q)):all;
    return {title:'Из файлов контрагента',sub:c?esc(c.name):'',body:all.length?`${inp('fk-q',st.q,'placeholder="Найти по названию или примечанию" autocomplete="off" aria-label="Найти файл"')}
      <div class="list fk-l" style="margin-top:8px">${fs.length?fs.map(x=>`<label class="li" style="cursor:pointer"><input type="checkbox" data-fk="${esc(x.name)}" ${st.sel.has(x.name)?'checked':''}>${ic('file')}<div class="grow"><div class="t1">${esc(x.name)}</div><div class="t2">${esc(x.base)} · ${fmtD(x.date)} · ${esc(fext(x.name))}, ${fmtSize(x.size)}${x.links.length?' · также у '+esc(x.links.map(l=>l.gen).join(', ')):''}</div>${x.note?`<div class="f-note">${esc(x.note)}</div>`:''}</div></label>`).join(''):`<span class="faint">Ничего не найдено</span>`}</div>
      <span class="hint">Прикрепится ссылкой, без копии</span>`
      :`<div class="state">${ic('folder','lg')}<b>${skip.length?'Все файлы контрагента уже прикреплены':'У контрагента пока нет файлов'}</b><span>Сюда попадают файлы карточки контрагента, принятые «Отправленные файлы» и загруженные вручную с этим контрагентом.</span></div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="fk-ok" ${st.sel.size?'':'disabled'}>${ic('link','sm')}Прикрепить${st.sel.size?': '+st.sel.size:''}</button>`,
    mount(el){const q=$('#fk-q',el);if(q){q.oninput=e=>{st.q=e.target.value;m.draw();const n=document.getElementById('fk-q');if(n){n.focus();n.setSelectionRange(st.q.length,st.q.length)}}}
      $$('[data-fk]',el).forEach(b=>b.onchange=()=>{b.checked?st.sel.add(b.dataset.fk):st.sel.delete(b.dataset.fk);const ok=$('#fk-ok',el);ok.disabled=!st.sel.size;ok.innerHTML=`${ic('link','sm')}Прикрепить${st.sel.size?': '+st.sel.size:''}`});
      $('#fk-ok',el).onclick=()=>{if(!st.sel.size)return;m.close();done([...st.sel])}}}}})}
// Поле формы: кнопка «Из файлов контрагента» и выбранные файлы (прикрепятся ссылкой при сохранении записи). st.lk — выбранные названия
function fPickRow(lk,id){return `<div class="row" style="gap:6px;margin-bottom:6px;flex-wrap:wrap" id="${id}">${lk.map((n,i)=>`<span class="tag">${ic('link','sm')}${esc(n)}<button class="icon-btn sm" type="button" data-fkx="${id}:${i}" title="Не прикреплять" aria-label="Не прикреплять ${esc(n)}">${ic('x','sm')}</button></span>`).join('')}<button class="btn sm" type="button" id="${id}-pick">${ic('folder','sm')}Из файлов контрагента</button></div>`}
// Привязать кнопку и «×» у выбранных; строка перерисовывается сама, без перерисовки окна (выбранные в поле файлы не теряются). cp — контрагент или функция, которая его вернёт
function fPickBind(el,id,cp,lk,skip){const bind=()=>{const b=$('#'+id+'-pick',el);if(b)b.onclick=()=>{const c=typeof cp==='function'?cp():cp;if(!c)return toast('Сначала выберите контрагента','alert',true);
    fPickDlg(c,[...lk,...(skip?skip():[])],ns=>{ns.forEach(n=>{if(!lk.includes(n))lk.push(n)});draw()})};
  $$('[data-fkx]',el).forEach(x=>{if(!x.dataset.fkx.startsWith(id+':'))return;x.onclick=()=>{lk.splice(+x.dataset.fkx.split(':')[1],1);draw()}})};
  const draw=()=>{const r=$('#'+id,el);if(!r)return;r.outerHTML=fPickRow(lk,id);bind()};bind()}
// После сохранения формы: выбранные файлы — ссылками к новой записи, в её историю
function fPickSave(rec,lk,ent,id,cp,sub){if(!lk.length)return;fLinkAdd({lk:rec.lk||(rec.lk=[]),ent,id,sub},lk,cp)}
function allFiles(){const out=[];const vc=new Set(visCps(true,'files').map(c=>c.id));
  // Ссылки файлов контрагента на записи (блок 2): одна выборка на весь список
  const LM=new Map();fLinkRecs().forEach(l=>l.lk.forEach(n=>{const k=l.cp+'\u0000'+n;if(!LM.has(k))LM.set(k,[]);LM.get(k).push(l)}));const feeOk=feeSee();
  const add=(o)=>{const fm=o.manual||fmGet(o.cp,o.name);o.size=fm.size!=null?fm.size:fsize(o.name);o.note=fm.note||'';o.rep=fm.rep||null;o.base=o.src;o.links=[];
    if(o.cp&&fOwnKinds.includes(o.kind)){const ls=LM.get(o.cp+'\u0000'+o.name)||[];if(!feeOk&&ls.some(l=>l.fee))return;o.links=ls.filter(l=>l.vis);
      if(o.links.length){o.src=[o.base,...o.links.map(l=>l.src)].join(' · ');o.also='также у '+o.links.map(l=>l.gen).join(', ')}}
    out.push(o)};
  CPS.forEach(c=>{if(!vc.has(c.id))return;(c.files||[]).forEach((n,i)=>add({id:`c${c.id}:${i}`,name:n,cp:c.id,kind:'Контрагент',src:(c.regFiles||[]).includes(n)?'Из свидетельства и выписки':(c.fromCp||[]).includes(n)?'От контрагента':'Карточка контрагента',date:(c._ua||c.start).slice(0,10),by:c._ub||c.resp,h:['cp',c.id],open:()=>openCp(c,'files'),rm:()=>fRm(c.files,n,'cp',c.id,c.id),ren:n2=>fRenIn(c.files,n,n2)}))});
  REPORTS.forEach(r=>{if(!vc.has(r.cp)||!r.files.length)return;r.files.forEach((n,i)=>add({id:`r${r.id}:${i}`,name:n,cp:r.cp,kind:'Отчёт',src:`${T[r.t].short} · ${r.plabel}`,date:r.subDate||TODAY,by:r.resp,h:['r',r.id],open:()=>openReport(r),rm:()=>fRm(r.files,n,'r',r.id,r.cp),ren:n2=>fRenIn(r.files,n,n2)}))});
  if(feat('tasks'))TASKS.forEach(t=>{if(!t.file||(t.cp&&!vc.has(t.cp)))return;add({id:`t${t.id}`,name:t.file,cp:t.cp,kind:'Задача',src:t.title,date:t.doneAt||t.created,by:t.exec,h:['t',t.id],open:()=>openTask(t),rm:()=>{const n=t.file;ftPush({name:n,cp:t.cp,loc:{t:'t',id:t.id}});t.file='';log('t',t.id,'Удалён файл: '+n,t.cp)},ren:n2=>{t.file=n2}})});
  if(taxVis())OPS.forEach(o=>{if(o.kind!=='pay'||!vc.has(o.cp))return;const r=REPORTS.find(y=>y.id===o.report);(o.files||[]).forEach((n,i)=>add({id:`x${o.id}:${i}`,name:n,cp:o.cp,kind:'Оплата налога',src:`Оплата ${r?T[r.t].short+' '+r.plabel:''} — ${som(o.amount)} от ${fmtD(o.date)}`,date:o.date,by:o.by,h:r?['r',r.id]:['cp',o.cp],open:r?()=>openReport(r):null,rm:()=>fRm(o.files,n,r?'r':'cp',r?r.id:o.cp,o.cp),ren:n2=>fRenIn(o.files,n,n2)}))});
  if(taxVis())OPS.forEach(o=>{if(o.kind!=='in'||!vc.has(o.cp))return;(o.files||[]).forEach((n,i)=>add({id:`o${o.id}:${i}`,name:n,cp:o.cp,kind:'Поступление',src:`Поступление ${som(o.total??o.amount)} от ${fmtD(o.date)}`,date:o.date,by:o.by,h:['cp',o.cp],open:()=>inCard(o),rm:()=>fRm(o.files,n,'cp',o.cp,o.cp),ren:n2=>fRenIn(o.files,n,n2)}))});
  SERVICES.forEach(s=>{if(!vc.has(s.cp))return;[...s.files,...s.pays.flatMap(p=>p.files||[])].forEach((n,i)=>add({id:`s${s.id}:${i}`,name:n,cp:s.cp,kind:'Разовая услуга',src:s.name,date:s.date,by:s.resp,h:['s',s.id],open:()=>serviceCard(s),rm:()=>fRm(s.files.includes(n)?s.files:(s.pays.find(x=>(x.files||[]).includes(n))||{}).files,n,'s',s.id,s.cp),ren:n2=>fRenIn(s.files.includes(n)?s.files:(s.pays.find(x=>(x.files||[]).includes(n))||{}).files,n,n2)}))});
  PROJECTS.forEach(p=>{if(!vc.has(p.cp)||!projVisible(p))return;[...p.files,...p.pays.flatMap(x=>x.files||[])].forEach((n,i)=>add({id:`p${p.id}:${i}`,name:n,cp:p.cp,kind:'Проект',src:p.name,date:p.from,by:p.lead||p.resps[0],h:['p',p.id],open:()=>openProject(p),rm:()=>fRm(p.files.includes(n)?p.files:(p.pays.find(x=>(x.files||[]).includes(n))||{}).files,n,'p',p.id,p.cp),ren:n2=>fRenIn(p.files.includes(n)?p.files:(p.pays.find(x=>(x.files||[]).includes(n))||{}).files,n,n2)}))});
  FILES.forEach(f=>{if(f.cp&&!vc.has(f.cp))return;add({id:f.id,name:f.name,cp:f.cp,kind:'Загружен вручную',src:'Загружен вручную',date:f.at,by:f.by,manual:f,h:['cp',f.cp],open:null,ren:n2=>{f.name=n2}})});
  return out}
// Удаление прикреплённого файла из списка модуля: файл пропадает из записи, удаление пишется в её историю
function fRm(arr,n,ent,id,cp){if(!arr)return;const i=arr.indexOf(n);if(i>=0){ftPush({arr,name:n,cp,links:FT_LK});arr.splice(i,1)}FT_LK=[];log(ent,id,'Удалён файл: '+n,cp)}
const FKIND_L={'Загружен вручную':'Загружено вручную','Контрагент':'Карточки контрагентов','Отчёт':'К отчётам','Задача':'К задачам','Поступление':'К поступлениям','Оплата налога':'К оплатам налогов','Разовая услуга':'К разовым услугам','Проект':'К проектам'};
function filesAdd(){return can('filesUpload')?[{label:'Загрузить файл',icon:'upload',run:()=>uploadDlg()}]:[]}
function renderFiles(body,tab,fresh){if(tab==='sent')return renderSent(body,fresh);const all=allFiles();
  body.innerHTML=`<div class="plates">${Object.keys(FKIND).filter(k=>k==='Загружен вручную'||all.some(f=>f.kind===k)).map(k=>plate({id:k,icon:FKIND[k],color:k==='Загружен вручную'?'purple':'blue',label:FKIND_L[k]||k,value:all.filter(f=>f.kind===k).length})).join('')}</div><div id="flg"></div>`;
  body.querySelector('.plates').onclick=e=>{const b=e.target.closest('[data-plate]');if(!b)return;const g=GS.files;if(!g)return;g.filters={kind:{type:'enum',vals:[b.dataset.plate]}};g.page=0;renderPage()};
  grid($('#flg',body),{id:'files',audit:x=>x.manual||{_ca:x.date+' 09:00',_cb:x.by},cols:[
    {key:'name',label:'Файл',type:'text',w:320,val:f=>f.name,html:f=>`${ic('file','sm')} <span class="strong">${esc(f.name)}</span>${gdMark(f.name)}`},
    {key:'ext',label:'Тип',type:'enum',w:80,val:f=>fext(f.name),hide:true},
    {key:'kind',label:'Откуда',type:'enum',w:170,hide:true,val:f=>f.kind,html:f=>`<span class="tag">${ic(FKIND[f.kind],'sm')} ${esc(f.kind)}</span>`},
    {key:'src',label:'Источник',type:'text',w:280,val:f=>f.src},
    {key:'cp',label:'Контрагент',type:'enum',inn:true,w:210,val:f=>f.cp?CPM[f.cp].name:'',html:f=>f.cp?esc(CPM[f.cp].name):'<span class="faint">общий файл</span>'},
    {key:'date',label:'Дата',type:'date',w:110,val:f=>f.date},
    {key:'size',label:'Размер',type:'int',w:100,num:true,val:f=>f.size,html:f=>fmtSize(f.size),hide:true},
    {key:'by',label:'Загрузил',type:'enum',w:130,val:f=>whoName(f.by)},
    {key:'desc',label:'Примечание',type:'text',w:220,val:f=>f.note||''},
    ...(feat('cppage')?[{key:'pg',label:'На странице контрагента',type:'enum',w:190,hide:true,val:pgFileTxt,html:f=>{const t=pgFileTxt(f);return t==='—'?'<span class="faint">—</span>':t==='Скрыт'?`<span class="muted">${ic('eyeoff','sm')} Скрыт</span>`:`${ic('eye','sm')} Да`}}]:[])],
    rows:allFiles,title:'name',noun:['файл','файла','файлов'],sort:{key:'date',dir:-1},preset:S.preset,simulateLoad:fresh,open:f=>openFile(f,fvGridRows('files')),
    actions:f=>[{label:'Открыть',icon:'eye',run:()=>openFile(f,fvGridRows('files'))},{label:'Скачать',icon:'download',run:()=>toast('Скачивание: '+f.name,'download')},...fGoActs(f),...fEditAct(f),...pgFileAct(f),...(f.manual||f.rm?[{sep:true},{label:f.links.length?'Удалить отовсюду':'Удалить',icon:'trash',danger:true,disabled:!fDelOk(f),reason:'Нужно право «Удалять файлы»: свой файл можно удалить без права в течение суток',run:()=>fDelDlg(f)}]:[])],
    empty:{icon:'folder',title:'Файлов пока нет',add:()=>uploadDlg()}});
}
// Окно файла — просмотр (ui/file-view.js, доработки 16.11.2026, блок 5) и сведения о файле; list — файлы того же списка для «‹ ›»
function openFile(f,list){if(!f)return;list=list&&list.length?list:[f];const i=Math.max(0,list.findIndex(x=>x.id===f.id));fileView(list,i,{sub:f=>`${esc(f.kind)} · ${esc(f.src)}`,dl:f=>toast('Скачивание: '+f.name,'download'),info:f=>`<div class="box"><div class="kv"><div><span class="k">Откуда</span><span class="v">${esc(f.kind)}${gdMark(f.name)}</span></div><div><span class="k">Источник</span><span class="v">${f.links&&f.links.length?`${esc(f.base)}${f.links.map((l,i)=>` · <button class="linkbtn" data-fol="${i}">${esc(l.src)}</button>`).join('')}`:esc(f.src)}</span></div><div><span class="k">Контрагент</span><span class="v">${f.cp?esc(CPM[f.cp].name):'общий файл организации'}</span></div><div><span class="k">Загрузил</span><span class="v">${esc(whoName(f.by)||'—')}, ${fmtD(f.date)}</span></div>${f.rep?`<div><span class="k">Заменён</span><span class="v">${esc(whoName(f.rep.by)||'—')}, ${fmtDT(f.rep.at)}</span></div>`:''}<div style="grid-column:1/-1"><span class="k">Примечание</span><span class="v">${f.note?esc(f.note):'<span class="faint">нет</span>'}</span></div></div></div>`,
  foot:f=>`${f.ren?`<button class="btn" id="fo-ed" ${fEditOk(f)?'':`disabled title="${FEDIT_WHY}"`}>${ic('edit','sm')}Изменить</button>`:''}${f.manual||f.rm?`<button class="btn danger" id="fo-del" ${fDelOk(f)?'':'disabled title="Нужно право «Удалять файлы»: свой файл можно удалить без права в течение суток"'}>${ic('trash','sm')}${f.links&&f.links.length?'Удалить отовсюду':'Удалить'}</button>`:''}<div class="grow"></div>${f.open?`<button class="btn cta" id="fo-src">${ic(FKIND[f.kind],'sm')}${f.links&&f.links.length?'Файлы контрагента':'Перейти к источнику'}</button>`:'<button class="btn cta" data-close>Готово</button>'}`,
  mount(el,m,f){if($('#fo-ed',el))$('#fo-ed',el).onclick=()=>fileEditDlg(f,()=>{m.close();const nf=allFiles().find(x=>x.id===f.id);if(nf)openFile(nf,list.map(x=>x.id===nf.id?nf:x))});if($('#fo-src',el))$('#fo-src',el).onclick=()=>{m.close();f.open()};
    $$('[data-fol]',el).forEach(b=>b.onclick=()=>{const l=f.links[+b.dataset.fol];if(!l)return;m.close();l.open()});if($('#fo-del',el))$('#fo-del',el).onclick=()=>fDelDlg(f,()=>m.close())}})}
function uploadDlg(c0){if(typeof subMemFullDlg==='function'&&subMemFullDlg())return;openModal({form:true,render:()=>({title:'Загрузить файл',body:`<div class="form">${fld('Файлы',`<input class="inp" type="file" id="up-f" multiple>`,{req:true,full:true,id:'up-f'})}${fld('Контрагент',cpSel('up-cp',visCps(false,'files'),c0?c0.id:'',{empty:'— общий файл организации —'}),{id:'up-cp',hint:'Файл контрагента виден и в его карточке'})}${fld('Примечание',`<textarea class="inp f-note-i" id="up-note" maxlength="${FNOTE_MAX}" placeholder="Необязательно: что это за документ"></textarea>`,{full:true,id:'up-note',hint:fNoteHint(c0&&c0.id)})}${feat('cppage')?`<label class="check-row" id="up-pgr" style="grid-column:1/-1;border-bottom:0"><input type="checkbox" id="up-pg" checked><span class="grow">Показывать контрагенту на его странице<div class="hint">В разделе «Файлы» страницы контрагента по ссылке. Для общего файла организации не действует</div></span></label>`:''}</div>`,
  foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="up-ok">Загрузить</button>',
  mount(el,m){const nh=()=>{const h=$('[data-f="up-note"] .hint',el),cp=+val(el,'up-cp')||null,pg=$('#up-pg',el);if(h)h.textContent=fNotePg(cp)&&(!pg||pg.checked)?FNOTE_PG:FNOTE_STAFF};
    $('#up-cp',el).addEventListener('change',nh);if($('#up-pg',el))$('#up-pg',el).addEventListener('change',nh);nh();
    $('#up-ok',el).onclick=()=>{const fs=[...$('#up-f',el).files];if(!setErr(el,'up-f',fs.length?'':'Выберите хотя бы один файл'))return;const big=fs.filter(x=>x.size>20*1048576);if(!setErr(el,'up-f',big.length?`Файл больше 20 МБ: ${big.map(x=>x.name).join(', ')}`:''))return;const cp=+val(el,'up-cp')||null;fs.forEach(x=>FILES.push(born({id:'m'+(FILES.length+1)+'u'+Date.now()%10000,name:x.name,size:x.size,cp,by:S.me,at:TODAY,note:fNoteClean(val(el,'up-note'))})));if(cp)log('cp',cp,'Загружены файлы: '+fs.map(x=>x.name).join(', '),cp);
    const pg=$('#up-pg',el);if(cp&&pg&&!pg.checked)fs.forEach(x=>pgFileSet(cp,x.name,true,'cp',cp));m.close();refreshAll();toast(`Загружено: ${fs.length}`,'upload')}}})})}

