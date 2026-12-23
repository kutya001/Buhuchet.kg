'use strict';
// Движение лендинга: заставка, спираль логотипа на фоне, появление блоков и живые рисунки (решение заказчика 23.12.2026). Разметка — landing.js, рисунки — landing-art.js, стили — landing-page.css

/* ═════════════ Значки и герб ═════════════ */
// Значки функций, по номеру функции (land.feat.N)
const LP_FI=[
  '<rect x="9.5" y="2.5" width="11" height="14" rx="2"/><rect x="6.5" y="5" width="11" height="14" rx="2"/><g><rect x="3.5" y="7.5" width="11" height="14" rx="2"/><path d="M6.5 12h5M6.5 15h5M6.5 18h3"/></g>',
  '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17"/><path d="M8 3v4M16 3v4"/><path d="M7.5 13.6h.01M12 13.6h.01M16.5 13.6h.01M7.5 17.1h.01M12 17.1h.01"/><rect x="14.6" y="15.2" width="3.8" height="3.8" rx="1.1"/>',
  '<path d="M3.5 6h10M3.5 11h5M3.5 16h6"/><g><circle cx="15" cy="13.5" r="4.3"/><path d="M18.1 16.6l3.1 3.1"/><path d="M13.2 13.6l1.3 1.3 2.3-2.6"/></g>',
  '<path d="M3 21l3.5-3.5M3.5 15.5l2-2M8.5 20.5l2-2"/><g><path d="M21 3L3.5 9.6l6.9 3.6 3.6 6.9Z"/><path d="M21 3L10.4 13.2"/></g>',
  '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><path d="M5.4 7.1l1.3 1.3 2.3-2.6"/><path d="M13.5 7h7"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><path d="M5.4 17.1l1.3 1.3 2.3-2.6"/><path d="M13.5 17h5"/>',
  '<path d="M3.5 18.2v-3.4M16.5 18.2v-3.4"/><ellipse cx="10" cy="18.2" rx="6.5" ry="2.4"/><ellipse cx="10" cy="14.8" rx="6.5" ry="2.4"/><g><path d="M3.5 14.8v-3.4M16.5 14.8v-3.4"/><ellipse cx="10" cy="11.4" rx="6.5" ry="2.4"/></g><path d="M19.2 3.2v4.2M17.1 5.3h4.2"/>',
  '<svg x="0" y="5.5" width="24" height="18.5" viewBox="0 5.5 24 18.5"><g><path d="M7 3v16.6l1.7-1.3 1.6 1.3 1.7-1.3 1.7 1.3 1.6-1.3 1.7 1.3V3"/><path d="M9.8 9.6h4.4M9.8 12.6h4.4M9.8 15.4h2.6"/></g></svg><path d="M3.5 5.5h17"/>',
  '<g><rect x="3" y="4.5" width="18" height="15.5" rx="2.5"/><path d="M3 9h18"/><path d="M6 6.8h.01M8.6 6.8h.01"/></g><circle cx="7.5" cy="14.5" r="1.3"/><circle cx="10.5" cy="14.5" r="1.3"/><circle cx="13.5" cy="14.5" r="1.3"/><circle cx="16.5" cy="14.5" r="1.3"/>',
  '<path d="M3.5 3.5v17h17"/><path d="M8 17.5v-3"/><path d="M12.5 17.5v-6"/><path d="M17 17.5v-9.5"/>',
  '<path d="M3.5 18.5V6A1.5 1.5 0 0 1 5 4.5h4l2 2.5h8A1.5 1.5 0 0 1 20.5 8.5V12"/><g><rect x="7.8" y="8.6" width="8.4" height="9" rx="1.2"/><path d="M10 11.2h4"/></g><path d="M3.5 13h17l-.9 5.8a1.5 1.5 0 0 1-1.5 1.2H5.9a1.5 1.5 0 0 1-1.5-1.2Z"/>',
  '<rect x="3" y="4" width="12" height="6.5" rx="3.25"/><circle cx="11.75" cy="7.25" r="1.9"/><path d="M18 7.25h3"/><rect x="3" y="13.5" width="12" height="6.5" rx="3.25"/><circle cx="6.25" cy="16.75" r="1.9"/><path d="M18 16.75h3"/>',
  '<g><path d="M6.5 11.6v4.4c1.6 1.4 3.4 2.1 5.5 2.1s3.9-.7 5.5-2.1v-4.4"/><path d="M2.5 9.5L12 5l9.5 4.5L12 14Z"/><path d="M21.5 9.5v5.5"/></g>',
  '<g><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.6 2.1H4.4Z"/><path d="M10 20.6a2.1 2.1 0 0 0 4 0"/></g><circle cx="18" cy="5.2" r="2.7"/>',
  '<rect x="3.5" y="2.5" width="12.5" height="17" rx="2"/><path d="M6.5 7h6.5M6.5 10.2h6.5M6.5 13.4h3.5"/><g><circle cx="16" cy="16" r="3.7"/><path d="M18.7 18.7l2.6 2.6"/></g>',
  // Доработки 20.12.2026, П9: 15 — на странице сайта появляются блоки, 16 — письмо с сайта и точка-уведомление, 17 — столбики дашборда, 18 — из папки поднимается подпапка, 19 — в календаре отмечаются дни
  '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 8.5h18"/><path d="M5.6 6.3h.01M7.9 6.3h.01"/><rect x="6" y="11" width="12" height="3.2" rx="1"/><rect x="6" y="15.6" width="7" height="2.4" rx="1"/>',
  '<rect x="3" y="6" width="16" height="12" rx="2"/><path d="M3.4 6.8l7.6 6 7.6-6"/><circle cx="19.2" cy="5.6" r="2.7"/>',
  '<rect x="3" y="3.5" width="18" height="17" rx="2.5"/><path d="M3 9h18"/><path d="M7.5 17.5v-3"/><path d="M12 17.5v-5.5"/><path d="M16.5 17.5v-4.2"/>',
  '<path d="M3 15.5V5.5A1.5 1.5 0 0 1 4.5 4h3.6l1.6 2h5.8"/><path d="M5.5 8v9.5h3"/><g><path d="M9 19V11.2a1.2 1.2 0 0 1 1.2-1.2h3.3l1.4 1.7h4.9a1.2 1.2 0 0 1 1.2 1.2V19a1.2 1.2 0 0 1-1.2 1.2h-9.6A1.2 1.2 0 0 1 9 19Z"/></g>',
  '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/><circle cx="8" cy="14.2" r="1.3"/><circle cx="12" cy="14.2" r="1.3"/><path d="M14.6 15.6l1.4 1.4 2.6-2.9"/>'];
