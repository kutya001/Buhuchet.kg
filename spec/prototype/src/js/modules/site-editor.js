'use strict';
// «Моя организация» → «Сайт» (доработки 20.12.2026, ТЗ ed359, П3–П6): слева блоки, в середине страница, как её увидит посетитель (тексты правятся прямо на ней),
// справа настройки выбранного блока; на телефоне — по очереди. Правки сами сохраняются в черновик, посетители видят их после «Опубликовать изменения»
const SE={sel:null,dev:'pc',mob:'page',undo:[],lastKey:'',lastAt:0,t:0,anim:false,pal:false,layOpen:false,dragAt:0,lpAt:0,ctxAt:0};
const SITE_LOCK_MS=10*60e3;
const siteLockOther=()=>{const l=ORG.site&&ORG.site.lock;return l&&l.uid!==S.me&&Date.now()-l.at<SITE_LOCK_MS&&EM[l.uid]?l:null};
const siteRo=()=>!can('siteEdit')||!!siteLockOther();
const seD=()=>ORG.site.draft;
const seBlock=id=>seD().blocks.find(b=>b.id===id);
// Изменение черновика: шаг назад запоминается один раз на серию одинаковых правок (набор текста в одном поле)
function seChange(fn,key,quiet){if(siteRo())return;const now=Date.now();if(!key||key!==SE.lastKey||now-SE.lastAt>1500){SE.undo.push(JSON.stringify(seD()));if(SE.undo.length>40)SE.undo.shift()}
  SE.lastKey=key||'';SE.lastAt=now;fn(seD());ORG.site.lock={uid:S.me,at:now};ORG.site.draftAt=nowStamp();dbSoon();if(!quiet)seRedraw()}
function seRevert(){const s=ORG.site;confirmDlg({title:'Отменить изменения?',text:'Черновик вернётся к опубликованному сайту. Неопубликованные правки пропадут.',ok:'Отменить изменения',danger:true,run:()=>seChange(D=>{const p=siteSnapClone(s.pub);delete p.at;delete p.by;Object.keys(D).forEach(k=>delete D[k]);Object.assign(D,p)},'revert')})}
function seUndo(){if(!SE.undo.length||siteRo())return;ORG.site.draft=JSON.parse(SE.undo.pop());SE.lastKey='';dbSoon();seRedraw();toast('Шаг назад','refresh')}
const seChanged=()=>{const s=ORG.site;return !s.pub||!siteSame(s.draft,s.pub)};
// Перерисовка без потери места: страница и панель настроек остаются прокрученными
function seRedraw(part){const root=$('#se-root');if(!root){renderPage();return}const cv=$('.se-canvas',root),sp=$('.se-set',root),y=cv?cv.scrollTop:0,ys=sp?sp.scrollTop:0;
  if(part==='canvas'){if(cv){cv.innerHTML=seCanvasHtml();seZoom(cv);cv.scrollTop=y;stMapMount(cv)}seTopRe();return}
  renderSite(root.parentElement);const c2=$('#se-root .se-canvas'),s2=$('#se-root .se-set');if(c2)c2.scrollTop=y;if(s2)s2.scrollTop=ys}
function seTopRe(){const t=$('#se-state');if(t)t.outerHTML=seStateHtml();const u=$('#se-undo');if(u)u.disabled=!SE.undo.length;}
function seStateHtml(){const s=ORG.site;const [cls,t]=s.off?['red','Снят с публикации']:!s.pub?['gray','Черновик: посетители не видят']:seChanged()?['yellow','Есть неопубликованные изменения']:['green','Опубликован'];
  return `<span class="pill ${cls}" id="se-state">${esc(t)}</span>`}
// Просмотр «ПК» — страница шириной 1 100 px, уменьшенная под ширину середины экрана; «Телефон» — колонка 390 px
function seZoom(cv){const w=cv&&$('.st-wrap',cv);if(!w)return;if(SE.dev==='pc'&&!isMobile()){const z=Math.min(1,(cv.clientWidth-2)/1100);w.style.width='1100px';w.style.zoom=z;w.style.setProperty('--sez',(1/z).toFixed(3))}}
const seCanvasHtml=()=>{const a=SE.anim;SE.anim=false;return stHtml(seD(),{mode:siteRo()?'prev':'edit',sel:SE.sel,mobile:SE.dev==='ph',anim:a})};

function renderSite(body){const s=siteInit(),D=s.draft,lo=siteLockOther(),ro=siteRo(),st=siteState(),mob=isMobile();
  if(!ro)s.lock={uid:S.me,at:Date.now()};
  if(!s.seen&&!ro){s.seen=true;dbSoon();setTimeout(()=>siteTplDlg(true),60)}
  if(SE.sel&&!seBlock(SE.sel))SE.sel=null;
  const notes=[s.off?`<div class="note bad">${ic('ban')}<span><b>Сайт снят с публикации: ${esc(s.off.why)}</b><br>${s.review?`Отправлено на проверку ${fmtDT(s.review.at)}: администратор платформы проверит сайт и разрешит публикацию.`:'Исправьте сайт и нажмите «Отправить на проверку».'}</span>${s.review||ro?'':`<button class="btn sm" id="se-review">${ic('send','sm')}Отправить на проверку</button>`}</div>`:'',
    lo?`<div class="note warn">${ic('lock')}<span>Страницу сейчас правит ${esc(EM[lo.uid].fio)}. Вы можете только смотреть.</span></div>`:!can('siteEdit')?`<div class="note">${ic('lock')}<span>Править сайт может сотрудник с правом «Управлять сайтом организации».</span></div>`:'',
    st.why==='sub30'?`<div class="note warn">${ic('clock')}<span>Подписка не оплачена: сайт виден до ${fmtD(st.till)} без блоков «Написать нам» и «Кабинет клиента».</span></div>`:'',
    st.why==='sub'?`<div class="note bad">${ic('lock')}<span>Подписка не оплачена больше 30 дней: сайт скрыт. После оплаты он вернётся сам.</span></div>`:'',
    s.wrOff?`<div class="note warn">${ic('ban')}<span>Администратор платформы выключил блок «Написать нам» на вашем сайте.</span></div>`:''].join('');
  const bar=`<div class="se-bar">${seStateHtml()}<span class="se-url mono">${ic('globe','sm')}${esc(siteUrl())}</span><span class="grow"></span>
    ${ro?'':`<button class="btn sm ghost" id="se-undo" ${SE.undo.length?'':'disabled'} title="Шаг назад">${ic('refresh','sm')}<span>Шаг назад</span></button>`}
    <button class="btn sm" id="se-theme" ${ro?'disabled':''} title="Шаблон, тема, цвет и шрифт">${ic('sliders','sm')}<span>Оформление</span></button>
    <button class="btn sm" id="se-more" aria-label="Ещё: фото сайта, настройки, история">${ic('more','sm')}<span>Ещё</span></button>
    ${st.vis?`<button class="btn sm" id="se-open">${ic('eye','sm')}<span>Открыть сайт</span></button>`:''}
    ${ro?'':`<button class="btn sm cta" id="se-pub" ${s.off?'disabled title="Сайт снят с публикации: сначала «Отправить на проверку»"':''}>${ic('globe','sm')}${s.pub?'Опубликовать изменения':'Опубликовать'}</button>`}</div>`;
  const list=`<div class="box se-list"><h3>Блоки страницы</h3><div class="se-bls">${D.blocks.map((b,i)=>{const d=SITE_BL[b.k],fx=SITE_FIXED.includes(b.k),dup=siteOneHas({blocks:D.blocks.slice(0,i)},b.k);return `<div class="se-bl${SE.sel===b.id?' on':''}${b.hide?' hid':''}${fx?' fx':''}${dup?' dup':''}" data-se-pick="${b.id}" role="button" tabindex="0">${ro||fx?`<span class="se-blg0">${ic(d[2],'sm')}</span>`:`<span class="se-blg" data-se-lgrip="${b.id}" title="Тяните, чтобы поменять порядок">${ic('grip','sm')}</span>${ic(d[2],'sm')}`}<span class="grow">${esc(d[1])}${dup?'<span class="se-dupn">уже есть выше — оставьте один</span>':''}</span>${b.hide?ic('eyeoff','sm'):''}${ro||SITE_FIXED.includes(b.k)?'':`<button type="button" class="icon-btn sm" data-se-more="${b.id}" aria-label="Действия с блоком «${esc(d[1])}»">${ic('more','sm')}</button>`}</div>`}).join('')}</div>
    ${ro?'':seAddHtml()}${seViewsHtml(s)}</div>`;
  const prev=`<div class="se-mid"><div class="se-dev"><div class="seg" role="group" aria-label="Просмотр">${[['pc','ПК','board'],['ph','Телефон','phone']].map(([k,l,i])=>`<button type="button" data-se-dev="${k}" class="${SE.dev===k?'on':''}">${ic(i,'sm')}${l}</button>`).join('')}</div><span class="hint">${ro?'Только просмотр':'Нажмите на текст, чтобы изменить его'}</span><span class="grow"></span><button type="button" class="btn sm ghost" id="se-anim" title="Показать, как блоки появляются у посетителя">${ic('play','sm')}<span>Анимация</span></button></div><div class="se-canvas ${SE.dev}">${seCanvasHtml()}</div></div>`;
  const set=`<div class="box se-set">${seSetHtml(ro)}</div>`;
  body.innerHTML=`<div id="se-root" class="se se-m-${SE.mob}">${notes}${bar}${mob?`<div class="seg se-mseg" role="group" aria-label="Что показать">${[['list','Блоки'],['page','Страница'],['set','Настройки']].map(([k,l])=>`<button type="button" data-se-mob="${k}" class="${SE.mob===k?'on':''}">${l}</button>`).join('')}</div>`:''}<div class="se-3">${list}${prev}${set}</div></div>`;
  seBind(body)}
// Счётчик просмотров за 30 дней по дням, без сторонних счётчиков (П6)
function seViewsHtml(s){const days=Array.from({length:30},(_,i)=>addDays(TODAY,i-29)),v=days.map(d=>+(s.views||{})[d]||0),mx=Math.max(1,...v),n=v.reduce((a,x)=>a+x,0);
  return `<div class="se-views"><div class="row"><b>Просмотры за 30 дней</b><span class="grow"></span><b class="tnum">${n}</b></div><div class="se-spark" aria-hidden="true">${v.map((x,i)=>`<i style="height:${Math.round(x/mx*100)}%" title="${fmtD(days[i])}: ${x}"></i>`).join('')}</div>${s.pub?'':'<span class="hint">Считаются после публикации</span>'}</div>`}

