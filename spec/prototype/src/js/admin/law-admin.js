'use strict';
// Админка: ссылки на закон и справочник «Акты и редакции» (доработки 30.11.2026, ТЗ «Ссылки на закон у налогов и отчётов», блоки 2–3)
// Ссылки меняются в отдельном окне поверх окна записи и сохраняются сразу в запись: окно записи их не перезаписывает
const lawRec=(kind,id)=>{const d=LAW_DICTS().find(x=>x[0]===kind);return d&&id!=null?d[2].find(r=>r[d[3]]===id):null};
const lawRecByCode=code=>{for(const[kind,,rows,k]of LAW_DICTS()){const r=rows.find(x=>x[k]===code);if(r)return {kind,r}}return null};
const lawRecName=(kind,r)=>kind==='enrates'?`${r.code} · ${r.activity}`:r.name;
const LAW_LOG={taxes:'taxes',types:'types',regimes:'regimes',benefits:'benefits',enrates:'taxes'};
// Перевод ссылки на текущую редакцию акта: номер редакции в адресе меняется, якорь статьи остаётся; другой адрес — адрес акта и пометка «сверить»
// Без https-адреса у акта ссылку не переводим: подпись редакции разошлась бы с открываемой страницей
const lawCanMove=a=>!!(a&&a.edition&&lawHttps(a.url));
function lawMove(l,a){if(!lawCanMove(a))return false;const m=/^(.*\/edition\/)(\d+)(\/.*)?$/.exec(a.url||''),n=/^(.*\/edition\/)(\d+)(\/.*)$/.exec(l.url||'');l.ed=a.edition||l.ed;
  if(m&&n&&m[1]===n[1])l.url=n[1]+m[2]+n[3];else if(lawHttps(a.url)){l.url=a.url;l.exact=false;l.at=l.at||'начало акта';l.check=true}return true}