const lpFeatIco=n=>`<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${LP_FI[n]||''}</svg>`;
// Герб бухгалтерской профессии: солнце — учёт освещает дела, весы — баланс, кривая Бернулли (логарифмическая спираль) — учёт вечен; девиз «Science · Conscience · Indépendance».
// Спираль логотипа — тоже кривая Бернулли; она же на фоне страницы (landBgSp) и поворачивается при прокрутке. Без «уменьшить движение» всё нарисовано сразу и стоит на месте
const lpMask=(id)=>`<defs><mask id="${id}" maskUnits="userSpaceOnUse" x="-4" y="6" width="76" height="62"><path class="lp-draw" d="${LOGO_SVG.cl}" pathLength="1"/></mask></defs>`;
const lpLogoBody=(id,lc='')=>`${lpMask(id)}<path class="lg-sp" mask="url(#${id})" d="${LOGO_SVG.sp}"/><g class="lp-lg-b ${lc}"><path class="lg-l" transform="${LOGO_SVG.b[0]}" d="${LOGO_SVG.b[1]}"/></g><g class="lp-lg-u ${lc}"><path class="lg-l" transform="${LOGO_SVG.u[0]}" d="${LOGO_SVG.u[1]}"/></g>`;
const landLogo=()=>`<svg class="logo lp-logo-a" viewBox="${LOGO_SVG.vb}" aria-hidden="true" focusable="false">${lpLogoBody('lp-lgm')}</svg>`;
// Спираль Бернулли (логарифмическая, r=R·e^(−b·φ)) одной линией — от центра наружу; внешний конец справа, с коротким росчерком. t — число витков, k — знаков после запятой
function lpSpi(cx,cy,R,t=2.6,b=.2,k=1){const n=Math.round(t*14),F=t*2*Math.PI,p=[];for(let j=0;j<=n;j++){const f=F*(1-j/n)-.55,r=R*Math.exp(-b*f);p.push([cx+r*Math.cos(-f),cy+r*Math.sin(-f)])}
  const f=q=>q[0].toFixed(k)+' '+q[1].toFixed(k);let d='M'+f(p[0]);
  for(let i=0;i<n;i++){const a0=p[Math.max(0,i-1)],a1=p[i],a2=p[i+1],a3=p[Math.min(n,i+2)];d+='C'+f([a1[0]+(a2[0]-a0[0])/6,a1[1]+(a2[1]-a0[1])/6])+' '+f([a2[0]-(a3[0]-a1[0])/6,a2[1]-(a3[1]-a1[1])/6])+' '+f(a2)}return d}