/* ═════════════ Панель настроек блока ═════════════ */
const seIn=(path,v,attrs='')=>`<input class="inp" data-sf="${path}" value="${esc(v==null?'':v)}" ${attrs}>`;
const seTa=(path,v,rows=4,max=SITE_TXT_MAX)=>`<textarea class="inp" data-sf="${path}" rows="${rows}" maxlength="${max}">${esc(v||'')}</textarea>`;
const seChk=(path,on,label,hint='')=>`<label class="check-row"><input type="checkbox" class="sw" data-sf="${path}" data-sfb ${on?'checked':''}><span class="grow">${label}${hint?`<div class="hint">${hint}</div>`:''}</span></label>`;
function sePhotoFld(path,id,label='Фото'){const p=stPhoto(id);return fld(label,`<div class="se-phf">${p?stPh(id,'','se-phmini'):`<span class="hint">Без фото</span>`}<div class="row" style="gap:6px;flex-wrap:wrap"><button type="button" class="btn sm" data-se-up="${path}">${ic('upload','sm')}Загрузить фото</button><button type="button" class="btn sm ghost" data-se-shelf="${path}">${ic('image','sm')}Выбрать из загруженных</button>${p?`<button type="button" class="btn sm ghost" data-se-phx="${path}">${ic('x','sm')}Убрать</button>`:''}</div></div>`,{full:true})}
// Поля списков: [поле, подпись, многострочное]
const SE_ITEMS={adv:[['ic','Значок','ic'],['t','Преимущество'],['d','Пояснение',1]],stats:[['ic','Значок','ic'],['n','Число, например 150+'],['t','Подпись']],reviews:[['name','Имя клиента'],['text','Отзыв',1]],faq:[['q','Вопрос'],['a','Ответ',1]],services:[['ic','Значок','ic'],['name','Услуга'],['desc','Описание',1],['price','Цена (по желанию)']],prices:[['name','Услуга'],['price','Цена']],team:[['name','Имя и фамилия'],['role','Должность'],['photo','Фото','ph']],clients:[['logo','Логотип или фото','ph'],['name','Название (обязательно)',0,60],['d','Описание',1,160]]};
const SE_ITEM_NEW={adv:{t:'',d:'',ic:'check'},stats:{n:'',t:'',ic:''},reviews:{name:'',text:''},faq:{q:'',a:''},services:{name:'',desc:'',price:'',ic:''},prices:{name:'',price:''},team:{name:'',role:'',photo:null},clients:{name:'',d:'',logo:null}};
const seIcFld=(path,v,label='Значок')=>fld(label,`<div class="row se-icf" style="gap:6px;align-items:center"><span class="se-icv">${v?ic(v):'<span class="hint">Без значка</span>'}</span><button type="button" class="btn sm" data-se-icp="${path}">${ic('star','sm')}Выбрать</button>${v?`<button type="button" class="btn sm ghost" data-se-icx="${path}">${ic('x','sm')}Убрать</button>`:''}</div>`,{full:true});
const seEmpNote=(x,i)=>{const e=EMP.find(z=>String(z.id)===String(x.emp));return e&&e.active!==false?`<span class="hint">${ic('users','sm')} Из «Сотрудников»${x.photo?' · своё фото карточки':x.profPh===false?'':e.photo?' · фото из профиля сотрудника':' · у сотрудника пока нет фото профиля'}</span>${seChk(`items.${i}.profPh`,x.profPh!==false,'Фото из профиля','Своё фото карточки важнее; выключено — карточка без фото, пока не загрузите своё')}`:`<div class="note warn se-gone">${ic('alert')}<span class="grow">${esc(x.name||'Сотрудник')} больше не работает в организации</span><button type="button" class="btn sm" data-se-ix="${i}">Убрать с сайта</button></div>`};
function seItemsHtml(b){const fs=SE_ITEMS[b.k],n=(b.items||[]).length;
  return `<div class="se-items">${(b.items||[]).map((x,i)=>`<div class="se-it"><div class="row se-ith"><b>${i+1}</b><span class="grow"></span><button type="button" class="icon-btn sm" data-se-iu="${i}" ${i?'':'disabled'} aria-label="Выше">${ic('up','sm')}</button><button type="button" class="icon-btn sm" data-se-id="${i}" ${i<n-1?'':'disabled'} aria-label="Ниже">${ic('down','sm')}</button><button type="button" class="icon-btn sm" data-se-ix="${i}" aria-label="Удалить">${ic('trash','sm')}</button></div>
    ${x.emp?seEmpNote(x,i):''}${fs.map(([f,l,ml,mx])=>ml==='ic'?seIcFld(`items.${i}.${f}`,x[f],l):ml==='ph'?sePhotoFld(`items.${i}.${f}`,x[f],l):fld(l,ml?seTa(`items.${i}.${f}`,x[f],2,mx||600):seIn(`items.${i}.${f}`,x[f],`maxlength="${mx||200}"`),{full:true,hint:mx?`До ${mx} знаков`:''})).join('')}</div>`).join('')}
    ${n<siteItMax(b)?`<button type="button" class="btn sm" data-se-iadd>${ic('plus','sm')}${b.k==='clients'?'Добавить клиента':'Добавить'}</button>`:b.k==='clients'?`<button type="button" class="btn sm" disabled>${ic('plus','sm')}Добавить клиента</button><span class="hint">Не больше ${SITE_CLI_MAX} клиентов</span>`:`<span class="hint">Не больше ${siteItMax(b)}</span>`}</div>`}
function seSetHtml(ro){const b=SE.sel&&seBlock(SE.sel);if(!b)return `<h3>Настройки блока</h3><p class="hint">Выберите блок слева или нажмите на него на странице.</p>`;
  const d=SITE_BL[b.k],ttl=fld('Заголовок',seIn('title',b.title,'maxlength="120"'),{full:true});let h='';
  switch(b.k){
  case 'head':{const D=seD(),hc=D.btns.filter(x=>x.head).length,hi=D.btns.map((x,i)=>x.head?i:-1).filter(i=>i>=0),cb=D.blocks.find(x=>x.k==='contacts');
    h=seChk('logo',b.logo!==false,'Логотип','Из «Основного»')+seChk('name',b.name!==false,'Название организации','Из «Основного»')+seChk('menu',b.menu!==false,'Меню','Пункты — заголовки блоков, нажатие прокручивает к блоку')+(b.menu!==false?seMenuIdsHtml(b,D):'')
    +seChk('cta',!!b.cta,'Кнопка «Оставить заявку»','Ведёт к блоку «Написать нам»')+(b.cta?(D.blocks.some(x=>x.k==='write'&&!x.hide)?'':`<p class="hint warn">${ic('alert','sm')} Добавьте блок «Написать нам» — без него кнопки на сайте нет</p>`)+fld('Надпись на кнопке',seIn('ctaText',b.ctaText||'Оставить заявку','maxlength="40"'),{full:true}):'')
    +`<div class="se-hbs"><h4>Кнопки связи в шапке <span class="hint">до ${SITE_HEAD_BTN}</span></h4>${D.btns.length?D.btns.map((x,i)=>{const d=SITE_BTN[x.k],k=hi.indexOf(i);return `<div class="row se-hb"><label class="check-row sm grow"><input type="checkbox" data-se-bh="${i}" ${x.head?'checked':''} ${!x.head&&hc>=SITE_HEAD_BTN?`disabled title="В шапке — до ${SITE_HEAD_BTN} кнопок"`:''}><span>${ic(d.ic,'sm')} ${esc(siteBtnCap(x))}${x.off?' <span class="hint">скрыта</span>':''}</span></label>${x.head?`<button type="button" class="icon-btn sm" data-se-hu="${i}" ${k>0?'':'disabled'} aria-label="Левее">${ic('left','sm')}</button><button type="button" class="icon-btn sm" data-se-hd="${i}" ${k<hi.length-1?'':'disabled'} aria-label="Правее">${ic('right','sm')}</button>`:''}</div>`}).join(''):'<p class="hint">Кнопок связи пока нет</p>'}
      <div class="row" style="gap:6px;flex-wrap:wrap">${D.btns.length<SITE_BTN_MAX?`<button type="button" class="btn sm" id="se-badd">${ic('plus','sm')}Добавить кнопку</button>`:''}${cb?`<button type="button" class="btn sm ghost" data-se-go="${cb.id}">${ic('phone','sm')}Номера и ссылки — в «Контактах»</button>`:''}</div></div>${cb?'':seBtnsHtml()}`
    +fld('Вид кнопок',`<div class="seg" role="group" aria-label="Вид кнопок">${[['ico','Значок'],['txt','Значок и подпись']].map(([k,l])=>`<button type="button" data-se-hv="${k}" class="${(b.btnView||'ico')===k?'on':''}">${l}</button>`).join('')}</div>`,{full:true,hint:'На телефоне в шапке всегда значки'})
    +fld('Фон шапки',`<select class="inp" data-sf="bg">${SITE_HEAD_BGS.map(([k,l])=>`<option value="${k}" ${(b.bg||'')===k?'selected':''}>${l}</option>`).join('')}</select>`,{full:true})
    +seChk('sticky',b.sticky!==false,'Закреплена при прокрутке','Шапка остаётся вверху экрана, пока посетитель листает страницу');break}
  case 'hero':h=fld('Заголовок',seIn('title',b.title,'maxlength="120"'),{full:true})+fld('Текст',seTa('text',b.text,3,600),{full:true})+sePhotoFld('photo',b.photo)+fld('Кнопка',`<select class="inp" data-sf="btn">${[['write','«Оставить заявку» — к блоку «Написать нам»'],['call','Первая кнопка «Позвонить» или «WhatsApp»'],['none','Без кнопки']].map(([k,l])=>`<option value="${k}" ${b.btn===k?'selected':''}>${l}</option>`).join('')}</select>`,{full:true})+(b.btn==='write'?fld('Надпись на кнопке',seIn('btnText',b.btnText,'maxlength="40"'),{full:true}):'');break;
  case 'about':h=ttl+fld('Текст',seTa('text',b.text,6),{full:true})+sePhotoFld('photo',b.photo);break;
  case 'clients':h=ttl+fld('Подзаголовок',seIn('sub',b.sub,'maxlength="200"'),{full:true})+seItemsHtml(b)+`<p class="hint">${ic('info','sm')} Указывайте клиентов с их согласия</p>`;break;
  case 'adv':case 'reviews':case 'faq':case 'services':case 'stats':h=ttl+seItemsHtml(b)+(b.k==='stats'?'<p class="hint">Число со счётчиком: у посетителя оно «набегает» от нуля, когда блок появляется на экране.</p>':'');break;
  case 'prices':h=ttl+seItemsHtml(b)+fld('Примечание',seIn('note',b.note,'maxlength="200"'),{full:true});break;
  case 'team':h=ttl+`<div class="row" style="gap:6px;flex-wrap:wrap"><button type="button" class="btn sm" data-se-emp>${ic('users','sm')}Добавить из сотрудников</button></div><p class="hint">Имя и должность подставляются из «Сотрудников» на момент добавления — их можно поправить. Фото загружаете сами. Добавляйте только тех, кто согласен быть на сайте.</p>`+seItemsHtml(b);break;
  case 'gallery':{const ps=(b.photos||[]).filter(stPhoto);h=ttl+`<div class="se-gal">${ps.map((id,i)=>`<div class="se-gi">${stPh(id,'square')}<button type="button" class="icon-btn sm" data-se-gx="${i}" aria-label="Убрать из галереи">${ic('x','sm')}</button></div>`).join('')}</div>
    <div class="row" style="gap:6px;flex-wrap:wrap"><button type="button" class="btn sm" data-se-up="gallery">${ic('upload','sm')}Загрузить фото</button><button type="button" class="btn sm ghost" data-se-shelf="gallery">${ic('image','sm')}Выбрать из загруженных</button></div><p class="hint">Убранное из галереи фото остаётся на полке «Фото сайта».</p>`;break}
  case 'video':{const n=(b.items||[]).length;h=ttl+`<div class="se-items">${(b.items||[]).map((x,i)=>`<div class="se-it"><div class="row se-ith"><b>${i+1}</b><span class="grow"></span><button type="button" class="icon-btn sm" data-se-iu="${i}" ${i?'':'disabled'} aria-label="Выше">${ic('up','sm')}</button><button type="button" class="icon-btn sm" data-se-id="${i}" ${i<n-1?'':'disabled'} aria-label="Ниже">${ic('down','sm')}</button><button type="button" class="icon-btn sm" data-se-ix="${i}" aria-label="Удалить">${ic('trash','sm')}</button></div>
      ${fld('Ссылка на ролик YouTube',`<input class="inp mono" data-sf="items.${i}.url" data-sfv="yt" value="${esc(x.url||'')}" maxlength="300">`,{full:true,id:'sev-'+i})}${fld('Подпись',seIn(`items.${i}.cap`,x.cap,'maxlength="120"'),{full:true})}</div>`).join('')}</div>
    ${n<SITE_VID_MAX?`<div class="se-vadd">${fld('Добавить ролик',`<input class="inp mono" id="se-vnew" placeholder="https://youtu.be/… или https://www.youtube.com/watch?v=…" maxlength="300">`,{full:true,id:'se-vnew'})}<button type="button" class="btn sm" id="se-vadd">${ic('plus','sm')}Добавить</button></div>`:`<span class="hint">В блоке до ${SITE_VID_MAX} роликов</span>`}
    <p class="hint">Обычная ссылка, короткая youtu.be или Shorts. Ролик загрузится у посетителя только после нажатия ▶, в режиме YouTube без cookie.</p>`;break}
  case 'map':h=ttl+fld('Адрес',`<div class="seg" role="group" aria-label="Чей адрес">${[['0','Из «Основного»'],['1','Свой']].map(([k,l])=>`<button type="button" data-se-mown="${k}" class="${(b.own?'1':'0')===k?'on':''}">${l}</button>`).join('')}</div>${b.own?seIn('addr',b.addr,'maxlength="200" placeholder="Фактический адрес"'):`<div class="hint">${esc(ORG.address||'В «Основном» адрес не указан')}</div>`}`,{full:true})
    +fld('Место на карте',`<div class="row" style="gap:6px;flex-wrap:wrap">${b.pt?`<span class="pill green">${ic('pin','sm')}${b.pt.lat.toFixed(4)}, ${b.pt.lng.toFixed(4)}</span>`:'<span class="hint">Не указано</span>'}<button type="button" class="btn sm" id="se-mpt">${ic('pin','sm')}Указать на карте</button>${b.pt?`<button type="button" class="btn sm ghost" id="se-mptx">${ic('x','sm')}Убрать точку</button>`:''}</div>`,{full:true})
    +fld('Или ссылка на карточку в 2ГИС',`<input class="inp mono" data-sf="gis" data-sfv="gis" value="${esc(b.gis||'')}" placeholder="https://2gis.kg/bishkek/firm/…" maxlength="300">`,{full:true,id:'se-gis'})
    +`<p class="hint">С точкой на сайте — карта с меткой; без точки и ссылки — адрес и «Открыть в 2ГИС» с поиском по адресу.</p>`;break;
  case 'contacts':{const own=b.pt,pt=sitePtOf(seD(),b);h=ttl+fld('Часы работы',seIn('hours',b.hours,'maxlength="120"'),{full:true})+seChk('map',b.map!==false,'Карта в блоке','Настоящая карта с меткой офиса: посетитель листает и приближает её')
    +(b.map!==false?fld('Место на карте',`<div class="row" style="gap:6px;flex-wrap:wrap">${pt?`<span class="pill green">${ic('pin','sm')}${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)}</span>${own?'':'<span class="hint">из блока «Карта»</span>'}`:'<span class="hint">Не указано</span>'}<button type="button" class="btn sm" id="se-mpt">${ic('pin','sm')}Указать на карте</button>${own?`<button type="button" class="btn sm ghost" id="se-mptx">${ic('x','sm')}Убрать точку</button>`:''}</div>`,{full:true}):'')
    +seChk('iconsOnly',!!b.iconsOnly,'Только значки','Без подписей на кнопках')+seBtnsHtml();break}
  case 'write':h=ttl+fld('Пояснение',seTa('text',b.text,2,300),{full:true})+seChk('lead',b.lead!==false,'Кнопка «Оставить заявку»','Имя, телефон, Telegram, фирма, что нужно, комментарий')+seChk('q',b.q!==false,'Кнопка «Задать вопрос»','Имя, телефон, Telegram, вопрос')
    +`<p class="hint">Выключить блок целиком — «Скрыть». Обращения приходят в «Контрагенты» → «Обращения с сайта»; кому приходят уведомления — в «Настройках» сайта.</p>`;break;
  case 'cab':h=ttl+fld('Пояснение',seTa('text',b.text,2,300),{full:true})+(feat('cppage')?'<p class="hint">Клиент вводит ИНН и попадает на свою страницу по ссылке, где нужен код из 6 цифр.</p>':`<div class="note warn">${ic('lock')}<span>Блок появится на сайте, когда включена «Страница контрагента по ссылке» (Учётная политика → Функции).</span></div>`);break;
  case 'foot':h=seChk('icons',b.icons!==false,'Кнопки связи значками','Те же кнопки, что в «Контактах»')+fld('Своя строка',seIn('text',b.text,'maxlength="200"'),{full:true})+`<p class="hint">Строку «Сайт организации … создан на Buhuchet.kg» и «Пожаловаться» убрать нельзя.</p>`;break}
  const one=SITE_ONE.includes(b.k),acts=SITE_FIXED.includes(b.k)?'':`<div class="row se-bacts">${[['up','up','Поднять'],['down','down','Опустить'],[b.hide?'show':'hide',b.hide?'eye':'eyeoff',b.hide?'Показать':'Скрыть'],['copy','copy','Копировать'],['del','trash','Удалить']].map(([k,i,l])=>`<button type="button" class="btn sm ${k==='del'?'ghost':''}" data-se-act="${k}" ${k==='copy'&&one?`disabled title="«${esc(d[1])}» ставится на страницу только один раз"`:''}>${ic(i,'sm')}${l}</button>`).join('')}</div>`;
  return `<h3>${ic(d[2])}${esc(d[1])}</h3><fieldset class="se-fs" ${ro?'disabled':''}><div class="form">${h}</div>${seLayHtml(b)}${acts}</fieldset>`}
