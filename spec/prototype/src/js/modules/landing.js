'use strict';
// Лендинг buhuchet.kg для гостей (ТЗ «Лендинг — buhuchet.kg для гостей», решение заказчика 01.11.2026)
/* ═════════════ Лендинг ═════════════ */
// В прототипе открывается поверх программы по адресу #landing и ссылкой «О платформе» на экране входа. Все тексты — группа «Лендинг» в «Локализации» (Админка)
const LAND={open:false,docs:null,back:'',title0:'',test:false,netErr:false,sent:null,sentLead:null,menu:false,dlg:null,io:null,vis:{},obs:[],ro:null,tm:[],raf:0,fxN:0,intro:false};
const LT=(k,v)=>{const x=L10N.find(y=>y.key===k);let t=x?x.ru:'';if(v)Object.entries(v).forEach(([a,b])=>{t=t.split('{'+a+'}').join(b)});return t};
const LE=(k,v)=>esc(LT(k,v));
const landRM=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
// #landing/lead — сразу к форме заявки (так «Оставить заявку» из демо-организации открывает лендинг). В демо-версии для сайта лендинга нет: переход на страницу сайта
function landRoute(){const h=location.hash;if(h!=='#landing'&&h!=='#landing/lead')return false;if(DEMO.build){location.replace(BU_DEMO.site);return true}
  if(DEMO.on)demoOff();landShow();if(h==='#landing/lead'){history.replaceState(history.state,'','#landing');setTimeout(()=>landGo('lead',!LAND.sent),60)}return true}
function landShow(){let el=$('#land');if(!el){el=document.createElement('div');el.id='land';el.className='land';el.setAttribute('role','dialog');el.setAttribute('aria-modal','true');el.setAttribute('aria-label','Лендинг buhuchet.kg');document.body.append(el)}
  const fresh=!LAND.open;if(fresh){LAND.back=S.mod?'#'+S.mod+(S.tab?'.'+S.tab:''):'#home';LAND.title0=document.title;LAND.sent=null;LAND.docs=null}
  LAND.open=true;el.hidden=false;document.body.classList.add('land-on');document.title=LT('land.title');if(fresh)buIntro();landDraw()}
// Тема лендинга — та же, что в программе: по умолчанию светлая, кнопка меняет её волной и запоминает (setTheme в ui/shell.js)
function landThemeToggle(b){setTheme(effTheme()==='dark'?'light':'dark',b)}
function landHide(){const el=$('#land');if(el)el.hidden=true;document.body.classList.remove('land-on');if(LAND.open)document.title=LAND.title0;LAND.open=false;LAND.menu=false;if(LAND.dlg)LAND.dlg.close(true);if(LAND.io){LAND.io.disconnect();LAND.io=null}landFxStop()}
function landClose(){const b=LAND.back||'#home';landHide();if(location.hash!==b)location.hash=b;else route()}
// «Войти» открывает страницу входа; после входа — рабочая страница
function landLogin(){const b=LAND.back||'#home';landHide();history.replaceState(history.state,'',b);showLogin()}
// Числа полосы цифр — из справочников платформы, а не вручную
const landNums=()=>({types:RT.filter(t=>t.active!==false).length,regimes:DICT.regimes.items.filter(x=>x.active).length});
function landContacts(){const ph=LT('land.c.phone').trim(),tg=LT('land.c.tg').trim(),em=LT('land.c.email').trim();const out=[];
  // Пустой контакт на странице не показывается
  if(ph)out.push(`<a href="tel:${esc(ph.replace(/[^\d+]/g,''))}">${ic('phone')}<span>${esc(ph)}</span></a>`);
  if(tg)out.push(`<a href="https://t.me/${esc(tg.replace(/^@/,''))}" target="_blank" rel="noopener">${ic('tg')}<span>${esc(tg)}</span></a>`);
  if(em)out.push(`<a href="mailto:${esc(em)}">${ic('mail')}<span>${esc(em)}</span></a>`);return out}

// Цена для лендинга: за клиента в месяц, скидки за срок и первый месяц — из действующих «Цен и реквизитов» платформы, в текстах и на рисунках чисел вручную нет
function landPrice(){const p=DB.ref.subPrices||{},cp=+p.cp||0,first=+p.first||0,step=+p.step||10,ks=(DB.ref.subKinds||[]).filter(k=>k.active!==false).sort((a,b)=>a.months-b.months).map(k=>({name:k.name,months:k.months,disc:+k.disc||0,v:cp*(100-(+k.disc||0))/100}));
  return {цена:fmtM(cp,false),шаг:step,первый:first,первая:fmtM(cp*(100-first)/100,false),'первый месяц':first===50?'за полцены':`со скидкой ${first} %`,скидка:Math.max(0,...ks.map(k=>k.disc)),пример:Math.round(step*2.5),пакет:step*3,cp,step,kinds:ks}}

/* «Как это выглядит» — строки и числа окна программы по demoDB.json (выдуманные контрагенты и суммы) */
// Доработки 22.12.2026, П2: демо-данные сначала приводятся к сегодняшнему дню (demoCalm, demo.js) — почти всё сдано, видны две просрочки и ближайшие сроки
let LAND_DEMO=null;
function landDemo(){if(LAND_DEMO&&LAND_DEMO.day===TODAY)return LAND_DEMO;const src=DBSRC.demo.db||{},d=demoCalm({contractors:src.contractors||[],employees:src.employees||[],reports:structuredClone(src.reports||[]),moneyOps:[],history:[]},{late:2}),cps=Object.fromEntries((d.contractors||[]).map(c=>[c.id,c])),emp=Object.fromEntries((d.employees||[]).map(e=>[e.id,e]));
  const reps=(d.reports||[]).filter(r=>r.status!=='Не требуется'&&!r.superseded&&cps[r.cp]&&T[r.t]);const open=reps.filter(r=>OPEN.has(r.status)).sort((a,b)=>a.due<b.due?-1:1);
  // Картинка — у сроков рядом с сегодняшним днём: просрочка за последний месяц, ближайшие сроки, сдано за месяц
  const wk=addDays(TODAY,7),m0=addDays(TODAY,-30),late=open.filter(r=>r.due<TODAY&&r.due>=m0),next=open.filter(r=>r.due>=TODAY);
  // В строках картинки: одна просрочка, три ближайших срока и два недавно сданных
  const sent=reps.filter(r=>r.status==='Сдан'&&(r.subDate||'')>=m0&&r.due<=TODAY).sort((a,b)=>a.due<b.due?1:-1),uniq=(a,n)=>{const s=new Set();return a.filter(r=>!s.has(r.cp)&&s.add(r.cp)).slice(0,n)};
  return LAND_DEMO={day:TODAY,cps,emp,reps,rows:[...late.slice(-1),...uniq(next,3),...uniq(sent,2)],over:late.length,week:next.filter(r=>r.due<=wk).length,done:reps.filter(r=>r.status==='Сдан'&&(r.subDate||'')>=m0&&(r.subDate||'')<=TODAY).length}}