// Блок «Ссылки на закон» в окне записи; у новой записи — подсказка
function lawBoxHtml(kind,id){const r=lawRec(kind,id);
  return `<div class="fld full law-box"><label>Ссылки на закон</label>${r?`<div data-lawbox="${esc(kind+'|'+id)}">${lawHtml(r.law)||'<span class="faint">Ссылок нет</span>'}</div>
    <div class="row" style="margin-top:6px"><button type="button" class="btn sm" data-lawed="${esc(kind+'|'+id)}">${ic('edit','sm')}Изменить ссылки</button></div>`:'<div class="hint">Ссылки на закон добавляются после сохранения записи: откройте её ещё раз</div>'}
    <div class="hint">Открываются в новой вкладке на сверенной редакции. Акты и их редакции — в справочнике «Акты и редакции»</div></div>`}
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-lawed]');if(!b)return;e.preventDefault();const[kind,...id]=b.dataset.lawed.split('|');lawEditDlg(kind,id.join('|'))});
function lawEditDlg(kind,id){const r=lawRec(kind,id);if(!r)return;const st={rows:structuredClone(r.law||[]),err:{}};
  const acts=[['','Выберите акт…'],...LAW_ACTS.map(a=>[a.key,a.short])];
  const read=el=>{st.rows=st.rows.map((l,i)=>{const q=f=>el.querySelector(`[data-lw="${i}:${f}"]`);if(!q('act'))return l;const at=q('at').value.trim();
    return Object.assign({},l,{act:q('act').value,ref:q('ref').value.trim(),ed:q('ed').value.trim(),url:q('url').value.trim(),exact:at?false:l.at?true:l.exact!==false,at:at||undefined,check:q('check').checked||undefined})})};
  openModal({form:true,size:'mid',render:m=>({title:'Ссылки на закон',sub:esc(lawRecName(kind,r)),body:`<div class="note">${ic('info')}<span>Каждая ссылка ведёт на статью в сверенной редакции акта. Если у статьи нет своего места на странице, заполните «Куда откроется» — пользователь увидит пометку, например «откроется: глава 25».</span></div>
    <div class="law-ed">${st.rows.map((l,i)=>{const a=lawAct(l.act),old=lawCanMove(a)&&l.ed!==a.edition,e=st.err[i]||{};
      return `<div class="law-ed-row box"><div class="form">
        ${fld('Акт',sel(`lw${i}a`,acts,l.act,`data-lw="${i}:act"`),{req:true,id:`lw${i}a`})}${fld('Место',inp(`lw${i}r`,l.ref||'',`data-lw="${i}:ref" placeholder="ст. 423"`),{req:true,id:`lw${i}r`})}
        ${fld('Редакция',inp(`lw${i}e`,l.ed||'',`data-lw="${i}:ed" placeholder="ДД.ММ.ГГГГ"`),{id:`lw${i}e`,hint:old?`У акта новая редакция ${esc(a.edition)}: ссылка пока на прежней`:'Берётся из акта, ссылка сама не переходит на новую редакцию'})}${fld('Куда откроется',inp(`lw${i}t`,l.exact===false?l.at||'':'',`data-lw="${i}:at" placeholder="пусто — на саму статью"`),{id:`lw${i}t`,hint:'Например: глава 25'})}
        ${fld('Адрес',inp(`lw${i}u`,l.url||'',`data-lw="${i}:url" class="inp mono" placeholder="https://cbd.minjust.gov.kg/…"`),{full:true,id:`lw${i}u`,hint:'Только https. Пусто — у ссылки пометка «адрес уточняется»'})}
        <label class="check-row"><input type="checkbox" class="sw" data-lw="${i}:check" ${l.check?'checked':''}><span class="grow">Сверить</span></label>
        <div class="row" style="justify-content:flex-end;gap:8px">${old?`<button type="button" class="linkbtn" data-lwmv="${i}">Перевести на ред. ${esc(a.edition)}</button>`:''}<button type="button" class="linkbtn red" data-lwdel="${i}">${ic('trash','sm')}Удалить</button></div></div></div>`}).join('')||'<p class="faint">Ссылок нет.</p>'}</div>
    <button type="button" class="btn sm" id="lw-add">${ic('plus','sm')}Добавить ссылку</button>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="lw-ok">Сохранить</button>',
    mount(el,m){
      Object.entries(st.err).forEach(([i,e])=>Object.entries(e).forEach(([f,msg])=>setErr(el,`lw${i}${f}`,msg)));
      el.querySelectorAll('[data-lw$=":act"]').forEach(s=>s.onchange=()=>{const i=+s.dataset.lw.split(':')[0],a=lawAct(s.value);read(el);if(a){const l=st.rows[i];l.ed=a.edition||'';l.url=lawHttps(a.url)||'';if(l.url&&!l.at){l.exact=false;l.at='начало акта'}}m.dirty=true;m.draw()});
      $('#lw-add',el).onclick=()=>{read(el);const nk=lawAct('nk')||{};st.rows.push({act:'nk',ref:'',ed:nk.edition||'',url:lawHttps(nk.url)||'',exact:false,at:lawHttps(nk.url)?'начало акта':undefined});m.dirty=true;m.draw()};
      el.querySelectorAll('[data-lwdel]').forEach(b=>b.onclick=()=>{read(el);st.rows.splice(+b.dataset.lwdel,1);st.err={};m.dirty=true;m.draw()});
      el.querySelectorAll('[data-lwmv]').forEach(b=>b.onclick=()=>{read(el);const l=st.rows[+b.dataset.lwmv];lawMove(l,lawAct(l.act));m.dirty=true;m.draw()});
      $('#lw-ok',el).onclick=()=>{read(el);st.err={};
        st.rows.forEach((l,i)=>{const e={};if(!lawAct(l.act))e.a='Выберите акт';if(!l.ref)e.r='Укажите место: статью, пункт или главу';if(l.ed&&!/^\d\d\.\d\d\.\d{4}$/.test(l.ed))e.e='Дата редакции — ДД.ММ.ГГГГ';if(l.url&&!lawHttps(l.url))e.u='Адрес — только https://';if(Object.keys(e).length)st.err[i]=e});
        if(Object.keys(st.err).length){m.draw();return}
        const out=st.rows.map(l=>{const o={act:l.act,ref:l.ref,ed:l.ed||null,url:l.url||null,exact:l.at?false:l.exact!==false};if(l.at)o.at=l.at;if(l.check)o.check=true;return o});
        const nz=a=>JSON.stringify((a||[]).map(l=>[l.act,l.ref,l.ed||'',l.url||'',l.exact!==false,l.at||'',!!l.check]));const was=(r.law||[]).length,same=nz(r.law)===nz(out);
        if(!same){if(Array.isArray(r.law))r.law.splice(0,r.law.length,...out);else r.law=out;touch(r);
          pdLog(`${({taxes:'Налоги',types:'Виды отчётов',regimes:'Режимы',benefits:'Льготы и статусы',enrates:'Ставки единого налога'})[kind]}: «${lawRecName(kind,r)}» — ссылки на закон: было ${was}, стало ${out.length}`,LAW_LOG[kind])}
        m.close();
        document.querySelectorAll(`[data-lawbox="${CSS.escape(kind+'|'+id)}"]`).forEach(b=>b.innerHTML=lawHtml(r.law)||'<span class="faint">Ссылок нет</span>');
        MODALS.filter(x=>!x.o.form).forEach(x=>x.draw());toast(same?'Без изменений':'Ссылки сохранены')}}})})}
// Справочник «Акты и редакции»: вкладка Админки
function renderLawActs(body,fresh){
  const ioBar=(k,t)=>`<div class="row"><span class="muted">${t}</span><div class="grow"></div><button class="btn sm" data-exp="${k}">${ic('download','sm')}Выгрузить</button><button class="btn sm" data-imp="${k}">${ic('upload','sm')}Загрузить</button></div>`;
  body.innerHTML=`<div class="note">${ic('info')}<span>Новая редакция акта не переводит ссылки сама: ссылка ведёт на ту редакцию, с которой её сверили. Перевести ссылки — в окне акта (все ссылки прежней редакции) или в окне записи справочника (одну ссылку).</span></div>
    <div class="box"><h3>Акты</h3>${ioBar('acts','Выгрузка и загрузка актов через Excel: сопоставление по ключу')}<div id="la1"></div></div>
    <div class="box"><h3>Ссылки на закон</h3>${ioBar('lawlinks','Все ссылки справочников одной таблицей: код записи и номер ссылки, акт, место, редакция, адрес, куда откроется, сверить')}</div>${pdHistHtml('acts')}`;
  body.onclick=e=>{const b=e.target.closest('[data-exp],[data-imp]');if(!b)return;b.dataset.exp?exportDlg(b.dataset.exp):importDictDlg(b.dataset.imp)};
  grid($('#la1',body),{id:'adm-lawacts',rid:a=>a.key,cols:[{key:'key',label:'Ключ',type:'text',w:90,val:a=>a.key,cls:'mono',hide:true},{key:'short',label:'Акт',type:'text',w:280,val:a=>a.short,html:a=>`<span class="strong">${esc(a.short)}</span>`},{key:'edition',label:'Редакция',type:'text',w:120,val:a=>a.edition||'—'},{key:'editionLaw',label:'Чем внесена',type:'text',w:260,val:a=>a.editionLaw||''},
    {key:'n',label:'Ссылок',type:'int',w:90,num:true,val:a=>lawUses(a.key).n},{key:'old',label:'На прежней редакции',type:'int',w:150,num:true,val:a=>{const u=lawUses(a.key).by;return Object.entries(u).filter(([e])=>a.edition&&e!==a.edition).reduce((s,[,c])=>s+c,0)}},
    {key:'name',label:'Полное название',type:'text',w:380,val:a=>a.name,hide:true},{key:'url',label:'Адрес',type:'text',w:120,val:a=>lawHttps(a.url)?'Открыть':'',html:a=>lawHttps(a.url)?lawA(lawHttps(a.url),`${ic('link','sm')}Открыть`,'linkbtn'):'<span class="faint">уточняется</span>'}],
    rows:()=>LAW_ACTS,title:'short',noun:['акт','акта','актов'],sort:null,simulateLoad:fresh,open:a=>lawActDlg(a),actions:a=>[{label:'Изменить',icon:'edit',run:()=>lawActDlg(a)},{label:'Открыть страницу акта',icon:'link',disabled:!lawHttps(a.url),reason:'Адрес уточняется',run:()=>window.open(lawHttps(a.url),'_blank','noopener,noreferrer')}]})}
// Окно акта: поля и ссылки по редакциям с переводом на текущую
function lawActDlg(a){const isNew=!a;const e=a?Object.assign({},a):{key:'',name:'',short:'',edition:'',editionLaw:'',url:'',note:''};
  openModal({form:true,size:'mid',live:true,render:m=>{const us=a?lawUses(a.key):{n:0,by:{}};const old=a&&lawCanMove(a)?Object.entries(us.by).filter(([ed])=>ed!==a.edition):[];
    return {title:a?esc(a.short):'Новый акт',sub:'Справочник платформы «Акты и редакции»',body:`<div class="form">${fld('Ключ',inp('la-key',e.key,`class="inp mono" ${a?'readonly':''} placeholder="nk"`),{req:true,id:'la-key',hint:a?'Не меняется: по нему ссылки находят акт':'Латиница и цифры, например «nk»'})}${fld('Короткое название',inp('la-short',e.short,'placeholder="Налоговый кодекс"'),{req:true,id:'la-short'})}
      ${fld('Полное название',inp('la-name',e.name),{req:true,full:true,id:'la-name'})}${fld('Редакция',inp('la-ed',e.edition||'','placeholder="ДД.ММ.ГГГГ"'),{id:'la-ed',hint:'Дата последней сверенной редакции'})}${fld('Чем внесена',inp('la-law',e.editionLaw||'','placeholder="Закон КР от … № …"'),{id:'la-law'})}
      ${fld('Адрес редакции',inp('la-url',e.url||'','class="inp mono" placeholder="https://cbd.minjust.gov.kg/…"'),{full:true,id:'la-url',hint:'Только https. Новая ссылка на этот акт получает этот адрес'})}${fld('Примечание',`<textarea class="inp" id="la-note" style="min-height:52px">${esc(e.note||'')}</textarea>`,{full:true,id:'la-note'})}</div>
      ${a?`<div class="box"><h3>Ссылки по редакциям · ${us.n}</h3>${us.n?`<ul class="tg-ul">${Object.entries(us.by).map(([ed,c])=>`<li>ред. ${esc(ed)} — ${c} ${plural(c,'ссылка','ссылки','ссылок')}${ed===a.edition?' <span class="pill green sm">текущая</span>':''}</li>`).join('')}</ul>`:'<p class="faint">На этот акт пока нет ссылок.</p>'}
        ${old.map(([ed,c])=>`<button type="button" class="btn sm" data-lamv="${esc(ed)}">${ic('right','sm')}Перевести ${c} ${plural(c,'ссылку','ссылки','ссылок')} с ред. ${esc(ed)} на ред. ${esc(a.edition)}</button>`).join(' ')}
        ${old.length?'<div class="hint">Номер редакции в адресе меняется, место статьи на странице остаётся. Сохраните изменения акта перед переводом</div>':''}</div>`:''}`,
      foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="la-ok">Сохранить</button>',
      mount(el,m){
        el.querySelectorAll('[data-lamv]').forEach(b=>b.onclick=()=>{const ed=b.dataset.lamv;let n=0;LAW_DICTS().forEach(([,,rows])=>rows.forEach(r=>{let t=false;(r.law||[]).forEach(l=>{if(l.act===a.key&&(l.ed||'—')===ed){lawMove(l,a);n++;t=true}});if(t)touch(r)}));
          pdLog(`Акты и редакции: «${a.short}» — ${n} ${plural(n,'ссылка переведена','ссылки переведены','ссылок переведено')} с ред. ${ed} на ред. ${a.edition}`,'acts');refreshAll();m.draw();toast(`Переведено: ${n}`)});
        $('#la-ok',el).onclick=()=>{const v={key:val(el,'la-key'),short:val(el,'la-short'),name:val(el,'la-name'),edition:val(el,'la-ed'),editionLaw:val(el,'la-law'),url:val(el,'la-url'),note:val(el,'la-note')};
          const ok=[setErr(el,'la-key',!v.key?'Введите ключ':!/^[A-Za-z][A-Za-z0-9]*$/.test(v.key)?'Ключ — латиница и цифры':isNew&&LAW_ACTS.some(x=>x.key===v.key)?'Такой ключ уже есть':''),setErr(el,'la-short',v.short?'':'Введите короткое название'),setErr(el,'la-name',v.name?'':'Введите полное название'),
            setErr(el,'la-ed',!v.edition||/^\d\d\.\d\d\.\d{4}$/.test(v.edition)?'':'Дата редакции — ДД.ММ.ГГГГ'),setErr(el,'la-url',!v.url||lawHttps(v.url)?'':'Адрес — только https://')].every(Boolean);if(!ok)return;
          const id=/\/edition\/(\d+)\//.exec(v.url||'');
          if(a){const ch=Object.keys(v).filter(k=>(a[k]||'')!==v[k]);Object.assign(a,v);if(v.edition&&id){a.editions=a.editions||{};a.editions[v.edition]=+id[1]}touch(a);
            if(ch.length)pdLog(`Акты и редакции: «${a.short}» — изменено: ${ch.length} ${plural(ch.length,'поле','поля','полей')}${ch.includes('edition')?`; редакция ${e.edition||'—'} → ${v.edition||'—'}, ссылки не переведены`:''}`,'acts')}
          else{const o=born(Object.assign({editions:v.edition&&id?{[v.edition]:+id[1]}:{}},v));LAW_ACTS.push(o);pdLog(`Акты и редакции: добавлен «${v.short}»`,'acts')}
          m.close();refreshAll();toast(a&&e.edition!==v.edition&&lawUses(a.key).n?'Сохранено. Ссылки остались на прежней редакции: перевести можно в окне акта':'Сохранено')}}}}})}
// Excel: акты и все ссылки одной таблицей (код записи#номер ссылки)
DX.acts={title:'Акты и редакции',key:'key',items:()=>LAW_ACTS,cols:[['key','Ключ',a=>a.key,v=>/^[A-Za-z][A-Za-z0-9]*$/.test(v)?v:{err:'ключ — латиница и цифры'}],['short','Короткое название',a=>a.short,v=>v||{err:'нет короткого названия'}],['name','Полное название',a=>a.name,v=>v||{err:'нет полного названия'}],
  ['edition','Редакция',a=>a.edition||'',v=>!v||/^\d\d\.\d\d\.\d{4}$/.test(v)?v:{err:'редакция — ДД.ММ.ГГГГ'}],['editionLaw','Чем внесена',a=>a.editionLaw||'',v=>v],['url','Адрес',a=>a.url||'',v=>!v||lawHttps(v)?v:{err:'адрес — только https://'}],['note','Примечание',a=>a.note||'',v=>v]],
  add:v=>{LAW_ACTS.push(born(Object.assign({editions:{}},v)))},hint:'Новая редакция акта ссылки не переводит: перевод — в окне акта.'};
const lawFlat=()=>{const out=[];LAW_DICTS().forEach(([kind,,rows,k])=>rows.forEach(r=>(r.law||[]).forEach((l,i)=>{const o={id:`${r[k]}#${i+1}`,act:l.act,ref:l.ref,ed:l.ed||'',url:l.url||'',at:l.exact===false?l.at||'':'',check:!!l.check};
  Object.defineProperty(o,'l',{value:l});Object.defineProperty(o,'r',{value:r});out.push(o)})));return out};