// Меню шапки: какие блоки в нём (ТЗ ed370); пока галочки не трогали — первые шесть блоков с заголовком
function seMenuIdsHtml(h,D){const all=stMenuAll(D),on=Array.isArray(h.mids)?h.mids:all.filter(b=>!b.hide).slice(0,6).map(b=>b.id);
  return `<div class="se-mids">${all.map(b=>`<label class="check-row sm"><input type="checkbox" data-se-mid="${b.id}" ${on.includes(b.id)?'checked':''}><span>${esc(b.title)}${b.hide?' <span class="hint">скрыт — в меню не попадёт</span>':''}</span></label>`).join('')||'<p class="hint">Нет блоков с заголовком</p>'}</div>`}
// «Вид блока»: ширина в ряду, высота, фон, анимация, значок у заголовка (замечания к v212)
function seLayHtml(b){if(SITE_FIXED.includes(b.k))return '';const w=stW(b),th=seD().theme,da=(SITE_ANIMS.find(x=>x[0]===siteAnimOf(th))||[0,''])[1];
  return `<details class="se-lay" ${SE.layOpen?'open':''}><summary>${ic('columns','sm')}<b>Внешний вид</b><span class="hint">ширина, высота, фон, анимация, значок</span></summary><div class="form">
    ${fld('Ширина в ряду',`<div class="seg se-wseg" role="group" aria-label="Ширина">${SITE_W.map(([v,l])=>`<button type="button" data-se-w="${v}" class="${w===v?'on':''}">${l}</button>`).join('')}</div>`,{full:true,hint:'Узкие блоки встают рядом: в одном ряду до 4 блоков. На телефоне они идут друг под другом. Ширину и высоту можно тянуть за края блока на странице'})}
    ${fld('Высота',`<div class="row se-hrow"><label class="check-row sm"><input type="checkbox" data-se-hauto ${b.h?'':'checked'}><span>Авто</span></label><input type="range" min="${SITE_H_MIN}" max="${SITE_H_MAX}" step="10" data-se-h value="${b.h||360}" ${b.h?'':'disabled'} aria-label="Высота блока"><span class="tnum hint" id="se-hv">${b.h?b.h+' px':'по содержимому'}</span></div>`,{full:true})}
    ${fld('Фон',`<select class="inp" data-sf="bg">${SITE_BGS.map(([k,l])=>`<option value="${k}" ${(b.bg||'')===k?'selected':''}>${l}</option>`).join('')}</select>`,{full:true})}
    ${fld('Анимация появления',`<select class="inp" data-sf="an"><option value="" ${b.an?'':'selected'}>Как у всего сайта: ${esc(da)}</option>${SITE_ANIMS.map(([k,l])=>`<option value="${k}" ${b.an===k?'selected':''}>${l}</option>`).join('')}</select>`,{full:true})}
    ${seIcFld('ic',b.ic,'Значок у заголовка')}</div></details>`}
// Кнопки связи (П3): вид, номер или ссылка, подпись, «в шапке», «скрыть», порядок; телефон и почта из «Основного» подставлены и меняются там
function seBtnsHtml(){const D=seD(),n=D.btns.length,hc=D.btns.filter(b=>b.head).length;
  return `<div class="se-btns"><h4>Кнопки связи <span class="hint">${n} из ${SITE_BTN_MAX}</span></h4>${D.btns.map((b,i)=>{const d=SITE_BTN[b.k],v=siteBtnVal(b),err=b.off?'':siteBtnErr(b);
    const val=b.org?`<div class="se-org">${d.t==='phone'?(v&&v.digits?`<span class="mono">${esc(fmtPhone(v))}</span>`:'<span class="hint">В «Основном» телефона нет</span>'):(v?`<span class="mono">${esc(v)}</span>`:'<span class="hint">В «Основном» почты нет</span>')}<span class="hint">из «Основного»</span><button type="button" class="linkbtn" data-se-bown="${i}">Заменить</button></div>`
      :d.t==='phone'?phoneInput('se-bph-'+i,v&&v.digits?v:null):`<input class="inp mono" data-se-bv="${i}" value="${esc(v||'')}" placeholder="${esc(d.t==='tg'?'@firma или https://t.me/firma':d.t==='mail'?'info@firma.kg':b.k==='gis'?'пусто — из блока «Карта»':d.ph||'https://…')}" maxlength="300">`;
    return `<div class="se-it se-btn${b.off?' off':''}" data-bi="${i}"><div class="row se-ith">${ic(d.ic,'sm')}<b>${esc(d.l)}</b><span class="grow"></span><button type="button" class="icon-btn sm" data-se-bu="${i}" ${i?'':'disabled'} aria-label="Выше">${ic('up','sm')}</button><button type="button" class="icon-btn sm" data-se-bd="${i}" ${i<n-1?'':'disabled'} aria-label="Ниже">${ic('down','sm')}</button><button type="button" class="icon-btn sm" data-se-bx="${i}" aria-label="Удалить кнопку">${ic('trash','sm')}</button></div>
      <div class="fld full" data-f="se-b-${i}">${val}<div class="err" ${err?'':'hidden'}>${esc(err)}</div></div>
      ${fld('Подпись',`<input class="inp" data-se-bc="${i}" value="${esc(b.cap||'')}" placeholder="${esc(d.l)}" maxlength="30">`,{full:true})}
      <div class="row" style="gap:14px;flex-wrap:wrap"><label class="check-row sm"><input type="checkbox" data-se-bh="${i}" ${b.head?'checked':''} ${!b.head&&hc>=SITE_HEAD_BTN?`disabled title="В шапке — до ${SITE_HEAD_BTN} кнопок"`:''}><span>В шапке</span></label><label class="check-row sm"><input type="checkbox" data-se-boff="${i}" ${b.off?'checked':''}><span>Скрыть</span></label></div></div>`}).join('')}
    ${n<SITE_BTN_MAX?`<button type="button" class="btn sm" id="se-badd">${ic('plus','sm')}Добавить кнопку</button>`:''}<p class="hint">Вводите только номер, имя или ссылку — кнопку собирает платформа. Ссылки — только https и только на сайт своего вида. Адрес в «Контактах» тоже кнопка: открывает место в 2ГИС.</p></div>`}