// Круглый герб: кольцо с девизом (сверху по-французски, снизу по-русски), в поле солнце, весы с чашами «Дебет» и «Кредит», под ними — спираль Бернулли
function landEmblem(){const r=(i,l)=>{const a=i*Math.PI/6,x=Math.sin(a),y=-Math.cos(a);return `M${(150+x*21).toFixed(1)} ${(78+y*21).toFixed(1)}L${(150+x*l).toFixed(1)} ${(78+y*l).toFixed(1)}`};
  const L=lpSpi(146,235,30);
  const pan=(x,k,lab)=>`<g class="e-pan e-pan-${k}"><path class="e-str" d="M${x} 124L${x-17} 160M${x} 124L${x+17} 160"/><ellipse class="e-coin e-coin-${k}" cx="${x}" cy="157" rx="9" ry="3.2"/><path class="e-bowl" d="M${x-22} 160H${x+22}Q${x+19} 172 ${x} 172Q${x-19} 172 ${x-22} 160Z"/><text class="e-lab" x="${x}" y="188">${lab}</text></g>`;
  // Что видно вблизи: у солнца — отчёты по кругу, один просрочен; на весах — монеты; у спирали — месяцы
  const at=(cy,R,a)=>[(150+R*Math.sin(a*Math.PI/180)).toFixed(1),(cy-R*Math.cos(a*Math.PI/180)).toFixed(1)],ln='fill="none" stroke="hsl(36 38% 98%)" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';
  const extra=`<g class="lx-x0">${[...Array(9)].map((_,i)=>{const [x,y]=at(78,43,i*40),late=i===3;return `<g class="lx-es" style="--i:${i}"><circle cx="${x}" cy="${y}" r="6" fill="var(--b-${late?'red':'green'})" stroke="var(--ol)" stroke-width="1.4"/><path d="${late?`M${x} ${y-3}v3.4m0 2.4v.1`:`M${x-2.6} ${y}l2 2.2 3.4-4`}" ${ln}/></g>`}).join('')}</g><g class="lx-x1">${[...Array(6)].map((_,i)=>`<ellipse class="lx-ec" style="--i:${i}" cx="${i%2?212:88}" cy="${156-4*(i>>1)}" rx="10" ry="3.6" fill="var(--b-yellow)" stroke="var(--ol)" stroke-width="1.3"/>`).join('')}</g><g class="lx-x2">${['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'].map((m,i)=>{const [x,y]=at(236.2,43,i*30);return `<text class="lx-em" style="--i:${i}" x="${x}" y="${y}" text-anchor="middle" font-size="6.4" font-weight="700">${m}</text>`}).join('')}</g>`;
  return `<svg class="lp-emb-svg" viewBox="0 0 300 300" role="img" aria-label="${LE('land.emb.aria')}" focusable="false"><defs><clipPath id="lpe-clip"><circle cx="150" cy="150" r="110"/></clipPath><radialGradient id="lpe-glow"><stop offset="0" class="e-g0"/><stop offset="1" class="e-g1"/></radialGradient><radialGradient id="lpe-fld" cx="50%" cy="38%" r="62%"><stop offset="0" class="e-f0"/><stop offset="1" class="e-f1"/></radialGradient><path id="lpe-top" d="M25 150A125 125 0 0 1 275 150"/><path id="lpe-bot" d="M14 150A136 136 0 0 0 286 150"/></defs>
    <circle class="e-rip" cx="150" cy="150" r="146"/><g class="e-seal"><circle class="e-band" cx="150" cy="150" r="146"/><circle class="e-edge" cx="150" cy="150" r="143" pathLength="1"/><circle class="e-field" cx="150" cy="150" r="117" fill="url(#lpe-fld)"/><circle class="e-dots" cx="150" cy="150" r="111" pathLength="1"/>
    <text class="e-ring"><textPath href="#lpe-top" startOffset="50%" text-anchor="middle">${LE('land.emb.motto')}</textPath></text><text class="e-ring"><textPath href="#lpe-bot" startOffset="50%" text-anchor="middle">${LE('land.emb.motto.r')}</textPath></text><path class="e-star" d="M10 150l4-4 4 4-4 4ZM282 150l4-4 4 4-4 4Z"/></g>
    <g clip-path="url(#lpe-clip)"><g class="lx-zm"><g class="e-part e-sun" data-e="sun"><circle class="e-glow" cx="150" cy="78" r="42" fill="url(#lpe-glow)"/><path class="e-rays" d="${[...Array(12)].map((_,i)=>r(i,i%2?27:32)).join('')}"/><circle class="e-core" cx="150" cy="78" r="15"/></g>
    <g class="e-part e-scales" data-e="scales"><path class="e-post" d="M150 118V197"/><path class="e-base" d="M129 205H171L163 196H137Z"/><g class="e-beam"><path class="e-bar" d="M88 124H212"/>${pan(88,'l',LE('land.emb.debit'))}${pan(212,'r',LE('land.emb.credit'))}<circle class="e-piv" cx="150" cy="124" r="5"/></g><circle class="e-top" cx="150" cy="112" r="4"/></g>
    <g class="e-part e-curve" data-e="curve"><path class="e-inf" d="${L}" pathLength="1"/><path class="e-comet" d="${L}" pathLength="1"/></g>${extra}</g></g></svg>`}

/* ═════════════ Заставка ═════════════ */
// Заставка при первом открытии сайта (один раз за сеанс): спираль логотипа рисуется от центра, встают B и u, буквами пишется BuhUchet, потом знак и надпись улетают в шапку
// Заставка (Кутман 08.11): при каждом новом входе — открытие сайта (лендинг или учётная часть), открытие лендинга, вход в программу по логину и в демо-организацию.
// Спираль логотипа рисуется от центра, внутри B и u, ниже по буквам складывается BuhUchet.kg; затем знак и надпись улетают туда, где логотип на экране:
// в шапку лендинга, на карточку входа или в меню программы (на телефоне меню скрыто — знак уходит вверх и тает). Нажатие или клавиша — пропуск. При «уменьшить движение» заставки нет.
function buIntroTargets(){const vis=e=>{if(!e)return null;const r=e.getBoundingClientRect();return r.width&&r.height&&r.bottom>0&&r.right>0&&r.left<innerWidth&&r.top<innerHeight?e:null};
  if(LAND.open)return [vis($('#land .lp-logo .logo')),vis($('#land .lp-bn'))];
  const lg=$('#login');if(lg)return [vis($('.logo',lg)),vis($('.brand-name',lg))];
  const b=$$('.brand').find(x=>vis(x));return b?[vis($('.logo',b)),vis($('.brand-name',b))]:[null,null]}
