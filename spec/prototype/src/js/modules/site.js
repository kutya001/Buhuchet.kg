'use strict';
// Сайт организации (доработки 20.12.2026, ТЗ ed359 «Доработки 20.12.2026: сайт организации с конструктором и обращения через сайт», П1–П10).
// Здесь — устройство сайта: блоки и их поля, шаблоны, кнопки связи, проверка ссылок, сборка страницы из блоков (одна для редактора, просмотра и посетителя).
// Редактор — site-editor.js, сайт глазами посетителя — site-public.js, обращения — site-appeals.js, Админка — admin/site-admin.js.
/* ═════════════ Блоки страницы ═════════════ */
// [ключ, название, значок, что в блоке]; «Шапка» всегда первая, «Подвал» — последний: их не двигают, не копируют и не удаляют (по умолчанию)
const SITE_BLOCKS=[['head','Шапка','menu','Логотип, название, меню и кнопки связи'],['hero','Первый экран','star','Заголовок, текст, фото и кнопка'],['about','О компании','building','Заголовок, текст и фото'],
 ['adv','Преимущества','check','Список: что вы делаете лучше других'],['reviews','Отзывы','chat','Отзывы клиентов'],['faq','Вопросы и ответы','help','Частые вопросы'],['services','Услуги','briefcase','Карточки: название, описание, цена'],
 ['prices','Цены','coins','Строки «услуга — цена»'],['team','Команда','users','Имя, должность, фото: вписываете сами'],['clients','Наши клиенты','building','У нас обслуживаются: до 10 клиентов с логотипом и описанием'],['gallery','Фотогалерея','image','Фото с полки «Фото сайта»'],['video','Видео','film','Ролики YouTube по ссылке, до 6'],
 ['map','Карта','pin','Адрес, точка на карте, 2ГИС'],['stats','Цифры','chart','Крупные числа со счётчиком: клиентов, лет работы'],['contacts','Контакты','phone','Адрес, часы работы, кнопки связи'],['write','Написать нам','send','Заявка и вопрос от посетителя'],['cab','Кабинет клиента','key','Вход клиента на свою страницу по ИНН'],['foot','Подвал','layers','Кнопки связи значками и строка платформы']];
const SITE_BL=Object.fromEntries(SITE_BLOCKS.map(b=>[b[0],b]));
const SITE_FIXED=['head','foot'];
// Предел карточек в блоке со списком: «Наши клиенты» — 10, остальные — 20
const siteItMax=b=>b&&b.k==='clients'?SITE_CLI_MAX:SITE_ITEMS_MAX;
// Замечания 20.12.2026 13:54 (v214): блоки, которые ставятся на страницу только по одному; остальные можно повторять
const SITE_ONE=['hero','contacts','write','cab','clients'];
const siteOneHas=(snap,k,except)=>SITE_ONE.includes(k)&&(snap.blocks||[]).some(b=>b.k===k&&b.id!==except);
// Шапка (v214): до трёх кнопок связи, вид кнопок, фон, закрепление при прокрутке
const SITE_HEAD_BTN=3;
const SITE_HEAD_BGS=[['','Как у сайта'],['accent','Акцентный цвет'],['dark','Тёмный']];
// Пределы (по умолчанию): фото на сайт, загрузок в час, кнопок связи, роликов в блоке, знаков в тексте блока и в обращении
const SITE_PH_MAX=60,SITE_UP_HOUR=30,SITE_BTN_MAX=12,SITE_VID_MAX=6,SITE_TXT_MAX=2000,SITE_ITEMS_MAX=20,SITE_CLI_MAX=10,SITE_MSG_MAX=1000,SITE_VERS=10;
const SITE_ACCENTS=['#2563eb','#0f766e','#16a34a','#ea580c','#dc2626','#9333ea','#0e7490','#1f2937'];
const SITE_FONTS=[['inter','Современный'],['serif','Классический'],['strict','Строгий'],['soft','Мягкий']];
const SITE_RADII=[['0','Без скругления'],['m','Среднее'],['l','Крупное']];
const SITE_SHAPES=[['wide','Широкое'],['square','Квадрат'],['portrait','Портрет']];
// Замечания к v212 (20.12.2026): сетка из 12 колонок — в одном ряду до 4 блоков; ширина блока, высота, фон, анимация и значок заголовка
const SITE_W=[[12,'Весь ряд'],[9,'3/4'],[8,'2/3'],[6,'1/2'],[4,'1/3'],[3,'1/4']];
const SITE_ROW_MAX=4,SITE_H_MIN=120,SITE_H_MAX=900;
const SITE_BGS=[['','Авто'],['plain','Фон сайта'],['soft','Мягкий'],['accent','Акцентный цвет'],['grad','Градиент'],['dark','Тёмный']];
const SITE_ANIMS=[['none','Без анимации'],['fade','Появление'],['up','Выезд снизу'],['left','Выезд слева'],['right','Выезд справа'],['zoom','Приближение'],['flip','Поворот']];
// Темы сайта — как в программе: светлая (основная, тёплая бумага), белая, тёмная, тёплая тёмная (как тёмная тема программы)
const SITE_MODES=[['light','Светлая','Как в программе'],['white','Белая','Чистый белый'],['dark','Тёмная','Графит'],['warm','Тёплая тёмная','Как тёмная тема программы']];
const SITE_STYLES=[['std','Обычный'],['card','Визитка: первый экран по центру'],['team','Команда: крупные портреты'],['strict','Строгий: без фото, тёмная шапка'],['bright','Яркий: первый экран в цвете'],['grad','Градиент с фигурами'],['split','Половина экрана: фото до края'],['glass','Стекло: полупрозрачные карточки'],['mono','Минимализм: тонкие линии'],['soft','Пастель: мягкие тени'],['bold','Смелый: крупный шрифт'],['mag','Журнал: строки и засечки'],['tech','Технологичный: сетка и свечение'],['warm','Тёплый: мягкий свет'],['corp','Деловой: строгие колонки']];
// Значки для заголовков и пунктов блоков — векторные значки программы
const SITE_ICONS=['check','star','shield','clock','calendar','wallet','coins','chart','briefcase','building','landmark','users','user','file','folder','book','grad','phone','chat','msg','mail','send','pin','globe','key','lock','gift','tag','ok','gauge','layers','home','cloud','refresh','repeat','history','table','cards','matrix','scale','infinity','help','info','bell','image','film','play','link','edit','clip','task','list','sliders','board','heart','zap'];
const siteIcons=()=>SITE_ICONS.filter(k=>typeof ICONS==='object'&&ICONS[k]);
const stW=b=>SITE_FIXED.includes(b.k)?12:Math.min(12,Math.max(3,Math.round(+b.w||12)));
const siteModeOf=th=>th&&SITE_MODES.some(m=>m[0]===th.mode)?th.mode:th&&th.dark?'dark':'white';
const siteAnimOf=(th,b)=>{const a=b&&b.an||th&&th.anim||'up';return SITE_ANIMS.some(x=>x[0]===a)?a:'up'};
// Шаблоны ведёт администратор платформы (Админка → «Организации» → «Сайты организаций» → «Шаблоны»), они лежат в справочниках платформы
const SITE_TPLS=DB.ref.siteTemplates;
const siteTpl=id=>SITE_TPLS.find(t=>t.id===id)||SITE_TPLS[0];