/* ═════════════ Нажатия в редакторе ═════════════ */
function seBind(body){const root=$('#se-root',body),ro=siteRo(),s=ORG.site;
  const on=(id,f)=>{const x=$('#'+id,root);if(x)x.onclick=f};
  on('se-undo',seUndo);
  on('se-theme',siteThemeDlg);on('se-pub',sitePubDlg);
  on('se-more',e=>menu(e.currentTarget,[{label:'Фото сайта',icon:'image',sub:'Полка фото для всех блоков',run:()=>sitePhotosDlg()},{label:'Настройки',icon:'gauge',sub:'Поиск, кому приходят обращения, адрес',run:siteSetDlg},{label:'История',icon:'history',sub:'Прошлые публикации',run:siteHistDlg},...(ro?[]:[{sep:true},{label:'Отменить изменения',icon:'x',danger:true,disabled:!(s.pub&&seChanged()),reason:s.pub?'Неопубликованных правок нет':'Сайт ещё не опубликован',sub:'Черновик вернётся к опубликованному сайту',run:seRevert}])]));
  on('se-open',()=>{location.hash='#/'+ORG.slug});on('se-add',()=>{SE.pal=!SE.pal;seRedraw()});
  const pal=$('.se-tiles',root);if(pal&&!ro){pal.onclick=e=>{const t=e.target.closest('[data-se-tile]');if(!t||Date.now()-SE.dragAt<350)return;seAddBlock(t.dataset.seTile)};
    pal.onpointerdown=e=>{const t=e.target.closest('[data-se-tile]');if(!t||e.button>0||e.pointerType==='touch'||t.classList.contains('off'))return;seGhostDrag(e,{k:t.dataset.seTile},g=>seAddBlock(t.dataset.seTile,g))}}
  on('se-anim',()=>{const c=$('.se-canvas',root);SE.anim=true;seRedraw('canvas');stAnimMount(c,c)});
  on('se-review',()=>{s.review={at:nowStamp(),by:S.me};log('org','site',`Сайт отправлен на проверку после снятия с публикации`);siteAdmNotify('review');dbSoon();toast('Сайт отправлен на проверку','send');renderPage()});
  $$('[data-se-mob]',root).forEach(b=>b.onclick=()=>{SE.mob=b.dataset.seMob;root.className='se se-m-'+SE.mob;$$('[data-se-mob]',root).forEach(x=>x.classList.toggle('on',x===b))});
  $$('[data-se-dev]',root).forEach(b=>b.onclick=()=>{SE.dev=b.dataset.seDev;seRedraw()});
  $('.se-bls',root).onclick=e=>{if(Date.now()-SE.dragAt<350)return;const m=e.target.closest('[data-se-more]');if(m){e.stopPropagation();seBlockMenu(m,m.dataset.seMore);return}const p=e.target.closest('[data-se-pick]');if(p)sePick(p.dataset.sePick,true)};
  // Правая кнопка мыши — те же действия, что «…» (замечания 20.12.2026 13:54); в тексте, который сейчас правится, — обычное меню браузера
  const ctx=(e,id)=>{if(ro||!seBlock(id))return;e.preventDefault();if(Date.now()-SE.lpAt<1000)return;SE.ctxAt=Date.now();seBlockMenu(e.target,id,{x:e.clientX,y:e.clientY})};
  // На телефоне то же меню — долгим нажатием на блок (ТЗ ed370)
  const lp=(el,sel)=>el.addEventListener('pointerdown',e=>{if(e.pointerType!=='touch'||ro)return;const t=e.target.closest(sel);if(!t||e.target.closest('[data-se-lgrip],[data-st-drag],[data-st-rz],[data-se-more],[data-se]:focus'))return;
    const x0=e.clientX,y0=e.clientY;let fired=false,tm=setTimeout(()=>{tm=0;if(Date.now()-SE.ctxAt<1000)return;fired=true;SE.lpAt=Date.now();seBlockMenu(t,t.dataset.sePick||t.dataset.sb,{x:x0,y:y0+14})},550);
    const mv=ev=>{if(Math.hypot(ev.clientX-x0,ev.clientY-y0)>8)stop()},stop=()=>{if(tm)clearTimeout(tm);tm=0;if(fired){SE.dragAt=Date.now();const eat=ev=>{if(!ev.target.closest||!ev.target.closest('.pop')||Date.now()-SE.dragAt<400){ev.stopPropagation();ev.preventDefault()}document.removeEventListener('click',eat,true)};document.addEventListener('click',eat,true);setTimeout(()=>document.removeEventListener('click',eat,true),600)}['pointermove','pointerup','pointercancel'].forEach(k=>el.removeEventListener(k,k==='pointermove'?mv:stop))};
    el.addEventListener('pointermove',mv);el.addEventListener('pointerup',stop);el.addEventListener('pointercancel',stop)});
  $('.se-bls',root).oncontextmenu=e=>{const p=e.target.closest('[data-se-pick]');if(p)ctx(e,p.dataset.sePick)};
  // Перетаскивание в списке слева — за ⋮⋮ (мышью и пальцем)
  $('.se-bls',root).onpointerdown=e=>{const g=e.target.closest('[data-se-lgrip]');if(!g||ro||e.button>0)return;e.preventDefault();const b=seBlock(g.dataset.seLgrip);if(b)seGhostDrag(e,{k:b.k,id:b.id},t=>seListMove(b.id,t))};
  $('.se-bls',root).onkeydown=e=>{const p=e.target.closest('[data-se-pick]');if(p&&(e.key==='Enter'||e.key===' ')){e.preventDefault();sePick(p.dataset.sePick,true)}};
  // Страница: ссылки и кнопки не уводят из редактора; нажатие на блок выбирает его; тексты правятся на месте
  const cv=$('.se-canvas',root);seZoom(cv);stMapMount(cv);
  lp($('.se-bls',root),'[data-se-pick]');lp(cv,'[data-sb]');
  cv.oncontextmenu=e=>{const t=e.target.closest('[data-se]');if(t&&document.activeElement===t)return;const sec=e.target.closest('[data-sb]');if(sec)ctx(e,sec.dataset.sb)};
  // Перетаскивание блоков и размеры — за ярлык и края блока, мышью и пальцем
  cv.onpointerdown=e=>{if(ro||e.button>0)return;const g=e.target.closest('[data-st-drag]'),rz=e.target.closest('[data-st-rz]');if(!g&&!rz)return;e.preventDefault();e.stopPropagation();
    if(g)seDragStart(e,cv,g.dataset.stDrag);else seResizeStart(e,cv,rz.dataset.stRz,rz.dataset.id)};
  cv.ondblclick=e=>{const rz=e.target.closest('[data-st-rz="h"]');if(!rz||ro)return;const b=seBlock(rz.dataset.id);if(b&&b.h)seChange(()=>{b.h=0},'rz')};
  cv.onkeydown=e=>{const g=e.target.closest('[data-st-drag]');if(g&&!ro){const b=seBlock(g.dataset.stDrag),k=e.key;if(!b)return;
      if(k==='ArrowUp'||k==='ArrowDown'){e.preventDefault();seBlockAct(b.id,k==='ArrowUp'?'up':'down');return}
      if(k==='ArrowLeft'||k==='ArrowRight'){e.preventDefault();const ws=SITE_W.map(x=>x[0]).sort((a,c)=>a-c),i=ws.indexOf(stW(b)),j=Math.max(0,Math.min(ws.length-1,(i<0?ws.length-1:i)+(k==='ArrowRight'?1:-1)));seChange(()=>{b.w=ws[j]},'w');return}}
    const x=e.target.closest('[data-se]');if(x&&e.key==='Enter'&&!/^(P|BLOCKQUOTE)$/.test(x.tagName)){e.preventDefault();x.blur()}};
  cv.onclick=e=>{if(Date.now()-SE.dragAt<350)return;const a=e.target.closest('a,button');if(a&&cv.contains(a)){e.preventDefault();if(a.dataset.stBurger!=null){const h=a.closest('.st-head');h.classList.toggle('st-mopen');return}const g=a.dataset.stGo;if(g){const t=$('#sb-'+g,cv);if(t)t.scrollIntoView({behavior:'smooth',block:'start'})}
      if(a.dataset.stIc&&!ro){const [bid,i]=a.dataset.stIc.split('|'),bb=seBlock(bid),it=bb&&bb.items&&bb.items[+i];if(it)siteIconDlg(it.ic,v=>seChange(()=>{it.ic=v},'ic'))}
      if(a.dataset.stAdd!=null&&!ro){const b=seBlock(a.dataset.stAdd);if(b)seChange(()=>{b.items=b.items||[];if(b.items.length<siteItMax(b))b.items.push(structuredClone(SE_ITEM_NEW[b.k]||{}))},'iadd')}}
    const sec=e.target.closest('[data-sb]');if(sec&&SE.sel!==sec.dataset.sb)sePick(sec.dataset.sb,false)};
  cv.onsubmit=e=>e.preventDefault();
  cv.oninput=e=>{const x=e.target.closest('[data-se]');if(!x||ro)return;const b=seBlock(x.dataset.se);if(!b)return;const p=x.dataset.sp,max=b.k==='clients'&&/^items\.\d+\.name$/.test(p)?60:b.k==='clients'&&/^items\.\d+\.d$/.test(p)?160:/^(title|items\.\d+\.(t|name|q|role|price))$/.test(p)?200:SITE_TXT_MAX;let v=x.textContent.replace(/\u00a0/g,' ');if(v.length>max){v=v.slice(0,max);x.textContent=v}
    seChange(()=>stSet(b,p,v),'t:'+b.id+p,true);seTopRe();const f=$(`.se-set [data-sf="${CSS.escape(p)}"]`,root);if(f&&SE.sel===b.id&&f!==document.activeElement)f.value=v};
  cv.onpaste=e=>{if(!e.target.closest('[data-se]'))return;e.preventDefault();const t=(e.clipboardData||window.clipboardData).getData('text/plain');document.execCommand('insertText',false,t)};
  // Панель настроек
  const sp=$('.se-set',root);const b=SE.sel&&seBlock(SE.sel);if(!b||ro)return;
  sp.addEventListener('toggle',e=>{if(e.target.classList&&e.target.classList.contains('se-lay'))SE.layOpen=e.target.open},true);
  sp.oninput=e=>{const f=e.target.closest('[data-sf]');if(!f||f.dataset.sfb!=null)return;const p=f.dataset.sf;seChange(()=>stSet(b,p,f.value),'f:'+b.id+p,true);clearTimeout(SE.t);SE.t=setTimeout(()=>seRedraw('canvas'),180)};
  sp.onchange=e=>{const f=e.target.closest('[data-sf]');if(f){const p=f.dataset.sf;
      if(f.dataset.sfb!=null){seChange(()=>stSet(b,p,f.checked),'c:'+b.id+p);return}
      if(f.dataset.sfv==='yt'){const err=siteYt(f.value)?'':'Это не ссылка на видео YouTube';setErr(sp,'sev-'+p.split('.')[1],err)}
      if(f.dataset.sfv==='gis'){const err=f.value.trim()?siteUrlErr('gis',f.value):'';setErr(sp,'se-gis',err);if(err)return seChange(()=>stSet(b,p,''),'gis')}
      if(f.tagName==='SELECT')seChange(()=>stSet(b,p,f.value),'s:'+b.id+p);return}
    const mi=e.target.closest('[data-se-mid]');if(mi){seChange(D=>{const all=stMenuAll(D),cur=Array.isArray(b.mids)?b.mids.slice():all.filter(x=>!x.hide).slice(0,6).map(x=>x.id),id=mi.dataset.seMid;b.mids=mi.checked?[...new Set([...cur,id])]:cur.filter(x=>x!==id);b.mids=all.map(x=>x.id).filter(x=>b.mids.includes(x))},'mid');return}
    const bi=e.target.closest('[data-se-bh],[data-se-boff]');if(bi){const i=+(bi.dataset.seBh??bi.dataset.seBoff),k=bi.dataset.seBh!=null?'head':'off';
      if(k==='head'&&bi.checked&&seD().btns.filter(x=>x.head).length>=SITE_HEAD_BTN){bi.checked=false;toast(`В шапке — до ${SITE_HEAD_BTN} кнопок`,'alert',true);return}seChange(D=>{D.btns[i][k]=bi.checked},'bf');return}
    const ph=e.target.closest('.phone');if(ph){const i=+ph.closest('[data-bi]').dataset.bi;seBtnPhone(sp,i)}};
  sp.onclick=e=>{const x=e.target.closest('button');if(!x)return;const d=x.dataset;
    if(d.seAct)return seBlockAct(b.id,d.seAct);
    if(d.seHv)return seChange(()=>{b.btnView=d.seHv},'hv');
    if(d.seGo)return sePick(d.seGo,true);
    if(d.seHu!=null||d.seHd!=null){const i=+(d.seHu??d.seHd);return seChange(D=>{const hi=D.btns.map((x,k)=>x.head?k:-1).filter(k=>k>=0),p=hi.indexOf(i),j=hi[d.seHu!=null?p-1:p+1];if(j==null)return;const a=D.btns;[a[i],a[j]]=[a[j],a[i]]},'hmv')}
    if(d.seW)return seChange(()=>{b.w=+d.seW},'w');
    if(d.seIcp)return siteIconDlg(stGet(b,d.seIcp),v=>seChange(()=>stSet(b,d.seIcp,v),'ic'));
    if(d.seIcx)return seChange(()=>stSet(b,d.seIcx,''),'ic');
    if(d.seEmp!=null)return seTeamEmpDlg(b);
    if(d.seUp)return sitePhotoUpload(id=>seSetPhoto(b,d.seUp,id));
    if(d.seShelf)return sitePhotosDlg(id=>seSetPhoto(b,d.seShelf,id));
    if(d.sePhx)return seChange(()=>stSet(b,d.sePhx,null),'phx');
    if(d.seGx!=null)return seChange(()=>b.photos.splice(+d.seGx,1),'gx');
    if(d.seIadd!=null)return seChange(()=>{b.items=b.items||[];if(b.items.length<siteItMax(b))b.items.push(structuredClone(SE_ITEM_NEW[b.k]||{}))},'iadd');
    if(d.seIu!=null||d.seId!=null){const i=+(d.seIu??d.seId),j=d.seIu!=null?i-1:i+1;return seChange(()=>{const a=b.items;[a[i],a[j]]=[a[j],a[i]]},'imv')}
    if(d.seIx!=null)return seChange(()=>b.items.splice(+d.seIx,1),'ix');
    if(d.seMown!=null)return seChange(()=>{b.own=d.seMown==='1';if(b.own&&!b.addr)b.addr=ORG.address||''},'mown');
    if(x.id==='se-mpt')return siteMapDlg(b);
    if(x.id==='se-mptx')return seChange(()=>{b.pt=null},'mpt');
    if(x.id==='se-vadd'){const i=$('#se-vnew',sp),v=i.value.trim();if(!siteYt(v)){setErr(sp,'se-vnew','Это не ссылка на видео YouTube');return}seChange(()=>{b.items=b.items||[];b.items.push({url:v,cap:''})},'vadd');return}
    if(x.id==='se-badd')return seBtnAddMenu(x);
    if(d.seBown!=null)return seChange(D=>{const t=D.btns[+d.seBown];t.v=SITE_BTN[t.k].t==='phone'?(ORG.phone?structuredClone(ORG.phone):null):ORG.email||'';t.org=false},'bown');
    if(d.seBu!=null||d.seBd!=null){const i=+(d.seBu??d.seBd),j=d.seBu!=null?i-1:i+1;return seChange(D=>{const a=D.btns;[a[i],a[j]]=[a[j],a[i]]},'bmv')}
    if(d.seBx!=null)return seChange(D=>D.btns.splice(+d.seBx,1),'bx')};
  sp.addEventListener('input',e=>{const t=e.target;if(t.dataset.seH!=null){const v=+t.value;seChange(()=>{b.h=v},'h:'+b.id,true);const l=$('#se-hv',sp);if(l)l.textContent=v+' px';clearTimeout(SE.t);SE.t=setTimeout(()=>seRedraw('canvas'),120);return}
    if(t.dataset.seBc!=null){const i=+t.dataset.seBc;seChange(D=>{D.btns[i].cap=t.value.slice(0,30)},'bc'+i,true);clearTimeout(SE.t);SE.t=setTimeout(()=>seRedraw('canvas'),200)}});
  sp.addEventListener('change',e=>{const t=e.target;if(t.dataset.seHauto!=null){const sec=$('#se-root .se-canvas #sb-'+b.id);seChange(()=>{b.h=t.checked?0:Math.min(SITE_H_MAX,Math.max(SITE_H_MIN,Math.round((sec?sec.offsetHeight:360)/10)*10))},'h');return}
    if(t.dataset.seBv!=null){const i=+t.dataset.seBv;seChange(D=>{D.btns[i].v=t.value.trim()},'bv'+i,true);const err=siteBtnErr(seD().btns[i]);const box=t.closest('.fld'),er=$('.err',box);er.hidden=!err;er.textContent=err;seRedraw('canvas')}});
  $$('.phone',sp).forEach(p=>{const i=p.querySelector('input.inp');if(i)bindPhone(p.parentElement,i.id)})}
