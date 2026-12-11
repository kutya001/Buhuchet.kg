'use strict';
/* Прикрепить файл с Google Диска (доработки 08.12.2026, П1–П8; решение заказчика 08.12.2026).
   Кнопка «С Google Диска» встаёт сама у каждого поля, которым сотрудник прикрепляет файл к записи организации (П1):
   у видимого поля — строкой под ним, у кнопки «Прикрепить» со скрытым полем — рядом с ней.
   Без кнопки: поля с ограничением вида файла (accept: логотип, чек подписки, свидетельство и выписка, шаблоны Excel, снимки к обращениям,
   картинки и видео Админки), «Заменить файл» (fe-f), страница контрагента (pu-f, pp-f) и проверка бота (pc-f, data-tgc-file).
   В прототипе и демо-версии настоящего входа в Google нет (П8): окно-образец с выдуманными файлами; выбранный файл — демо-файл
   с отметкой «С Google Диска». В продукте окно Google (Google Picker, доступ drive.file) и копия в хранилище платформы (П3, П5). */
const GD_SKIP_ID=new Set(['fe-f','pu-f','pp-f','pc-f']);
const GD_TXT={btn:'С Google Диска',mark:'С Google Диска',fail:'Не удалось получить файл с Google Диска. Попробуйте ещё раз',
  notFile:'Этот файл Google нельзя прикрепить'};
// Разрешение Google даётся один раз (П2); в прототипе — до перезагрузки страницы, в браузер не пишется
const GD={ok:false,busy:false};
// Выдуманный Google Диск сотрудника: g — вид файла Google (док, таблица, презентация — прикрепляются PDF или Excel; форма и папка — нельзя);
// o — владелец (я — свой файл), p — папка, где лежит, s — помечен звёздочкой, dr — лежит на общем диске (окно Google 11.12.2026)
const GD_FILES=[
  {n:'Бухгалтерия 2026',g:'folder',o:'я',d:'2026-12-03'},
  {n:'Договор на обслуживание 2026.pdf',kb:312,d:'2026-11-28',o:'я',p:'Бухгалтерия 2026',s:1},
  {n:'Выписка банка, ноябрь.xlsx',kb:86,d:'2026-12-02',o:'я',p:'Бухгалтерия 2026'},
  {n:'Скан патента.jpg',kb:1430,d:'2026-11-14',o:'я'},
  {n:'Акт сверки с ГНС',g:'doc',kb:58,d:'2026-12-05',o:'Айгуль Т.',s:1},
  {n:'Расчёт зарплаты, ноябрь',g:'sheet',kb:44,d:'2026-12-01',o:'я'},
  {n:'Презентация для клиента',g:'slides',kb:920,d:'2026-11-20',o:'Бакыт С.'},
  {n:'Анкета нового клиента',g:'form',d:'2026-10-30',o:'я'},
  {n:'Запись совещания.mp4',kb:34816,d:'2026-11-25',o:'я'},
  {n:'Шаблон акта выполненных работ.docx',kb:24,d:'2026-11-10',o:'Фирма',dr:'Бухгалтерия фирмы'}];
// Вкладки окна Google по порядку заказчика (11.12.2026); названия даёт сам Google, свои задать нельзя. Вкладки «Недавние» у окна Google нет:
// первая — все файлы одним списком, новые сверху
const GD_TABS=[['all','Google Диск'],['mine','Мой диск'],['shared','Доступные мне'],['star','Помеченные'],['drives','Общие диски']];
const GD_KIND={folder:'Папка',doc:'Документ Google',sheet:'Таблица Google',slides:'Презентация Google',form:'Форма Google'};
// Название прикрепляемого файла (П3): документ и презентация Google — .pdf, таблица — .xlsx
const gdName=x=>x.g==='doc'||x.g==='slides'?x.n+'.pdf':x.g==='sheet'?x.n+'.xlsx':x.n;
const gdOk=x=>!x.g||x.g==='doc'||x.g==='sheet'||x.g==='slides';
// Отметка «С Google Диска» хранится у файла (П4); в прототипе — по названию у организации (ORG.gdNames), как примечания (fmeta)
const gdIs=n=>!!(typeof ORG!=='undefined'&&ORG&&(ORG.gdNames||[]).includes(n));
function gdRemember(names){if(!ORG.gdNames)ORG.gdNames=[];names.forEach(n=>{if(!ORG.gdNames.includes(n))ORG.gdNames.push(n)})}
function gdRen(n,n2){const a=ORG&&ORG.gdNames;if(!a)return;const i=a.indexOf(n);if(i>=0)a[i]=n2}
const gdMark=n=>gdIs(n)?` <span class="tag gd-tag" title="Файл взят с Google Диска: на платформе хранится его копия">${ic('cloud','sm')}${GD_TXT.mark}</span>`:'';
// Файл для поля: настоящий File нужного размера, чтобы окно прикрепления показало размер и проверило 20 МБ, как у файла с компьютера
function gdFile(x){const n=gdName(x);const type=/\.pdf$/i.test(n)?'application/pdf':/\.xlsx$/i.test(n)?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':/\.jpe?g$/i.test(n)?'image/jpeg':/\.mp4$/i.test(n)?'video/mp4':'application/octet-stream';
  return new File([new Uint8Array(Math.round((x.kb||40)*1024))],n,{type,lastModified:Date.parse(x.d||TODAY)})}