/* ═════════════ Страница ═════════════ */
// Состав и вид — итоговый макет, который заказчик утвердил 23.12.2026: пять плакатов, «Было и стало», спираль отчётов, числа, кому подходит, возможности, как это выглядит, цена, как начать,
// безопасность, герб, отзыв, вопросы, заявка и регистрация. Рисунки — landing-art.js, движение — landing-fx.js, стили — landing-page.css (классы lx-)
const LX_SB=['hsl(202 45% 80%)','hsl(10 62% 82%)','hsl(42 78% 78%)','hsl(152 30% 78%)'];
// Порядок функций: шесть главных (решение заказчика 18.11.2026), остальные — в «Все функции»
const LAND_FTOP=[1,2,13,4,6,8],LAND_FREST=[15,16,3,5,7,10,18,14,19,9,17,11,12];
const landBtns=()=>`<div class="lx-btns"><button type="button" class="lx-btn" data-lp-lead>${LE('land.btn.lead')}</button><button type="button" class="lx-btn lx-alt" data-lp-demo>${LE('land.btn.demo')}</button></div>`;
const lxTile=(art,i)=>`<div class="lx-tile"${i==null?'':` style="--sb:${LX_SB[i%4]}"`}>${art}</div>`;
// Заголовок плаката по словам: слова встают по одному, программа экранного чтения читает его целиком
const lxWords=(tag,t)=>`<${tag} aria-label="${esc(t)}">${t.split(' ').map((w,i)=>`<span class="lx-w" aria-hidden="true" style="--i:${i}">${esc(w)}</span>`).join(' ')}</${tag}>`;
function landPosters(P){const coin=landArt('p',4).replace('{монета}',LE('land.p5.aria',P)).replace('{цена}',P.цена).replace('{первая}',P.первая).replace('{первый}',P.первый),art=[0,1,2,3].map(i=>landArt('p',i)).concat(coin);
  return `<div class="lx-ps${P.первый?'':' lx-nofirst'}">${[1,2,3,4,5].map((n,i)=>{const d=LE(`land.p${n}.d`,P)+(n===5&&P.первый?' '+LE('land.p5.first',P):'');
    return `<section class="lx-${'abcde'[i]}"${i?'':' id="lp-hero"'}><div class="lx-wrap lx-pw"><div>${lxWords(i?'h2':'h1',LT(`land.p${n}.t`,P))}<p>${d}</p>${n===1||n===5?landBtns():''}</div>${art[i]}</div></section>`}).join('')}</div>`}
// «Было и стало»: стол с бумажками и готовый список под ползунком (выдуманные фирмы, часть картинки), ниже — четыре карточки
function landChange(){const pill=(c,t)=>`<span class="lx-pill lx-${c}">${t}</span>`,td=(r)=>`<tr>${r.map(([t,c])=>`<td${c?' class="lx-r"':''}>${t}</td>`).join('')}</tr>`,note=(c,s,t)=>`<div class="lx-p lx-${c}" style="${s}">${t}</div>`;
  return `<section class="lx-ba" id="lp-change"><div class="lx-wrap"><h2>${LE('land.change.title')}</h2></div>
    <div class="lx-st" id="lx-st"><div class="lx-side lx-now" aria-hidden="true"><div class="lx-box"><div class="lx-msg lx-card"><b>Через 3 дня срок</b>НДС, «Нур Логистик»</div><ul class="lx-list lx-card"><li>НДС, «Ала-Тоо Трейд»${pill('g','Сдан')}</li><li>Соцфонд, «Альфа»${pill('g','Сдан')}</li><li>НДС, «Нур Логистик»${pill('y','Через 3 дня')}</li><li>НсП, «Стройсервис»${pill('r','Просрочен')}</li></ul></div><b class="lx-tag">${LE('land.change.now')}</b></div>
    <div class="lx-side lx-was" aria-hidden="true"><div class="lx-box"><div class="lx-p lx-sheet" style="left:17%;top:14%;transform:rotate(-4deg)"><table>${[[['Клиент'],['НДС'],['СФ'],['НсП']],[['Ала-Тоо'],['ок'],['?'],['нет',1]],[['Нур Лог.'],['???',1],['ок'],['ок']],[['Стройс.'],['ок'],['когда',1],['?']],[['Альфа'],['?'],['ок'],['ок']]].map(td).join('')}</table></div>
    ${note('y','left:4%;top:9%;width:132px;transform:rotate(-8deg)','НДС до 25!!!')}${note('k','left:6%;top:50%;width:140px;transform:rotate(6deg)','Позвонить Нурлану, сдал?')}${note('g','left:28%;top:62%;width:138px;transform:rotate(-5deg)','Чек от «Альфа» где-то в телефоне')}${note('y','left:58%;top:50%;width:132px;transform:rotate(9deg)','Соцфонд спросить у Айгуль')}${note('k','left:64%;top:12%;width:126px;transform:rotate(4deg)','Кто платил налог?')}<div class="lx-cup" style="left:82%;top:40%"></div></div><b class="lx-tag">${LE('land.change.was')}</b></div>
    <div class="lx-line"><svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="32" fill="var(--b-blue)"/><path d="M24 22L14 32l10 10M40 22l10 10-10 10" stroke="#fff" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg></div><input type="range" id="lx-rg0" min="0" max="100" value="50" aria-label="${LE('land.change.aria')}"></div>
    <div class="lx-wrap"><div class="lx-ch4">${[1,2,3,4].map((n,i)=>`<div class="lx-card lx-cg" style="--dl:${-.9*i}s;--sb:${LX_SB[i]}"><div class="lx-tile">${landArt('chg',i)}<span class="lx-tg lx-tg1" aria-hidden="true">${LE('land.change.was')}</span><span class="lx-tg lx-tg2" aria-hidden="true">${LE('land.change.now')}</span></div><p class="lx-cw"><span class="lx-vh">${LE('land.change.was')}: </span>${LE(`land.change.${n}.a`)}</p><p class="lx-cn2"><span class="lx-vh">${LE('land.change.now')}: </span>${LE(`land.change.${n}.b`)}</p></div>`).join('')}</div></div></section>`}