function buIntro(force){if(landRM()||LAND.intro)return false;
  try{if(!force&&sessionStorage.getItem('bu.intro'))return false;sessionStorage.setItem('bu.intro','1')}catch(e){}
  buIntroEnd(true);const o=document.createElement('div');o.className='lp-intro';o.setAttribute('aria-hidden','true');
  o.innerHTML=`<div class="lp-intro-c"><svg class="lp-intro-lg" viewBox="${LOGO_SVG.vb}" focusable="false">${lpLogoBody('lp-inm','lp-in-l')}</svg><div class="lp-intro-w">${[...'BuhUchet'].map((c,i)=>`<span style="--i:${i}">${c}</span>`).join('')}<span class="kg" style="--i:9">.kg</span></div><i class="lp-intro-ln"></i></div>`;
  document.body.append(o);const land=$('#land');if(land)land.classList.add('lp-intro-on');LAND.intro=true;
  const fly=()=>{if(o.classList.contains('fly'))return;const fit=(a,b)=>{if(!a||!b)return '';const r1=a.getBoundingClientRect(),r2=b.getBoundingClientRect();if(!r1.height||!r2.height)return '';return `translate(${(r2.left+r2.width/2-r1.left-r1.width/2).toFixed(1)}px,${(r2.top+r2.height/2-r1.top-r1.height/2).toFixed(1)}px) scale(${(r2.height/r1.height).toFixed(3)})`};
    const [tl,tw]=buIntroTargets(),lg=$('.lp-intro-lg',o),w=$('.lp-intro-w',o),tf=fit(lg,tl);lg.style.transform=tf||'translateY(-34vh) scale(.3)';if(!tf)lg.classList.add('gone');w.style.transform=fit(w,tw)||'translateY(-26vh) scale(.4)';
    if(tl&&!LAND.open){tl.classList.add('bu-intro-tg');LAND.introTg=tl}o.classList.add('fly');
    if(LAND.afterIntro){const f=LAND.afterIntro;LAND.afterIntro=null;setTimeout(f,150)}LAND.introT2=setTimeout(()=>buIntroEnd(),850)};
  LAND.introT1=setTimeout(fly,2700);o.onclick=()=>{clearTimeout(LAND.introT1);fly()};LAND.introKey=e=>{if(LAND.intro){clearTimeout(LAND.introT1);fly()}};document.addEventListener('keydown',LAND.introKey,{once:true});return true}
function buIntroEnd(quiet){clearTimeout(LAND.introT1);clearTimeout(LAND.introT2);if(LAND.introKey)document.removeEventListener('keydown',LAND.introKey);$$('.lp-intro').forEach(x=>x.remove());const land=$('#land');if(land)land.classList.remove('lp-intro-on');LAND.intro=false;
  if(LAND.introTg){LAND.introTg.classList.remove('bu-intro-tg');LAND.introTg=null}
  if(!quiet&&LAND.afterIntro){const f=LAND.afterIntro;LAND.afterIntro=null;f()}}

/* ═════════════ Спираль логотипа на фоне ═════════════ */
// Спираль логотипа на фоне (решение заказчика 18.11.2026, вместо «реки»): точно та же спираль, что в знаке (LOGO_SVG.sp, из центра против часовой стрелки).
// При открытии она выходит из знака в шапке и плавно вырастает на фон — это тот же рисунок с той же viewBox, поэтому переход только сдвигом и масштабом, без смены формы.
// При прокрутке спираль поворачивается по часовой стрелке и чуть сжимается — «скручивается»; поворот плавно догоняет прокрутку, без рывков
const landBgSp=()=>`<div class="lp-bgsp pre" id="lp-bgsp" aria-hidden="true"><div class="lp-bgsp-g"><svg class="lp-bgsp-s" viewBox="${LOGO_SVG.vb}" focusable="false"><path class="lg-sp" d="${LOGO_SVG.sp}"/></svg></div></div>`;
function landBgCalc(el){const bg=$('#lp-bgsp',el),page=$('#land-page',el),g=bg&&$('.lp-bgsp-g',bg);if(!g||!page||!page.clientWidth)return;
  const er=el.getBoundingClientRect(),pr=page.getBoundingClientRect(),W=page.clientWidth,H=page.clientHeight,wide=W>=768,w=Math.round(wide?Math.min(1180,Math.max(760,W*.72)):W*1.45);
  Object.assign(bg.style,{top:(pr.top-er.top)+'px',height:H+'px'});Object.assign(g.style,{width:w+'px',left:Math.round(wide?-w*.14:-w*.32)+'px',top:Math.round(wide?H*.2:H*.34)+'px'});landTick(el)}
function landBgSet(el){const s=$('.lp-bgsp-s',el),B=LAND.B;if(!s||!B)return;s.style.transform=`rotate(${B.a.toFixed(2)}deg) scale(${(1-Math.min(.2,B.a/2600)).toFixed(4)})`}
function landBgRun(el,t){LAND.lraf=0;const B=LAND.B;if(!B||!LAND.open)return;const dt=B.t0?Math.min(64,t-B.t0):16;B.t0=t;const d=B.to-B.a;
  if(Math.abs(d)<.02){B.a=B.to;B.t0=0;landBgSet(el);return}B.a+=d*(1-Math.exp(-dt/240));landBgSet(el);LAND.lraf=requestAnimationFrame(t2=>landBgRun(el,t2))}
