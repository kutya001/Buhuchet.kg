'use strict';
// Модуль «Файловый менеджер»
/* ═════════════ Файловый менеджер ═════════════ */
function fsize(n){let h=7;for(const ch of n)h=(h*31+ch.charCodeAt(0))>>>0;return 38000+h%2400000}
function fmtSize(b){return b<1048576?Math.round(b/1024)+' КБ':(b/1048576).toFixed(1).replace('.',',')+' МБ'}
const fext=n=>{const i=n.lastIndexOf('.');return i>0?n.slice(i+1).toUpperCase():'ФАЙЛ'};
const FKIND={'Контрагент':'building','Отчёт':'file','Задача':'task','Поступление':'wallet','Оплата налога':'send','Разовая услуга':'coins','Проект':'briefcase','Оплата за обслуживание':'coins','Загружен вручную':'upload'};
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
function fRenMeta(cp,n,n2){gdRen(n,n2);const o=fmOwner(cp);if(o.fmeta&&o.fmeta[n]){o.fmeta[n2]=o.fmeta[n];delete o.fmeta[n]}if(cp&&CPM[cp]){const c=CPM[cp];if((c.pgHide||[]).includes(n))c.pgHide=c.pgHide.map(x=>x===n?n2:x);fRenIn(c.regFiles,n,n2);(c.contracts||[]).forEach(x=>fRenIn(x.files,n,n2));fRenIn(c.fromCp,n,n2)}if(FUP.has(n))FUP.add(n2)}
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
      src:k==='in'?`Поступление ${dt(o.date)}, ${som(amt)}`:r?`Оплата ${repTitle(r)} ${r.plabel} — ${som(amt)} от ${dt(o.date)}`:`${m[0]} ${dt(o.date)}, ${som(amt)}`,
      open:()=>opWin({src:'op',ref:o}),ent:k==='in'?'in':'op',id:o.id,vis:taxVis()})});
  FEEPAYS.forEach(f=>{if(f.del)return;add(f,{rec:f,cp:f.cp,nm:`Оплата за обслуживание от ${dt(f.date)}`,gen:`оплаты за обслуживание от ${dt(f.date)}`,src:`Оплата за обслуживание ${dt(f.date)}, ${som(f.amount)}`,
    open:()=>opWin({src:'fee',ref:f}),ent:'fp',id:f.id,fee:true,vis:feeSee()})});
  REPORTS.forEach(r=>{const n=`${repTitle(r)} · ${r.plabel}`;add(r,{rec:r,cp:r.cp,nm:`Отчёт ${n}`,gen:`отчёта ${n}`,src:`Отчёт ${n}`,open:()=>openReport(r),ent:'r',id:r.id,vis:true})});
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
  const add=(o)=>{const fm=o.manual||fmGet(o.cp,o.name);o.size=fm.size!=null?fm.size:fsize(o.name);o.note=fm.note||'';o.rep=fm.rep||null;o.base=o.src;o.links=[];o.main=fMainOf(o);o.fold=fm.fold&&fdById(fm.fold)?fm.fold:'';o.folder=o.fold?'f:'+o.fold:o.main;
    if(o.cp&&fOwnKinds.includes(o.kind)){const ls=LM.get(o.cp+'\u0000'+o.name)||[];if(!feeOk&&ls.some(l=>l.fee))return;o.links=ls.filter(l=>l.vis);
      if(o.links.length){o.src=[o.base,...o.links.map(l=>l.src)].join(' · ');o.also='также у '+o.links.map(l=>l.gen).join(', ')}}
    out.push(o)};
  CPS.forEach(c=>{if(!vc.has(c.id))return;(c.files||[]).forEach((n,i)=>add({id:`c${c.id}:${i}`,name:n,cp:c.id,kind:'Контрагент',src:(c.regFiles||[]).includes(n)?'Из свидетельства и выписки':(c.fromCp||[]).includes(n)?'От контрагента':'Карточка контрагента',date:(c._ua||c.start).slice(0,10),by:c._ub||c.resp,h:['cp',c.id],open:()=>openCp(c,'files'),rm:()=>fRm(c.files,n,'cp',c.id,c.id),ren:n2=>fRenIn(c.files,n,n2)}))});
  REPORTS.forEach(r=>{if(!vc.has(r.cp)||!r.files.length)return;r.files.forEach((n,i)=>add({id:`r${r.id}:${i}`,name:n,cp:r.cp,kind:'Отчёт',src:`${repTitle(r)} · ${r.plabel}`,date:r.subDate||TODAY,by:r.resp,h:['r',r.id],open:()=>openReport(r),rm:()=>fRm(r.files,n,'r',r.id,r.cp),ren:n2=>fRenIn(r.files,n,n2)}))});
  if(feat('tasks'))TASKS.forEach(t=>{if(!t.file||(t.cp&&!vc.has(t.cp)))return;add({id:`t${t.id}`,name:t.file,cp:t.cp,kind:'Задача',src:t.title,date:t.doneAt||t.created,by:t.exec,h:['t',t.id],open:()=>openTask(t),rm:()=>{const n=t.file;ftPush({name:n,cp:t.cp,loc:{t:'t',id:t.id}});t.file='';log('t',t.id,'Удалён файл: '+n,t.cp)},ren:n2=>{t.file=n2}})});
  if(taxVis())OPS.forEach(o=>{if(o.kind!=='pay'||!vc.has(o.cp))return;const r=REPORTS.find(y=>y.id===o.report);(o.files||[]).forEach((n,i)=>add({id:`x${o.id}:${i}`,name:n,cp:o.cp,kind:'Оплата налога',src:`Оплата ${r?repTitle(r)+' '+r.plabel:''} — ${som(o.amount)} от ${fmtD(o.date)}`,date:o.date,by:o.by,h:r?['r',r.id]:['cp',o.cp],open:r?()=>openReport(r):null,rm:()=>fRm(o.files,n,r?'r':'cp',r?r.id:o.cp,o.cp),ren:n2=>fRenIn(o.files,n,n2)}))});
  if(taxVis())OPS.forEach(o=>{if(o.kind!=='in'||!vc.has(o.cp))return;(o.files||[]).forEach((n,i)=>add({id:`o${o.id}:${i}`,name:n,cp:o.cp,kind:'Поступление',src:`Поступление ${som(o.total??o.amount)} от ${fmtD(o.date)}`,date:o.date,by:o.by,h:['cp',o.cp],open:()=>inCard(o),rm:()=>fRm(o.files,n,'cp',o.cp,o.cp),ren:n2=>fRenIn(o.files,n,n2)}))});
  SERVICES.forEach(s=>{if(!vc.has(s.cp))return;[...s.files,...s.pays.flatMap(p=>p.files||[])].forEach((n,i)=>add({id:`s${s.id}:${i}`,name:n,cp:s.cp,kind:'Разовая услуга',src:s.name,date:s.date,by:s.resp,h:['s',s.id],open:()=>serviceCard(s),rm:()=>fRm(s.files.includes(n)?s.files:(s.pays.find(x=>(x.files||[]).includes(n))||{}).files,n,'s',s.id,s.cp),ren:n2=>fRenIn(s.files.includes(n)?s.files:(s.pays.find(x=>(x.files||[]).includes(n))||{}).files,n,n2)}))});
  PROJECTS.forEach(p=>{if(!vc.has(p.cp)||!projVisible(p))return;[...p.files,...p.pays.flatMap(x=>x.files||[])].forEach((n,i)=>add({id:`p${p.id}:${i}`,name:n,cp:p.cp,kind:'Проект',src:p.name,date:p.from,by:p.lead||p.resps[0],h:['p',p.id],open:()=>openProject(p),rm:()=>fRm(p.files.includes(n)?p.files:(p.pays.find(x=>(x.files||[]).includes(n))||{}).files,n,'p',p.id,p.cp),ren:n2=>fRenIn(p.files.includes(n)?p.files:(p.pays.find(x=>(x.files||[]).includes(n))||{}).files,n,n2)}))});
  if(feeOk)FEEPAYS.forEach(x=>{if(x.del||!vc.has(x.cp))return;(x.files||[]).forEach((n,i)=>add({id:`fp${x.id}:${i}`,name:n,cp:x.cp,kind:'Оплата за обслуживание',src:`${x.back?'Возврат аванса':'Оплата за обслуживание'} ${som(x.amount)} от ${fmtD(x.date)}`,date:x.date,by:x.by||x._cb,h:['fp',x.id],open:()=>opWin({src:'fee',ref:x}),rm:()=>fRm(x.files,n,'fp',x.id,x.cp),ren:n2=>fRenIn(x.files,n,n2)}))});
  FILES.forEach(f=>{if(f.cp&&!vc.has(f.cp))return;add({id:f.id,name:f.name,cp:f.cp,kind:'Загружен вручную',src:'Загружен вручную',date:f.at,by:f.by,manual:f,h:['cp',f.cp],open:null,ren:n2=>{f.name=n2}})});
  return out}