// Окно Google: вход и разрешение (один раз), затем выбор файлов. multi — можно несколько (как с компьютера); done(File[])
function gdPick(multi,done,what){if(GD.busy)return;if(GD.ok)return gdPicker(multi,done,what);
  GD.busy=true;openModal({size:'mid',onClose:()=>{GD.busy=false},render:()=>({title:`${ic('cloud')} Вход в Google`,sub:'Окно Google, не Buhuchet.kg (образец)',
    body:`<div class="note">${ic('info')}<span>В рабочей версии здесь окно Google: сотрудник входит в <b>свой</b> аккаунт Google и видит только свой диск. Пароль от Google платформа не видит.</span></div>
      <div class="box" style="margin-top:10px"><div class="li" style="cursor:default">${ic('user')}<div class="grow"><div class="t1">Ваш аккаунт Google</div><div class="t2">${esc(empName(S.me)||'Сотрудник')} · name@gmail.com</div></div></div>
      <p style="margin:10px 0 0;line-height:1.55"><b>Buhuchet.kg</b> просит доступ: видеть и скачивать <b>только те файлы Google Диска, которые вы выберете</b> в следующем окне. Весь диск приложение не видит и ничего на нём не меняет.</p>
      <p class="hint" style="margin:8px 0 0">Разрешение даётся один раз. Отозвать его можно в настройках аккаунта Google → «Безопасность» → «Сторонние приложения».</p></div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="gd-allow">Разрешить</button>',
    mount(el,m){$('#gd-allow',el).onclick=()=>{GD.ok=true;m.close();GD.busy=false;gdPicker(multi,done,what)}}})})}
/* Окно выбора Google (окно Google 11.12.2026): по-русски, заголовок «Выберите файл для: …» (строка под заголовком окна, откуда нажата кнопка),
   на ПК крупное (у Google не больше 1051×650), на телефоне Google подстраивает сам; вкладки по порядку; список со столбцами; по папкам можно ходить,
   выбрать папку нельзя; несколько файлов — где поле берёт несколько */
function gdIn(x,tab,dir){return tab==='all'?x.g!=='folder':tab==='mine'?x.o==='я'&&!x.dr&&(dir===undefined||(x.p||null)===dir):tab==='shared'?x.o!=='я'&&!x.dr:tab==='star'?!!x.s:!!x.dr&&(dir===undefined||x.dr===dir)}
function gdPicker(multi,done,what){const st={q:'',sel:new Set(),tab:'all',dir:null};GD.busy=true;
  openModal({size:'wide',onClose:()=>{GD.busy=false},render:m=>{const q=st.q.trim().toLowerCase();
    // Поиск — по всей вкладке, без папок; иначе — что лежит в открытой папке (у «Общих дисков» сначала список дисков)
    const fs=GD_FILES.filter(x=>q?x.n.toLowerCase().includes(q)&&gdIn(x,st.tab):gdIn(x,st.tab,st.dir))
      .sort((x,y)=>(y.g==='folder')-(x.g==='folder')||(y.d||'').localeCompare(x.d||''));
    const drv=st.tab==='drives'&&!st.dir&&!q?[...new Set(GD_FILES.filter(x=>x.dr).map(x=>x.dr))]:[];
    const row=(x,i)=>{const on=st.sel.has(i),dir=x.g==='folder',dis=!dir&&!gdOk(x);
      const pick=dir||dis?'<span style="width:16px;flex:none"></span>':`<input type="${multi?'checkbox':'radio'}" name="gd-r" data-gdi="${i}" ${on?'checked':''} aria-label="Выбрать ${esc(x.n)}">`;
      const kind=dir?'Папка':x.g?esc(GD_KIND[x.g])+(gdOk(x)?` · прикрепится как ${esc(fext(gdName(x)))}`:''):esc(fext(x.n));
      return `<tr${dir?` data-gddir="${i}" style="cursor:pointer"`:''}><td><label class="gd-n">${pick}${ic(dir?'folder':'file','sm')}<span class="grow" style="min-width:0"><span class="t1">${esc(x.n)}${x.s?' '+ic('star','sm'):''}</span><span class="t2">${kind}</span></span></label></td>`+
        `<td>${esc(x.o)}</td><td>${x.d?fmtD(x.d):''}</td><td>${x.kb&&!dir?fmtSize(x.kb*1024):'—'}</td><td>${dis?`<button type="button" class="btn sm ghost" data-gdno="${i}">Выбрать</button>`:''}</td></tr>`};
    const tabName=GD_TABS.find(t=>t[0]===st.tab)[1];
    const crumbs=st.dir&&!q?`<div class="row" style="gap:6px;margin-top:8px;align-items:center"><button type="button" class="btn sm ghost" id="gd-up">Назад</button><span class="faint">${esc(tabName)} › ${esc(st.dir)}</span></div>`:'';
    const rows=drv.length?drv.map(d=>`<tr data-gddrv="${esc(d)}" style="cursor:pointer"><td><span class="gd-n"><span style="width:16px;flex:none"></span>${ic('users','sm')}<span class="t1">${esc(d)}</span></span></td><td>—</td><td></td><td>—</td><td></td></tr>`).join('')
      :fs.length?fs.map(x=>row(x,GD_FILES.indexOf(x))).join(''):'<tr><td colspan="5" class="faint">Ничего не найдено</td></tr>';
    return {title:`${ic('cloud')} ${what?'Выберите файл для: '+esc(what):'Выберите файл'}`,sub:'Окно Google (образец с выдуманными файлами)',
      body:`<div class="row gd-tabs" role="tablist">${GD_TABS.map(([k,l])=>`<button type="button" role="tab" class="btn sm ${st.tab===k?'':'ghost'}" aria-selected="${st.tab===k}" data-gdtab="${k}">${l}</button>`).join('')}</div>
        <div style="margin-top:8px">${inp('gd-q',st.q,'placeholder="Поиск по Google Диску" autocomplete="off" aria-label="Поиск по Google Диску"')}</div>${crumbs}
        <div class="tbl-wrap" style="margin-top:8px"><table class="gd-t"><thead><tr><th>Название</th><th>Владелец</th><th>Изменён</th><th>Размер</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
        <span class="hint">${multi?'Можно выбрать несколько файлов. ':'Можно выбрать один файл. '}На платформу попадёт копия файла; на Google Диске он не меняется</span>`,
      foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="gd-ok" ${st.sel.size?'':'disabled'}>Выбрать${multi&&st.sel.size?': '+st.sel.size:''}</button>`,
      mount(el){const qi=$('#gd-q',el);qi.oninput=e=>{st.q=e.target.value;m.draw();const n=document.getElementById('gd-q');if(n){n.focus();n.setSelectionRange(st.q.length,st.q.length)}};
        $$('[data-gdtab]',el).forEach(b=>b.onclick=()=>{st.tab=b.dataset.gdtab;st.dir=null;m.draw()});
        $$('[data-gddir]',el).forEach(r=>r.onclick=()=>{st.dir=GD_FILES[+r.dataset.gddir].n;st.q='';m.draw()});
        $$('[data-gddrv]',el).forEach(r=>r.onclick=()=>{st.dir=r.dataset.gddrv;m.draw()});
        const up=$('#gd-up',el);if(up)up.onclick=()=>{st.dir=null;m.draw()};
        $$('[data-gdno]',el).forEach(b=>b.onclick=e=>{e.preventDefault();toast(GD_TXT.notFile,'alert',true)});
        $$('[data-gdi]',el).forEach(b=>b.onchange=()=>{const i=+b.dataset.gdi;if(!multi)st.sel.clear();b.checked?st.sel.add(i):st.sel.delete(i);m.draw()});
        $('#gd-ok',el).onclick=()=>{if(!st.sel.size)return;const xs=[...st.sel].map(i=>GD_FILES[i]);m.close();GD.busy=false;
          const files=xs.map(gdFile);gdRemember(files.map(f=>f.name));done(files)}}}}})}