// Спираль выходит из знака: сначала она ровно на месте знака в шапке и его размера, поверх шапки, потом плавно вырастает и бледнеет до фона
function landGrow(el){const bg=$('#lp-bgsp',el),g=bg&&$('.lp-bgsp-g',bg),lg=$('.lp-logo .logo',el),page=$('#land-page',el);if(!g||!page)return;
  if(!lg||page.scrollTop>40){bg.classList.remove('pre');return}
  const a=lg.getBoundingClientRect(),b=g.getBoundingClientRect();if(!a.width||!b.width){bg.classList.remove('pre');return}
  bg.classList.add('grow0');bg.classList.remove('pre');g.style.transform=`translate(${(a.left-b.left).toFixed(2)}px,${(a.top-b.top).toFixed(2)}px) scale(${(a.width/b.width).toFixed(5)})`;void g.getBoundingClientRect();
  requestAnimationFrame(()=>{bg.classList.remove('grow0');bg.classList.add('growing','over');g.style.transform='translate(0px,0px) scale(1)';clearTimeout(LAND.gt);clearTimeout(LAND.gt2);
    // поверх шапки спираль только в начале, пока выходит из знака; дальше уходит под текст первого экрана и бледнеет
    LAND.gt2=setTimeout(()=>bg.classList.remove('over'),380);LAND.gt=setTimeout(()=>bg.classList.remove('growing'),2000)})}

/* ═════════════ Движение блоков ═════════════ */
// Все таймеры, наблюдатели и кадры лендинга останавливает landFxStop: номер запуска LAND.fxN меняется, и начатые анимации сами заканчиваются
function landFxStop(){LAND.fxN++;LAND.tm.forEach(t=>{clearInterval(t);clearTimeout(t)});LAND.tm=[];LAND.obs.forEach(o=>o.disconnect());LAND.obs=[];if(LAND.ro){LAND.ro.disconnect();LAND.ro=null}
  if(LAND.raf){cancelAnimationFrame(LAND.raf);LAND.raf=0}if(LAND.lraf){cancelAnimationFrame(LAND.lraf);LAND.lraf=0}clearTimeout(LAND.gt);clearTimeout(LAND.gt2);LAND.B=null;LAND.afterIntro=null}
// Прокрутка: спираль на фоне поворачивается вслед
function landTick(el){const page=$('#land-page',el);if(!page)return;const B=LAND.B||(LAND.B={a:0,to:0});
  if($('.lx-anim',page)){B.to=Math.min(page.scrollTop,30000)*.045;if(!LAND.lraf)LAND.lraf=requestAnimationFrame(t=>landBgRun(el,t))}else{B.a=B.to=0;landBgSet(el)}}
function landFx(el){landFxStop();const page=$('#land-page',el),main=page&&$('main',page);if(!main)return;const n=LAND.fxN,anim=!landRM()&&'IntersectionObserver' in window;
  // C — общее для блоков: anim — движение разрешено, live — этот запуск ещё идёт, after/every — таймеры, watch — наблюдатель за видимостью, frames — кадры от 0 до 1 за ms, seen — что сейчас на экране
  const C={page,main,anim,seen:new Set(),live:()=>LAND.open&&LAND.fxN===n,
    after:(ms,f)=>{const t=setTimeout(()=>C.live()&&f(),ms);LAND.tm.push(t);return t},every:(ms,f)=>LAND.tm.push(setInterval(()=>{if(!document.hidden)f()},ms)),wait:ms=>new Promise(r=>C.after(ms,r)),
    watch:(els,f,threshold=.15,rootMargin='0px')=>{if(!('IntersectionObserver' in window))return;const o=new IntersectionObserver(en=>en.forEach(x=>f(x,o)),{root:page,threshold,rootMargin});LAND.obs.push(o);els.forEach(x=>x&&o.observe(x))},
    once:(x,f,th=.3)=>C.watch([x],(e,o)=>{if(e.isIntersecting){o.disconnect();f()}},th),
    frames:(ms,f,wait=0)=>{if(!anim){f(1);return ()=>{}}let on=true;const t0=performance.now()+wait,st=t=>{if(!on||!C.live())return;const k=Math.min(1,Math.max(0,(t-t0)/ms));f(k);if(k<1)requestAnimationFrame(st)};requestAnimationFrame(st);return ()=>{on=false}}};
  main.classList.toggle('lx-anim',anim);
  const sweep=landFxSlider(C);landFxReveal(C,sweep);
  const go=()=>{if(!C.live())return;landBgCalc(el);if(anim)landGrow(el);else{const bs=$('#lp-bgsp',el);if(bs)bs.classList.remove('pre')}
    // Плакат двигается, пока его видно хотя бы на треть; остальные рисунки — пока они на экране
    C.watch($$('.lx-ps section',main),e=>{const c=e.target.classList;if(!e.isIntersecting)c.remove('lx-play');else if(e.intersectionRatio>=.32)c.add('lx-play','lx-vis')},[0,.33]);
    C.watch($$('.lx-wh,.lx-s7 li,.lx-stg,.lx-mst,.lx-desk,.lx-nm,#lx-shl,#lx-fqt,.lx-ban,.lx-cg',main),e=>{e.target.classList.toggle('lx-play2',e.isIntersecting);C.seen[e.isIntersecting?'add':'delete'](e.target)});
    landFxDesk(C);landFxWay(C)};
  if(LAND.intro&&anim)LAND.afterIntro=go;else go();
  landFxSpiral(C);$$('.lx-f6',main).forEach(x=>landFxFeat(C,x));landFxPrice(C);landFxShield(C);landFxFaq(C);landFxEmb(C);
  // Фон пересчитывается при изменении размеров (окно, раскрытые блоки, шрифты)
  let rt=0;if('ResizeObserver' in window){LAND.ro=new ResizeObserver(()=>{clearTimeout(rt);rt=C.after(140,()=>landBgCalc(el))});LAND.ro.observe(main)}
  page.onscroll=()=>{if(!LAND.raf)LAND.raf=requestAnimationFrame(()=>{LAND.raf=0;landTick(el)})}}