// Спираль отчётов: точки ставит landFxSpiral
const landSpiral=()=>{const lg=LT('land.sp.legend').split('|');
  return `<section class="lx-wrap lx-spi" id="lp-reports"><div><h2>${LE('land.sp.title')}</h2><p class="lx-sub">${LE('land.sp.sub')}</p><div class="lx-lg">${['g','r','y',''].map((c,i)=>`<span class="lx-pill${c?' lx-'+c:''}">${esc((lg[i]||'').trim())}</span>`).join('')}</div></div><div class="lx-pic"><svg id="lx-sp" viewBox="68 78 464 464" tabindex="0" role="slider" aria-label="${LE('land.sp.aria')}" aria-valuemin="1" aria-valuemax="74"></svg><p class="lx-cap lx-card" id="lx-cap"></p></div></section>`};
// Число барабанами, как в счётчике: каждая цифра прокручивается до своей
const lxReel=n=>`<b class="lx-reel" role="text" aria-label="${n}">${[...String(n)].map((d,c)=>`<span aria-hidden="true"><i style="--n:${9+3*c};--c:${c}">${Array.from({length:10+3*c},(_,j)=>`<em>${(+d+j)%10}</em>`).join('')}</i></span>`).join('')}</b>`;
const landStats=N=>`<section class="lx-n8" aria-label="${LE('land.stats.aria')}"><div class="lx-wrap lx-n8g">${[[lxReel(N.types),'types'],[lxReel(N.regimes),'regimes'],[`<b>${LE('land.stats.remind.n')}</b>`,'remind'],[`<b>${LE('land.stats.cal.n')}</b>`,'cal']].map(([b,k],i)=>`<div class="lx-nm lx-card">${lxTile(landArt('num',i),i)}<div>${b}<p>${LE('land.stats.'+k)}</p></div></div>`).join('')}</div></section>`;
const landSec=(id,h,body)=>`<section class="lx-wrap lx-sec" id="lp-${id}"><h2>${LE(h)}</h2>${body}</section>`;
const landBand=(id,h,body)=>`<section class="lx-band" id="lp-${id}"><div class="lx-wrap"><h2>${LE(h)}</h2>${body}</div></section>`;
const landWho=()=>landSec('who','land.who.title',`<div class="lx-g3 lx-whg">${[1,2,3].map((n,i)=>`<div class="lx-card lx-wh lx-w${i}">${lxTile(landArt('who',i))}<b>${LE(`land.who.${n}.t`)}</b><p>${LE(`land.who.${n}.d`)}</p></div>`).join('')}</div>`);
// Список функций слева, сцена выбранной функции справа; на телефоне сцена — внутри раскрытой строки
const lxScene=i=>landArt('fe',i).replace('class="lx-art2','class="lx-art2 lx-scn');
const landFeatBox=(ns,from,id)=>`<div class="lx-fx2"><div class="lx-f6"${id?` id="${id}"`:''}>${ns.map((n,i)=>`<details class="lx-ac"${id?'':` style="--sb:${LX_SB[i%4]}"`}${i?'':' open'}><summary><span class="lx-fi">${lpFeatIco(n-1)}</span>${LE(`land.feat.${n}.t`)}</summary><p>${LE(`land.feat.${n}.d`)}</p><div class="lx-mst" aria-hidden="true">${landArt('fe',from+i)}</div></details>`).join('')}</div><div class="lx-stg" aria-hidden="true">${ns.map((_,i)=>lxScene(from+i)).join('')}</div></div>`;
const landFeat=()=>landBand('features','land.feat.title',`${landFeatBox(LAND_FTOP,0,'lx-f6')}<details class="lx-more"><summary>${LE('land.feat.all',{число:LAND_FREST.length})}</summary>${landFeatBox(LAND_FREST,LAND_FTOP.length)}</details>`);
// Окно «Отчёты»: просроченный, два ближайших и сданный — из демо-организации; вид строки по этапу отчёта: 1 — к сдаче, 2 — в работе, 3 — сдан
const lxStage=(n,t)=>`<span class="lx-s lx-${['k','b','g'][n-1]}">${[1,2,3].map(k=>`<i${k<=n?' class="lx-on"':''}></i>`).join('')}${esc(t)}</span>`;
function landLook(D,LV){const kind=r=>r.status==='Сдан'?'g':r.due<TODAY?'r':'y',of=k=>D.rows.filter(r=>kind(r)===k),rows=[];
  // Фирмы в строках по возможности разные
  [['r',1],['y',2],['g',1]].forEach(([k,n])=>{for(let i=0;i<n;i++){const a=of(k).filter(r=>!rows.includes(r)),r=a.find(r=>!rows.some(x=>x.cp===r.cp))||a[0];if(r)rows.push(r)}});
  const chip=(k,t,n)=>`<button type="button" class="lx-${k}" data-f="${k}" aria-pressed="false">${t}<b>${n}</b></button>`;
  return landSec('look','land.shots.title',`<div class="lx-desk" id="lx-desk"><i class="lx-fo lx-f1"></i><i class="lx-fo lx-f2"></i><i class="lx-fo lx-f3"></i><div class="lx-win lx-app lx-card" id="lx-app"><div class="lx-wt">${logoSvg()}${esc((BIZ.find(b=>b.id==='reports')||{}).title||'')}</div>
    <div class="lx-wb"><div class="lx-pl">${chip('r','Просрочено',D.over)}${chip('y','На этой неделе',D.week)}${chip('g','Сдано за 30 дней',D.done)}</div><div class="lx-tb"><div class="lx-row lx-h"><span>Контрагент</span><span>Вид отчёта</span><span>Срок сдачи</span><span>Статус</span></div>${rows.map((r,i)=>{const k=kind(r);return `<div class="lx-row${k==='r'?' lx-r':''}" data-k="${k}" style="--d:${i}"><b>${esc(D.cps[r.cp].name)}</b><span class="lx-t">${esc(T[r.t].short)}</span><span class="lx-d">${fmtD(r.due)}</span>${lxStage(k==='g'?3:r.status==='В работе'?2:1,r.status)}</div>`}).join('')}</div></div></div>
    <div class="lx-tst" id="lx-tst" aria-hidden="true">${ic('tg')}<span></span></div>${landArt('cur')}</div>${LV.length?`<div class="lx-vids">${LV.map(v=>`<button type="button" class="lx-card lx-vid" data-lp-vid="${esc(v.id)}"><i><svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 1l13 8-13 8z"/></svg></i><span>${esc(v.t)}<small>${vidT(v.dur)}</small></span></button>`).join('')}</div>`:''}`)}