let LAW_IMP=null;
const lawTouch=r=>{if(LAW_IMP){const f=LAW_DICTS().find(d=>d[2].includes(r));if(f){const id=f[0]+'|'+r[f[3]];if(!LAW_IMP.touched.includes(id))LAW_IMP.touched.push(id)}}};
const lawSnap0=()=>Object.fromEntries(LAW_DICTS().map(([kind,,rows,k])=>[kind,Object.fromEntries(rows.filter(r=>r.law).map(r=>[r[k],structuredClone(r.law)]))]));
DX.lawlinks={title:'Ссылки на закон',key:'id',items:lawFlat,cols:[
  ['id','Код',x=>x.id,v=>{const m=/^(.+)#(\d{1,2})$/.exec(String(v||'').trim());return m&&lawRecByCode(m[1])?m[0]:{err:'код — «код записи#номер ссылки», например НАЛ-01#1; записи с таким кодом нет'}}],
  ['act','Акт',x=>(lawAct(x.act)||{}).short||x.act,v=>{const a=LAW_ACTS.find(y=>norm(y.short)===norm(v)||y.key===v);return a?a.key:{err:`акта «${v}» нет в «Актах и редакциях»`}}],
  ['ref','Место',x=>x.ref,v=>v||{err:'нет места: статья, пункт или глава'}],['ed','Редакция',x=>x.ed,v=>!v||/^\d\d\.\d\d\.\d{4}$/.test(v)?v:{err:'редакция — ДД.ММ.ГГГГ'}],
  ['url','Адрес',x=>x.url,v=>!v||lawHttps(v)?v:{err:'адрес — только https://'}],['at','Куда откроется',x=>x.at,v=>v],['check','Сверить',x=>YN(x.check),v=>parseYN(v)===true]],
  hint:'Код — код записи справочника и номер ссылки через #: НАЛ-01#1, nds#2, РЕЖ-03#1. Новый номер добавляет ссылку в конец. Удаление через загрузку не делается — в окне записи. Номера ссылок сдвигаются после удаления: загружайте свежую выгрузку, а не старый файл.',
  upd:(x,v)=>{const l=x.l;['act','ref','ed','url'].forEach(f=>{if(v[f]!=null)l[f]=v[f]});if(v.at){l.exact=false;l.at=v.at}else if(v.at===''&&l.at){delete l.at;l.exact=true}if(v.check!=null){if(v.check)l.check=true;else delete l.check}lawTouch(x.r);touch(x.r)},
  add:v=>{const m=/^(.+)#\d+$/.exec(v.id),f=lawRecByCode(m[1]);if(!f)return;const l={act:v.act,ref:v.ref||'',ed:v.ed||null,url:v.url||null,exact:!v.at};if(v.at)l.at=v.at;if(v.check)l.check=true;lawTouch(f.r);(f.r.law=f.r.law||[]).push(l);touch(f.r)},
  // откат возвращает только записи, которые меняла эта загрузка; перевод редакции и правки в окне записи после неё остаются
  snapAll:()=>(LAW_IMP={snap:lawSnap0(),touched:[]}),restore:s=>(s.touched||[]).forEach(id=>{const[kind,...c]=id.split('|'),r=lawRec(kind,c.join('|'));if(!r)return;const v=(s.snap[kind]||{})[r[LAW_DICTS().find(d=>d[0]===kind)[3]]];if(v)r.law=structuredClone(v);else delete r.law;touch(r)})};
