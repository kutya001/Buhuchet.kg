'use strict';
// Настоящая карта для сайта организации (замечания заказчика к v212, 20.12.2026): плитки OpenStreetMap, метка офиса, «+» и «−», листание мышью и пальцем.
// Сторонних скриптов нет: страница сама раскладывает квадраты карты 256×256. На сайте посетитель карту листает; в окне «Указать на карте» тычок ставит метку.
// В просмотре шаблонов (mode 'prev') карта не грузится — вместо неё спокойная подложка.
const SMAP_TILE=(z,x,y)=>`https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
const SMAP_ZMIN=3,SMAP_ZMAX=19;
const smX=(lng,z)=>(lng+180)/360*256*2**z;
const smY=(lat,z)=>{const s=Math.sin(Math.max(-85,Math.min(85,lat))*Math.PI/180);return (.5-Math.log((1+s)/(1-s))/(4*Math.PI))*256*2**z};
const smLng=(x,z)=>x/(256*2**z)*360-180;
const smLat=(y,z)=>{const n=Math.PI-2*Math.PI*y/(256*2**z);return 180/Math.PI*Math.atan(.5*(Math.exp(n)-Math.exp(-n)))};
const SMAP_PIN=`<svg viewBox="0 0 28 38" aria-hidden="true"><path d="M14 37C5 24 1 18 1 13a13 13 0 0 1 26 0c0 5-4 11-13 24z"/><circle cx="14" cy="13" r="5" fill="#fff"/></svg>`;
// o.mode: 'pub' | 'edit' | 'prev'; o.pick — окно выбора точки; o.z — приближение
function stMapHtml(pt,o={}){const c=pt||SITE_CENTER,st=o.mode==='prev';
  return `<div class="st-lmap${st?' st-lm-st':''}${o.pick?' st-lm-pick':''}" data-lat="${c.lat}" data-lng="${c.lng}" data-z="${o.z||16}" data-mk="${pt?1:0}" role="${o.pick?'application':'img'}" aria-label="${esc(o.pick?'Карта: нажмите на место офиса':'Карта: '+(o.label||'место офиса'))}">
    <div class="st-lm-t"></div><span class="st-lm-pin"${pt?'':' hidden'}>${SMAP_PIN}</span>${st?'':`<div class="st-lm-z"><button type="button" data-lmz="1" aria-label="Приблизить">+</button><button type="button" data-lmz="-1" aria-label="Отдалить">−</button></div><span class="st-lm-at">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a></span>`}</div>`}
// Оживить все карты внутри root; onPick({lat,lng}) — для окна выбора точки
function stMapMount(root,onPick){$$('.st-lmap:not(.st-lm-st)',root).forEach(el=>{if(el._sm)return;
  const M=el._sm={lat:+el.dataset.lat,lng:+el.dataset.lng,z:+el.dataset.z||16,mk:el.dataset.mk==='1'?{lat:+el.dataset.lat,lng:+el.dataset.lng}:null,tiles:{}};
  const box=$('.st-lm-t',el),pin=$('.st-lm-pin',el);
  // Масштаб страницы редактора (просмотр «ПК» уменьшен): перевод сдвига пальца в пиксели карты
  const zf=()=>{const r=el.getBoundingClientRect();return el.offsetWidth?r.width/el.offsetWidth:1};
  const draw=()=>{const w=el.clientWidth,h=el.clientHeight;if(!w||!h)return;const z=M.z,n=2**z,cx=smX(M.lng,z),cy=smY(M.lat,z),L=cx-w/2,T=cy-h/2,need={};
    for(let tx=Math.floor(L/256);tx<=Math.floor((L+w)/256);tx++)for(let ty=Math.floor(T/256);ty<=Math.floor((T+h)/256);ty++){if(ty<0||ty>=n)continue;const key=z+'/'+tx+'/'+ty;need[key]=1;
      let im=M.tiles[key];if(!im){im=document.createElement('img');im.alt='';im.draggable=false;im.decoding='async';im.onerror=()=>{im.style.visibility='hidden'};im.src=SMAP_TILE(z,((tx%n)+n)%n,ty);M.tiles[key]=im;box.appendChild(im)}
      im.style.transform=`translate(${Math.round(tx*256-L)}px,${Math.round(ty*256-T)}px)`}
    Object.keys(M.tiles).forEach(k=>{if(!need[k]){box.removeChild(M.tiles[k]);delete M.tiles[k]}});
    if(M.mk){pin.hidden=false;pin.style.transform=`translate(${Math.round(smX(M.mk.lng,z)-L)}px,${Math.round(smY(M.mk.lat,z)-T)}px)`}else pin.hidden=true};
  M.draw=draw;
  const zoom=(d,px,py)=>{const nz=Math.max(SMAP_ZMIN,Math.min(SMAP_ZMAX,M.z+d));if(nz===M.z)return;
    // приближение к точке под пальцем: она остаётся на месте
    if(px!=null){const w=el.clientWidth,h=el.clientHeight,ox=px-w/2,oy=py-h/2,x=smX(M.lng,M.z)+ox,y=smY(M.lat,M.z)+oy,k=2**(nz-M.z);M.lng=smLng(x*k-ox,nz);M.lat=smLat(y*k-oy,nz)}
    M.z=nz;draw()};
  $$('[data-lmz]',el).forEach(b=>{b.onclick=e=>{e.preventDefault();e.stopPropagation();zoom(+b.dataset.lmz)};b.onpointerdown=e=>e.stopPropagation()});
  let drag=null;
  el.addEventListener('pointerdown',e=>{if(e.button!==0||e.target.closest('.st-lm-z,.st-lm-at'))return;drag={x:e.clientX,y:e.clientY,lat:M.lat,lng:M.lng,moved:false,id:e.pointerId};try{el.setPointerCapture(e.pointerId)}catch(_){}});
  el.addEventListener('pointermove',e=>{if(!drag||e.pointerId!==drag.id)return;const f=zf(),dx=(e.clientX-drag.x)/f,dy=(e.clientY-drag.y)/f;if(!drag.moved&&Math.hypot(dx,dy)<5)return;drag.moved=true;el.classList.add('st-lm-drag');
    M.lng=smLng(smX(drag.lng,M.z)-dx,M.z);M.lat=smLat(smY(drag.lat,M.z)-dy,M.z);draw()});
  const up=e=>{if(!drag||e.pointerId!==drag.id)return;const d=drag;drag=null;el.classList.remove('st-lm-drag');
    if(!d.moved&&onPick){const r=el.getBoundingClientRect(),f=zf(),px=(e.clientX-r.left)/f,py=(e.clientY-r.top)/f,L=smX(M.lng,M.z)-el.clientWidth/2,T=smY(M.lat,M.z)-el.clientHeight/2;
      M.mk={lat:+smLat(T+py,M.z).toFixed(6),lng:+smLng(L+px,M.z).toFixed(6)};draw();onPick(M.mk)}};
  el.addEventListener('pointerup',up);el.addEventListener('pointercancel',e=>{drag=null;el.classList.remove('st-lm-drag')});
  // колесо: в окне выбора — всегда, на странице — только с Ctrl, чтобы карта не мешала листать сайт
  el.addEventListener('wheel',e=>{if(!onPick&&!e.ctrlKey&&!e.metaKey)return;e.preventDefault();const r=el.getBoundingClientRect(),f=zf();zoom(e.deltaY<0?1:-1,(e.clientX-r.left)/f,(e.clientY-r.top)/f)},{passive:false});
  el.addEventListener('dblclick',e=>{e.preventDefault();const r=el.getBoundingClientRect(),f=zf();zoom(1,(e.clientX-r.left)/f,(e.clientY-r.top)/f)});
  if(typeof ResizeObserver==='function'){const ro=new ResizeObserver(()=>draw());ro.observe(el)}
  draw()})}