// Блоки появляются при прокрутке: второй столбец — сколько соседей встают друг за другом
function landFxReveal(C,sweep){if(!C.anim)return;const all=[];
  [['.lx-nm',4],['.lx-sec>h2,.lx-band h2,.lx-ba h2,.lx-spi h2,.lx-emb h2,.lx-sq8 h2,.lx-fqa h2,.lx-spi .lx-sub,.lx-lg,.lx-ban,.lx-cts,.lx-sq8 .lx-sub,#lx-shl,.lx-fqa .lx-tile,.lx-st,.lx-pic,.lx-vid,.lx-emb .lp-emb-svg,.lx-quote,.lx-more,.lx-fx2 .lx-stg'],['.lx-g3 .lx-card',3],['.lx-cg',2],['.lx-steps li',4],['.lx-lvl li',5],['.lx-emb li',3],['.lx-f6 .lx-ac',6],['.lx-prc>.lx-card',3],['.lx-fql .lx-ac',9]]
    .forEach(([s,each])=>$$(s,C.main).forEach((x,i)=>{x.classList.add('lx-rv');x.style.setProperty('--d',each?i%each:0);all.push(x)}));
  C.watch(all,(e,o)=>{if(!e.isIntersecting)return;const x=e.target;o.unobserve(x);x.classList.add('lx-vis');if(x.id==='lx-st')sweep()},.12,'0px 0px -6% 0px')}
// «Было и стало»: ползунок сам проезжает один раз, дальше его ведёт человек
function landFxSlider(C){const s=$('#lx-st',C.main),rg=$('#lx-rg0',s);let on=false,stop=()=>{};const end=()=>C.page.clientWidth<=640?11:50;
  const set=v=>{v=Math.max(0,Math.min(100,v));s.style.setProperty('--x',v+'%');s.classList.toggle('lx-lo',v<24);s.classList.toggle('lx-hi',v>74);rg.value=v},at=e=>{const b=s.getBoundingClientRect();set((e.clientX-b.left)/b.width*100)};
  s.onpointerdown=e=>{stop();on=true;try{s.setPointerCapture(e.pointerId)}catch(x){}at(e)};s.onpointermove=e=>{if(on)at(e)};s.onpointerup=s.onpointercancel=()=>{on=false};rg.oninput=()=>{stop();set(+rg.value)};set(C.anim?92:end());
  return ()=>{if(on)return;const to=end();stop=C.frames(1700,k=>set(92+(to-92)*(k<.5?4*k**3:1-(-2*k+2)**3/2)),700)}}
// Спираль отчётов: каждая точка — отчёт клиента (фирмы выдуманные). Сама выбирает случайные точки, после нажатия ждёт шесть секунд и продолжает
function landFxSpiral(C){const sp=$('#lx-sp',C.main),cap=$('#lx-cap',C.main),NS='http://www.w3.org/2000/svg',N=74,LATE=61,who=['«Ала-Тоо Трейд»','«Нур Логистик»','«Стройсервис»','«Альфа»'],what=['НДС','Соцфонд','Налог с продаж','Налог у источника'],names=LT('land.sp.states').split('|').map(x=>x.trim()),D=[];
  const circle=c=>{const x=document.createElementNS(NS,'circle');if(c)x.setAttribute('class',c);return x},pos=(x,d,r)=>{x.setAttribute('cx',d.x);x.setAttribute('cy',d.y);x.setAttribute('r',r)};
  // k: 0 — просрочен, 1 — сдан, 2 — на этой неделе, 3 — впереди
  for(let i=0,a=0;i<N;i++){const q=22+a*11.6,d={x:300+q*Math.cos(-a-.5),y:300+q*Math.sin(-a-.5),R:5.5+q*.043,k:i===LATE?0:i<LATE?1:i<68?2:3,t:what[i%4]+', ОсОО '+who[(i*3+(i>>2))%4]};a+=(d.R*2+6)/Math.max(q,26);
    const c=circle();pos(c,d,d.R);c.setAttribute('fill',['var(--b-red)','var(--green)','var(--b-yellow)','var(--border-strong)'][d.k]);c.style.setProperty('--i',i);sp.append(c);D.push(d)}
  const ring=circle('lx-ring'),rp=circle('lx-rpl');sp.append(ring,rp);let cur=-1,on=false,tm=0,last=0;
  // Место под самую длинную надпись занято сразу (невидимые копии): смена точки не двигает соседний текст и блоки ниже
  cap.innerHTML=`<span class="lx-cp1"></span><span class="lx-cp2">${[...new Set(D.map(d=>d.t))].map(t=>`<i aria-hidden="true">${esc(t)}</i>`).join('')}<span></span></span>`;const pill=cap.firstChild,txt=cap.lastChild.lastChild;
  const pick=i=>{if(i===cur)return;cur=i;const d=D[i];Object.assign(ring.style,{cx:d.x+'px',cy:d.y+'px',r:d.R+6+'px'});pos(ring,d,d.R+6);pill.innerHTML=`<span class="lx-pill ${['lx-r','lx-g','lx-y',''][d.k]}">${esc(names[d.k]||'')}</span>`;txt.innerHTML=`<span>${esc(d.t)}</span>`;sp.setAttribute('aria-valuenow',i+1);sp.setAttribute('aria-valuetext',`${names[d.k]||''}: ${d.t}`)};
  const hop=i=>{pick(i);pos(rp,D[i],D[i].R+4);rp.classList.remove('lx-go');void rp.getBoundingClientRect();rp.classList.add('lx-go')},next=ms=>{clearTimeout(tm);if(on&&C.anim)tm=C.after(ms,step)};
  const by=[0,1,2,3].map(k=>D.map((d,i)=>i).filter(i=>D[i].k===k));
  function step(){let g,i;do g=[1,1,1,0,2,2,3,3][Math.random()*8|0];while(g===last&&g!==1);last=g;do i=by[g][Math.random()*by[g].length|0];while(i===cur&&by[g].length>1);hop(i);next(1900)}
  pick(LATE);C.watch([sp],e=>{on=e.isIntersecting;next(1500)},.3);
  const near=e=>{const b=sp.getBoundingClientRect(),x=68+(e.clientX-b.left)/b.width*464,y=78+(e.clientY-b.top)/b.height*464;let m=0,md=1e9;D.forEach((d,i)=>{const q=Math.hypot(d.x-x,d.y-y);if(q<md){md=q;m=i}});if(md<34){next(6000);e.type==='pointermove'?pick(m):hop(m)}};
  sp.onpointerdown=near;sp.onpointermove=e=>{if(e.pointerType==='mouse'||e.buttons)near(e)};
  sp.onkeydown=e=>{const d={ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1}[e.key];if(d){e.preventDefault();next(6000);hop((cur+d+N)%N)}}}