/* ═════════════ Кнопки связи (П3, дополнение 20.12.2026) ═════════════ */
// Вид: подпись, значок, что вводит организация (phone — номер, tg — имя или ссылка t.me, mail — адрес, url — ссылка https своего сайта), допустимые сайты
const SITE_BTN={call:{l:'Позвонить',ic:'phone',t:'phone'},wa:{l:'WhatsApp',ic:'chat',t:'phone'},tg:{l:'Telegram',ic:'tg',t:'tg'},mail:{l:'Почта',ic:'mail',t:'mail'},
 gis:{l:'2ГИС',ic:'pin',t:'url',host:/(^|\.)2gis\.(kg|ru|com|kz)$/,err:'Это не ссылка на 2ГИС',ph:'https://2gis.kg/bishkek/firm/…'},
 ig:{l:'Instagram',ic:'image',t:'url',host:/(^|\.)instagram\.com$/,err:'Это не ссылка на Instagram',ph:'https://instagram.com/…'},
 fb:{l:'Facebook',ic:'users',t:'url',host:/(^|\.)(facebook\.com|fb\.com)$/,err:'Это не ссылка на Facebook',ph:'https://facebook.com/…'},
 tt:{l:'TikTok',ic:'film',t:'url',host:/(^|\.)tiktok\.com$/,err:'Это не ссылка на TikTok',ph:'https://tiktok.com/@…'},
 yt:{l:'YouTube',ic:'play',t:'url',host:/(^|\.)(youtube\.com|youtu\.be)$/,err:'Это не ссылка на YouTube',ph:'https://youtube.com/@…'},
 web:{l:'Сайт',ic:'globe',t:'url',host:null,err:'Это не ссылка на сайт',ph:'https://…'}};
// Ссылка только https и только на сайт своего вида: «javascript:», «data:», чужой сайт и адрес с логином не принимаются
function siteUrlErr(k,v){const b=SITE_BTN[k],s=String(v||'').trim();if(!s)return 'Вставьте ссылку';let u;try{u=new URL(s)}catch(e){return b.err}
  if(u.protocol!=='https:')return 'Ссылка должна начинаться с https://';if(u.username||u.password||u.port)return b.err;const h=u.hostname.toLowerCase();if(!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h))return b.err;
  if(b.host&&!b.host.test(h))return b.err;return ''}
const SITE_TG_RE=/^@?([A-Za-z][A-Za-z0-9_]{4,31})$/;
const siteTgName=v=>{const s=String(v||'').trim();let m=s.match(SITE_TG_RE);if(m)return m[1];try{const u=new URL(s);if(u.protocol==='https:'&&/^(t\.me|telegram\.me)$/.test(u.hostname)){m=u.pathname.replace(/^\/+|\/+$/g,'').match(SITE_TG_RE);if(m)return m[1]}}catch(e){}return ''};
const SITE_MAIL_RE=/^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
// Значение кнопки: из «Основного» (телефон, почта) или своё
const siteBtnVal=b=>b.org?(b.k==='mail'?ORG.email||'':ORG.phone||null):b.v;
// Ошибка значения кнопки; пусто — кнопка не показывается на сайте, но ошибкой не считается только у подставленных из «Основного»
function siteBtnErr(b){const d=SITE_BTN[b.k],v=siteBtnVal(b);if(!d)return 'Неизвестный вид кнопки';
  if(d.t==='phone'){if(b.org)return '';const p=v&&v.digits?v:null;return p&&phoneOk(p)?'':'Номер — 9 цифр после кода страны'}
  if(d.t==='tg')return siteTgName(v)?'':'Это не ссылка на Telegram: имя вида @firma или ссылка https://t.me/firma';
  if(d.t==='mail'){if(b.org)return '';return SITE_MAIL_RE.test(String(v||'').trim())?'':'Проверьте адрес почты'}
  if(b.k==='gis'&&!String(v||'').trim())return '';
  return siteUrlErr(b.k,v)}
const phoneOk=p=>{const d=PH[p.cc]||PH.KG;return !!p&&!!p.digits&&p.digits.length===String(d.code).length+d.mask.split('X').length-1};
// Адрес перехода собирает платформа: tel:, wa.me с готовым началом, t.me, mailto:, 2ГИС из блока «Карта», ссылка https
function siteBtnHref(b,snap){const d=SITE_BTN[b.k],v=siteBtnVal(b);if(!d)return '';
  if(d.t==='phone'){if(!v||!v.digits||!phoneOk(v))return '';return b.k==='call'?'tel:+'+v.digits:waLink(v,TPL.waSiteBtn||'Здравствуйте! Пишу с вашего сайта.')}
  if(d.t==='tg'){const n=siteTgName(v);return n?'https://t.me/'+n:''}
  if(d.t==='mail'){const s=String(v||'').trim();return SITE_MAIL_RE.test(s)?'mailto:'+s:''}
  if(b.k==='gis'&&!String(v||'').trim()){const m=snap&&siteMapBlock(snap);return m?siteGisUrl(m):''}
  return siteUrlErr(b.k,v)?'':String(v).trim()}
const siteBtnCap=b=>b.cap||SITE_BTN[b.k].l;
const siteBtnShown=(b,snap)=>!b.off&&!!siteBtnHref(b,snap);