function seBtnPhone(sp,i){const id='se-bph-'+i,r=readPhone(sp,id);seChange(D=>{D.btns[i].v=r.empty?null:r.ph},'bp'+i,true);const box=$('#'+id,sp).closest('.fld'),er=$('.err',box),err=r.ok?'':`Номер — ${r.need} цифр после кода страны`;er.hidden=!err;er.textContent=err;seRedraw('canvas')}
function seSetPhoto(b,path,id){seChange(()=>{if(path==='gallery'){b.photos=b.photos||[];if(!b.photos.includes(id))b.photos.push(id)}else stSet(b,path,id)},'ph')}
function sePick(id,scroll){SE.sel=id;if(isMobile()&&scroll)SE.mob='set';seRedraw();if(scroll&&!isMobile()){const t=$('#se-root .se-canvas #sb-'+id);if(t)t.scrollIntoView({behavior:'smooth',block:'nearest'})}}
function seBlockMenu(anchor,id,pt){const b=seBlock(id),D=seD(),i=D.blocks.indexOf(b),nm=SITE_BL[b.k][1],set={label:'Настроить блок',icon:'sliders',run:()=>sePick(id,true)};
  if(SITE_FIXED.includes(b.k))return menu(anchor,[{...set,label:'Настроить'}],pt);
  const one=SITE_ONE.includes(b.k);
  menu(anchor,[set,{sep:true},{label:b.hide?'Показать':'Скрыть',icon:b.hide?'eye':'eyeoff',sub:b.hide?'Посетители снова увидят блок':'Посетители не увидят блок, тексты останутся',run:()=>seBlockAct(id,b.hide?'show':'hide')},{label:'Поднять',icon:'up',disabled:i<=1,run:()=>seBlockAct(id,'up')},{label:'Опустить',icon:'down',disabled:i>=D.blocks.length-2,run:()=>seBlockAct(id,'down')},
    {label:'Копировать',icon:'copy',disabled:one,reason:one?`«${nm}» ставится только один раз`:'',run:()=>seBlockAct(id,'copy')},{sep:true},{label:'Удалить',icon:'trash',danger:true,run:()=>seBlockAct(id,'del')}],pt)}
// Поднять и опустить — между шапкой и подвалом; удалить — с вопросом, вернуть можно «Шагом назад»
function seBlockAct(id,k){const D=seD(),b=seBlock(id);if(!b||SITE_FIXED.includes(b.k))return;const i=D.blocks.indexOf(b);
  if(k==='up'&&i>1)return seChange(()=>{[D.blocks[i-1],D.blocks[i]]=[D.blocks[i],D.blocks[i-1]]},'mv');
  if(k==='down'&&i<D.blocks.length-2)return seChange(()=>{[D.blocks[i+1],D.blocks[i]]=[D.blocks[i],D.blocks[i+1]]},'mv');
  if(k==='hide'||k==='show')return seChange(()=>{b.hide=k==='hide'},'hide');
  if(k==='copy'&&SITE_ONE.includes(b.k))return toast(`«${SITE_BL[b.k][1]}» ставится на страницу только один раз`,'alert',true);
  if(k==='copy')return seChange(()=>{const c=JSON.parse(JSON.stringify(b));c.id=siteNewId('b');D.blocks.splice(i+1,0,c);SE.sel=c.id},'copy');
  if(k==='del')confirmDlg({title:`Удалить блок «${SITE_BL[b.k][1]}»?`,text:'Тексты блока пропадут из черновика. Фото останутся на полке «Фото сайта». Вернуть блок можно «Шагом назад».',ok:'Удалить',danger:true,run:()=>seChange(()=>{D.blocks.splice(i,1);if(SE.sel===id)SE.sel=null},'del')})}
// «Добавить блок» (замечания 20.12.2026 13:54): плитки в списке слева; нажатие — блок встаёт после выбранного (или перед подвалом), плитку можно перетащить в список или на страницу;
// «Первый экран», «Контакты», «Написать нам», «Кабинет клиента» — только по одному: такая плитка серая «уже на странице», нажатие выбирает тот блок
function seAddHtml(){const D=seD(),sel=SE.sel&&seBlock(SE.sel),aft=sel&&sel.k!=='foot'?SITE_BL[sel.k][1]:'';
  return `<div class="se-pal"><button type="button" class="btn sm se-addb${SE.pal?' on':''}" id="se-add" aria-expanded="${!!SE.pal}">${ic('plus','sm')}<span class="grow">Добавить блок</span>${ic(SE.pal?'up':'down','sm')}</button>
    ${SE.pal?`<p class="hint">Нажмите — блок встанет ${aft?`после «${esc(aft)}»`:'перед подвалом'}${isMobile()?'':'. Или перетащите его в нужное место списка или страницы'}</p><div class="se-tiles">${SITE_BLOCKS.filter(b=>!SITE_FIXED.includes(b[0])).map(([k,l,i,dd])=>{const has=siteOneHas(D,k);
      const hid=has&&D.blocks.find(b=>b.k===k).hide;return `<button type="button" class="se-tile${has?' off':''}" data-se-tile="${k}" title="${esc(has?(hid?`«${l}» уже на странице, но скрыт: нажмите, чтобы показать`:`Уже на странице: «${l}» ставится только один раз`):dd)}">${ic(i,'sm')}<span>${esc(l)}</span>${has?`<small>${hid?'скрыт — нажмите «Показать»':'уже на странице'}</small>`:''}</button>`}).join('')}</div>`:''}</div>`}
// at — {at: место в списке} или {tid, zone} — место на странице (как при перетаскивании блока)
function seAddBlock(k,at){const D=seD(),dup=D.blocks.find(b=>b.k===k);
  if(siteOneHas(D,k)){if(dup.hide){seChange(()=>{dup.hide=false;SE.sel=dup.id},'hide');toast(`«${SITE_BL[k][1]}» уже был на странице скрытым — блок снова показан`,'eye');return}sePick(dup.id,true);toast(`«${SITE_BL[k][1]}» уже на странице — блок выбран`,'info');return}
  if(at&&at.tid&&(at.zone==='left'||at.zone==='right')){const t=D.blocks.find(x=>x.id===at.tid),row=t&&stRows(D.blocks).find(r=>r.bs.includes(t));if(row&&row.bs.length+1>SITE_ROW_MAX){toast(`В одном ряду не больше ${SITE_ROW_MAX} блоков`,'alert',true);return}}
  seChange(D=>{const nb=siteBlockNew(k),foot=D.blocks.findIndex(b=>b.k==='foot'),end=foot<0?D.blocks.length:foot,sel=SE.sel&&D.blocks.find(b=>b.id===SE.sel);
    let i=at&&at.at!=null?at.at:sel&&sel.k!=='foot'?D.blocks.indexOf(sel)+1:end;i=Math.max(1,Math.min(end,i));D.blocks.splice(i,0,nb);
    if(at&&at.tid)seMoveIn(D,nb.id,at.tid,at.zone);SE.sel=nb.id},'add');toast(`Блок «${SITE_BL[k][1]}» добавлен`,'plus')}
// Перенос в списке: блок встаёт на место at (между шапкой и подвалом), ширина сохраняется
function seListMove(id,t){if(t.tid)return seDrop(id,t.tid,t.zone);seChange(D=>{const i=D.blocks.findIndex(b=>b.id===id);if(i<0)return;const [b]=D.blocks.splice(i,1);let at=t.at>i?t.at-1:t.at;
  const foot=D.blocks.findIndex(x=>x.k==='foot');at=Math.max(1,Math.min(foot<0?D.blocks.length:foot,at));D.blocks.splice(at,0,b);SE.sel=id},'drop')}
// Перетаскивание из списка или палитры: начинается после сдвига на 6 px; цель — строка списка (выше или ниже её середины) или блок на странице
function seGhostDrag(e,{k,id},done){const root=$('#se-root'),cv=$('.se-canvas',root),ls=$('.se-bls',root),x0=e.clientX,y0=e.clientY;let on=false,ghost=null,ind=null,tgt=null;
  const go=()=>{on=true;ghost=document.createElement('div');ghost.className='se-ghost';ghost.innerHTML=ic(SITE_BL[k][2],'sm')+'<span>'+esc(SITE_BL[k][1])+'</span>';document.body.appendChild(ghost);
    ind=document.createElement('div');ind.className='se-dropl';ind.hidden=true;document.body.appendChild(ind);document.body.classList.add('se-dragging');const r=id&&$(`[data-se-pick="${id}"]`,ls);if(r)r.classList.add('drag')};
  const line=(l,t,w,h)=>{ind.hidden=false;Object.assign(ind.style,{left:l+'px',top:t+'px',width:w+'px',height:h+'px'})};
  const mv=ev=>{if(!on){if(Math.hypot(ev.clientX-x0,ev.clientY-y0)<6)return;go()}ghost.style.transform=`translate(${ev.clientX+14}px,${ev.clientY+10}px)`;
    const lr=ls.getBoundingClientRect(),cr=cv.getBoundingClientRect(),lb=ls.closest('.se-list');
    if(ev.clientX>=lr.left&&ev.clientX<=lr.right&&lb){const br=lb.getBoundingClientRect();if(ev.clientY<br.top+28)lb.scrollTop-=10;else if(ev.clientY>br.bottom-28)lb.scrollTop+=10}
    else if(ev.clientX>=cr.left&&ev.clientX<=cr.right){if(ev.clientY<cr.top+44)cv.scrollTop-=16;else if(ev.clientY>cr.bottom-44)cv.scrollTop+=16}
    ghost.hidden=true;const el=document.elementFromPoint(ev.clientX,ev.clientY);ghost.hidden=false;tgt=null;ind.hidden=true;
    const row=el&&el.closest('[data-se-pick]');
    if(row&&ls.contains(row)){const rows=$$('[data-se-pick]',ls),ri=rows.indexOf(row),r=row.getBoundingClientRect();let at=ri+(ev.clientY>r.top+r.height/2?1:0);at=Math.max(1,Math.min(rows.length-1,at));
      const y=at<rows.length?rows[at].getBoundingClientRect().top:r.bottom;tgt={at};line(r.left,y-2,r.width,4);return}
    const sec=el&&el.closest('[data-sb]');if(!sec||!cv.contains(sec)||sec.dataset.sb===id)return;const tb=seBlock(sec.dataset.sb);if(!tb)return;const zone=seDropZone(ev,sec,tb),r=sec.getBoundingClientRect();tgt={tid:tb.id,zone};
    if(zone==='left'||zone==='right')line((zone==='left'?r.left:r.right)-3,r.top,6,r.height);else{const rr=(sec.closest('.st-gr')||sec).getBoundingClientRect();line(rr.left,(zone==='before'?rr.top:rr.bottom)-3,rr.width,6)}};
  const end=ev=>{['pointermove','pointerup','pointercancel'].forEach(t=>document.removeEventListener(t,t==='pointermove'?mv:end));if(!on)return;
    [ghost,ind].forEach(x=>x&&x.parentNode&&x.parentNode.removeChild(x));document.body.classList.remove('se-dragging');SE.dragAt=Date.now();const r=id&&$(`[data-se-pick="${id}"]`,ls);if(r)r.classList.remove('drag');
    if(tgt&&ev.type==='pointerup')done(tgt)};
  document.addEventListener('pointermove',mv);document.addEventListener('pointerup',end);document.addEventListener('pointercancel',end)}
