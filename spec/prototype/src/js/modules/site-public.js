'use strict';
// Сайт организации глазами посетителя (доработки 20.12.2026, ТЗ ed359, П1, П2, П7–П9): www.buhuchet.kg/<адрес организации>, без входа и без кода, только для чтения.
// Записать посетитель может только обращение («Написать нам») и жалобу («Пожаловаться») — оба с пределами. В прототипе открывается поверх программы
const SITE_V={open:null,back:'',from:'',state:{play:{},map:{}},rate:[],crate:[],seen:{}};
function siteRoute(){const m=location.hash.match(/^#\/([a-z0-9-]{1,40})\/?$/);if(!m)return false;siteShow(m[1]);return true}
// Чей это адрес: свой текущий; прежний свой — 90 дней ведёт на новый (П1); иначе «Страница не найдена»
function siteShow(slug){const s=ORG.site;
  if(slug!==ORG.slug&&s&&(ORG.oldSlugs||[]).some(x=>x.slug===slug&&x.till>=TODAY)){SITE_V.from=slug;location.replace('#/'+ORG.slug);return}
  let el=$('#site');if(!el){el=document.createElement('div');el.id='site';el.className='pub site-pub';el.setAttribute('role','dialog');el.setAttribute('aria-modal','true');el.setAttribute('aria-label','Сайт организации');document.body.append(el)}
  if(!SITE_V.open)SITE_V.back=S.mod?'#'+S.mod+(S.tab?'.'+S.tab:''):'#home';if(!SITE_V.open||SITE_V.open.slug!==slug)SITE_V.state={play:{},map:{}};
  SITE_V.open={slug};el.hidden=false;document.body.classList.add('site-on');siteDraw();siteSeen(slug)}
function siteHide(){const el=$('#site');if(el)el.hidden=true;document.body.classList.remove('site-on');SITE_V.open=null;SITE_V.from=''}
function siteClose(){const b=SITE_V.back||'#home';siteHide();SITE_V.back='';if(location.hash!==b)location.hash=b;else route();refreshAll()}
const siteMine=slug=>slug===ORG.slug;
// Просмотр считается один раз в минуту на браузер, как открытия страницы контрагента; в продукте — без сторонних счётчиков
function siteSeen(slug){if(!siteMine(slug)||!siteState().vis)return;const now=Date.now();if(SITE_V.seen[slug]&&now-SITE_V.seen[slug]<60e3)return;SITE_V.seen[slug]=now;const v=ORG.site.views||(ORG.site.views={});v[TODAY]=(+v[TODAY]||0)+1;dbSoon()}
function siteDraw(keep){const el=$('#site');if(!el||!SITE_V.open)return;const slug=SITE_V.open.slug,mine=siteMine(slug),st=mine?siteState():{vis:false},sc=$('.site-page',el),top=keep&&sc?sc.scrollTop:0;
  const bar=`<div class="pub-bar"><span class="pub-proto">${ic('eye','sm')}<span>Прототип: сайт организации — открыт всем, без входа и без кода</span></span><span class="pub-url">${ic('lock','sm')}<span class="mono">www.buhuchet.kg/${esc(slug)}</span></span><button type="button" class="btn sm" id="site-x">${ic('x','sm')}Вернуться в программу</button></div>`;
  const nf=`<div class="pub-gate"><div class="pub-brand">${ic('book')}<b>Buhuchet.kg</b></div><h1>Страница не найдена</h1><p class="muted">Проверьте адрес страницы.</p></div>`;
  el.innerHTML=bar+`<div class="site-page">${SITE_V.from?`<div class="site-moved">${ic('info','sm')}Адрес www.buhuchet.kg/${esc(SITE_V.from)} сменился: вы на новом адресе</div>`:''}${st.vis?stHtml(ORG.site.pub,{mode:'pub',noForms:st.noForms,state:SITE_V.state}):nf}</div>`;
  if(top)$('.site-page',el).scrollTop=top;$('#site-x',el).onclick=siteClose;
  const pg=$('.site-page',el);pg.onclick=e=>siteClick(e,pg);pg.onsubmit=e=>{const f=e.target.closest('[data-st-cab]');if(!f)return;e.preventDefault();siteCab(f)};
  // карта и анимации появления; при перерисовке (запуск ролика) блоки сразу на месте, без повторной анимации
  stMapMount(pg);if(keep)$$('.st-av',pg).forEach(x=>x.classList.add('st-vis'));stAnimMount(pg,pg)}
function siteClick(e,pg){const bg=e.target.closest('[data-st-burger]');if(bg){const h=bg.closest('.st-head'),on=!h.classList.contains('st-mopen');h.classList.toggle('st-mopen',on);bg.setAttribute('aria-expanded',on);return}
  const x=e.target.closest('[data-st-go],[data-st-write],[data-st-form],[data-st-call],[data-st-play],[data-st-map],[data-st-copy],[data-st-report],a[href="#"]');if(!x)return;const d=x.dataset;
  if(x.tagName==='A'&&x.getAttribute('href')==='#')e.preventDefault();
  if(d.stGo){const hh=x.closest('.st-head');if(hh)hh.classList.remove('st-mopen');const t=$('#sb-'+d.stGo,pg);if(t)t.scrollIntoView({behavior:'smooth',block:'start'});return}
  if(d.stWrite!=null){const w=$('.st-k-write',pg);if(w)w.scrollIntoView({behavior:'smooth',block:'start'});else siteFormDlg('lead');return}
  if(d.stForm)return siteFormDlg(d.stForm);
  if(d.stCall)return siteCallDlg(d.stCall);
  if(d.stPlay){SITE_V.state.play[d.stPlay]=true;siteDraw(true);return}
  if(d.stMap){SITE_V.state.map[d.stMap]=true;siteDraw(true);return}
  if(d.stCopy)return copyText(d.stCopy,'Адрес скопирован');
  if(d.stReport!=null)return siteReportDlg()}
// «Позвонить»: на телефоне — набор номера, на компьютере — номер и «Скопировать»
function siteCallDlg(id){const b=ORG.site.pub.btns.find(x=>x.id===id),v=b&&siteBtnVal(b);if(!v||!v.digits)return;if(isMobile()){location.href='tel:+'+v.digits;return}
  openModal({noMax:true,render:m=>({title:esc(siteBtnCap(b)),body:`<div class="se-ready"><a class="mono" href="tel:+${v.digits}">${esc(fmtPhone(v))}</a></div>`,foot:`<button class="btn cta" id="cl-copy">${ic('copy','sm')}Скопировать</button>`,mount(el){$('#cl-copy',el).onclick=()=>{copyText('+'+v.digits,'Номер скопирован');m.close()}}})})}
// «Кабинет клиента» (П9): ИНН → обычная страница контрагента по ссылке с окном кода; без кода по чужому ИНН не видно ничего
function siteCab(f){const v=(f.inn.value||'').replace(/\D/g,''),er=$('[data-st-cab-err]',f.parentElement);if(!/^\d{14}$/.test(v)){er.hidden=false;er.textContent='ИНН — 14 цифр';f.inn.focus();return}er.hidden=true;location.hash=`#/${ORG.slug}/inn/${v}`}

/* ═════════════ «Написать нам» (П8) ═════════════ */
const SITE_AP_HOUR_IP=3,SITE_AP_HOUR_SITE=30;
const siteOrgPhone=()=>{const b=(ORG.site.pub||ORG.site.draft).btns.find(x=>x.k==='call'&&!x.off&&siteBtnVal(x)&&siteBtnVal(x).digits),v=b?siteBtnVal(b):ORG.phone;return v&&v.digits?fmtPhone(v):''};
const siteConsent=()=>`Отправляя обращение, вы соглашаетесь, что ${ORG.name} получит ваши имя, телефон и Telegram, чтобы ответить вам. Данные хранятся в Buhuchet.kg.`;
function siteFormDlg(kind){const snap=ORG.site.pub,svc=(snap.blocks.find(b=>b.k==='services'&&!b.hide)||{items:[]}).items.map(x=>x.name).filter(Boolean),lead=kind==='lead';let sent=null;
  openModal({form:true,render:m=>sent?{title:'Спасибо!',body:`<div class="note ok">${ic('check')}<span>Обращение отправлено. ${esc(ORG.name)} свяжется с вами по номеру ${esc(sent)}.</span></div>`,foot:`<button class="btn cta" data-close>Готово</button>`}:{title:lead?'Оставить заявку':'Задать вопрос',sub:esc(ORG.name),
    body:`<form class="form" id="sf-f" autocomplete="on" novalidate>
      <input type="text" name="website" id="sf-hp" class="st-hp" tabindex="-1" autocomplete="off" aria-hidden="true">
      ${fld('Имя',inp('sf-name','','maxlength="80" autocomplete="name"'),{req:true,full:true,id:'sf-name'})}
      ${fld('Телефон',phoneInput('sf-ph',null),{req:true,full:true,id:'sf-ph'})}
      ${fld('Telegram',inp('sf-tg','','maxlength="40" placeholder="@имя" autocapitalize="off"'),{full:true,id:'sf-tg'})}
      ${lead?fld('Фирма или ИП',inp('sf-firm','','maxlength="120"'),{full:true,id:'sf-firm'}):''}
      ${lead&&svc.length?fld('Что нужно',`<div class="sf-need">${svc.map((n,i)=>`<label class="check-row sm"><input type="checkbox" data-need="${i}"><span>${esc(n)}</span></label>`).join('')}</div>`,{full:true}):''}
      ${fld(lead?'Комментарий':'Вопрос',`<textarea class="inp" id="sf-text" rows="4" maxlength="1100"></textarea>`,{req:!lead,full:true,id:'sf-text',hint:'До 1 000 знаков. Файлы здесь не прикладываются'})}
      <div class="fld full" data-f="sf-ok"><label class="check-row"><input type="checkbox" id="sf-ok"><span class="grow hint">${esc(siteConsent())}</span></label><div class="err" hidden></div></div>
      <div class="err full sf-err" id="sf-err" role="alert" hidden></div></form>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="sf-send">${ic('send','sm')}Отправить</button>`,
    mount(el){bindPhone(el,'sf-ph');const go=()=>{const nm=val(el,'sf-name').trim(),p=readPhone(el,'sf-ph'),tg=val(el,'sf-tg').trim(),tx=val(el,'sf-text').trim();
      const ok=[setErr(el,'sf-name',nm?'':'Введите имя'),setErr(el,'sf-ph',p.ok?'':`Номер — ${p.need} цифр после кода страны`),setErr(el,'sf-tg',!tg||SITE_TG_RE.test(tg)?'':'Имя в Telegram — 5–32 латинских буквы, цифры или _'),
        setErr(el,'sf-text',tx.length>SITE_MSG_MAX?'Не длиннее 1 000 знаков':!lead&&!tx?'Напишите вопрос':''),setErr(el,'sf-ok',$('#sf-ok',el).checked?'':'Нужно согласие на обработку персональных данных')].every(Boolean);if(!ok)return;
      const err=$('#sf-err',el);err.hidden=true;
      // Связи нет — «Не удалось отправить», введённое остаётся
      if(navigator.onLine===false){err.hidden=false;err.textContent='Не удалось отправить. Проверьте подключение и попробуйте ещё раз';return}
      const r=siteApTake({kind,name:nm,phone:p.ph,tg:tg?'@'+tg.replace(/^@/,''):'',firm:lead?val(el,'sf-firm').trim():'',need:$$('[data-need]',el).filter(x=>x.checked).map(x=>svc[+x.dataset.need]),text:tx,hp:val(el,'sf-hp')});
      if(r.err){err.hidden=false;err.textContent=r.err;return}m.dirty=false;sent=fmtPhone(p.ph);m.draw()};
      $('#sf-send',el).onclick=go;$('#sf-f',el).onsubmit=e=>{e.preventDefault();go()}}}})}
// Приём обращения: ловушка, «Спам», пределы 3 в час с адреса и 30 в час на сайт, повтор того же телефона за сутки — дописывается к первому
function siteApTake(o){const s=ORG.site,st=siteState();if(!st.vis||st.noForms||s.wrOff)return {err:'Не удалось отправить. Проверьте подключение и попробуйте ещё раз'};
  const now=Date.now();SITE_V.rate=SITE_V.rate.filter(t=>now-t<36e5);
  const busy=`Слишком много обращений. Попробуйте позже или позвоните: ${siteOrgPhone()}`;
  if(o.hp)return {ok:true,trap:true};
  if(SITE_V.rate.length>=SITE_AP_HOUR_IP)return {err:busy};
  if(SITE_AP.filter(a=>a.kind!=='cp'&&a.ts&&now-a.ts<36e5).length>=SITE_AP_HOUR_SITE)return {err:busy};
  SITE_V.rate.push(now);
  if((s.spam||[]).includes(o.phone.digits))return {ok:true,spam:true};
  const dayAgo=addDays(TODAY,-1)+' '+bishkekNow().hm,same=SITE_AP.find(a=>a.kind!=='cp'&&a.phone&&a.phone.digits===o.phone.digits&&a.at>=dayAgo);
  if(same){(same.more=same.more||[]).push({at:nowStamp(),kind:o.kind,text:o.text,need:o.need,firm:o.firm,tg:o.tg});same.hist.push({at:nowStamp(),who:'guest',what:'Повторное обращение с того же телефона: дописано сюда'});if(!same.tg&&o.tg)same.tg=o.tg;dbSoon();refreshAll();return {ok:true,merged:true}}
  const a=siteApNew({kind:o.kind,name:o.name,phone:o.phone,tg:o.tg,firm:o.firm,need:o.need,text:o.text});siteApNotify(a);refreshAll();return {ok:true,id:a.id}}

/* ═════════════ «Пожаловаться» (П7) ═════════════ */
const SITE_CMP_WHY=['Выдаёт себя за другую организацию','Обман или сбор паролей','Чужие фото или тексты','Незаконные материалы','Другое'];
function siteReportDlg(){let done=false;
  openModal({form:true,render:m=>done?{title:'Жалоба отправлена',body:`<div class="note ok">${ic('check')}<span>Администратор платформы проверит сайт.</span></div>`,foot:`<button class="btn cta" data-close>Готово</button>`}:{title:'Пожаловаться на сайт',sub:`www.buhuchet.kg/${esc(ORG.slug)}`,
    body:`<div class="form"><input type="text" id="rp-hp" class="st-hp" tabindex="-1" autocomplete="off" aria-hidden="true">${fld('Причина',`<div class="rp-why">${SITE_CMP_WHY.map((w,i)=>`<label class="check-row sm"><input type="radio" name="rp-w" value="${i}"><span>${esc(w)}</span></label>`).join('')}</div>`,{req:true,full:true,id:'rp-w'})}
      ${fld('Что не так',`<textarea class="inp" id="rp-t" rows="4" maxlength="1100"></textarea>`,{full:true,id:'rp-t',hint:'До 1 000 знаков'})}<div class="err full" id="rp-err" role="alert" hidden></div></div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="rp-ok">Отправить</button>`,
    mount(el){$('#rp-ok',el).onclick=()=>{const w=$('input[name="rp-w"]:checked',el),t=val(el,'rp-t').trim();if(![setErr(el,'rp-w',w?'':'Выберите причину'),setErr(el,'rp-t',t.length>SITE_MSG_MAX?'Не длиннее 1 000 знаков':'')].every(Boolean))return;
      const now=Date.now();SITE_V.crate=SITE_V.crate.filter(x=>now-x<36e5);if(SITE_V.crate.length>=3){const e=$('#rp-err',el);e.hidden=false;e.textContent='Не больше 3 жалоб в час. Попробуйте позже';return}
      SITE_V.crate.push(now);if(!val(el,'rp-hp'))siteComplaintNew(SITE_CMP_WHY[+w.value],t);m.dirty=false;done=true;m.draw()}}}})}