// Цена: столбики монет по срокам оплаты (20 монет — полная цена) и подсчёт на свою фирму; считает landFxPrice
function landPriceSec(P){const y=j=>150-6*j,stack=(k,n)=>{const q=Math.max(1,Math.round(20*(100-k.disc)/100));
    return `<button type="button" class="lx-ct" data-i="${n}" aria-pressed="${!n}"><b>${fmtM(k.v,false)} <small>сом</small></b><svg viewBox="0 0 80 164" aria-hidden="true">${q<20?`<path class="lx-gh" d="M8 ${y(q-1)}V${y(19)}a32 9 0 0 1 64 0V${y(q-1)}M8 ${y(19)}a32 9 0 0 0 64 0"/>`:''}${Array.from({length:q},(_,j)=>`<ellipse class="lx-c" style="--i:${j};--n:${n}" cx="40" cy="${y(j)}" rx="32" ry="9" fill="${j%2?'var(--b-yellow)':'hsl(38 75% 42%)'}"/>`).join('')}</svg><span>${esc(k.name)}</span><em>${k.disc?`−${k.disc} %`:'&nbsp;'}</em></button>`};
  return landSec('price','land.price.title',`<div class="lx-prc"><div class="lx-card"><p class="lx-big"><span id="lx-bigp">${P.цена}</span> <small>сом</small></p><p class="lx-k">${LE('land.price.unit')}</p><ul class="lx-ck2">${['first','all','pack'].filter(k=>k!=='first'||P.первый).map(k=>`<li>${ic('check')}<span>${LE('land.price.'+k,P)}</span></li>`).join('')}</ul></div>
    ${P.kinds.length?`<div class="lx-card lx-trs"><h3>${LE('land.price.terms')}</h3><div class="lx-cts2" role="group" aria-label="${LE('land.price.aria')}" style="--q:${P.kinds.length}">${P.kinds.map(stack).join('')}</div></div>
    <div class="lx-card lx-calc"><label for="lx-cln">${LE('land.calc.q')} <b id="lx-cl">${P.пример}</b></label><input type="range" id="lx-cln" min="1" max="150" value="${P.пример}"><div class="lx-sum"><p><b id="lx-s1"></b><span id="lx-s2"></span></p><p class="lx-g" id="lx-sv"></p></div></div>`:''}</div>`)}
const landStart=()=>landBand('start','land.start.title',`${landArt('way')}<ol class="lx-steps lx-s7">${[1,2,3,4].map((n,i)=>`<li class="lx-card" style="--k:${i}">${lxTile(landArt('st',i))}<b>${LE(`land.start.${n}.t`)}</b><span>${LE(`land.start.${n}.d`)}</span></li>`).join('')}</ol>`);
// Безопасность: пять уровней — пять слоёв щита
const landSecu=()=>{const c=[['var(--b-blue)',1],['var(--b-yellow)'],['var(--b-red)'],['var(--b-green)',1],['hsl(21 75% 62%)']];
  return `<section class="lx-wrap lx-sec" id="lp-security"><div class="lx-sq8"><div><h2>${LE('land.sec.title')}</h2><p class="lx-sub">${LE('land.sec.short')}</p><ol class="lx-lvl" id="lx-lvl">${c.map(([x,l],i)=>`<li><button type="button" aria-pressed="${!i}"><i style="--c:${x};--ct:${l?'hsl(36 38% 98%)':'hsl(31 45% 20%)'}">${i+1}</i><span>${LE(`land.sec.${i+1}`)}</span></button></li>`).join('')}</ol></div><div class="lx-tile" id="lx-shl" style="--sb:${LX_SB[0]}">${landArt('shield')}</div></div></section>`};
const landEmbSec=()=>`<section class="lx-wrap lx-sec" id="lp-emb"><div class="lx-emb lx-e9" id="lx-e9"><div>${landEmblem()}</div><div><h2>${LE('land.emb.title')}</h2><ul>${[1,2,3].map((n,i)=>`<li><button type="button" aria-pressed="false">${landArt('sym',i)}<span><b>${LE(`land.emb.${n}.t`)}</b><span>${LE(`land.emb.${n}.d`)}</span></span></button></li>`).join('')}</ul></div></div></section>`;
// Отзыв фирмы, которая уже работает в программе (доработки 22.12.2026, П12): пока текст отзыва в «Локализации» пустой, блока на странице нет
const landTrust=()=>LT('land.trust.quote').trim()?landSec('trust','land.trust.title',`<figure class="lx-card lx-quote"><blockquote>${LE('land.trust.quote')}</blockquote>${LT('land.trust.who').trim()?`<figcaption>${LE('land.trust.who')}</figcaption>`:''}</figure>`):'';
const landFaq=P=>`<section class="lx-wrap lx-sec" id="lp-faq"><div class="lx-fq8"><div class="lx-fqa"><h2>${LE('land.faq.title')}</h2><div class="lx-tile" id="lx-fqt" style="--sb:${LX_SB[1]}">${landArt('faq')}</div></div><div class="lx-fql">${[1,8,9,2,3,4,5,6,7].map((n,i)=>`<details class="lx-ac"${i?'':' open'}><summary><i class="lx-q" aria-hidden="true"><b>?</b><b>!</b></i>${LE(`land.faq.${n}.q`)}</summary><p>${LE(`land.faq.${n}.a`,P)}</p></details>`).join('')}</div></div></section>`;
// Короткая заявка — окном поверх страницы; «Зарегистрироваться» раскрывает полную форму на месте. Контакты — между ними
const landLeadSec=cont=>`<section class="lx-last lx-l8" id="lp-lead"><div class="lx-wrap"><div class="lx-ban" style="--sb:${LX_SB[2]}"><div><h2>${LE('land.lead.title')}</h2><p class="lx-sub">${LE('land.lead.sub')}</p>${landBtns()}</div>${landArt('lead')}</div>${cont.length?`<div class="lx-cts" aria-label="${LE('land.c.title')}" role="group">${cont.join('')}</div>`:''}
    <div class="lx-ban lx-b2" id="lp-register" style="--sb:${LX_SB[0]}"><div><h2>${LE('land.reg.title')}</h2><p class="lx-sub">${LE('land.reg.sub')}</p><button type="button" class="lx-btn" data-lp-reg aria-expanded="false" aria-controls="lx-rgw">${LE('land.btn.reg')}</button></div>${landArt('reg')}</div><div class="lx-rgw" id="lx-rgw"><div inert><div id="lx-rgb"></div></div></div></div></section>`;