function seBtnAddMenu(anchor){menu(anchor,Object.entries(SITE_BTN).map(([k,d])=>({label:d.l,icon:d.ic,run:()=>seChange(D=>{if(D.btns.length>=SITE_BTN_MAX)return;
  // «WhatsApp» и «Позвонить» — номер сразу подставлен из «Основного» (его можно заменить); «Почта» — адрес из «Основного»
  const v=d.t==='phone'?(ORG.phone?structuredClone(ORG.phone):null):k==='mail'?ORG.email||'':'';D.btns.push({id:siteNewId('k'),k,org:false,v,cap:'',head:false})},'badd')})))}

/* ═════════════ Окна редактора ═════════════ */
// Шаблоны (П5): шесть карточек с видом своего содержимого → просмотр → «Применить»; первый вход — «Выберите шаблон»
function siteTplDlg(first){const cur=seD().tpl;let pick=cur;
  const prevSnap=id=>siteApplyTpl(siteSnapClone(seD()),id);
  openModal({size:'wide',render:m=>({title:first?'Выберите шаблон':'Шаблон сайта',sub:first?'С него начнётся ваш сайт: название, телефон, адрес и руководитель уже подставлены из «Основного». Шаблон потом можно сменить — тексты и фото останутся':'Шаблон задаёт состав и порядок блоков, цвета и шрифт. Тексты и фото останутся в блоках с тем же названием, лишние блоки скроются, но не удалятся',
    body:`<div class="se-tpls">${SITE_TPLS.filter(t=>t.active!==false).map(t=>`<div class="se-tc${pick===t.id?' on':''}" role="button" tabindex="0" data-tp="${t.id}" aria-pressed="${pick===t.id}"><div class="se-tmini" aria-hidden="true">${stHtml(prevSnap(t.id),{mode:'prev'})}</div><b>${esc(t.name)}</b><span class="hint">${esc(t.desc)}</span>${cur===t.id?'<span class="pill sm blue">Сейчас</span>':''}</div>`).join('')}</div>
      <h4 style="margin:16px 0 8px">Просмотр: «${esc(siteTpl(pick).name)}»</h4><div class="se-tbig">${stHtml(prevSnap(pick),{mode:'prev',mobile:isMobile()})}</div>`,
    foot:`<button class="btn ghost" data-close>${first?'Оставить «Стандартный»':'Отмена'}</button><button class="btn cta" id="tp-ok">Применить</button>`,
    mount(el){$$('[data-tp]',el).forEach(b=>{b.onclick=()=>{pick=b.dataset.tp;m.draw()};b.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();b.click()}}});$$('.se-tmini a,.se-tmini button,.se-tmini input',el).forEach(a=>a.tabIndex=-1);$$('a,button',$('.se-tbig',el)).forEach(a=>a.tabIndex=-1);$('.se-tbig',el).onclick=e=>e.preventDefault();
      $('#tp-ok',el).onclick=()=>{m.close();if(pick===cur&&!first)return;seChange(D=>siteApplyTpl(D,pick),'tpl');toast(`Шаблон «${siteTpl(pick).name}» применён`,'layers')}}})})}
// Оформление (П6): акцентный цвет из палитры или свой, светлая или тёмная тема, шрифт, скругление; меняется сразу, шаг назад — «Шаг назад»
function siteThemeDlg(){openModal({size:'mid',render:m=>{const t=seD().theme;return {title:'Оформление',sub:'Посетитель оформление не переключает',
  body:`<div class="form">${fld('Шаблон',`<div class="row se-thtpl"><span class="grow">«${esc(siteTpl(seD().tpl).name)}»</span><button type="button" class="btn sm" id="th-tpl">${ic('layers','sm')}Сменить шаблон</button></div>`,{full:true,hint:'Шаблон задаёт состав и порядок блоков, цвета и шрифт; тексты и фото остаются'})}
    ${fld('Акцентный цвет',`<div class="se-sw">${SITE_ACCENTS.map(c=>`<button type="button" class="se-swc${t.accent===c?' on':''}" style="background:${c}" data-acc="${c}" aria-label="Цвет ${c}"></button>`).join('')}<label class="se-swc se-own" title="Свой цвет"><input type="color" id="th-own" value="${esc(t.accent||'#2563eb')}" aria-label="Свой цвет">${ic('plus','sm')}</label></div>`,{full:true})}
    ${fld('Тема сайта',`<div class="se-modes">${SITE_MODES.map(([k,l,h])=>`<button type="button" class="se-mode st-m-${k}${siteModeOf(t)===k?' on':''}" data-mode="${k}" aria-pressed="${siteModeOf(t)===k}"><span class="se-mdot" style="--sa:${esc(t.accent||'#2563eb')}"><i></i><i></i><i></i></span><b>${l}</b><span>${h}</span></button>`).join('')}</div>`,{full:true})}
    ${fld('Стиль',`<select class="inp" id="th-style">${SITE_STYLES.map(([k,l])=>`<option value="${k}" ${(t.style||siteTpl(seD().tpl).style)===k?'selected':''}>${esc(l)}</option>`).join('')}</select>`,{full:true,hint:'Стиль приходит с шаблоном; здесь его можно сменить, не меняя блоки'})}
    ${fld('Анимация появления блоков',`<div class="se-anims">${SITE_ANIMS.map(([k,l])=>`<button type="button" class="se-an${siteAnimOf(t)===k?' on':''}" data-an="${k}"><span class="se-anp st-anp-${k}"><i></i></span>${l}</button>`).join('')}</div>`,{full:true,hint:'Для отдельного блока анимацию можно сменить в его настройках. Посетителям с системной настройкой «меньше движения» анимации не показываются'})}
    ${fld('Шрифт',`<div class="se-fonts">${SITE_FONTS.map(([k,l])=>`<button type="button" class="se-font st-f-${k}${t.font===k?' on':''}" data-font="${k}"><b>Аа</b><span>${l}</span></button>`).join('')}</div>`,{full:true})}
    ${fld('Скругление углов',`<div class="seg" role="group">${SITE_RADII.map(([k,l])=>`<button type="button" data-rad="${k}" class="${t.radius===k?'on':''}">${l}</button>`).join('')}</div>`,{full:true})}</div>`,
  foot:`<button class="btn cta" data-close>Готово</button>`,
  mount(el){const ch=(f,k)=>{seChange(D=>{f(D.theme)},k);m.draw()};$('#th-tpl',el).onclick=()=>{m.close();siteTplDlg(false)};$$('[data-acc]',el).forEach(b=>b.onclick=()=>ch(x=>{x.accent=b.dataset.acc},'acc'));$('#th-own',el).onchange=e=>ch(x=>{x.accent=e.target.value},'acc');
    $$('[data-mode]',el).forEach(b=>b.onclick=()=>ch(x=>{x.mode=b.dataset.mode;delete x.dark},'mode'));$$('[data-an]',el).forEach(b=>b.onclick=()=>ch(x=>{x.anim=b.dataset.an},'anim'));$('#th-style',el).onchange=e=>ch(x=>{x.style=e.target.value},'style');$$('[data-font]',el).forEach(b=>b.onclick=()=>ch(x=>{x.font=b.dataset.font},'font'));$$('[data-rad]',el).forEach(b=>b.onclick=()=>ch(x=>{x.radius=b.dataset.rad},'rad'))}}}})}
// Настройки сайта: адрес (меняется в «Основном»), «Показывать в поиске», заголовок, описание и картинка для поиска и мессенджеров, «Кому приходят обращения»
function siteSetDlg(){const s=ORG.site,ro=siteRo(),seo=Object.assign({title:'',desc:'',img:null},seD().seo);const owners=EMP.filter(e=>e.active!==false&&e.role==='owner').map(e=>e.id);
  const cand=EMP.filter(e=>e.active!==false&&(e.role==='owner'||((ROLES.find(r=>r.id===e.role)||{}).perms||[]).includes('siteAppeals')));let rc=new Set(s.recips||owners),img=seo.img;
  openModal({form:true,render:m=>({title:'Настройки сайта',body:`<fieldset class="se-fs" ${ro?'disabled':''}><div class="form">
    ${fld('Адрес сайта',`<div class="row" style="gap:8px;flex-wrap:wrap"><span class="mono">${esc(siteUrl())}</span>${can('org')?'<button type="button" class="linkbtn" id="ss-slug">Изменить в «Основном»</button>':''}</div>`,{full:true,hint:'Тот же адрес, что в ссылках на страницы контрагентов'})}
    <label class="check-row full"><input type="checkbox" class="sw" id="ss-search" ${s.searchOn!==false?'checked':''}><span class="grow"><b>Показывать в поиске</b><div class="hint">Опубликованный сайт попадает в Google и Яндекс. Страницы программы и контрагентов закрыты от поиска всегда</div></span></label>
    ${fld('Заголовок для поиска и мессенджеров',inp('ss-t',seo.title,'maxlength="70"'),{full:true,id:'ss-t',hint:`Не задан — «${esc(ORG.name)}»`})}
    ${fld('Описание',`<textarea class="inp" id="ss-d" rows="2" maxlength="160">${esc(seo.desc)}</textarea>`,{full:true,id:'ss-d',hint:'Не задано — первый абзац сайта. До 160 знаков'})}
    ${fld('Картинка-превью ссылки',`<div class="se-phf">${img&&stPhoto(img)?stPh(img,'wide','se-phmini'):'<span class="hint">Не выбрана — логотип</span>'}<button type="button" class="btn sm ghost" id="ss-img">${ic('image','sm')}Выбрать из загруженных</button></div>`,{full:true})}
    ${fld('Кому приходят обращения',`<div class="se-rc">${cand.map(e=>`<label class="check-row sm"><input type="checkbox" data-rc="${e.id}" ${rc.has(e.id)?'checked':''}><span>${esc(e.fio)}${e.tg?'':' <span class="hint">· без Telegram, только колокольчик</span>'}</span></label>`).join('')}</div>`,{full:true,id:'ss-rc',hint:'Сообщение в Telegram и в колокольчик о каждом новом обращении. В списке — сотрудники с правом «Работать с обращениями с сайта»'})}
    </div></fieldset>`,foot:`<button class="btn ghost" data-close>${ro?'Закрыть':'Отмена'}</button>${ro?'':'<button class="btn cta" id="ss-ok">Сохранить</button>'}`,
    mount(el){const sl=$('#ss-slug',el);if(sl)sl.onclick=()=>{m.close(true);S.orgEd='main';go('org','main')};$('#ss-img',el).onclick=()=>sitePhotosDlg(id=>{img=id;m.draw()});
      const ok=$('#ss-ok',el);if(!ok)return;ok.onclick=()=>{const sel=$$('[data-rc]',el).filter(x=>x.checked).map(x=>x.dataset.rc);if(!setErr(el,'ss-rc',sel.length?'':'Выберите хотя бы одного получателя'))return;
        const so=$('#ss-search',el).checked;if(so!==(s.searchOn!==false)){s.searchOn=so;log('org','site',`Сайт: «Показывать в поиске» ${so?'включено':'выключено'}`)}
        s.recips=sel.length===owners.length&&sel.every(x=>owners.includes(x))?null:sel;
        seChange(D=>{D.seo={title:val(el,'ss-t').trim(),desc:val(el,'ss-d').trim(),img:img||null}},'seo',true);m.close();toast('Настройки сайта сохранены','check');renderPage()}}})})}