// Удаление прикреплённого файла из списка модуля: файл пропадает из записи, удаление пишется в её историю
function fRm(arr,n,ent,id,cp){if(!arr)return;const i=arr.indexOf(n);if(i>=0){ftPush({arr,name:n,cp,links:FT_LK});arr.splice(i,1)}FT_LK=[];log(ent,id,'Удалён файл: '+n,cp)}
const FKIND_L={'Загружен вручную':'Загружено вручную','Контрагент':'Карточки контрагентов','Отчёт':'К отчётам','Задача':'К задачам','Поступление':'К поступлениям','Оплата налога':'К оплатам налогов','Разовая услуга':'К разовым услугам','Проект':'К проектам','Оплата за обслуживание':'К оплатам за обслуживание'};
function filesAdd(){return can('filesUpload')?[{label:'Загрузить файл',icon:'upload',run:()=>uploadDlg(null,FD_OPEN)}]:[]}
function renderFiles(body,tab,fresh){if(tab==='sent')return renderSent(body,fresh);const all=allFiles();
  if(FD_OPEN&&!(FD_OPEN.startsWith('f:')?fdById(FD_OPEN.slice(2)):all.some(f=>f.folder===FD_OPEN)))FD_OPEN='';
  if(FD_OPEN.startsWith('f:'))fdChain(FD_OPEN.slice(2)).slice(0,-1).forEach(x=>FD_EXP.add(x.id));
  body.innerHTML=`<div class="fd-wrap"><nav class="fd-side" aria-label="Папки">${fdSideHtml(all)}</nav><div class="fd-main"><div class="fd-top">${fdCurHtml(all)}</div><div id="flg"></div></div></div>`;
  fdSideBind(body.querySelector('.fd-side'));fdCurBind(body.querySelector('.fd-top'));
  grid($('#flg',body),{id:'files',audit:x=>x.manual||{_ca:x.date+' 09:00',_cb:x.by},cols:[
    {key:'name',label:'Файл',type:'text',w:320,val:f=>f.name,html:f=>`${ic('file','sm')} <span class="strong">${esc(f.name)}</span>${gdMark(f.name)}`},
    {key:'ext',label:'Тип',type:'enum',w:80,val:f=>fext(f.name),hide:true},
    {key:'kind',label:'Откуда',type:'enum',w:170,hide:true,val:f=>f.kind,html:f=>`<span class="tag">${ic(FKIND[f.kind],'sm')} ${esc(f.kind)}</span>`},
    {key:'src',label:'Источник',type:'text',w:280,val:f=>f.src},
    {key:'fold',label:'Папка',type:'enum',w:180,val:f=>fdKeyName(f.folder),html:f=>`${ic('folder','sm')} ${esc(fdKeyName(f.folder))}`},
    {key:'cp',label:'Контрагент',type:'enum',inn:true,w:210,val:f=>f.cp?CPM[f.cp].name:'',html:f=>f.cp?esc(CPM[f.cp].name):'<span class="faint">общий файл</span>'},
    {key:'date',label:'Дата',type:'date',w:110,val:f=>f.date},
    {key:'size',label:'Размер',type:'int',w:100,num:true,val:f=>f.size,html:f=>fmtSize(f.size),hide:true},
    {key:'by',label:'Загрузил',type:'enum',w:130,val:f=>whoName(f.by)},
    {key:'desc',label:'Примечание',type:'text',w:220,val:f=>f.note||''},
    ...(feat('cppage')?[{key:'pg',label:'На странице контрагента',type:'enum',w:190,hide:true,val:pgFileTxt,html:f=>{const t=pgFileTxt(f);return t==='—'?'<span class="faint">—</span>':t==='Скрыт'?`<span class="muted">${ic('eyeoff','sm')} Скрыт</span>`:`${ic('eye','sm')} Да`}}]:[])],
    rows:()=>{const q=S.search.trim()&&FD_OPEN.startsWith('f:')?new Set(fdDesc(FD_OPEN.slice(2)).map(x=>'f:'+x)):null;return allFiles().filter(f=>!FD_OPEN||f.folder===FD_OPEN||q&&q.has(f.folder))},title:'name',noun:['файл','файла','файлов'],bulk:feat('files')&&can('filesUpload')?[{label:'В папку',icon:'folder',run:(rs,done)=>fMoveDlg(rs,done)}]:null,sort:{key:'date',dir:-1},preset:S.preset,simulateLoad:fresh,open:f=>openFile(f,fvGridRows('files')),
    actions:f=>[{label:'Открыть',icon:'eye',run:()=>openFile(f,fvGridRows('files'))},{label:'Скачать',icon:'download',run:()=>toast('Скачивание: '+f.name,'download')},...fGoActs(f),...fEditAct(f),...fMoveAct(f),...pgFileAct(f),...(f.manual||f.rm?[{sep:true},{label:f.links.length?'Удалить отовсюду':'Удалить',icon:'trash',danger:true,disabled:!fDelOk(f),reason:'Нужно право «Удалять файлы»: свой файл можно удалить без права в течение суток',run:()=>fDelDlg(f)}]:[])],
    empty:FD_OPEN?{icon:'folder',title:'В папке пока нет файлов',text:FD_OPEN.startsWith('f:')?'Переместите сюда файлы: «…» у файла → «Переместить в папку» или отметьте несколько → «В папку»':''}:{icon:'folder',title:'Файлов пока нет',add:()=>uploadDlg()}});
}
// Окно файла — просмотр (ui/file-view.js, доработки 16.11.2026, блок 5) и сведения о файле; list — файлы того же списка для «‹ ›»
function openFile(f,list){if(!f)return;list=list&&list.length?list:[f];const i=Math.max(0,list.findIndex(x=>x.id===f.id));fileView(list,i,{sub:f=>`${esc(f.kind)} · ${esc(f.src)}`,dl:f=>toast('Скачивание: '+f.name,'download'),info:f=>`<div class="box"><div class="kv"><div><span class="k">Откуда</span><span class="v">${esc(f.kind)}${gdMark(f.name)}</span></div><div><span class="k">Источник</span><span class="v">${f.links&&f.links.length?`${esc(f.base)}${f.links.map((l,i)=>` · <button class="linkbtn" data-fol="${i}">${esc(l.src)}</button>`).join('')}`:esc(f.src)}</span></div>${f.folder?`<div><span class="k">Папка</span><span class="v">${ic('folder','sm')} ${esc(fdKeyName(f.folder))}</span></div>`:''}<div><span class="k">Контрагент</span><span class="v">${f.cp?esc(CPM[f.cp].name):'общий файл организации'}</span></div><div><span class="k">Загрузил</span><span class="v">${esc(whoName(f.by)||'—')}, ${fmtD(f.date)}</span></div>${f.rep?`<div><span class="k">Заменён</span><span class="v">${esc(whoName(f.rep.by)||'—')}, ${fmtDT(f.rep.at)}</span></div>`:''}<div style="grid-column:1/-1"><span class="k">Примечание</span><span class="v">${f.note?esc(f.note):'<span class="faint">нет</span>'}</span></div></div></div>`,
  foot:f=>`${f.ren?`<button class="btn" id="fo-ed" ${fEditOk(f)?'':`disabled title="${FEDIT_WHY}"`}>${ic('edit','sm')}Изменить</button>`:''}${f.manual||f.rm?`<button class="btn danger" id="fo-del" ${fDelOk(f)?'':'disabled title="Нужно право «Удалять файлы»: свой файл можно удалить без права в течение суток"'}>${ic('trash','sm')}${f.links&&f.links.length?'Удалить отовсюду':'Удалить'}</button>`:''}<div class="grow"></div>${f.open?`<button class="btn cta" id="fo-src">${ic(FKIND[f.kind],'sm')}${f.links&&f.links.length?'Файлы контрагента':'Перейти к источнику'}</button>`:'<button class="btn cta" data-close>Готово</button>'}`,
  mount(el,m,f){if($('#fo-ed',el))$('#fo-ed',el).onclick=()=>fileEditDlg(f,()=>{m.close();const nf=allFiles().find(x=>x.id===f.id);if(nf)openFile(nf,list.map(x=>x.id===nf.id?nf:x))});if($('#fo-src',el))$('#fo-src',el).onclick=()=>{m.close();f.open()};
    $$('[data-fol]',el).forEach(b=>b.onclick=()=>{const l=f.links[+b.dataset.fol];if(!l)return;m.close();l.open()});if($('#fo-del',el))$('#fo-del',el).onclick=()=>fDelDlg(f,()=>m.close())}})}