function landDraw(){const el=$('#land');if(!el||!LAND.open)return;const D=landDemo(),N=landNums(),P=landPrice(),cont=landContacts();
  const nav=[['features','land.nav.features'],['price','land.nav.price'],['start','land.nav.start'],['security','land.nav.security'],['faq','land.nav.faq']].map(([id,k])=>`<button type="button" data-lp-go="${id}">${LE(k)}</button>`).join('');
  const bar=`<div class="pub-bar land-bar"><span class="pub-proto">${ic('eye','sm')}<span>Прототип: страница, которую гость видит на buhuchet.kg без входа</span></span><span class="pub-url">${ic('lock','sm')}<span class="mono">${LAND.test?'test.buhuchet.kg':'buhuchet.kg'}</span></span><label class="lp-pt"><input type="checkbox" id="lp-test" ${LAND.test?'checked':''}>Тестовый стенд</label><label class="lp-pt"><input type="checkbox" id="lp-net" ${LAND.netErr?'checked':''}>Нет связи при отправке</label><button type="button" class="btn sm" id="lp-intro-r">${ic('play','sm')}Заставка</button><button type="button" class="btn sm" id="land-x">${ic('x','sm')}${S.loggedIn===false?'Вернуться ко входу':'Вернуться в программу'}</button></div>`;
  const head=`<header class="lp-head"><div class="lp-wrap lp-head-in"><button type="button" class="lp-logo" data-lp-top aria-label="Buhuchet.kg — в начало страницы">${landLogo()}<span><span class="lp-bn">Buhuchet.kg</span><span class="lp-bs">${LE('land.brand.sub')}</span></span></button>
    <nav class="lp-nav" aria-label="Разделы страницы">${nav}</nav><div class="lp-head-r"><button type="button" class="linkbtn lp-demo-l lp-hide-m" data-lp-demo>${LE('land.nav.demo')}</button><button type="button" class="icon-btn lp-theme" data-lp-theme aria-label="${LE('land.btn.theme')}" title="${LE('land.btn.theme')}">${ic(effTheme()==='dark'?'sun':'moon')}</button><button type="button" class="btn" data-lp-login>${LE('land.btn.login')}</button><button type="button" class="btn cta lp-hide-m" data-lp-lead>${LE('land.btn.lead')}</button><button type="button" class="icon-btn lp-burger" data-lp-menu aria-expanded="${LAND.menu}" aria-controls="lp-menu" aria-label="${LE('land.btn.menu')}">${ic(LAND.menu?'x':'menu')}</button></div></div>
    <div class="lp-menu" id="lp-menu" ${LAND.menu?'':'hidden'}><nav aria-label="Разделы страницы">${nav}</nav><button type="button" class="btn cta" data-lp-lead>${LE('land.btn.lead')}</button><button type="button" class="btn" data-lp-demo>${LE('land.btn.demo')}</button></div></header>`;
  const foot=`<footer class="lp-foot"><div class="lp-wrap lp-foot-in"><span><b>${LE('land.foot.name')}</b><br>${LE('land.foot.copy',{год:TODAY.slice(0,4)})}${LT('land.foot.ver')?` · <span class="lp-ver">${LE('land.foot.ver',{версия:PROTO_VER.split(' ')[0].replace(/^v/,'')})}</span>`:''}</span>${cont.length?`<span class="lp-foot-l">${cont.join('')}</span>`:''}<span class="lp-foot-l"><button type="button" class="linkbtn" data-lp-login>${LE('land.btn.login')}</button><button type="button" class="linkbtn" data-lp-consent>${LE('land.consent.title')}</button><button type="button" class="linkbtn" data-lp-privacy>${LE('land.privacy.link')}</button></span></div></footer>`;
  const fab=`<div class="lp-fab" id="lp-fab" hidden><button type="button" class="btn cta" data-lp-lead>${LE('land.btn.lead')}</button></div>`;
  el.innerHTML=bar+landBgSp()+`<div class="land-page" id="land-page">${LAND.test?`<div class="lp-test">${LE('land.test')}</div>`:''}${head}<main class="lx">${landPosters(P)}${landChange()}${landSpiral()}${landStats(N)}${landWho()}${landFeat()}${landLook(D,vidLand())}${landPriceSec(P)}${landStart()}${landSecu()}${landEmbSec()}${landTrust()}${landFaq(P)}${landLeadSec(cont)}</main>${foot}${fab}</div>`;
  landBind(el)}
// Что в рамке заявки: второй шаг (документы), «Спасибо!» или короткая форма
const landDocsLead=()=>LAND.docs?LEADS.find(x=>x.id===LAND.docs&&!x.org)||null:null;
const landBoxHtml=()=>{const d=landDocsLead();return d?ldStepHtml(d):LAND.sent?landOkHtml():landFormHtml()};
// Доработки 22.12.2026, П6: первый шаг — только имя, телефон, сколько клиентов и согласие; документы фирмы — вторым шагом (ldStepHtml, lead-docs.js), когда человек решил подключаться
const landFormHtml=()=>{const opts=LT('land.f.size.opts').split('|').map(s=>s.trim()).filter(Boolean);
  return `<form class="lp-form" id="lp-form" novalidate autocomplete="on">${fld(LE('land.f.name'),inp('lf-name','','autocomplete="name" maxlength="120"'),{req:true,id:'lf-name'})}${fld(LE('land.f.phone'),phoneInput('lf-phone',null),{req:true,id:'lf-phone'})}${fld(LE('land.f.size'),sel('lf-size',[['',LT('land.f.size.ph')],...opts.map(o=>[o,o])],''),{req:true,id:'lf-size',full:true})}
    <div class="lp-hp" aria-hidden="true"><label for="lf-site">Сайт</label><input id="lf-site" tabindex="-1" autocomplete="off"></div>
    <div class="fld lp-check-f" data-f="lf-ok"><label class="lp-check"><input type="checkbox" id="lf-ok"><span>${LE('land.f.consent.a')} <button type="button" class="linkbtn" data-lp-consent style="display:inline;padding:0">${LE('land.f.consent.b')}</button></span></label><div class="err" hidden></div></div>
    <div class="note bad" id="lf-msg" role="alert" hidden></div><div class="lp-send"><button type="submit" class="btn cta lp-lg" id="lf-send">${LE('land.f.send')}</button></div></form>`};