// История (П6): кто и когда публиковал; любую из 10 последних опубликованных версий можно вернуть в черновик
function siteHistDlg(){const s=ORG.site,ro=siteRo(),ev=HIST.filter(h=>h.ent==='org'&&h.id==='site').slice(-30).reverse();
  openModal({render:m=>({title:'История сайта',body:`<h4 style="margin:0 0 8px">Опубликованные версии</h4>${s.vers.length?`<div class="se-vers">${s.vers.map((v,i)=>`<div class="se-ver"><span class="grow"><b>${fmtDT(v.at)}</b> · ${esc(empName(v.by)||v.by||'')}${i===0&&s.pub&&siteSame(v,s.pub)?' <span class="pill sm green">на сайте</span>':''}<br><span class="hint">Шаблон «${esc(siteTpl(v.tpl).name)}», блоков: ${v.blocks.filter(b=>!b.hide).length}</span></span>${ro?'':`<button type="button" class="btn sm" data-vr="${i}">${ic('refresh','sm')}Вернуть в черновик</button>`}</div>`).join('')}</div>`:'<p class="hint">Сайт ещё не публиковали</p>'}
    <h4 style="margin:16px 0 8px">События</h4>${ev.length?`<div class="se-ev">${ev.map(h=>`<div><span class="tnum hint">${fmtDT(h.at)}</span> ${esc(h.what)}${h.who&&h.who!=='guest'?` <span class="hint">· ${esc(h.who==='admin'?'администратор платформы':empName(h.who)||h.who)}</span>`:''}</div>`).join('')}</div>`:'<p class="hint">Пока событий нет</p>'}`,
    foot:`<button class="btn" data-close>Закрыть</button>`,mount(el){$$('[data-vr]',el).forEach(b=>b.onclick=()=>{const v=siteSnapClone(s.vers[+b.dataset.vr]);delete v.at;delete v.by;m.close();
      seChange(D=>{Object.keys(D).forEach(k=>delete D[k]);Object.assign(D,v)},'ver');toast('Версия в черновике: нажмите «Опубликовать изменения»','history')})}})})}
// Публикация (П3): окно проверки (адрес и чего не хватает) → «Правила размещения» перед первой публикацией → «Ссылка готова»
const SITE_RULES='Нельзя выдавать себя за другую организацию или государственный орган, собирать пароли и коды, размещать чужие фото и тексты без разрешения и незаконные материалы. За нарушение администратор платформы снимает сайт с публикации.';
function sitePubDlg(){const s=ORG.site;if(s.off){toast('Сайт снят с публикации: сначала «Отправить на проверку»','ban',true);return}
  const probs=siteProblems(seD()),first=!s.pub;
  openModal({form:true,render:m=>({title:first?'Опубликовать сайт?':'Опубликовать изменения?',body:`<div class="form">
    ${fld('Адрес сайта',`<div class="row" style="gap:8px;flex-wrap:wrap"><b class="mono">${esc(siteUrl())}</b>${can('org')?'<button type="button" class="linkbtn" id="sp-slug">Сменить адрес</button>':''}</div>`,{full:true})}
    <div class="full">${probs.length?`<div class="note warn">${ic('alert')}<span><b>Чего не хватает</b><ul class="se-probs">${probs.map(p=>`<li>${esc(p)}</li>`).join('')}</ul>Опубликовать можно и так.</span></div>`:`<div class="note ok">${ic('check')}<span>Всё на месте: есть кнопки связи, пустых блоков нет.</span></div>`}</div>
    ${s.rulesOk?'':`<div class="fld full" data-f="sp-rules"><label class="check-row"><input type="checkbox" id="sp-rules"><span class="grow"><b>Согласен с «Правилами размещения»</b><div class="hint">${esc(SITE_RULES)}</div></span></label><div class="err" hidden></div></div>`}</div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="sp-ok">${ic('globe','sm')}${first?'Опубликовать':'Опубликовать изменения'}</button>`,
    mount(el){const sl=$('#sp-slug',el);if(sl)sl.onclick=()=>{m.close(true);S.orgEd='main';go('org','main')};
      $('#sp-ok',el).onclick=()=>{if(!s.rulesOk){if(!setErr(el,'sp-rules',$('#sp-rules',el).checked?'':'Нужно согласие с «Правилами размещения»'))return;s.rulesOk=true}
        sitePublish();m.close();siteReadyDlg(first)}}})})}
function sitePublish(){const s=ORG.site,snap=siteSnapClone(s.draft);snap.at=nowStamp();snap.by=S.me;const first=!s.pub;s.pub=snap;s.vers.unshift(siteSnapClone(snap));s.vers=s.vers.slice(0,SITE_VERS);
  // фото, удалённые с полки, держатся, пока на них ссылается опубликованная копия или версия; дальше стираются из хранилища
  const used=new Set(JSON.stringify([s.pub,s.vers,s.draft]).match(/"p[a-z0-9]+"/g)||[]);s.photos=s.photos.filter(p=>!p.del||used.has('"'+p.id+'"'));
  log('org','site',first?`Сайт организации опубликован: ${siteUrl()}`:'Опубликованы изменения сайта');dbSoon();renderPage()}
function siteReadyDlg(first){openModal({noMax:true,render:m=>({title:'Ссылка готова',sub:first?'Сайт открыт всем по этой ссылке':'Изменения уже на сайте',body:`<div class="se-ready"><span class="mono">${esc(siteUrl())}</span></div>`,
  foot:`<button class="btn" id="rd-copy">${ic('copy','sm')}Скопировать</button><button class="btn cta" id="rd-open">${ic('eye','sm')}Открыть</button>`,mount(el){$('#rd-copy',el).onclick=()=>copyText('https://'+siteUrl(),'Ссылка скопирована');$('#rd-open',el).onclick=()=>{m.close(true);location.hash='#/'+ORG.slug}}})})}

/* ═════════════ Фото сайта (П4) ═════════════ */
// Тип — по содержимому файла (первые байты), а не по расширению; до 10 МБ; до 60 фото на сайт; не больше 30 загрузок в час
const SITE_PH_MB=10;
function sitePhotoKind(u8){const h=(a,o=0)=>a.every((x,i)=>u8[o+i]===x),s=(o,n)=>String.fromCharCode(...u8.slice(o,o+n));
  if(h([0xFF,0xD8,0xFF]))return 'jpg';if(h([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A]))return 'png';if(s(0,4)==='RIFF'&&s(8,4)==='WEBP')return 'webp';
  if(s(4,4)==='ftyp'&&/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(s(8,4)))return 'heic';return ''}
function sitePhotoUpload(done){const s=ORG.site;if(siteRo())return;const live=s.photos.filter(p=>!p.del);
  if(live.length>=SITE_PH_MAX){toast(`Не больше ${SITE_PH_MAX} фото на сайт`,'alert',true);return}
  s.upl=(s.upl||[]).filter(t=>Date.now()-t<36e5);if(s.upl.length>=SITE_UP_HOUR){toast(`Не больше ${SITE_UP_HOUR} загрузок в час: попробуйте позже`,'alert',true);return}
  const fi=document.createElement('input');fi.type='file';fi.accept='image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif';
  fi.onchange=()=>{const f=fi.files[0];if(!f)return;if(f.size>SITE_PH_MB*1048576){toast(`Файл больше ${SITE_PH_MB} МБ`,'alert',true);return}
    f.slice(0,16).arrayBuffer().then(buf=>{const k=sitePhotoKind(new Uint8Array(buf));if(!k){toast('Только фото (JPG, PNG, WEBP, HEIC)','alert',true);return}sitePhotoCrop(f,k,done)})};fi.click()}
// Окно обрезки под форму блока: широкое, квадрат, портрет; сдвиг кадра; «Готово» — уменьшенная копия до 1 920 px по ширине
function sitePhotoCrop(f,kind,done){if(kind==='heic')return sitePhotoCropDlg(f,kind,done,'');const url=URL.createObjectURL(f),t=new Image();
  t.onload=()=>sitePhotoCropDlg(f,kind,done,url);t.onerror=()=>{URL.revokeObjectURL(url);toast('Не удалось прочитать фото: файл повреждён','alert',true)};t.src=url}
function sitePhotoCropDlg(f,kind,done,url){const heic=kind==='heic';let shape='wide',fx=50,fy=50;
  openModal({noMax:true,onClose:()=>url&&URL.revokeObjectURL(url),render:m=>({title:'Обрезка фото',sub:esc(f.name),body:`<div class="form">${fld('Форма',`<div class="seg" role="group">${SITE_SHAPES.map(([k,l])=>`<button type="button" data-sh="${k}" class="${shape===k?'on':''}">${l}</button>`).join('')}</div>`,{full:true})}
    <div class="full se-crop st-${shape}">${heic?`<div class="st-ph" style="--h:200">${ic('image')}<span>HEIC: просмотр после обработки на сервере</span></div>`:`<img src="${url}" alt="" style="object-position:${fx}% ${fy}%">`}</div>
    ${heic?'':`${fld('Сдвиг по горизонтали',`<input type="range" id="cr-x" min="0" max="100" value="${fx}">`,{full:true})}${fld('Сдвиг по вертикали',`<input type="range" id="cr-y" min="0" max="100" value="${fy}">`,{full:true})}`}</div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="cr-ok">Готово</button>`,
    mount(el){$$('[data-sh]',el).forEach(b=>b.onclick=()=>{shape=b.dataset.sh;m.draw()});const im=$('.se-crop img',el);['x','y'].forEach(a=>{const r=$('#cr-'+a,el);if(r)r.oninput=()=>{if(a==='x')fx=+r.value;else fy=+r.value;im.style.objectPosition=`${fx}% ${fy}%`}});
      $('#cr-ok',el).onclick=()=>{const fin=src=>{const s=ORG.site,p={id:siteNewId('p'),name:f.name,shape,src:src||null,hue:Math.floor(Math.random()*360),heic,at:nowStamp(),by:S.me};s.photos.unshift(p);s.upl.push(Date.now());dbSoon();m.close();toast('Фото добавлено на полку «Фото сайта»','image');done&&done(p.id)};
        if(heic)return fin(null);const img=new Image();img.onload=()=>{const R={wide:16/9,square:1,portrait:3/4}[shape],w0=img.naturalWidth,h0=img.naturalHeight;let cw=w0,ch=w0/R;if(ch>h0){ch=h0;cw=h0*R}
          const sx=(w0-cw)*fx/100,sy=(h0-ch)*fy/100,W=Math.min(1920,Math.round(cw)),H=Math.round(W/R),cv=document.createElement('canvas');cv.width=W;cv.height=H;cv.getContext('2d').drawImage(img,sx,sy,cw,ch,0,0,W,H);
          let d='';try{d=cv.toDataURL('image/jpeg',.82)}catch(e){}fin(d)};img.onerror=()=>{m.close();toast('Не удалось прочитать фото: файл повреждён','alert',true)};img.src=url}}})})}