function uploadDlg(c0,fd0){const fds=fdList(),fdv=fd0&&String(fd0).startsWith('f:')&&fdById(fd0.slice(2))?fd0.slice(2):'';if(typeof subMemFullDlg==='function'&&subMemFullDlg())return;openModal({form:true,render:()=>({title:'Загрузить файл',body:`<div class="form">${fld('Файлы',`<input class="inp" type="file" id="up-f" multiple>`,{req:true,full:true,id:'up-f'})}${fld('Контрагент',cpSel('up-cp',visCps(false,'files'),c0?c0.id:'',{empty:'— общий файл организации —'}),{id:'up-cp',hint:'Файл контрагента виден и в его карточке'})}${fds.length?fld('Папка',sel('up-fd',[['','Прочие — основная папка'],...fdFlat().map(({x,lv})=>[x.id,`${'\u00a0\u00a0\u00a0'.repeat(lv)}${x.name}`])],fdv),{id:'up-fd',hint:'Файл можно переместить и потом: «…» → «Переместить в папку»'}):''}${fld('Примечание',`<textarea class="inp f-note-i" id="up-note" maxlength="${FNOTE_MAX}" placeholder="Необязательно: что это за документ"></textarea>`,{full:true,id:'up-note',hint:fNoteHint(c0&&c0.id)})}${feat('cppage')?`<label class="check-row" id="up-pgr" style="grid-column:1/-1;border-bottom:0"><input type="checkbox" id="up-pg" checked><span class="grow">Показывать контрагенту на его странице<div class="hint">В разделе «Файлы» страницы контрагента по ссылке. Для общего файла организации не действует</div></span></label>`:''}</div>`,
  foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="up-ok">Загрузить</button>',
  mount(el,m){const nh=()=>{const h=$('[data-f="up-note"] .hint',el),cp=+val(el,'up-cp')||null,pg=$('#up-pg',el);if(h)h.textContent=fNotePg(cp)&&(!pg||pg.checked)?FNOTE_PG:FNOTE_STAFF};
    $('#up-cp',el).addEventListener('change',nh);if($('#up-pg',el))$('#up-pg',el).addEventListener('change',nh);nh();
    $('#up-ok',el).onclick=()=>{const fs=[...$('#up-f',el).files];if(!setErr(el,'up-f',fs.length?'':'Выберите хотя бы один файл'))return;const big=fs.filter(x=>x.size>20*1048576);if(!setErr(el,'up-f',big.length?`Файл больше 20 МБ: ${big.map(x=>x.name).join(', ')}`:''))return;const cp=+val(el,'up-cp')||null,fd=fdById($('#up-fd',el)?val(el,'up-fd'):'');fs.forEach(x=>FILES.push(born(Object.assign({id:'m'+(FILES.length+1)+'u'+Date.now()%10000,name:x.name,size:x.size,cp,by:S.me,at:TODAY,note:fNoteClean(val(el,'up-note'))},fd?{fold:fd.id}:{}))));if(cp)log('cp',cp,'Загружены файлы: '+fs.map(x=>x.name).join(', ')+(fd?` (папка «${fdPathName(fd.id)}»)`:''),cp);
    const pg=$('#up-pg',el);if(cp&&pg&&!pg.checked)fs.forEach(x=>pgFileSet(cp,x.name,true,'cp',cp));m.close();refreshAll();toast(`Загружено: ${fs.length}`,'upload')}}})})}