// «Возможности»: на ПК открыта одна функция и её сцена; сами листаются, пока человек не нажал; на телефоне — обычные раскрывающиеся строки
function landFxFeat(C,box){const L=$$(':scope>.lx-ac',box),stg=box.nextElementSibling,S=$$('.lx-scn',stg),wide=()=>C.page.clientWidth>=821;let cur=0,auto=C.anim,over=false,t=0;
  const show=n=>{cur=n;t=0;if(wide())L.forEach((d,i)=>{d.open=i===n});S.forEach((s,i)=>s.classList.toggle('lx-on',i===n));stg.style.setProperty('--sb',getComputedStyle(L[n]).getPropertyValue('--sb'))};
  L.forEach((d,i)=>{$('summary',d).onclick=e=>{auto=false;box.classList.remove('lx-auto');if(wide()){e.preventDefault();show(i)}}});box.classList.toggle('lx-auto',auto);box.onpointerenter=()=>{over=true};box.onpointerleave=()=>{over=false};
  if(auto)C.every(100,()=>{const go=auto&&wide()&&C.seen.has(stg)&&!over;box.style.setProperty('--ps',go?'running':'paused');if(go&&(t+=100)>=6500)show((cur+1)%L.length)});show(0)}
// «Как это выглядит»: курсор сам отмечает сдачу, плашки фильтруют список
function landFxDesk(C){const desk=$('#lx-desk',C.main),app=$('#lx-app',desk),cur=$('#lx-cur',desk),tst=$('#lx-tst',desk),rows=$$('.lx-row[data-k]',app),num=k=>$(`[data-f="${k}"] b`,app),keep=rows.map(r=>[r.innerHTML,r.className]),N={};['r','y','g'].forEach(k=>{N[k]=+num(k).textContent});let run=0,f='';
  const put=(k,v)=>{const b=num(k);b.textContent=v;b.classList.remove('lx-up');void b.offsetWidth;b.classList.add('lx-up')},reset=()=>{rows.forEach((r,i)=>{r.innerHTML=keep[i][0];r.className=keep[i][1]});Object.keys(N).forEach(k=>{num(k).textContent=N[k]});tst.classList.remove('lx-on')};
  const state=(r,n,t)=>{$('.lx-s',r).outerHTML=lxStage(n,t);$('.lx-s',r).classList.add('lx-pul')};
  async function story(){const id=++run,ok=()=>id===run&&C.live(),press=async r=>{const a=desk.getBoundingClientRect(),b=$('.lx-s',r).getBoundingClientRect();cur.style.opacity=1;cur.style.transform=`translate(${b.left-a.left+b.width*.6}px,${b.top-a.top+b.height*.55}px)`;await C.wait(1100);if(!ok())return false;r.classList.add('lx-hit');cur.classList.add('lx-dw');await C.wait(170);cur.classList.remove('lx-dw');await C.wait(180);r.classList.remove('lx-hit');return ok()};
    const done=async(r,from,left,sent)=>{state(r,3,'Сдан');r.classList.remove('lx-r');r.classList.add('lx-dn');put(from,left);put('g',sent);$('span',tst).textContent=LT('land.look.done',{отчёт:$('.lx-t',r).textContent,клиент:$('b',r).textContent});tst.classList.add('lx-on');await C.wait(2300);if(ok())tst.classList.remove('lx-on');return ok()};
    const near=rows.find(r=>r.dataset.k==='y'),late=rows.find(r=>r.dataset.k==='r');if(!near&&!late)return;
    while(ok()){if(!C.seen.has(desk)){await C.wait(500);continue}await C.wait(900);if(!ok())return;let g=N.g;
      if(near){if(!await press(near))return;state(near,2,'В работе');await C.wait(800);if(!ok()||!await press(near)||!await done(near,'y',Math.max(0,N.y-1),++g))return}
      if(late&&(!await press(late)||!await done(late,'r',Math.max(0,N.r-1),++g)))return;
      cur.style.opacity=0;await C.wait(2200);if(ok())reset()}}
  $$('[data-f]',app).forEach(b=>{b.onclick=()=>{run++;cur.style.opacity=0;reset();f=f===b.dataset.f?'':b.dataset.f;$$('[data-f]',app).forEach(x=>x.setAttribute('aria-pressed',x.dataset.f===f));rows.forEach(r=>r.classList.toggle('lx-hid',!!f&&r.dataset.k!==f));if(!f&&C.anim)C.after(1500,()=>{if(!f)story()})}});
  if(C.anim)C.once(desk,()=>{desk.classList.add('lx-go');app.classList.add('lx-vis');C.after(1400,()=>{if(!f)story()})},.2)}