// «Для чего» в заголовок окна Google: строка под заголовком окна платформы, где нажата кнопка (контрагент, отчёт, период); нет — без «для: …»
function gdWhat(el){const m=el&&el.closest('.modal'),s=m&&m.querySelector('.mh .sub');const t=s?s.textContent.replace(/\s+/g,' ').trim():'';return t?(t.length>80?t.slice(0,79).trimEnd()+'…':t):''}
// Поле: файлы с компьютера (_own) + с Google Диска (_gd); в поле — оба списка, чтобы окно читало их как обычно (input.files)
function gdApply(i,silent){try{const dt=new DataTransfer();[...(i._own||[]),...(i._gd||[])].forEach(f=>dt.items.add(f));GD.set=true;i.files=dt.files}catch(e){toast(GD_TXT.fail,'alert',true);return}
  gdChips(i);if(!silent){i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}))}GD.set=false}
function gdChips(i){const box=i._gdRow&&i._gdRow.querySelector('.gd-chips');if(!box)return;box.innerHTML=(i._gd||[]).map((f,k)=>`<span class="tag gd-chip" title="${esc(f.name)}">${ic('cloud','sm')}${esc(f.name)}<button class="icon-btn sm" type="button" data-gdx="${k}" title="Не прикреплять" aria-label="Не прикреплять ${esc(f.name)}">${ic('x','sm')}</button></span>`).join('');
  $$('[data-gdx]',box).forEach(b=>b.onclick=()=>{i._gd.splice(+b.dataset.gdx,1);gdApply(i)})}