/* ── Папки файлов (доработки 19.12.2026, П9; вложенные и значки — доработки 20.12.2026, П1–П2, v214) ──
   Основные папки — по источнику файла (как категории страницы контрагента), их нельзя переименовать и удалить; файл попадает в основную папку сам.
   Свои папки — один набор на организацию (ORG.folders: {id, name, parent?, ic?}), до 50 всего, вложенность до 5 уровней (как в проводнике),
   название до 60 знаков без повторов внутри одной папки; ic — значок из FD_ICONS (по умолчанию папка).
   Файл стоит в одной папке: своя папка помнится у файла (как примечание: fmeta[название].fold, у загруженного вручную — в его записи .fold);
   без неё файл в основной папке. Удаление своей папки поднимает её файлы и вложенные папки на уровень выше (в верхнем уровне файлы — в основные папки).
   Создать, переименовать, переместить, удалить папку — право «Управлять папками»; переносить файл — «Загружать файлы». Папка не открывает чужого: в ней только видимые файлы */
const FD_MAX=50,FD_NAME=60,FD_DEPTH=5;
const FD_ICONS=['folder','star','briefcase','building','landmark','wallet','coins','users','calendar','archive','shield','chart','image','book','file','key'];
const FMAIN=[['rep','Отчёты','file'],['doc','Документы компании','building'],['pay','Оплаты налогов','send'],['in','Переводы контрагента','wallet'],['prj','Проекты и услуги','briefcase'],['fee','Оплата за обслуживание','coins'],['task','Задачи','task'],['from','Файлы от контрагентов','download'],['oth','Прочие','upload']];
const FMAINL=Object.fromEntries(FMAIN.map(x=>[x[0],x[1]]));
const FMAIN_K={'Отчёт':'rep','Оплата налога':'pay','Поступление':'in','Разовая услуга':'prj','Проект':'prj','Оплата за обслуживание':'fee','Задача':'task','Загружен вручную':'oth'};
const fMainOf=o=>o.kind==='Контрагент'?(o.cp&&CPM[o.cp]&&(CPM[o.cp].fromCp||[]).includes(o.name)?'from':'doc'):FMAIN_K[o.kind]||'oth';
const fdList=()=>ORG.folders||[];
const fdById=id=>id?fdList().find(x=>x.id===id)||null:null;
const fdIc=x=>x&&FD_ICONS.includes(x.ic)?x.ic:'folder';
// Родитель папки ('' — верхний уровень; родитель, которого нет, считается верхним уровнем)
const fdPar=x=>x&&x.parent&&fdById(x.parent)?x.parent:'';
const fdKids=pid=>fdList().filter(x=>fdPar(x)===(pid||'')).sort((a,b)=>a.name.localeCompare(b.name,'ru'));
// Цепочка от верхнего уровня до папки; путь «Договоры / 2026»; уровень (1 — верхний); все вложенные (id); высота поддерева (1 — без вложенных)
const fdChain=id=>{const out=[];let x=fdById(id),g=0;while(x&&g++<=FD_DEPTH+1){out.unshift(x);x=fdById(fdPar(x))}return out};
const fdPathName=id=>fdChain(id).map(x=>x.name).join(' / ');
const fdLevel=id=>fdChain(id).length;
const fdDesc=id=>{const out=[];const walk=p=>fdKids(p).forEach(x=>{out.push(x.id);walk(x.id)});walk(id);return out};
const fdHeight=id=>1+Math.max(0,...fdKids(id).map(x=>fdHeight(x.id)));
// Все свои папки по порядку дерева: [{x, lv}] (lv с 0)
const fdFlat=()=>{const out=[];const walk=(p,lv)=>fdKids(p).forEach(x=>{out.push({x,lv});walk(x.id,lv+1)});walk('',0);return out};
// Ключ папки: 'rep', 'doc'… — основная, 'f:<id>' — своя (своя — полным путём)
const fdKeyName=k=>k&&k.startsWith('f:')?fdPathName(k.slice(2)):FMAINL[k]||'';
const fdKeyIc=k=>k&&k.startsWith('f:')?fdIc(fdById(k.slice(2))):(FMAIN.find(x=>x[0]===k)||[])[2]||'folder';
const fdOk=()=>feat('files')&&can('filesFolders');
const FMV_WHY='Нужно право «Загружать файлы»';
const fMoveAct=f=>feat('files')?[{label:'Переместить в папку',icon:'folder',disabled:!can('filesUpload'),reason:FMV_WHY,run:()=>fMoveDlg([f])}]:[];
let FD_OPEN='';
// Раскрытые ветки дерева запоминаются у пользователя (ТЗ П1, по умолчанию)
const FD_EXP=new Set((()=>{try{return store.get('fdExp',[])||[]}catch(_){return []}})());
const fdExpSave=()=>{try{store.set('fdExp',[...FD_EXP])}catch(_){}};
function fdNameErr(n,id,par){if(!n)return 'Впишите название папки';if(n.length>FD_NAME)return `Название длиннее ${FD_NAME} знаков`;const l=n.toLowerCase();
  if(fdList().some(x=>x.id!==id&&fdPar(x)===(par||'')&&x.name.toLowerCase()===l)||!par&&FMAIN.some(x=>x[1].toLowerCase()===l))return par?'Здесь уже есть папка с таким названием':'Папка с таким названием уже есть';
  if(!id&&fdList().length>=FD_MAX)return `Не больше ${FD_MAX} своих папок`;return ''}