const LP_STAMP='<svg class="lp-stamp" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><circle cx="32" cy="32" r="29"/><circle class="i" cx="32" cy="32" r="23"/><path class="k" d="M21 33l7 7 15-16"/></svg>';
// После отправки: «Спасибо!», «Подключить Telegram» и — для тех, кто уже решил, — «Приложить документы»; поле-ловушка заполнено — только «Спасибо!»
const landOkHtml=()=>{const o=LAND.sentLead&&LEADS.find(x=>x.id===LAND.sentLead);if(o&&leadHasDocs(o))return ldOkHtml(o);
  return `<div class="lp-ok lp-ok-tg" role="status">${LP_STAMP}<div class="lp-ok-b"><span>${LE('land.ok',{телефон:LAND.sent})}</span>${o?`<div class="lp-cta-row">${leadTgIs(o)?'':`<button type="button" class="btn cta" data-lp-tg="${esc(o.id)}">${ic('tg','sm')}${LE('land.btn.tg')}</button>`}<button type="button" class="btn" data-lp-docs="${esc(o.id)}">${ic('clip','sm')}${LE('land.btn.docs')}</button></div><span class="hint">${LE('land.ok.docs.later')}</span>`:''}</div></div>`};
// «Оставить заявку» открывает окно с короткой формой поверх страницы (решение заказчика 23.12.2026); там же — второй шаг с документами и «Спасибо!»
function landLeadOpen(){if(LAND.menu){LAND.menu=false;landMenuSync()}const d=landDocsLead();if(d)landRegClose();if(LAND.dlg&&!LAND.dlg.closed)return LAND.dlg.draw();
  LAND.dlg=openModal({size:d?'mid':'',noMax:true,render:()=>{const s=landDocsLead();return {title:LE(s?'land.docs.title':'land.lead.title'),sub:LAND.sent&&!s?'':LE(s?'land.docs.sub':'land.lead.sub'),body:`<div id="lp-fbox">${landBoxHtml()}</div>`,mount(el){$('#lp-fbox',el).onclick=landFormTap;landFormBind(el)}}},onClose(){LAND.dlg=null;LAND.docs=null}})}
// Кнопки внутри форм заявки: текст согласия и «Приложить документы»
function landFormTap(e){const b=e.target.closest('[data-lp-consent],[data-lp-docs]');if(!b)return;e.preventDefault();if(b.dataset.lpDocs!=null)landDocsStep(b.dataset.lpDocs);else landConsent()}
function landGo(id){if(id==='lead')return landLeadOpen();const t=$('#lp-'+id);if(!t)return;if(LAND.menu){LAND.menu=false;landMenuSync()}t.scrollIntoView({behavior:landRM()?'auto':'smooth',block:'start'})}
function landMenuSync(){const el=$('#land');if(!el)return;const m=$('#lp-menu',el),b=$('[data-lp-menu]',el);if(m)m.hidden=!LAND.menu;if(b){b.setAttribute('aria-expanded',LAND.menu);b.innerHTML=ic(LAND.menu?'x':'menu')}}
// «Конфиденциальность» в подвале (доработки 08.12.2026, П6): короткая страница только о Google Диске; в продукте — открытая страница buhuchet.kg/privacy
const LAND_PRIV=['p1','p2','p3','p4','p5','p6','p7'];
function landPrivacy(){openModal({size:'mid',render:()=>({title:LE('land.privacy.title'),sub:LE('land.privacy.sub'),body:LAND_PRIV.filter(k=>LT('land.privacy.'+k)).map(k=>{const t=LT('land.privacy.'+k),i=t.indexOf('. ');const h=t.slice(0,i+1),r=t.slice(i+2);return `<p style="margin:0 0 10px;line-height:1.55"><b>${esc(h)}</b> ${esc(r)}</p>`}).join(''),foot:'<button class="btn cta" data-close>Понятно</button>'})})}
function landConsent(){openModal({render:()=>({title:LE('land.consent.title'),body:`<p style="margin:0;line-height:1.55">${LE('land.consent.text')}</p>${LT('land.consent.docs')?`<p style="margin:10px 0 0;line-height:1.55">${LE('land.consent.docs')}</p>`:''}`,foot:'<button class="btn cta" data-close>Понятно</button>'})})}
function landBind(el){const page=$('#land-page',el);
  $('#land-x',el).onclick=landClose;
  $('#lp-test',el).onchange=e=>{LAND.test=e.target.checked;const top=page.scrollTop;landDraw();$('#land-page').scrollTop=top};
  $('#lp-net',el).onchange=e=>{LAND.netErr=e.target.checked};
  $('#lp-intro-r',el).onclick=()=>{$('#land-page',el).scrollTop=0;buIntro(true);landDraw()};
  page.onclick=e=>{const b=e.target.closest('[data-lp-go],[data-lp-lead],[data-lp-login],[data-lp-top],[data-lp-menu],[data-lp-consent],[data-lp-demo],[data-lp-theme],[data-lp-vid],[data-lp-privacy],[data-lp-docs],[data-lp-reg]');if(!b)return;const d=b.dataset;
    if(d.lpDocs!=null)return landDocsStep(d.lpDocs);
    if(d.lpPrivacy!=null)return landPrivacy();
    if(d.lpVid)return vidOpen(d.lpVid,{guest:true});
    if(d.lpDemo!=null)return demoOpen();if(d.lpTheme!=null)return landThemeToggle(b);if(d.lpReg!=null)return landRegToggle();
    if(d.lpGo)return landGo(d.lpGo);if(d.lpLead!=null)return landLeadOpen();if(d.lpLogin!=null)return landLogin();if(d.lpConsent!=null){e.preventDefault();return landConsent()}
    if(d.lpTop!=null){if(LAND.menu){LAND.menu=false;landMenuSync()}return page.scrollTo({top:0,behavior:landRM()?'auto':'smooth'})}
    if(d.lpMenu!=null){LAND.menu=!LAND.menu;return landMenuSync()}};
  el.onkeydown=e=>{if(e.key==='Escape'&&LAND.menu){LAND.menu=false;landMenuSync();const b=$('[data-lp-menu]',el);if(b)b.focus()}};
  // На телефоне после первого экрана внизу закреплена «Оставить заявку»; над блоком «Оставить заявку» она скрывается
  if(LAND.io)LAND.io.disconnect();LAND.vis={'lp-hero':true,'lp-lead':false};const fab=$('#lp-fab',el);
  if('IntersectionObserver' in window){LAND.io=new IntersectionObserver(en=>{en.forEach(x=>LAND.vis[x.target.id]=x.isIntersecting);fab.hidden=LAND.vis['lp-hero']||LAND.vis['lp-lead']},{root:page,threshold:0});['lp-hero','lp-lead'].forEach(id=>LAND.io.observe($('#'+id,el)))}
  landFx(el)}