// Кнопка у поля. Скрытое поле в кнопке «Прикрепить» — выбранные файлы сразу уходят в её обработчик (окно «Прикрепить файл»)
function gdSkip(i){return !i.id||i.hasAttribute('accept')||GD_SKIP_ID.has(i.id)||i.hasAttribute('data-tgc-file')||!!i.closest('#pub,.pub,#land')}
function gdBind(i){i.dataset.gd='1';const multi=i.multiple,lab=i.hidden&&i.parentElement&&i.parentElement.tagName==='LABEL'?i.parentElement:null;
  const btn=document.createElement('button');btn.type='button';btn.className='btn sm gd-btn';btn.dataset.gdFor=i.id;btn.innerHTML=`${ic('cloud','sm')}<span class="bl">${GD_TXT.btn}</span>`;btn.title='Взять файл со своего Google Диска';
  if(lab){lab.after(btn);btn.onclick=()=>gdPick(multi,fs=>{i._own=[];i._gd=fs;gdApply(i);i._gd=[];i._own=[]},gdWhat(btn));return}
  const row=document.createElement('div');row.className='gd-row';row.innerHTML='<span class="gd-chips"></span>';row.append(btn);i.after(row);i._gdRow=row;i._gd=[];i._own=[];
  // Новый выбор с компьютера заменяет только файлы с компьютера; выбранные с Google Диска остаются
  i.addEventListener('change',()=>{if(GD.set)return;i._own=[...i.files].filter(f=>!(i._gd||[]).includes(f));if(i._gd.length)gdApply(i,true)},true);
  btn.onclick=()=>gdPick(multi,fs=>{i._gd=multi?[...i._gd,...fs.filter(f=>!i._gd.some(g=>g.name===f.name))]:fs.slice(0,1);if(!multi)i._own=[];gdApply(i)},gdWhat(btn))}
function gdScan(root){if(!feat('files'))return;(root||document).querySelectorAll('input[type=file]:not([data-gd])').forEach(i=>{if(gdSkip(i)){i.dataset.gd='0';return}gdBind(i)})}
let GD_T=0;new MutationObserver(()=>{if(GD_T)return;GD_T=requestAnimationFrame(()=>{GD_T=0;gdScan()})}).observe(document.documentElement,{childList:true,subtree:true});