// Куда можно переместить папку fd (или где создать новую, fd=null): '' — верхний уровень; ответ — причина отказа или ''
function fdWhereErr(fd,par){if(!par)return '';const p=fdById(par);if(!p)return 'Папки нет';
  if(fd&&(par===fd.id||fdDesc(fd.id).includes(par)))return 'Нельзя переместить папку в неё саму или в её подпапку';
  if(fdLevel(par)+(fd?fdHeight(fd.id):1)>FD_DEPTH)return `Не больше ${FD_DEPTH} уровней вложенности`;return ''}
// Список «Внутри папки» для окна папки: верхний уровень и дерево папок с отступом; недоступные — серым
function fdWhereOpts(fd){return [['','— Верхний уровень (Свои папки) —'],...fdFlat().map(({x,lv})=>[x.id,`${'\u00a0\u00a0\u00a0'.repeat(lv)}${x.name}`,!!fdWhereErr(fd,x.id)])]}
const fdIcPick=cur=>`<div class="fd-icp" role="radiogroup" aria-label="Значок папки">${FD_ICONS.map(k=>`<label class="fd-icb${k===cur?' on':''}" title="Значок"><input type="radio" name="fd-ic" value="${k}" ${k===cur?'checked':''}>${ic(k)}</label>`).join('')}</div>`;
// Окно «Новая папка» / «Папка: название и значок»; par0 — где создать (своя папка открыта — внутри неё); done(папка) — после сохранения
function fdEditDlg(fd,done,par0){if(!fd&&fdList().length>=FD_MAX){toast(`Не больше ${FD_MAX} своих папок: удалите ненужную`,'alert',true);return}
  const p0=fd?fdPar(fd):par0&&fdById(par0)&&!fdWhereErr(null,par0)?par0:'';
  openModal({form:true,noMax:true,render:()=>({title:fd?'Изменить папку':par0?'Новая подпапка':'Новая папка',sub:'Свои папки общие для всей организации: у каждого контрагента те же папки',
    body:`<div class="form">${fld('Название',inp('fd-n',fd?fd.name:'',`maxlength="${FD_NAME}" autocomplete="off"`),{req:true,full:true,id:'fd-n',hint:`До ${FD_NAME} знаков, без повторов в одной папке`})}
      ${fdList().length&&(fd?fdList().length>1:true)?fld('Внутри папки',sel('fd-p',fdWhereOpts(fd),p0),{full:true,id:'fd-p',hint:`Как в проводнике: подпапки до ${FD_DEPTH} уровней`}):''}
      ${fld('Значок',fdIcPick(fdIc(fd)),{full:true,id:'fd-ic'})}</div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="fd-ok">${fd?'Сохранить':'Создать'}</button>`,
    mount(el,m){const i=$('#fd-n',el);setTimeout(()=>i&&i.focus(),30);
      $$('[name="fd-ic"]',el).forEach(r=>r.onchange=()=>$$('.fd-icb',el).forEach(l=>l.classList.toggle('on',l.contains(r)&&r.checked)));
      const ok=()=>{const n=val(el,'fd-n').replace(/\s+/g,' ').trim(),par=$('#fd-p',el)?val(el,'fd-p'):p0,icv=(el.querySelector('[name="fd-ic"]:checked')||{}).value||'folder';
        if(!setErr(el,'fd-n',fdNameErr(n,fd&&fd.id,par)))return;if($('#fd-p',el)&&!setErr(el,'fd-p',fdWhereErr(fd,par)))return;
        if(fd){const ch=[];if(n!==fd.name){ch.push(`переименована в «${n}»`);fd.name=n}
          if(icv!==fdIc(fd)){ch.push('сменён значок');if(icv==='folder')delete fd.ic;else fd.ic=icv}
          if(par!==fdPar(fd)){ch.push(`перемещена в «${par?fdPathName(par):'Свои папки'}»`);if(par)fd.parent=par;else delete fd.parent}
          if(ch.length){touch(fd);log('org','folders',`Папка «${fd.name}»: ${ch.join(', ')}`);toast('Папка сохранена','folder')}m.close();refreshAll();done&&done(fd);return}
        const k=fdList().reduce((a,x)=>Math.max(a,+String(x.id).replace(/\D/g,'')||0),0)+1;const f=born(Object.assign({id:'fd'+k,name:n},par?{parent:par}:{},icv!=='folder'?{ic:icv}:{}));(ORG.folders||(ORG.folders=[])).push(f);
        if(par)FD_EXP.add(par);log('org','folders',`Создана папка «${par?fdPathName(f.id):n}»`);m.close();refreshAll();toast('Папка создана','folder');done&&done(f)};
      $('#fd-ok',el).onclick=ok;i.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();ok()}}}})})}
// Перенос папки: в par ('' — верхний уровень); ответ — причина отказа или '' (перенесено)
function fdMoveSet(fd,par){if(fdPar(fd)===(par||''))return 'Папка уже здесь';const e=fdWhereErr(fd,par)||fdNameErr(fd.name,fd.id,par);if(e)return e;
  if(par){fd.parent=par;FD_EXP.add(par)}else delete fd.parent;touch(fd);log('org','folders',`Папка «${fd.name}» перемещена в «${par?fdPathName(par):'Свои папки'}»`);return ''}