// Второй шаг заявки: документы фирмы. Открывается кнопкой после отправки и по ссылке, которую администратор платформы отправил заявителю
function landDocsStep(id){const o=LEADS.find(x=>x.id===id);if(!o)return;LAND.docs=o.org||leadHasDocs(o)?null:id;if(!LAND.docs){LAND.sentLead=id;LAND.sent=fmtPhone(o.phone)}
  if(LAND.dlg&&!LAND.dlg.closed&&LAND.docs){const m=LAND.dlg;LAND.dlg=null;m.o.onClose=null;m.close(true)}landLeadOpen()}
function landFormBind(el){const f=$('#lp-form',el);if(!f)return ldStepBind(el);bindPhone(f,'lf-phone');
  const clr=id=>()=>setErr(f,id,'');['lf-name','lf-phone'].forEach(id=>{const i=$('#'+id,f);if(i)i.addEventListener('input',clr(id))});$('#lf-size',f).onchange=clr('lf-size');$('#lf-ok',f).onchange=clr('lf-ok');
  f.onsubmit=e=>{e.preventDefault();const btn=$('#lf-send',f);if(btn.disabled)return;const msg=$('#lf-msg',f);msg.hidden=true;
    const v={name:val(f,'lf-name'),size:val(f,'lf-size')};const p=readPhone(f,'lf-phone');
    const ok=[setErr(f,'lf-name',v.name?'':LT('land.e.name')),setErr(f,'lf-phone',p.ok?'':LT('land.e.phone',{цифр:p.need})),setErr(f,'lf-size',v.size?'':LT('land.e.size')),setErr(f,'lf-ok',$('#lf-ok',f).checked?'':LT('land.e.consent'))];
    if(!ok.every(Boolean)){const b=f.querySelector('.fld.bad input,.fld.bad select,.fld.bad button');if(b)b.focus();return}
    v.phone=p.ph;const trap=!!$('#lf-site',f).value;
    btn.disabled=true;btn.textContent=LT('land.f.sending');
    // Отправка заявки — единственный запрос лендинга к серверу; в прототипе — пауза и запись в TemDB
    setTimeout(()=>{if(!LAND.open||!f.isConnected)return;
      if(LAND.netErr){btn.disabled=false;btn.textContent=LT('land.f.send');msg.hidden=false;msg.innerHTML=ic('alert','sm')+`<span>${LE('land.e.net')}</span>`;return}
      // Поле-ловушка заполнено (так делают боты): заявка не сохраняется, ответ — обычное «Спасибо!»
      const o=trap?null:leadAdd(v);LAND.sent=fmtPhone(v.phone);LAND.sentLead=o?(o.dup?o.lead:o).id:null;if(LAND.dlg&&!LAND.dlg.closed)LAND.dlg.draw();
      if(o)leadTgPreview(o.dup?o.lead:o,!!o.dup)},700)}}
// Новая заявка: повтор с тем же телефоном в течение суток новой не создаётся — отметка в истории первой заявки
function leadAdd(v){const day=Date.now()-24*36e5,at=nowStamp();const dup=LEADS.find(x=>x.phone&&x.phone.digits===v.phone.digits&&stAt(x.at)>=day);
  if(dup){if(v.size&&v.size!==dup.size)dup.size=v.size;leadLog(dup,'Повторная заявка с того же телефона','guest');leadNotify();dbSoon();return {dup:true,lead:dup}}
  const id='L'+(Math.max(0,...LEADS.map(x=>+String(x.id).slice(1)||0))+1);
  // Название фирмы, форма, ИНН и документы появляются вторым шагом (leadDocsAdd, lead-docs.js)
  const o={id,at,name:v.name,firm:'',phone:v.phone,size:v.size,tg:'',note:'',status:'Новая',org:null,adminNote:'',hist:[{at,who:'guest',what:'Заявка с сайта'+(LAND.test?' (тестовый стенд)':'')}],_cb:'guest',_ca:at,_ub:'guest',_ua:at};
  LEADS.unshift(o);leadNotify();dbSoon();return o}
// Сообщение администраторам платформы в Telegram в прототипе показывается окном предпросмотра: чат бота с кнопками «Взять в работу», «Отклонить», «Открыть в Админке» (поток Т, задача Т6 — admin/tg-leads.js)
function leadTgPreview(o,rep){leadTgDlg(o,rep)}
function landToAdmin(){landHide();const lg=$('#login');if(lg)lg.remove();S.loggedIn=true;if(S.me!=='admin')switchUser('admin');go('orgs','leads')}