// Цена: выбранный срок и число клиентов → сумма в месяц; клиенты считаются пакетами
function landFxPrice(C){const box=$('.lx-calc',C.main);if(!box)return;const P=landPrice(),B=$$('.lx-ct',C.main),s=$('#lx-cln',box),big=$('#lx-bigp',C.main),fm=v=>fmtM(Math.round(v),false);let c=0,shown=0,one=P.cp,stop=()=>{};
  const go=()=>{const n=+s.value,k=P.kinds[c],pack=Math.ceil(n/P.step)*P.step,m=k.months,sum=pack*k.v,f0=shown,b0=one,term=`${m} ${plural(m,'месяц','месяца','месяцев')}`;$('#lx-cl',box).textContent=n;stop();
    stop=C.frames(450,q=>{const e=1-(1-q)**3;shown=f0+(sum-f0)*e;one=b0+(k.v-b0)*e;$('#lx-s1',box).textContent=LT('land.calc.sum',{сумма:fm(shown)});big.textContent=q<1?fm(one):fmtM(k.v,false)});
    $('#lx-s2',box).textContent=LT(m>1?'land.calc.packs':'land.calc.pack',{пакет:pack,сумма:fm(sum*m),срок:term})+(P.первый?' '+LT('land.calc.note'):'');$('#lx-sv',box).textContent=m>1&&k.disc?LT('land.calc.save',{сумма:fm(pack*(P.cp-k.v)*m),срок:term}):'';s.setAttribute('aria-valuetext',`${n} ${plural(n,'клиента','клиентов','клиентов')}`)};
  B.forEach((b,i)=>{b.onclick=()=>{c=i;B.forEach(x=>x.setAttribute('aria-pressed',x===b));b.classList.remove('lx-hop');void b.getBoundingClientRect();b.classList.add('lx-hop');go()}});s.oninput=go;go()}
// «Как начать»: папка едет по дороге и открывает шаги
function landFxWay(C){const w=$('#lx-w1',C.main),mk=$('#lx-mk',C.main),L=w.getTotalLength(),nd=$$('.lx-nd',C.main),li=$$('.lx-s7 li',C.main),X=[150,450,750,1050],end=.955;w.style.strokeDasharray=L;
  const at=k=>{const p=w.getPointAtLength(L*k);w.style.strokeDashoffset=L*(1-k);mk.setAttribute('transform',`translate(${p.x} ${p.y-26})`);X.forEach((x,i)=>{if(p.x>=x-6)[nd[i],li[i]].forEach(e=>e&&e.classList.add('lx-on'))})};
  if(!C.anim)return at(end);at(.03);C.once($('#lx-way',C.main),()=>C.frames(4200,k=>at(.03+(end-.03)*(k<.5?2*k*k:1-(-2*k+2)**2/2)),300),.6)}
// Щит: пять слоёв загораются по очереди или по нажатию
function landFxShield(C){const t=$('#lx-shl',C.main),b=$$('#lx-lvl button',C.main),v=$$('.lx-lv',t),c=$$('.lx-ci',t);let n=0,el=0,auto=C.anim;
  const show=i=>{n=i;el=0;b.forEach((x,k)=>x.setAttribute('aria-pressed',k===i));[v,c].forEach(a=>a.forEach((x,k)=>x.classList.toggle('lx-on',k===i)))};
  [b,v].forEach(a=>a.forEach((x,i)=>{x.onclick=()=>{auto=false;show(i)}}));if(auto)C.every(200,()=>{if(auto&&C.seen.has(t)&&(el+=200)>=3200)show((n+1)%b.length)});show(0)}
// Вопросы: открыли вопрос — «?» на рисунке становится «!»
function landFxFaq(C){const t=$('#lx-fqt',C.main);let tm=0;$$('.lx-fql details',C.main).forEach(d=>{d.ontoggle=()=>{if(!d.open)return;t.classList.add('lx-ans');clearTimeout(tm);tm=C.after(3200,()=>t.classList.remove('lx-ans'))}})}
// Герб: приближается к солнцу, весам и спирали по очереди или по нажатию
function landFxEmb(C){const e=$('#lx-e9',C.main),b=$$('li button',e),s=$('.e-seal',e);let n=-1,el=0,on=false,auto=C.anim,a=0;
  const show=k=>{n=k;el=0;if(k<0)delete e.dataset.z;else e.dataset.z=k;b.forEach((x,i)=>x.setAttribute('aria-pressed',i===k));if(C.anim)s.style.transform=`rotate(${a+=360}deg)`};
  [b,$$('.e-part',e)].forEach(q=>q.forEach((x,i)=>{x.onclick=()=>{auto=false;show(n===i?-1:i)}}));if(!auto)return;
  C.watch([e],x=>{on=x.isIntersecting},.3);C.every(200,()=>{if(on&&auto&&(el+=200)>=(n<0?2200:5200))show(n>1?-1:n+1)})}