// Окно «Переместить папку»: верхний уровень и дерево папок; нельзя в саму себя, в свою вложенную и глубже 5 уровней
function fdMoveDlg(fd,done){const st={sel:null};
  openModal({form:true,noMax:true,render:()=>{const opt=(v,l,lv,icon,why)=>`<label class="li${why?' dis':''}" style="cursor:${why?'default':'pointer'};padding-left:${10+lv*18}px"${why?` title="${esc(why)}"`:''}><input type="radio" name="fdmv" value="${esc(v)}" ${st.sel===v?'checked':''} ${why?'disabled':''}>${ic(icon,'sm')}<div class="grow"><div class="t1">${esc(l)}</div>${why?`<div class="t2">${esc(why)}</div>`:v===fdPar(fd)?'<div class="t2">Папка сейчас здесь</div>':''}</div></label>`;
    return {title:`Переместить папку «${esc(fd.name)}»`,sub:'Папка переедет вместе с подпапками и файлами',
      body:`<div class="list fmv-l">${opt('','Свои папки — верхний уровень',0,'folder',fdPar(fd)===''?'':fdNameErr(fd.name,fd.id,''))}${fdFlat().map(({x,lv})=>opt(x.id,x.name,lv+1,fdIc(x),x.id===fd.id?'Это сама папка':fdWhereErr(fd,x.id)||(fdPar(fd)===x.id?'':fdNameErr(fd.name,fd.id,x.id)))).join('')}</div>`,
      foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="fdmv-ok" disabled>${ic('folder','sm')}Переместить</button>`,
      mount(el,m){$$('[name="fdmv"]',el).forEach(r=>r.onchange=()=>{st.sel=r.value;$('#fdmv-ok',el).disabled=st.sel===fdPar(fd)});
        $('#fdmv-ok',el).onclick=()=>{if(st.sel==null)return;const e=fdMoveSet(fd,st.sel);if(e){toast(e,'alert',true);return}m.close();refreshAll();toast(`Папка перемещена в «${st.sel?fdPathName(st.sel):'Свои папки'}»`,'folder');done&&done()}}}}})}
// Убрать свою папку у файлов: to — папка уровнем выше (файлы переезжают в неё) или '' (в основные); ответ — сколько файлов переехало
function fdClear(id,to){let n=0;[ORG,...CPS].forEach(o=>{const s=o.fmeta;if(!s)return;Object.keys(s).forEach(k=>{if(s[k].fold!==id)return;if(to)s[k].fold=to;else delete s[k].fold;n++;if(!Object.keys(s[k]).length)delete s[k]})});
  FILES.forEach(f=>{if(f.fold===id){if(to)f.fold=to;else delete f.fold;n++}});return n}
// Свободное название для папки, поднятой на уровень выше: «Архив» → «Архив (2)»
function fdFree(name,id,par){if(!fdNameErr(name,id,par))return name;for(let i=2;i<100;i++){const n=`${name.slice(0,FD_NAME-5)} (${i})`;if(!fdNameErr(n,id,par))return n}return name}
function fdDel(fd,done){const n=allFiles().filter(f=>f.fold===fd.id).length,kids=fdKids(fd.id),par=fdPar(fd),pn=par?`«${fdPathName(par)}»`:'';
  const parts=n||kids.length?[`Подпапок: ${kids.length}, файлов: ${n} — они перейдут ${par?`в ${pn}`:kids.length&&n?'на верхний уровень, а файлы — в основные папки по тому, откуда прикреплены':kids.length?'на верхний уровень':'в основные папки по тому, откуда прикреплены'}. Сами файлы не удаляются.`]:[];
  confirmDlg({title:`Удалить папку «${esc(fd.name)}»?`,text:parts.length?parts.join(' '):'В папке нет файлов и подпапок. Удалится только сама папка.',ok:'Удалить папку',danger:true,
    run:()=>{const k=fdClear(fd.id,par);kids.forEach(x=>{const nm=fdFree(x.name,x.id,par);if(nm!==x.name)x.name=nm;if(par)x.parent=par;else delete x.parent;touch(x)});ORG.folders=fdList().filter(x=>x.id!==fd.id);
      log('org','folders',`Удалена папка «${fd.name}»${k?`; файлов ${par?'переехало в '+pn:'вернулось в основные папки'}: ${k}`:''}${kids.length?`; вложенных папок поднято: ${kids.length}`:''}`);
      if(FD_OPEN==='f:'+fd.id)FD_OPEN=par?'f:'+par:'';refreshAll();toast('Папка удалена','trash');done&&done()}})}
// Перенос одного файла (строка allFiles); id — своя папка или '' (основная по источнику). Запись — в историю записи файла
function fMoveSet(f,id){if((f.fold||'')===(id||''))return false;const fd=fdById(id);
  if(f.manual){if(id)f.manual.fold=id;else delete f.manual.fold;touch(f.manual)}else fmSet(f.cp,f.name,{fold:id||null});
  const t=`Файл «${f.name}» перемещён в папку «${fd?fdPathName(fd.id):FMAINL[f.main]}»`,h=f.h&&f.h[1]!=null?f.h:null;if(h)log(h[0],h[1],t,f.cp||null);else log('org','folders',t);return true}
// Окно «Переместить в папку»: основная папка по источнику, свои папки деревом, «+ Новая папка»; fs — строки allFiles
function fMoveDlg(fs,done){if(!fs.length)return;if(!can('filesUpload')){toast(FMV_WHY,'lock',true);return}
  const mains=[...new Set(fs.map(f=>f.main))],f0=fs[0].fold||'',st={sel:fs.every(f=>(f.fold||'')===f0)?f0:null};
  openModal({form:true,noMax:true,render:m=>{const opt=(v,l,sub,icon,lv)=>`<label class="li" style="cursor:pointer${lv?`;padding-left:${10+lv*18}px`:''}"><input type="radio" name="fmv" value="${esc(v)}" ${st.sel===v?'checked':''}>${ic(icon,'sm')}<div class="grow"><div class="t1">${esc(l)}</div>${sub?`<div class="t2">${esc(sub)}</div>`:''}</div></label>`;
    return {title:fs.length>1?`Переместить в папку: ${fs.length} ${plural(fs.length,'файл','файла','файлов')}`:'Переместить в папку',sub:fs.length>1?'':esc(fs[0].name),
      body:`<div class="list fmv-l">${opt('',mains.length===1?FMAINL[mains[0]]:'Основные папки',mains.length===1?'Основная папка: сюда файл попадает сам по тому, откуда прикреплён':'Каждый файл вернётся в основную папку по тому, откуда прикреплён',(FMAIN.find(x=>x[0]===mains[0])||[])[2]||'folder')}
        ${fdFlat().map(({x,lv})=>opt(x.id,x.name,lv?'':'Своя папка',fdIc(x),lv)).join('')}</div>
        ${fdOk()?`<button type="button" class="btn sm ghost" id="fmv-new" style="margin-top:8px">${ic('plus','sm')}Новая папка</button>`:fdList().length?'':'<span class="hint">Своих папок пока нет: создать их может сотрудник с правом «Управлять папками»</span>'}
        <span class="hint">Файл останется прикреплён к своей записи: «Перейти к источнику» работает как раньше</span>`,
      foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="fmv-ok" ${st.sel==null?'disabled':''}>${ic('folder','sm')}Переместить</button>`,
      mount(el){$$('[name="fmv"]',el).forEach(r=>r.onchange=()=>{st.sel=r.value;$('#fmv-ok',el).disabled=false});
        const nb=$('#fmv-new',el);if(nb)nb.onclick=()=>fdEditDlg(null,f=>{st.sel=f.id;m.draw()},st.sel||'');
        $('#fmv-ok',el).onclick=()=>{if(st.sel==null)return;let k=0;fs.forEach(f=>{if(fMoveSet(f,st.sel))k++});m.close();refreshAll();const top=MODALS[MODALS.length-1];if(top&&top.draw)top.draw();
          const nm=st.sel?fdPathName(st.sel):mains.length===1?FMAINL[mains[0]]:'основные папки';toast(k?(fs.length>1?`Перемещено в «${nm}»: ${k}`:`Файл перемещён в «${nm}»`):'Файлы уже в этой папке','folder');done&&done()}}}}})}