/* ═════════════ «Зарегистрироваться» — полная заявка сразу (решение заказчика 23.12.2026) ═════════════ */
// Для тех, кто уже решил: форма организации, документы, данные фирмы и контакты одной формой. Поля документов и их разбор — те же, что на втором шаге (lead-docs.js);
// в прототипе заявка попадает в Админку → «Организации» → «Заявки», наружу ничего не уходит
const landRegHtml=()=>{const opts=LT('land.f.size.opts').split('|').map(s=>s.trim()).filter(Boolean);
  return `<form class="lp-form" id="lp-reg" novalidate autocomplete="on">${ldTopHtml()}${fld(`${LE('land.f.firm')} ${ldFirmMark()}`,inp('lf-firm','','autocomplete="organization" maxlength="160"'),{req:true,id:'lf-firm'})}${ldRegHtml()}
    ${fld(LE('land.f.name'),inp('lr-name','','autocomplete="name" maxlength="120"'),{req:true,id:'lr-name'})}${fld(LE('land.f.phone'),phoneInput('lr-phone',null),{req:true,id:'lr-phone'})}${fld(LE('land.f.size'),sel('lr-size',[['',LT('land.f.size.ph')],...opts.map(o=>[o,o])],''),{req:true,id:'lr-size'})}${fld(LE('land.f.tg'),inp('lr-tg','',`maxlength="64" placeholder="${LE('land.f.tg.ph')}"`),{id:'lr-tg'})}
    ${fld(LE('land.f.note'),'<textarea class="inp" id="lr-note" maxlength="1000"></textarea>',{id:'lr-note',full:true})}
    <div class="lp-hp" aria-hidden="true"><label for="lr-site">Сайт</label><input id="lr-site" tabindex="-1" autocomplete="off"></div>
    <div class="fld lp-check-f" data-f="lr-ok"><label class="lp-check"><input type="checkbox" id="lr-ok"><span>${LE('land.f.consent.a')} <button type="button" class="linkbtn" data-lp-consent style="display:inline;padding:0">${LE('land.f.consent.b')}</button></span></label><div class="err" hidden></div></div>
    <div class="note bad" id="lf-msg" role="alert" hidden></div><div class="note lp-tgline full">${ic('tg')}<span>${LE('land.f.tgline')}</span></div><div class="lp-send"><button type="submit" class="btn cta lp-lg" id="lr-send">${LE('land.f.send')}</button></div></form>`};
function landRegSync(on){const w=$('#lx-rgw'),b=$('[data-lp-reg]');if(!w||!b)return;w.classList.toggle('lx-op',on);w.firstElementChild.inert=!on;b.setAttribute('aria-expanded',on);b.textContent=LT(on?'land.btn.reg.x':'land.btn.reg')}
// Поля документов в форме и на втором шаге одни и те же: открылся второй шаг — форма регистрации сворачивается и очищается
function landRegClose(){const x=$('#lx-rgb');if(x&&x.innerHTML){landRegSync(false);x.innerHTML='';ldReset()}}
// Короткая заявка уже отправлена — имя, телефон и число клиентов переходят в полную форму; то, что человек уже ввёл сам, не меняем
function landRegFill(x){const f=$('#lp-reg',x),o=f&&LEADS.find(l=>l.id===(LAND.docs||LAND.sentLead));if(!o)return;const n=$('#lr-name',f),z=$('#lr-size',f),p=$('#lr-phone',f);
  if(n&&!n.value)n.value=o.name||'';if(z&&!z.value&&o.size&&[...z.options].some(q=>q.value===o.size))z.value=o.size;
  if(p&&!p.value&&o.phone){p.closest('[data-f]').outerHTML=fld(`${LE('land.f.phone')}`,phoneInput('lr-phone',o.phone),{req:true,id:'lr-phone'});bindPhone(f,'lr-phone');$('#lr-phone',f).addEventListener('input',()=>setErr(f,'lr-phone',''))}}
function landRegToggle(){const w=$('#lx-rgw'),x=$('#lx-rgb');if(!w)return;const on=!w.classList.contains('lx-op');
  if(on&&!x.innerHTML){x.innerHTML=landRegHtml();landRegBind(x)}if(on)landRegFill(x);landRegSync(on);
  if(on)LAND.tm.push(setTimeout(()=>w.scrollIntoView({behavior:landRM()?'auto':'smooth',block:'start'}),landRM()?0:320))}
function landRegBind(x){const f=$('#lp-reg',x);ldReset();ldBind(f);bindPhone(f,'lr-phone');
  ['lr-name','lr-phone'].forEach(id=>$('#'+id,f).addEventListener('input',()=>setErr(f,id,'')));$('#lr-size',f).onchange=()=>setErr(f,'lr-size','');$('#lr-ok',f).onchange=()=>setErr(f,'lr-ok','');
  f.onsubmit=e=>{e.preventDefault();const btn=$('#lr-send',f);if(btn.disabled)return;const msg=$('#lf-msg',f);msg.hidden=true;const p=readPhone(f,'lr-phone'),v={name:val(f,'lr-name'),size:val(f,'lr-size')},firm=val(f,'lf-firm'),dv=ldCheck(f);
    const ok=[dv.ok,setErr(f,'lf-firm',firm?'':LT('land.e.firm')),setErr(f,'lr-name',v.name?'':LT('land.e.name')),setErr(f,'lr-phone',p.ok?'':LT('land.e.phone',{цифр:p.need})),setErr(f,'lr-size',v.size?'':LT('land.e.size')),setErr(f,'lr-ok',$('#lr-ok',f).checked?'':LT('land.e.consent'))];
    if(!ok.every(Boolean)){const b=f.querySelector('.fld.bad input,.fld.bad select,.fld.bad button');if(b)b.focus();return}
    const say=(i,k)=>{msg.hidden=false;msg.innerHTML=ic(i,'sm')+`<span>${LE(k)}</span>`};
    if(LD.busy)return say('hourglass','land.e.busy');
    v.phone=p.ph;const trap=!!$('#lr-site',f).value,tg=val(f,'lr-tg'),note=val(f,'lr-note');btn.disabled=true;btn.textContent=LT('land.f.sending');
    setTimeout(()=>{if(!LAND.open||!f.isConnected)return;if(LAND.netErr){btn.disabled=false;btn.textContent=LT('land.f.send');return say('alert','land.e.net')}
      LAND.sent=fmtPhone(v.phone);
      // Поле-ловушка заполнено (так делают боты): заявка не сохраняется, ответ — обычное «Спасибо!»
      if(trap){LAND.sentLead=null;x.innerHTML=landOkHtml();return}
      // Тот же телефон в течение суток — документы прикладываются к первой заявке
      const r=leadAdd(v),o=r.dup?r.lead:r;if(tg)o.tg=tg;if(note)o.note=note;leadDocsAdd(o,Object.assign(dv.v,{firm}));LAND.sentLead=o.id;ldReset();x.innerHTML=landOkHtml();x.scrollIntoView({behavior:landRM()?'auto':'smooth',block:'center'});leadTgPreview(o,!!r.dup)},700)}}