// Полка «Фото сайта»: общая для всех блоков; pick — «Выбрать из загруженных»; удаление — из черновика сразу, с опубликованного сайта — после «Опубликовать изменения»
function sitePhotosDlg(pick){const s=ORG.site,ro=siteRo();
  openModal({size:'mid',render:m=>{const ps=s.photos.filter(p=>!p.del);return {title:pick?'Выбрать из загруженных':'Фото сайта',sub:`${ps.length} из ${SITE_PH_MAX} · память организации не занимают, в «Файловом менеджере» не показываются`,
    body:ps.length?`<div class="se-shelf">${ps.map(p=>`<div class="se-sh">${pick?`<button type="button" class="se-shp" data-pk="${p.id}" aria-label="Выбрать ${esc(p.name)}">${stPh(p.id,'square')}</button>`:stPh(p.id,'square')}<span class="hint">${esc(p.name)}</span>${ro||pick?'':`<button type="button" class="icon-btn sm" data-px="${p.id}" aria-label="Удалить ${esc(p.name)}">${ic('trash','sm')}</button>`}</div>`).join('')}</div>`:'<p class="hint">Фото пока нет</p>',
    foot:`${ro?'':`<button class="btn" id="ph-up">${ic('upload','sm')}Загрузить фото</button>`}<button class="btn ghost" data-close>Закрыть</button>`,
    mount(el){const u=$('#ph-up',el);if(u)u.onclick=()=>sitePhotoUpload(id=>{if(pick){m.close(true);pick(id)}else m.draw()});
      $$('[data-pk]',el).forEach(b=>b.onclick=()=>{m.close(true);pick(b.dataset.pk)});
      $$('[data-px]',el).forEach(b=>b.onclick=()=>confirmDlg({title:'Удалить фото с полки?',text:'Фото пропадёт из черновика. Опубликованный сайт изменится после «Опубликовать изменения».',ok:'Удалить',danger:true,run:()=>{const id=b.dataset.px,p=s.photos.find(x=>x.id===id);
        seChange(D=>{D.blocks.forEach(bl=>{if(bl.photo===id)bl.photo=null;if(bl.photos)bl.photos=bl.photos.filter(x=>x!==id);(bl.items||[]).forEach(it=>{if(it.photo===id)it.photo=null})});if(D.seo&&D.seo.img===id)D.seo.img=null},'phdel',true);
        if(p)p.del=true;if(!JSON.stringify([s.pub,s.vers]).includes('"'+id+'"'))s.photos=s.photos.filter(x=>x.id!==id);dbSoon();m.draw();seRedraw()}}))}}}})}
// «Указать на карте»: нажал на место → «Сохранить». В прототипе — схема центра Бишкека; в продукте — карта 2ГИС
function siteMapDlg(b){let pt=sitePtOf(seD(),b);pt=pt?Object.assign({},pt):null;
  openModal({size:'mid',render:m=>({title:'Указать на карте',sub:'Передвиньте карту к офису и нажмите на него — там встанет метка. «+» и «−» — приблизить и отдалить',
    body:`<div class="se-map">${stMapHtml(pt,{mode:'edit',pick:true,z:pt?17:13})}</div><p class="hint" id="mp-t">${pt?`Метка: ${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}`:'Метка не поставлена'}</p>`,foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="mp-ok" ${pt?'':'disabled'}>Сохранить</button>`,
    mount(el){stMapMount(el,p=>{pt=p;$('#mp-t',el).textContent=`Метка: ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;$('#mp-ok',el).disabled=false});
      $('#mp-ok',el).onclick=()=>{m.close();seChange(D=>{b.pt=pt;const o=D.blocks.find(x=>(x.k==='map'||x.k==='contacts')&&x!==b&&!x.pt);if(o)o.pt=Object.assign({},pt)},'mpt');toast('Место на карте сохранено','check')}}})})}

/* ═════════════ Перетаскивание и размеры блоков (замечания к v212) ═════════════ */
// Ярлык блока: тянуть выше или ниже — новое место; к левому или правому краю другого блока — встать с ним в один ряд (до 4 блоков в ряду)
function seDropZone(ev,s,tb){const r=s.getBoundingClientRect();if(tb.k==='head')return 'after';if(tb.k==='foot')return 'before';const fx=(ev.clientX-r.left)/r.width,fy=(ev.clientY-r.top)/r.height;return fx<.22?'left':fx>.78?'right':fy<.5?'before':'after'}
function seDragStart(e,cv,id){const b=seBlock(id),sec=b&&$('#sb-'+id,cv);if(!sec)return;
  const ghost=document.createElement('div');ghost.className='se-ghost';ghost.innerHTML=ic(SITE_BL[b.k][2],'sm')+'<span>'+esc(SITE_BL[b.k][1])+'</span>';document.body.appendChild(ghost);
  const ind=document.createElement('div');ind.className='se-dropl';ind.hidden=true;document.body.appendChild(ind);sec.classList.add('st-dragging');document.body.classList.add('se-dragging');let tgt=null;
  const mv=ev=>{ghost.style.transform=`translate(${ev.clientX+14}px,${ev.clientY+10}px)`;const cr=cv.getBoundingClientRect();if(ev.clientY<cr.top+44)cv.scrollTop-=16;else if(ev.clientY>cr.bottom-44)cv.scrollTop+=16;
    ghost.hidden=true;const el=document.elementFromPoint(ev.clientX,ev.clientY);ghost.hidden=false;const s=el&&el.closest('[data-sb]');tgt=null;ind.hidden=true;
    if(!s||!cv.contains(s)||s.dataset.sb===id)return;const tb=seBlock(s.dataset.sb);if(!tb)return;const zone=seDropZone(ev,s,tb);tgt={id:tb.id,zone};ind.hidden=false;
    const r=s.getBoundingClientRect();if(zone==='left'||zone==='right')Object.assign(ind.style,{left:(zone==='left'?r.left:r.right)-3+'px',top:r.top+'px',width:'6px',height:r.height+'px'});
    else{const rr=(s.closest('.st-gr')||s).getBoundingClientRect();Object.assign(ind.style,{left:rr.left+'px',top:(zone==='before'?rr.top:rr.bottom)-3+'px',width:rr.width+'px',height:'6px'})}
    ind.dataset.z=zone};
  const end=ev=>{document.removeEventListener('pointermove',mv);document.removeEventListener('pointerup',end);document.removeEventListener('pointercancel',end);
    [ghost,ind].forEach(x=>x.parentNode&&x.parentNode.removeChild(x));sec.classList.remove('st-dragging');document.body.classList.remove('se-dragging');if(tgt&&ev.type==='pointerup')seDrop(id,tgt.id,tgt.zone)};
  document.addEventListener('pointermove',mv);document.addEventListener('pointerup',end);document.addEventListener('pointercancel',end);mv(e)}
function seDrop(id,tid,zone){const D=seD(),A0=D.blocks.filter(x=>x.id!==id),t=A0.find(x=>x.id===tid);if(!t)return;
  if(zone==='left'||zone==='right'){const row=stRows(A0).find(r=>r.bs.includes(t));if(row.bs.length+1>SITE_ROW_MAX){toast(`В одном ряду не больше ${SITE_ROW_MAX} блоков`,'alert',true);return}}
  seChange(D=>{seMoveIn(D,id,tid,zone);SE.sel=id},'drop');toast('Блок перенесён','grip')}
// Перенос блока id к блоку tid: left/right — встать рядом в ряду (ширины подгоняются), before/after — перед рядом или после ряда
function seMoveIn(D,id,tid,zone){{const b=D.blocks.find(x=>x.id===id),A=D.blocks.filter(x=>x.id!==id),t=A.find(x=>x.id===tid);if(!b||!t)return;
    if(zone==='left'||zone==='right'){const mem=stRows(A).find(r=>r.bs.includes(t)).bs,n=mem.length+1,sum=mem.reduce((a,x)=>a+stW(x),0);let bw=stW(b);
      if(sum+bw>12){if(12-sum>=3)bw=12-sum;else{const each=Math.floor(12/n);mem.forEach(x=>{x.w=each});bw=12-each*(n-1)}}
      b.w=bw;A.splice(A.indexOf(t)+(zone==='right'?1:0),0,b)}
    else{const row=stRows(A).find(r=>r.bs.includes(t)).bs;let i=zone==='before'?A.indexOf(row[0]):A.indexOf(row[row.length-1])+1;i=Math.max(1,Math.min(A.length-1,i));A.splice(i,0,b)}
    D.blocks=A}}
// Правый край — ширина по сетке из 12 колонок (от 3 до 12), нижний край — высота от 120 до 900 px; двойное нажатие на нижний край — высота «Авто»
function seResizeStart(e,cv,kind,id){const b=seBlock(id),sec=b&&$('#sb-'+id,cv);if(!sec)return;const cell=sec.classList.contains('st-cell'),grid=cell?sec.closest('.st-g12'):$('.st-in',sec)||sec;
  const gr=grid.getBoundingClientRect(),sr=sec.getBoundingClientRect(),wrap=sec.closest('.st-wrap'),zf=wrap&&wrap.offsetWidth?wrap.getBoundingClientRect().width/wrap.offsetWidth:1,col=gr.width/12,left=cell?sr.left:gr.left;
  const badge=document.createElement('div');badge.className='se-rzbadge';document.body.appendChild(badge);const box=document.createElement('div');box.className='se-rzbox';document.body.appendChild(box);document.body.classList.add('se-dragging');
  const h0=sec.offsetHeight;let val=kind==='w'?stW(b):b.h||Math.round(h0/10)*10;
  const mv=ev=>{if(kind==='w'){val=Math.max(3,Math.min(12,Math.round((ev.clientX-left)/col)));Object.assign(box.style,{left:left+'px',top:sr.top+'px',width:Math.round(val*col)+'px',height:sr.height+'px'});
      badge.textContent=(SITE_W.find(x=>x[0]===val)||[0,val+'/12'])[1]+(val<12?' ряда':'')}
    else{val=Math.max(SITE_H_MIN,Math.min(SITE_H_MAX,Math.round((h0+(ev.clientY-e.clientY)/zf)/10)*10));sec.style.minHeight=val+'px';box.style.display='none';badge.textContent=val+' px'}
    badge.style.transform=`translate(${ev.clientX+14}px,${ev.clientY+12}px)`};
  const end=ev=>{document.removeEventListener('pointermove',mv);document.removeEventListener('pointerup',end);document.removeEventListener('pointercancel',end);[badge,box].forEach(x=>x.parentNode&&x.parentNode.removeChild(x));document.body.classList.remove('se-dragging');
    if(ev.type!=='pointerup'){seRedraw('canvas');return}const was=kind==='w'?stW(b):b.h;if(val===was){sec.style.minHeight='';return}seChange(()=>{if(kind==='w')b.w=val;else b.h=val;SE.sel=id},'rz')};
  document.addEventListener('pointermove',mv);document.addEventListener('pointerup',end);document.addEventListener('pointercancel',end);mv(e)}
// Выбор значка: векторные значки программы
function siteIconDlg(cur,done){openModal({size:'mid',render:m=>({title:'Значок',sub:'Векторный значок: цвет берётся из оформления сайта',body:`<div class="se-icons">${siteIcons().map(k=>`<button type="button" class="se-ico${cur===k?' on':''}" data-ico="${k}" aria-label="Значок ${k}" aria-pressed="${cur===k}">${ic(k)}</button>`).join('')}</div>`,
  foot:`<button class="btn ghost" data-ico="">Без значка</button><button class="btn" data-close>Отмена</button>`,mount(el){$$('[data-ico]',el).forEach(b=>b.onclick=()=>{m.close();done(b.dataset.ico)})}})})}
// «Команда» из справочника сотрудников: имя и должность (название роли) на момент добавления, фото — вручную
function seTeamEmpDlg(b){const have=new Set((b.items||[]).map(x=>x.emp).filter(Boolean)),list=EMP.filter(e=>e.active!==false),sel=new Set();
  openModal({form:true,render:m=>({title:'Добавить из сотрудников',sub:'Имя и должность подставятся в блок «Команда»; фото загрузите сами',body:list.length?`<div class="se-emps">${list.map(e=>{const r=(ROLES.find(x=>x.id===e.role)||{}).name||'';return `<label class="check-row${have.has(e.id)?' dis':''}"><input type="checkbox" data-em="${e.id}" ${have.has(e.id)?'disabled checked':sel.has(e.id)?'checked':''}><span class="grow"><b>${esc(e.fio)}</b><div class="hint">${esc(r)}${have.has(e.id)?' · уже в блоке':''}</div></span></label>`}).join('')}</div><p class="hint">Добавляйте только тех, кто согласен, чтобы его имя было на сайте.</p>`:'<p class="hint">В «Сотрудниках» никого нет</p>',
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="em-ok">Добавить</button>`,
    mount(el){$('#em-ok',el).onclick=()=>{const ids=$$('[data-em]:not([disabled])',el).filter(x=>x.checked).map(x=>x.dataset.em);if(!ids.length){toast('Отметьте сотрудников','alert',true);return}
      const room=SITE_ITEMS_MAX-(b.items||[]).length;if(ids.length>room){toast(`В блоке до ${SITE_ITEMS_MAX} человек`,'alert',true);return}
      m.close();seChange(()=>{b.items=b.items||[];ids.forEach(id=>{const e=EM[id]||EMP.find(x=>String(x.id)===id);if(!e)return;b.items.push({name:e.fio,role:(ROLES.find(x=>x.id===e.role)||{}).name||'',photo:null,emp:e.id})})},'emp');toast(`Добавлено в «Команду»: ${ids.length}`,'users')}}})})}