// Меню своей папки (дерево, плитка вложенной папки)
function fdMenuItems(fd){return [{label:'Открыть',icon:'folder',run:()=>{FD_OPEN='f:'+fd.id;const g=GS.files;if(g)g.page=0;renderPage()}},
  ...(fdOk()?[{label:'Создать подпапку',icon:'plus',disabled:!!fdWhereErr(null,fd.id)||fdList().length>=FD_MAX,reason:fdList().length>=FD_MAX?`Не больше ${FD_MAX} своих папок`:fdWhereErr(null,fd.id),run:()=>fdEditDlg(null,f=>{FD_OPEN='f:'+f.id;renderPage()},fd.id)},
  {label:'Изменить',icon:'edit',sub:'Название и значок',run:()=>fdEditDlg(fd)},{label:'Переместить',icon:'right',run:()=>fdMoveDlg(fd)},{sep:true},{label:'Удалить',icon:'trash',danger:true,run:()=>fdDel(fd)}]:[])]}
// Панель папок «Файлового менеджера»: «Все файлы», основные папки с файлами, свои папки деревом (стрелка — свернуть/развернуть, «…» при праве), «+ Папка»;
// число — видимые файлы папки вместе с вложенными. Перетаскивание своей папки на другую (или на «Свои папки») — перенос папки (ПК, право «Управлять папками»)
function fdSideHtml(all){const cnt=k=>all.filter(f=>f.folder===k).length,cntT=id=>[id,...fdDesc(id)].reduce((a,x)=>a+cnt('f:'+x),0),dr=fdOk()&&!isMobile();
  const it=(k,l,icon,n,o={})=>`<div class="fd-it${FD_OPEN===k?' on':''}${o.lv?' fd-sub':''}"${o.id?` data-fdrow="${esc(o.id)}"${dr?' draggable="true"':''} style="--lv:${o.lv||0}"`:''}>${o.id?(o.kids?`<button type="button" class="fd-tg" data-fdtg="${esc(o.id)}" aria-expanded="${!!o.open}" aria-label="${o.open?'Свернуть':'Развернуть'}">${ic(o.open?'down':'right','sm')}</button>`:'<span class="fd-tg0"></span>'):''}<button type="button" class="fd-b" data-fd="${esc(k)}" aria-pressed="${FD_OPEN===k}" title="${esc(o.id?fdPathName(o.id):l)}">${ic(icon,'sm')}<span class="grow">${esc(l)}</span><b>${n}</b></button>${o.mn?`<button type="button" class="icon-btn sm fd-mn" data-fdm="${esc(o.id)}" aria-label="Действия с папкой ${esc(l)}" title="Действия с папкой">${ic('more','sm')}</button>`:''}</div>`;
  const own=(p,lv)=>fdKids(p).map(x=>{const kids=fdKids(x.id).length,open=FD_EXP.has(x.id);return it('f:'+x.id,x.name,fdIc(x),cntT(x.id),{id:x.id,lv,kids,open,mn:true})+(kids&&open?own(x.id,lv+1):'')}).join('');
  return `<div class="fd-h">Папки</div>${it('','Все файлы','folder',all.length)}${FMAIN.filter(([k])=>cnt(k)).map(([k,l,i])=>it(k,l,i,cnt(k))).join('')}
    <div class="fd-h"${dr?' data-fdroot':''}>Свои папки</div>${own('',0)||'<span class="faint fd-none">Пока нет</span>'}
    ${fdOk()?`<button type="button" class="btn sm ghost fd-add" data-fdadd>${ic('plus','sm')}Папка</button>`:''}`}