/* ═════════════ Видео (П3, блок «Видео») ═════════════ */
// Из ссылки берётся только номер ролика: обычная, короткая youtu.be, Shorts, встраивание и live; код вставки и чужие сайты не принимаются
function siteYt(s){s=String(s||'').trim();let u;try{u=new URL(s)}catch(e){return ''}if(u.protocol!=='https:'&&u.protocol!=='http:')return '';
  const h=u.hostname.toLowerCase().replace(/^(www\.|m\.|music\.)/,''),ok=x=>/^[A-Za-z0-9_-]{11}$/.test(x)?x:'';
  if(h==='youtu.be')return ok(u.pathname.slice(1).split('/')[0]);
  if(h!=='youtube.com'&&h!=='youtube-nocookie.com')return '';
  if(u.pathname==='/watch')return ok(u.searchParams.get('v')||'');
  const m=u.pathname.match(/^\/(shorts|embed|live|v)\/([^/?#]+)/);return m?ok(m[2]):''}
const siteYtEmbed=id=>`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`;

/* ═════════════ Карта (П3, блок «Карта») ═════════════ */
// Точка на карте — широта и долгота; вместо точки — ссылка на карточку в 2ГИС. Без точки карта открывается на центре Бишкека
const SITE_CENTER={lat:42.8746,lng:74.6122};
const siteMapBlock=snap=>(snap.blocks||[]).find(b=>b.k==='map'&&!b.hide&&(b.pt||b.gis||siteMapAddr(b)));
const siteMapAddr=b=>(b.own?b.addr:ORG.address)||'';
function siteGisUrl(b){if(b.gis&&!siteUrlErr('gis',b.gis))return b.gis;if(b.pt)return `https://2gis.kg/bishkek/geo/${b.pt.lng.toFixed(6)},${b.pt.lat.toFixed(6)}`;const a=siteMapAddr(b);return a?'https://2gis.kg/bishkek/search/'+encodeURIComponent(a):''}
const siteRouteUrl=b=>b.pt?`https://2gis.kg/bishkek/directions/points/%7C${b.pt.lng.toFixed(6)}%2C${b.pt.lat.toFixed(6)}`:siteGisUrl(b);
// Карта на странице — настоящая карта OpenStreetMap с меткой (site-map.js): листается и приближается; в окне «Указать на карте» точку ставят тычком

/* ═════════════ Сайт организации: данные ═════════════ */
// ORG.site: tpl — шаблон, draft — черновик {theme, blocks, btns, seo}, pub — опубликованная копия (то же + at, by), vers — последние 10 опубликованных,
// searchOn — «Показывать в поиске», off — снят с публикации {why, at, by}, review — отправлен на проверку, rulesOk — согласие с «Правилами размещения»,
// recips — «Кому приходят обращения» (null — владельцы), views — просмотры по дням, photos — полка «Фото сайта», lock — кто сейчас правит,
// spam — телефоны с итогом «Спам», oldSlugs — прежние адреса на 90 дней, wrOff — администратор выключил «Написать нам»
const siteOn=()=>feat('site');
let SITE_BID=0;
const siteNewId=p=>p+Date.now().toString(36)+(++SITE_BID);
function siteBlockNew(k){const b={id:siteNewId('b'),k,hide:false,w:12,h:0,bg:'',an:'',ic:''},nm=ORG.name||'Наша фирма';
  const put={head:{menu:true,logo:true,name:true,cta:false,ctaText:'Оставить заявку',btnView:'ico',bg:'',sticky:true},
    hero:{title:nm,text:'Ведём учёт и сдаём отчёты за вас: налоги, Соцфонд и статистика — вовремя и без штрафов.',photo:null,btn:'write',btnText:'Оставить заявку'},
    about:{title:'О компании',text:`${nm} — бухгалтерская фирма. Ведём учёт ОсОО и ИП, сдаём отчёты в налоговую, Соцфонд и Нацстатком.${ORG.head?' Руководитель — '+ORG.head+'.':''}`,photo:null},
    adv:{title:'Почему мы',items:[{t:'Сдаём вовремя',d:'Следим за сроками каждого отчёта',ic:'clock'},{t:'Без штрафов',d:'Проверяем суммы до отправки',ic:'shield'},{t:'Всё онлайн',d:'Отчёты, файлы и оплаты на вашей странице',ic:'cloud'}]},
    stats:{title:'В цифрах',items:[{n:'100+',t:'клиентов на обслуживании',ic:'users'},{n:'10',t:'лет работаем',ic:'calendar'},{n:'0',t:'штрафов по нашей вине',ic:'shield'}]},
    reviews:{title:'Отзывы клиентов',items:[{name:'Имя клиента',text:'Здесь будет отзыв вашего клиента.'}]},
    faq:{title:'Вопросы и ответы',items:[{q:'Сколько стоит обслуживание?',a:'Зависит от налогового режима и числа сотрудников. Оставьте заявку — посчитаем.'},{q:'Можно перейти к вам в середине года?',a:'Да. Примем дела и проверим прошлые отчёты.'}]},
    services:{title:'Услуги',items:[{name:'Бухгалтерское обслуживание',desc:'Учёт, отчёты в налоговую, Соцфонд и Нацстатком',price:'',ic:'book'},{name:'Регистрация ОсОО и ИП',desc:'Документы и постановка на учёт',price:'',ic:'file'},{name:'Восстановление учёта',desc:'Наведём порядок в прошлых периодах',price:'',ic:'refresh'}]},
    prices:{title:'Цены',items:[{name:'ИП на едином налоге',price:'от 2 000 сом в месяц'},{name:'ОсОО на общем режиме',price:'от 8 000 сом в месяц'}],note:'Точная цена — после разговора'},
    clients:{title:'Наши клиенты',sub:'У нас обслуживаются',items:[{name:'Название клиента',d:'Чем занимается, сколько лет с нами',logo:null}]},
    team:{title:'Команда',items:[{name:ORG.head||'Имя и фамилия',role:'Руководитель',photo:null}]},
    gallery:{title:'Фотогалерея',photos:[]},video:{title:'Видео',items:[]},map:{title:'Как нас найти',own:false,addr:'',pt:null,gis:''},
    contacts:{title:'Контакты',hours:'Пн–Пт, 9:00–18:00',iconsOnly:false,map:true,pt:null},write:{title:'Написать нам',text:'Оставьте заявку или задайте вопрос — ответим в рабочее время.',lead:true,q:true},
    cab:{title:'Кабинет клиента',text:'Вы уже наш клиент? Откройте свою страницу: отчёты, оплаты и файлы.'},foot:{icons:true,text:''}}[k]||{};
  return Object.assign(b,structuredClone(put))}
// В «Контактах» любого шаблона сразу стоят «Позвонить» и «Почта» из «Основного» (дополнение 20.12.2026)
const siteBtnsNew=()=>[{id:siteNewId('k'),k:'call',org:true,v:null,cap:'',head:true},{id:siteNewId('k'),k:'mail',org:true,v:'',cap:'',head:false}];
// Блок шаблона: ключ или {k, w — ширина из 12, bg — фон, h — высота}
const siteTplSpec=x=>typeof x==='string'?{k:x}:x;
const siteTplLay=(b,sp)=>Object.assign(b,{w:sp.w||12,bg:sp.bg||'',h:sp.h||0,an:''});
function siteSnapNew(tplId){const t=siteTpl(tplId);return {tpl:t.id,theme:Object.assign({},t.theme),blocks:t.blocks.map(x=>{const sp=siteTplSpec(x);return siteTplLay(siteBlockNew(sp.k),sp)}),btns:siteBtnsNew(),seo:{title:'',desc:'',img:null}}}
// Черновик по шаблону «Стандартный» появляется вместе с функцией; посетителям не виден до «Опубликовать» (П5)
function siteInit(){if(ORG.site)return ORG.site;ORG.site={draft:siteSnapNew('std'),pub:null,vers:[],searchOn:true,off:null,review:null,rulesOk:false,recips:null,views:{},photos:[],lock:null,spam:[],wrOff:false,upl:[],seen:false};dbSoon();return ORG.site}
// Смена шаблона (П5): состав, порядок, цвета и шрифт — из шаблона; тексты и фото остаются в блоках с тем же названием; блоков, которых в шаблоне нет, не удаляем — скрываем
function siteApplyTpl(snap,tplId){const t=siteTpl(tplId),old=snap.blocks.slice(),used=new Set(),out=[];
  t.blocks.forEach(x=>{const sp=siteTplSpec(x),k=sp.k,b=old.find(y=>y.k===k&&!used.has(y.id));if(b){used.add(b.id);b.hide=false;out.push(siteTplLay(b,sp))}else out.push(siteTplLay(siteBlockNew(k),sp))});
  const foot=out.find(b=>b.k==='foot');const rest=old.filter(b=>!used.has(b.id)).map(b=>Object.assign(b,{hide:true}));
  snap.blocks=foot?[...out.filter(b=>b!==foot),...rest,foot]:[...out,...rest];snap.tpl=t.id;snap.theme=Object.assign({},t.theme);return snap}
const siteSnapClone=s=>JSON.parse(JSON.stringify(s));
const siteSame=(a,b)=>!!a&&!!b&&JSON.stringify({...a,at:0,by:0})===JSON.stringify({...b,at:0,by:0});

/* ═════════════ Видно ли сайт посетителю (П2, П7) ═════════════ */
// Не опубликован, снят, организация заблокирована, подписка не оплачена больше 30 дней — «Страница не найдена» (одинаково для всех случаев);
// в первые 30 дней после «Оплачено до» сайт виден без «Написать нам» и «Кабинета клиента»
function siteState(){const s=ORG.site;if(!siteOn()||!s||!s.pub)return {vis:false,why:'nopub'};if(s.off)return {vis:false,why:'off'};
  const po=(DB.platformOrgs||[]).find(o=>o.self||o.id===ORG.id);if(po&&po.active===false)return {vis:false,why:'blocked'};
  if(typeof subClosed==='function'&&subClosed(ORG.id)){const sb=typeof subOf==='function'?subOf(ORG.id):null,to=sb&&sb.paidTo?sb.paidTo.slice(0,10):null,d=to?Math.round((Date.parse(TODAY)-Date.parse(to))/864e5):999;
    if(d>30)return {vis:false,why:'sub'};return {vis:true,noForms:true,why:'sub30',till:to?addDays(to,30):null}}
  return {vis:true,noForms:false}}
const siteStateT={nopub:'Не опубликован',off:'Снят с публикации',blocked:'Скрыт: организация заблокирована',sub:'Скрыт: подписка не оплачена',sub30:'Виден 30 дней после окончания подписки'};
const siteUrl=()=>'www.buhuchet.kg/'+ORG.slug;
// Смена адреса (П1): прежний адрес 90 дней ведёт на сайт по новому и не отдаётся другой организации; помним не больше 5 прежних адресов; ссылки контрагентов по старому адресу не открываются, как раньше
function siteSlugSet(sg,who){const o=ORG.slug;if(!o||o===sg)return;ORG.slug=sg;ORG.oldSlugs=(ORG.oldSlugs||[]).filter(x=>x.slug!==sg&&x.till>=TODAY);ORG.oldSlugs.push({slug:o,till:addDays(TODAY,90)});ORG.oldSlugs=ORG.oldSlugs.slice(-5);
  log('org','main',`Адрес сайта и страниц контрагентов: ${o} → ${sg}`,null,who?{who}:undefined);if(ORG.site&&ORG.site.pub)log('org','site',`Смена адреса сайта: ${o} → ${sg}; старый адрес ведёт на новый до ${fmtD(addDays(TODAY,90))}`,null,who?{who}:undefined)}
const siteViews30=s=>{s=s||ORG.site;if(!s)return 0;let n=0;for(let i=0;i<30;i++)n+=+(s.views||{})[addDays(TODAY,-i)]||0;return n};

/* ═════════════ Сборка страницы из блоков ═════════════ */
// mode: 'pub' — посетитель, 'edit' — редактор (тексты правятся прямо на странице), 'prev' — просмотр шаблона. Всё, что ввела организация, выводится как текст:
// своего кода и вставок нет; ролик и карта собираются платформой и грузятся только после нажатия посетителя
// Фото сотрудника для блока «Команда» (доработки 20.12.2026, П6): карточка из «Сотрудников» без своего фото берёт фото профиля
const stEmpPh=x=>{if(!x||!x.emp||x.profPh===false||typeof EMP==='undefined')return '';const e=EMP.find(z=>String(z.id)===String(x.emp));return e&&e.active!==false&&e.photo?e.photo:''};
const stPhoto=id=>id&&ORG.site?(ORG.site.photos||[]).find(p=>p.id===id):null;
function stPh(id,shape,cls=''){const p=stPhoto(id);if(!p)return '';const sh=shape||p.shape||'wide';
  return p.src?`<div class="st-img st-${sh} ${cls}"><img src="${p.src}" alt="${esc(p.alt||'')}" loading="lazy"></div>`:`<div class="st-img st-${sh} st-ph ${cls}" style="--h:${+p.hue||210}" role="img" aria-label="${esc(p.alt||p.name||'Фото')}">${ic('image')}${p.heic?'<span>HEIC</span>':''}</div>`}
function stT(o,b,path,tag,cls,ph){const v=stGet(b,path);const t=String(v==null?'':v);
  if(o.mode==='edit')return `<${tag} class="${cls}" contenteditable="true" spellcheck="true" data-se="${b.id}" data-sp="${path}" data-ph="${esc(ph||'')}">${esc(t)}</${tag}>`;
  return t?`<${tag} class="${cls}">${esc(t)}</${tag}>`:''}
const stGet=(b,path)=>path.split('.').reduce((a,k)=>a==null?a:a[k],b);
function stSet(b,path,v){const p=path.split('.');let o=b;for(let i=0;i<p.length-1;i++){o=o[p[i]];if(o==null)return}o[p[p.length-1]]=v}
// Меню шапки: блоки с заголовком, кроме шапки, первого экрана и подвала; mids у шапки — какие блоки отмечены (нет списка — первые шесть), скрытый блок в меню не попадает
const stMenuAll=snap=>snap.blocks.filter(b=>!['head','hero','foot'].includes(b.k)&&b.title);
const stMenu=snap=>{const h=snap.blocks.find(b=>b.k==='head'),m=h&&Array.isArray(h.mids)?h.mids:null;return m?stMenuAll(snap).filter(b=>!b.hide&&m.includes(b.id)):stMenuAll(snap).filter(b=>!b.hide).slice(0,6)};
function stBtn(b,snap,o,cls=''){const h=siteBtnHref(b,snap);if(!h||b.off)return '';const d=SITE_BTN[b.k],only=cls.includes('st-ico'),ext=/^https:/.test(h);
  // «Позвонить» на компьютере — номер и «Скопировать» (по нажатию), на телефоне — набор номера
  if(b.k==='call'&&o.mode==='pub')return `<button type="button" class="st-cb ${cls}" data-st-call="${esc(b.id)}" title="${esc(siteBtnCap(b))}">${ic(d.ic)}${only?'':`<span>${esc(siteBtnCap(b))}</span>`}</button>`;
  return `<a class="st-cb ${cls}" href="${o.mode==='pub'?esc(h):'#'}"${o.mode==='pub'&&ext?' target="_blank" rel="noopener noreferrer"':''} data-st-a title="${esc(siteBtnCap(b))}">${ic(d.ic)}${only?'':`<span>${esc(siteBtnCap(b))}</span>`}</a>`}
function stItems(o,b,arr,fn,addLbl){const l=(b.items||[]).map((x,i)=>fn(x,i)).join('');return l+(o.mode==='edit'&&addLbl?`<button type="button" class="st-add" data-st-add="${b.id}">${ic('plus','sm')}${addLbl}</button>`:'')}
// Значок пункта: в редакторе — кнопка выбора значка прямо на странице
const stIc=(o,b,i,name,def)=>{const n=name||def||'';if(o.mode==='edit')return `<button type="button" class="st-icb" data-st-ic="${b.id}|${i}" title="Выбрать значок">${n?ic(n):ic('plus','sm')}</button>`;return n?`<span class="st-icw">${ic(n)}</span>`:''};
// Точка на карте для «Контактов»: своя или из блока «Карта»
const sitePtOf=(snap,b)=>b&&b.pt||((snap.blocks||[]).find(x=>x.k==='map'&&x.pt)||{}).pt||null;
// Число из «150+» для счётчика: целая часть и хвост
const stNum=s=>{const m=String(s||'').match(/^(\D*)(\d[\d\s]*)(.*)$/);return m?{pre:m[1],n:+m[2].replace(/\s/g,''),post:m[3]}:null};
function stBlock(b,snap,o){const k=b.k,st=o.state||{},T_=(p,tag,cls,ph)=>stT(o,b,p,tag,cls,ph),style=snap.theme&&snap.theme.style||siteTpl(snap.tpl).style,noPh=style==='strict';
  const hic=b.ic?`<span class="st-hic">${ic(b.ic)}</span>`:'';
  const ttl=`<div class="st-ht">${hic}${T_('title','h2','st-h2','Заголовок блока')}</div>`;
  const btns=snap.btns.filter(x=>siteBtnShown(x,snap));
  switch(k){
  case 'head':{const nm=ORG.name||'',logo=ORG.logo?`<img src="${ORG.logo}" alt="" class="st-logo">`:`<span class="st-logo">${esc(initials(nm.replace(/^(ОсОО|ИП|ОАО|ЗАО)\s+/,'').replace(/[«»"]/g,'')))}</span>`;
    const menu=b.menu!==false?stMenu(snap).map(x=>`<a href="#" data-st-go="${x.id}">${esc(x.title)}</a>`).join(''):'';const hb=btns.filter(x=>x.head).slice(0,SITE_HEAD_BTN);
    const wr=snap.blocks.some(x=>x.k==='write'&&!x.hide),cta=b.cta&&wr?`<a href="#" class="st-cb st-cta st-hcta" data-st-write>${esc(b.ctaText||'Оставить заявку')}</a>`:'';
    const brand=b.logo!==false||b.name!==false?`<div class="st-brand">${b.logo!==false?logo:''}${b.name!==false?`<b>${esc(nm)}</b>`:''}</div>`:'';
    return `${brand}${menu?`<nav class="st-menu">${menu}</nav>`:''}<span class="st-grow"></span>${menu?`<button type="button" class="st-cb st-ico st-burger" data-st-burger aria-label="Меню" aria-expanded="false">${ic('menu')}</button>`:''}<div class="st-hb">${hb.map(x=>stBtn(x,snap,o,b.btnView==='txt'?'':'st-ico')).join('')}${cta}</div>`}
  case 'hero':{const ph=noPh?'':stPh(b.photo,'wide','st-hero-img');const bt=b.btn==='none'?'':b.btn==='call'?(btns.find(x=>x.k==='call'||x.k==='wa')?stBtn(btns.find(x=>x.k==='call'||x.k==='wa'),snap,o,'st-cta'):''):`<a href="#" class="st-cb st-cta" data-st-write>${esc(b.btnText||'Оставить заявку')}</a>`;
    return `<div class="st-hero-in"><div class="st-hero-t">${hic}${T_('title','h1','st-h1','Заголовок')}${T_('text','p','st-lead','Текст под заголовком')}${bt?`<div class="st-row">${bt}</div>`:''}</div>${ph}</div>`}
  case 'about':return `<div class="st-two${b.photo&&!noPh?'':' st-one'}"><div>${ttl}${T_('text','p','st-p','Расскажите о фирме')}</div>${noPh?'':stPh(b.photo,'',``)}</div>`;
  case 'adv':return `${ttl}<div class="st-grid3">${stItems(o,b,b.items,(x,i)=>`<div class="st-card" style="--i:${i}">${stIc(o,b,i,x.ic,'check')}${T_(`items.${i}.t`,'b','st-ct','Преимущество')}${T_(`items.${i}.d`,'p','st-p','Пояснение')}</div>`,'Добавить')}</div>`;
  case 'stats':return `${ttl}<div class="st-stats">${stItems(o,b,b.items,(x,i)=>{const nm=stNum(x.n);return `<div class="st-stat" style="--i:${i}">${stIc(o,b,i,x.ic,'')}${o.mode==='pub'&&nm?`<b class="st-num" data-st-cnt="${nm.n}" data-pre="${esc(nm.pre)}" data-post="${esc(nm.post)}">${esc(x.n)}</b>`:T_(`items.${i}.n`,'b','st-num','150+')}${T_(`items.${i}.t`,'span','st-muted','подпись')}</div>`},'Добавить число')}</div>`;
  case 'reviews':return `${ttl}<div class="st-grid3">${stItems(o,b,b.items,(x,i)=>`<figure class="st-card st-rev" style="--i:${i}"><span class="st-qm" aria-hidden="true">“</span>${T_(`items.${i}.text`,'blockquote','st-p','Текст отзыва')}${T_(`items.${i}.name`,'figcaption','st-muted','Имя клиента')}</figure>`,'Добавить отзыв')}</div>`;
  case 'faq':return `${ttl}<div class="st-faq">${stItems(o,b,b.items,(x,i)=>o.mode==='edit'?`<div class="st-q">${T_(`items.${i}.q`,'b','st-ct','Вопрос')}${T_(`items.${i}.a`,'p','st-p','Ответ')}</div>`:`<details class="st-q"><summary>${esc(x.q||'')}</summary><p class="st-p">${esc(x.a||'')}</p></details>`,'Добавить вопрос')}</div>`;
  case 'services':return `${ttl}<div class="st-grid3">${stItems(o,b,b.items,(x,i)=>`<div class="st-card" style="--i:${i}">${stIc(o,b,i,x.ic,'')}${T_(`items.${i}.name`,'b','st-ct','Услуга')}${T_(`items.${i}.desc`,'p','st-p','Описание')}${x.price||o.mode==='edit'?T_(`items.${i}.price`,'span','st-price','Цена — по желанию'):''}</div>`,'Добавить услугу')}</div>`;
  case 'prices':return `${ttl}<div class="st-prices">${stItems(o,b,b.items,(x,i)=>`<div class="st-pr">${T_(`items.${i}.name`,'span','','Услуга')}<i></i>${T_(`items.${i}.price`,'b','','Цена')}</div>`,'Добавить строку')}</div>${T_('note','p','st-muted','Примечание')}`;
  case 'team':return `${ttl}<div class="st-grid3 st-team">${stItems(o,b,b.items,(x,i)=>`<div class="st-card st-mem" style="--i:${i}">${noPh?'':x.photo&&stPhoto(x.photo)?stPh(x.photo,'square','st-ava'):stEmpPh(x)?`<div class="st-img st-square st-ava"><img src="${stEmpPh(x)}" alt="${esc(x.name||'')}" loading="lazy"></div>`:`<span class="st-ava st-ava0">${esc(initials(x.name||'?'))}</span>`}${T_(`items.${i}.name`,'b','st-ct','Имя и фамилия')}${T_(`items.${i}.role`,'span','st-muted','Должность')}</div>`,'Добавить человека')}</div>`;
  // «Наши клиенты» (доработки 20.12.2026, П7): до 10 карточек — логотип или фото, название, короткое описание
  case 'clients':return `${ttl}${b.sub||o.mode==='edit'?T_('sub','p','st-muted st-sub','Подзаголовок'):''}<div class="st-grid3 st-clients">${stItems(o,b,(b.items||[]).slice(0,SITE_CLI_MAX),(x,i)=>`<div class="st-card st-cli" style="--i:${i}">${noPh?'':x.logo&&stPhoto(x.logo)?stPh(x.logo,'square','st-cli-logo'):`<span class="st-cli-logo st-cli0">${esc(initials(x.name||'?'))}</span>`}<div class="st-cli-t">${T_(`items.${i}.name`,'b','st-ct','Название клиента')}${T_(`items.${i}.d`,'p','st-p','Короткое описание')}</div></div>`,(b.items||[]).length<SITE_CLI_MAX?'Добавить клиента':'')}</div>`;
  case 'gallery':{const ps=(b.photos||[]).filter(stPhoto);return `${ttl}${ps.length?`<div class="st-gal">${ps.map(id=>stPh(id,'square')).join('')}</div>`:o.mode==='edit'?`<p class="st-muted">Добавьте фото в настройках блока справа</p>`:''}`}
  case 'video':{const vs=(b.items||[]).filter(x=>siteYt(x.url));const one=vs.length===1;
    return `${ttl}${vs.length?`<div class="st-vids${one?' one':''}">${vs.map(x=>{const id=siteYt(x.url),pl=st.play&&st.play[b.id+'|'+id];
      return `<figure class="st-vid">${pl?`<div class="st-vf"><iframe src="${siteYtEmbed(id)}" title="${esc(x.cap||'Видео YouTube')}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`
        :`<button type="button" class="st-vf st-vcov" data-st-play="${b.id}|${id}" aria-label="Смотреть: ${esc(x.cap||'видео')}"><span class="st-vplay">▶</span><span class="st-vcap">${esc(x.cap||'Видео YouTube')}</span></button>`}${x.cap&&pl?`<figcaption class="st-muted">${esc(x.cap)}</figcaption>`:''}</figure>`}).join('')}</div>`:o.mode==='edit'?`<p class="st-muted">Вставьте ссылку на ролик YouTube в настройках блока справа</p>`:''}`}
  case 'map':{const a=siteMapAddr(b);
    const gis=siteGisUrl(b),pub=o.mode==='pub',href=u=>pub?esc(u):'#',tgt=pub?' target="_blank" rel="noopener noreferrer"':'';
    return `${ttl}<p class="st-addr">${ic('pin')}<span>${esc(a||'Адрес не указан')}</span></p><div class="st-row">${gis?`<a class="st-cb" href="${href(gis)}"${tgt} data-st-a>${ic('pin')}<span>Открыть в 2ГИС</span></a>`:''}${b.pt||b.gis?`<a class="st-cb" href="${href(siteRouteUrl(b))}"${tgt} data-st-a>${ic('right')}<span>Маршрут</span></a>`:''}${a?`<button type="button" class="st-cb" data-st-copy="${esc(a)}">${ic('copy')}<span>Скопировать адрес</span></button>`:''}</div>
      ${b.pt?stMapHtml(b.pt,{mode:o.mode,label:a}):o.mode==='edit'?`<p class="st-muted">Укажите место на карте в настройках блока справа</p>`:''}`}
  case 'contacts':{const mb=snap.blocks.find(x=>x.k==='map')||{own:false},a=siteMapAddr(mb),m=snap.blocks.find(x=>x.k==='map'&&!x.hide),gis=a?siteGisUrl(m||{own:false,pt:b.pt}):'',pt=sitePtOf(snap,b);
    const map=b.map!==false?(pt?stMapHtml(pt,{mode:o.mode,label:a}):o.mode==='edit'?`<p class="st-muted">${ic('pin','sm')} Укажите место на карте в настройках блока справа — карта появится здесь</p>`:''):'';
    return `${ttl}<div class="st-cont${map&&pt?' st-cont-m':''}"><div class="st-cont-t">${a?`<a class="st-addr st-addr-a" href="${o.mode==='pub'&&gis?esc(gis):'#'}"${o.mode==='pub'?' target="_blank" rel="noopener noreferrer"':''} data-st-a>${ic('pin')}<span>${esc(a)}</span></a>`:''}<div class="st-addr st-hours">${ic('clock')}${T_('hours','span','','Часы работы')}</div>
      <div class="st-row st-btns${b.iconsOnly?' st-only':''}">${btns.map(x=>stBtn(x,snap,o,b.iconsOnly?'st-ico':'')).join('')||(o.mode==='edit'?'<span class="st-muted">Добавьте кнопки связи в настройках справа</span>':'')}</div></div>${map}</div>`}
  case 'write':{const off=o.noForms||(ORG.site&&ORG.site.wrOff);if(off&&o.mode==='pub')return '';
    return `${ttl}${T_('text','p','st-p','Пояснение')}<div class="st-row">${b.lead!==false?`<button type="button" class="st-cb st-cta" data-st-form="lead">${ic('send')}<span>Оставить заявку</span></button>`:''}${b.q!==false?`<button type="button" class="st-cb" data-st-form="q">${ic('help')}<span>Задать вопрос</span></button>`:''}</div>
      ${feat('cppage')?`<p class="st-muted st-hint">Вы уже клиент? Откройте «Кабинет клиента»</p>`:''}${off?`<p class="st-muted">${ic('lock','sm')} Блок скрыт на сайте${ORG.site&&ORG.site.wrOff?': выключен администратором платформы':' на время, пока подписка не оплачена'}</p>`:''}`}
  case 'cab':{if(!feat('cppage'))return o.mode==='edit'?`${ttl}<p class="st-muted">${ic('lock','sm')} Блок виден, когда включена «Страница контрагента по ссылке»</p>`:'';if(o.noForms&&o.mode==='pub')return '';
    return `${ttl}${T_('text','p','st-p','Пояснение')}<form class="st-cab" data-st-cab autocomplete="off"><input class="st-inp mono" name="inn" inputmode="numeric" maxlength="14" placeholder="ИНН из 14 цифр" aria-label="ИНН"><button type="submit" class="st-cb st-cta">${ic('key')}<span>Открыть</span></button></form><p class="st-err" data-st-cab-err hidden></p>`}
  case 'foot':{const ib=b.icons!==false?btns.map(x=>stBtn(x,snap,o,'st-ico st-sm')).join(''):'';return `<div class="st-foot-in">${ib?`<div class="st-row">${ib}</div>`:''}${T_('text','p','st-muted','Своя строка подвала, например часы работы')}</div>`}
  }return ''}
const stSecCls=b=>({head:'st-head',hero:'st-hero',foot:'st-foot'}[b.k]||'st-sec');
// Ряды сетки: блоки идут подряд, пока сумма ширин ≤ 12; блок на весь ряд — свой ряд на всю ширину страницы
function stRows(blocks){const rows=[];let cur=null;
  blocks.forEach(b=>{const w=stW(b);if(w>=12){rows.push({full:true,bs:[b]});cur=null;return}
    if(cur&&cur.sum+w<=12&&cur.bs.length<SITE_ROW_MAX){cur.bs.push(b);cur.sum+=w}else{cur={full:false,bs:[b],sum:w};rows.push(cur)}});return rows}
// Ручки редактора: перетащить блок, ширина (правый край), высота (нижний край)
function stEdCtl(b,o){if(o.mode!=='edit'||SITE_FIXED.includes(b.k))return '';const d=SITE_BL[b.k],w=stW(b),wl=(SITE_W.find(x=>x[0]===w)||[0,w+'/12'])[1];
  return `<div class="st-ectl"><button type="button" class="st-grip" data-st-drag="${b.id}" title="Перетащите блок: выше, ниже или вбок — встать рядом">${ic('grip','sm')}<span>${esc(d[1])}</span></button><span class="st-wl">${esc(wl)}${b.h?` · ${b.h} px`:''}</span></div>
    <span class="st-rz st-rzr" data-st-rz="w" data-id="${b.id}" title="Тяните, чтобы изменить ширину" aria-hidden="true"></span><span class="st-rz st-rzb" data-st-rz="h" data-id="${b.id}" title="Тяните, чтобы изменить высоту; двойное нажатие — авто" aria-hidden="true"></span>`}
function stSec(b,snap,o,cell,rowBg){const inner=stBlock(b,snap,o);if(!inner&&o.mode!=='edit')return '';
  const bg=b.bg||(cell?'':rowBg),zone=['accent','grad','dark'].includes(bg)?' st-z':'',an=o.mode==='pub'||o.anim?siteAnimOf(snap.theme,b):'none';
  const stl=[cell?`grid-column:span ${stW(b)}`:'',b.h?`--mh:${Math.min(SITE_H_MAX,Math.max(SITE_H_MIN,+b.h))}px`:''].filter(Boolean).join(';');
  const dup=o.mode==='edit'&&siteOneHas({blocks:snap.blocks.slice(0,snap.blocks.indexOf(b))},b.k);
  const deco=b.k==='hero'?'<span class="st-deco" aria-hidden="true"><i></i><i></i><i></i></span>':'';
  const cls=`st-b ${stSecCls(b)} st-k-${b.k}${cell?' st-cell':''}${bg?' st-bg-'+bg:''}${zone}${b.h?' st-hh':''}${an!=='none'&&!SITE_FIXED.includes(b.k)?' st-av st-a-'+an:''}${b.hide?' st-hid':''}${o.sel===b.id?' st-on':''}${b.k==='head'&&b.sticky===false?' st-nostick':''}${dup?' st-dup':''}`;
  return `<section class="${cls}" data-sb="${b.id}" id="sb-${b.id}"${stl?` style="${stl}"`:''}>${deco}${o.mode==='edit'&&b.hide?`<span class="st-hidl">${ic('eyeoff','sm')}Скрыт: посетители не видят</span>`:''}${dup?`<span class="st-dupl">${ic('alert','sm')}Такой блок уже есть — оставьте один</span>`:''}${stEdCtl(b,o)}${cell?inner:`<div class="st-in">${inner}</div>`}</section>`}
// Страница целиком; o.mobile — узкая колонка для просмотра «Телефон»; o.anim — показать анимации в редакторе
function stHtml(snap,o={}){const th=snap.theme||{},tp=siteTpl(snap.tpl),style=th.style||tp.style||'std',mode=siteModeOf(th);
  const blocks=snap.blocks.filter(b=>o.mode==='edit'?true:!b.hide);let alt=0;
  const body=stRows(blocks).map(r=>{const b0=r.bs[0],fx=SITE_FIXED.includes(b0.k)||b0.k==='hero';const rowBg=fx?'':(alt++%2?'soft':'');
    if(r.full)return stSec(b0,snap,o,false,rowBg);
    const cells=r.bs.map(b=>stSec(b,snap,o,true,rowBg)).join('');return cells?`<div class="st-gr${rowBg?' st-bg-'+rowBg:''}"><div class="st-in st-g12">${cells}</div></div>`:''}).join('');
  const an=o.mode==='pub'||o.anim;
  return `<div class="st-wrap${o.mobile?' st-mob':''}"><div class="st st-s-${esc(style)} st-m-${mode} st-f-${esc(th.font||'inter')} st-r-${esc(th.radius||'m')}${o.mode==='edit'?' st-edit':''}${o.mode==='prev'?' st-prev':''}${an?' st-anim':''}" style="--sa:${/^#[0-9a-f]{6}$/i.test(th.accent||'')?th.accent:'#2563eb'}">${body}
    <footer class="st-plat"><span>Сайт организации ${esc(ORG.name)} создан на Buhuchet.kg</span><button type="button" class="st-lnk" data-st-report>Пожаловаться</button></footer></div></div>`}
// Анимации появления и счётчики: блок проявляется, когда доходит до экрана; при «меньше движения» — сразу на месте
function stAnimMount(root,scroller){const els=$$('.st-anim .st-av',root),nums=$$('[data-st-cnt]',root);const rm=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cnt=el=>{if(el._c)return;el._c=1;const n=+el.dataset.stCnt,pre=el.dataset.pre||'',post=el.dataset.post||'';if(rm||!n){el.textContent=pre+n.toLocaleString('ru-RU')+post;return}const t0=performance.now(),D=1200;
    const f=t=>{const k=Math.min(1,(t-t0)/D),v=Math.round(n*(1-Math.pow(1-k,3)));el.textContent=pre+v.toLocaleString('ru-RU')+post;if(k<1)requestAnimationFrame(f)};requestAnimationFrame(f)};
  if(rm||typeof IntersectionObserver!=='function'){els.forEach(e=>e.classList.add('st-vis'));nums.forEach(cnt);return}
  const io=new IntersectionObserver(es=>es.forEach(e=>{if(!e.isIntersecting)return;e.target.classList.add('st-vis');$$('[data-st-cnt]',e.target).forEach(cnt);io.unobserve(e.target)}),{root:scroller||null,threshold:.12});
  els.forEach(e=>io.observe(e));nums.filter(n=>!n.closest('.st-av')).forEach(cnt)}
// Чего не хватает перед публикацией (окно проверки, П3): нет кнопок связи, пустые блоки
function siteProblems(snap){const out=[],vis=snap.blocks.filter(b=>!b.hide);
  if(!snap.btns.some(b=>siteBtnShown(b,snap)))out.push('Нет кнопок связи: посетитель не сможет позвонить или написать');
  snap.btns.forEach(b=>{if(!b.off&&siteBtnErr(b))out.push(`Кнопка «${siteBtnCap(b)}»: ${siteBtnErr(b)}`)});
  vis.forEach(b=>{const n=SITE_BL[b.k][1];
    if(['adv','reviews','faq','services','prices','team','stats','clients'].includes(b.k)&&!(b.items||[]).length)out.push(`Пустой блок «${n}»`);
    if(b.k==='clients'&&(b.items||[]).some(x=>!String(x.name||'').trim()))out.push('«Наши клиенты»: у карточки нет названия');
    if(b.k==='gallery'&&!(b.photos||[]).filter(stPhoto).length)out.push('Пустой блок «Фотогалерея»');
    if(b.k==='video'&&!(b.items||[]).filter(x=>siteYt(x.url)).length)out.push('Пустой блок «Видео»');
    if(b.k==='map'&&!siteMapAddr(b))out.push('Блок «Карта»: нет адреса');
    if(b.k==='cab'&&!feat('cppage'))out.push('Блок «Кабинет клиента» не покажется: выключена «Страница контрагента по ссылке»')});
  return out}