let FD_DRAG=null;
function fdSideBind(sd){sd.onclick=e=>{const a=e.target.closest('[data-fd]'),mn=e.target.closest('[data-fdm]'),ad=e.target.closest('[data-fdadd]'),tg=e.target.closest('[data-fdtg]');
  if(tg){const id=tg.dataset.fdtg;if(FD_EXP.has(id))FD_EXP.delete(id);else FD_EXP.add(id);fdExpSave();renderPage();return}
  if(a){FD_OPEN=a.dataset.fd;const g=GS.files;if(g)g.page=0;renderPage();return}
  if(ad){const cur=FD_OPEN.startsWith('f:')?FD_OPEN.slice(2):'';fdEditDlg(null,f=>{FD_OPEN='f:'+f.id;renderPage()},cur);return}
  if(mn){const fd=fdById(mn.dataset.fdm);if(!fd)return;menu(mn,fdMenuItems(fd))}};
  sd.oncontextmenu=e=>{const r=e.target.closest('[data-fdrow]');if(!r)return;const fd=fdById(r.dataset.fdrow);if(!fd)return;e.preventDefault();menu(r,fdMenuItems(fd),{x:e.clientX,y:e.clientY})};
  if(!fdOk()||isMobile())return;
  const tgt=e=>{const r=e.target.closest('[data-fdrow],[data-fdroot]');if(!r||!FD_DRAG)return null;const par=r.dataset.fdrow||'',fd=fdById(FD_DRAG);if(!fd)return null;
    return {r,par,ok:par!==fd.id&&fdPar(fd)!==par&&!fdWhereErr(fd,par)&&!fdNameErr(fd.name,fd.id,par)}};
  const clr=()=>$$('.fd-over,.fd-drag',sd).forEach(x=>x.classList.remove('fd-over','fd-drag'));
  sd.ondragstart=e=>{const r=e.target.closest&&e.target.closest('[data-fdrow]');if(!r)return;FD_DRAG=r.dataset.fdrow;r.classList.add('fd-drag');e.dataTransfer.effectAllowed='move';try{e.dataTransfer.setData('text/plain','fd:'+FD_DRAG)}catch(_){}};
  sd.ondragover=e=>{const t=tgt(e);$$('.fd-over',sd).forEach(x=>{if(!t||x!==t.r)x.classList.remove('fd-over')});if(!t||!t.ok)return;e.preventDefault();e.dataTransfer.dropEffect='move';t.r.classList.add('fd-over')};
  sd.ondragleave=e=>{const r=e.target.closest&&e.target.closest('.fd-over');if(r&&!r.contains(e.relatedTarget))r.classList.remove('fd-over')};
  sd.ondrop=e=>{const t=tgt(e),fd=fdById(FD_DRAG);clr();FD_DRAG=null;if(!t||!fd)return;e.preventDefault();const er=fdMoveSet(fd,t.par);if(er){toast(er,'alert',true);return}refreshAll();toast(`Папка перемещена в «${t.par?fdPathName(t.par):'Свои папки'}»`,'folder')};
  sd.ondragend=()=>{FD_DRAG=null;clr()}}
// Над списком своей папки: путь «Свои папки › Договоры › 2026» (каждое звено открывает папку) и плитки вложенных папок, «+ Папка внутри»
function fdCurHtml(all){if(!FD_OPEN)return '';if(!FD_OPEN.startsWith('f:'))return `<div class="fd-cur">${ic(fdKeyIc(FD_OPEN))}<b>${esc(fdKeyName(FD_OPEN))}</b><span class="hint">Основная папка: файлы попадают сюда сами, по тому, откуда прикреплены</span></div>`;
  const id=FD_OPEN.slice(2),ch=fdChain(id),kids=fdKids(id),cnt=k=>all.filter(f=>f.folder===k).length,cntT=x=>[x,...fdDesc(x)].reduce((a,y)=>a+cnt('f:'+y),0);
  const crumbs=`<nav class="fd-crumbs" aria-label="Путь к папке"><button type="button" class="linkbtn" data-fd="">${ic('folder','sm')}Все файлы</button>${ch.map((x,i)=>`<span class="faint">›</span>${i===ch.length-1?`<b>${ic(fdIc(x),'sm')}${esc(x.name)}</b>`:`<button type="button" class="linkbtn" data-fd="f:${esc(x.id)}">${esc(x.name)}</button>`}`).join('')}</nav>`;
  const add=fdOk()&&!fdWhereErr(null,id)&&fdList().length<FD_MAX;
  const tiles=kids.length||add?`<div class="fd-subs" role="list" aria-label="Подпапки">${kids.map(x=>{const n=cntT(x.id),k2=fdKids(x.id).length;return `<button type="button" class="fd-tile" role="listitem" data-fd="f:${esc(x.id)}" data-fdtile="${esc(x.id)}" title="Открыть папку «${esc(x.name)}»">${ic(fdIc(x))}<span class="fd-tn">${esc(x.name)}</span><span class="fd-tc">${n} ${plural(n,'файл','файла','файлов')}${k2?` · ${k2} ${plural(k2,'папка','папки','папок')}`:''}</span></button>`}).join('')}${add?`<button type="button" class="fd-tile fd-tadd" data-fdadd>${ic('plus')}<span class="fd-tn">Подпапка</span></button>`:''}</div>`:'';
  return `<div class="fd-cur">${crumbs}</div>${tiles}`}
function fdCurBind(box){if(!box)return;box.onclick=e=>{const a=e.target.closest('[data-fd]'),ad=e.target.closest('[data-fdadd]');
  if(a){FD_OPEN=a.dataset.fd;const g=GS.files;if(g)g.page=0;renderPage();return}
  if(ad){const cur=FD_OPEN.startsWith('f:')?FD_OPEN.slice(2):'';fdEditDlg(null,f=>{FD_OPEN='f:'+f.id;renderPage()},cur)}};
  box.oncontextmenu=e=>{const t=e.target.closest('[data-fdtile]');if(!t)return;const fd=fdById(t.dataset.fdtile);if(!fd)return;e.preventDefault();menu(t,fdMenuItems(fd),{x:e.clientX,y:e.clientY})}}
// Плашки папок над файлами одного контрагента (карточка, вкладка «Файлы»): «Все», основные и свои папки, где есть его файлы
function fdChipsHtml(fs,cur){const ks=[...FMAIN.map(x=>x[0]),...fdFlat().map(({x})=>'f:'+x.id)].filter(k=>fs.some(f=>f.folder===k));if(ks.length<2&&!cur)return '';
  const ch=(k,l,n)=>`<button type="button" class="${cur===k?'on':''}" data-cfd="${esc(k)}" aria-pressed="${cur===k}">${k.startsWith('f:')?ic(fdKeyIc(k),'sm'):''}${esc(l)} · ${n}</button>`;
  return `<div class="chipsel fd-chips" role="group" aria-label="Папки">${ch('','Все',fs.length)}${ks.map(k=>ch(k,fdKeyName(k),fs.filter(f=>f.folder===k).length)).join('')}</div>`}
