'use strict';
// Просмотр видео с тайм-кодами (решение заказчика 23.12.2026): разделы с пояснениями и текст видео рядом с плеером, субтитры под картинкой.
// Данные — у видео: chapters [{start,title,text,steps[],stepIds[] — шаги уроков}] (раздел длится до начала следующего), cues [{start,end,text}]; нет ни того, ни другого — окно видео как раньше
/* ═════════════ Видео: разделы и субтитры ═════════════ */
const vidCh=v=>v&&Array.isArray(v.chapters)?v.chapters:[];
const vidCues=v=>v&&Array.isArray(v.cues)?v.cues:[];
const vidHasGuide=v=>vidCh(v).length>0||vidCues(v).length>0;
// Номер раздела или фразы, которая идёт на секунде t; −1 — между фразами
function vidAt(l,t,end){let i=-1;for(let k=0;k<l.length&&l[k].start<=t+.05;k++)i=k;return i>=0&&end&&l[i].end!=null&&t>l[i].end?-1:i}
// Черта каждого раздела на шкале времени
const vidMarks=v=>v.dur?vidCh(v).filter(c=>c.start>0&&c.start<v.dur).map(c=>`<i style="left:${(c.start/v.dur*100).toFixed(2)}%"></i>`).join(''):'';
// Субтитры выключены (по умолчанию), решение заказчика 24.12.2026; ключ новый: прежний vid.sub хранил «включено» версии 216 и не учитывается
const vidSubOn=()=>store.get('vid.cc',false)===true;
const vidSubSw=(c,t='Субтитры')=>`<label class="${c}" title="Субтитры"><input type="checkbox" role="switch" class="sw" aria-label="Субтитры">${ic('cc','sm')}<span>${t}</span></label>`;
function vidGuideHtml(v){const C=vidCh(v),Q=vidCues(v),tab=C.length?'ch':'tx',all=store.get('vid.all',false);
  return `<aside class="vg" aria-label="Разделы видео"><div class="vg-in"><div class="vg-h">${C.length&&Q.length?`<div class="seg" role="group" aria-label="Что показать рядом с видео"><button type="button" data-vg-tab="ch" class="on" aria-pressed="true">Разделы</button><button type="button" data-vg-tab="tx" aria-pressed="false">Текст</button></div>`:`<b>${C.length?'Разделы':'Текст видео'}</b>`}${C.length?`<button type="button" class="linkbtn" data-vg-all aria-pressed="${all}">${all?'Свернуть пояснения':'Все пояснения'}</button>`:''}</div>
    ${C.length?`<ol class="vg-l${all?' all':''}" data-vg="ch">${C.map((c,i)=>`<li><button type="button" class="vg-c" data-vt="${c.start}" data-i="${i}"><span class="vg-t">${vidT(c.start)}</span><span class="vg-b"><b>${esc(c.title)}</b></span></button><div class="vg-x"><p>${esc(c.text||'')}</p>${(c.steps||[]).length?`<ol>${c.steps.map(s=>`<li>${esc(s)}</li>`).join('')}</ol>`:''}</div></li>`).join('')}</ol>`:''}
    ${Q.length?`<ol class="vg-l vg-tx" data-vg="tx" ${tab==='tx'?'':'hidden'}>${Q.map((c,i)=>`<li><button type="button" class="vg-c" data-vt="${c.start}" data-i="${i}"><span class="vg-t">${vidT(c.start)}</span><span class="vg-b">${esc(c.text)}</span></button></li>`).join('')}</ol>`:''}</div></aside>`}
// Строка субтитров — между картинкой и кнопками плеера: не закрывает кадр и видна на весь экран
function vidGuideBind(el,v,jump){const box=$('.vp-box',el),st=$('.vp-st',box),C=vidCh(v),Q=vidCues(v),G=$('.vg',el);let sub=null,cur={ch:-2,tx:-2},hold=0,own=0;
  if(Q.length){sub=document.createElement('div');sub.className='vp-sub';sub.innerHTML='<span></span>';st.after(sub)}
  // Переключатель — в панели плеера (виден и на весь экран); на телефоне в панели только значок — там он есть и под видео
  const bar=$('.vp-bar',box),lo=$('.vid-sub',el);if(Q.length&&bar)$('.vp-mu',bar).insertAdjacentHTML('beforebegin',vidSubSw('vp-cc'));
  const sws=[$('.vp-cc input',box),lo&&$('input',lo)].filter(Boolean);const subSync=()=>{const on=vidSubOn();if(sub)sub.hidden=!on;sws.forEach(x=>x.checked=on)};subSync();
  // После нажатия мышью фокус снимаем, чтобы пробел снова ставил паузу; с клавиатуры — оставляем
  sws.forEach(x=>{x.onchange=()=>{store.set('vid.cc',x.checked);subSync()};x.onclick=e=>{if(e.detail)x.blur()}});
  const seg=$('.vp-tr',box);if(seg&&C.length){const m=document.createElement('span');m.className='vp-mk';m.innerHTML=vidMarks(v);seg.append(m)}
  // Прокручивается только список (на телефоне — окно); прокрутил сам — список не мешает 6 секунд
  const scr=()=>{const l=$('.vg-l:not([hidden])',G);return l&&l.scrollHeight>l.clientHeight+4&&getComputedStyle(l).overflowY!=='visible'?l:$('.mb',el.closest('.modal')||el)||null};
  const byHand=()=>{hold=performance.now()+6000};const mb=$('.mb',el.closest('.modal')||el);[G,mb].forEach(x=>x&&['wheel','touchmove'].forEach(n=>x.addEventListener(n,byHand,{passive:true})));
  const show=li=>{if(performance.now()<hold)return;const s=scr();if(!s)return;const a=li.getBoundingClientRect(),b=s.getBoundingClientRect(),p=$('.vid-p',el).getBoundingClientRect();const top=s===mb?Math.max(b.top,Math.min(p.bottom,b.bottom)):b.top;
    if(a.top>=top&&a.bottom<=b.bottom)return;const y=s.scrollTop+(a.top-top)-12;s.scrollTo({top:Math.max(0,y),behavior:RMQ()?'auto':'smooth'})};
  const mark=(k,i,quiet)=>{if(cur[k]===i)return;const first=cur[k]===-2;cur[k]=i;const l=$(`[data-vg="${k}"]`,G);if(!l)return;[...l.children].forEach((li,j)=>{const on=j===i;li.classList.toggle('on',on);const b=li.firstElementChild;if(on)b.setAttribute('aria-current','true');else b.removeAttribute('aria-current')});
    if(!l.hidden&&i>=0&&!first&&!quiet)show(l.children[i])};
  const tick=t=>{mark('ch',C.length?vidAt(C,t):-1);if(!Q.length)return;const q=vidAt(Q,t,true);const w=q>=0?Q[q].text:'';if(sub&&sub.firstElementChild.textContent!==w)sub.firstElementChild.textContent=w;mark('tx',vidAt(Q,t))};
  G.onclick=e=>{let b;if(b=e.target.closest('[data-vt]')){hold=0;jump(+b.dataset.vt);return}
    if(b=e.target.closest('[data-vg-tab]')){const k=b.dataset.vgTab;$$('[data-vg-tab]',G).forEach(x=>{x.classList.toggle('on',x===b);x.setAttribute('aria-pressed',x===b)});$$('[data-vg]',G).forEach(x=>x.hidden=x.dataset.vg!==k);const a=$('[data-vg-all]',G);if(a)a.hidden=k!=='ch';hold=0;const on=$(`[data-vg="${k}"]>.on`,G);if(on)show(on);return}
    if(b=e.target.closest('[data-vg-all]')){const on=!store.get('vid.all',false);store.set('vid.all',on);$('[data-vg="ch"]',G).classList.toggle('all',on);b.setAttribute('aria-pressed',on);b.textContent=on?'Свернуть пояснения':'Все пояснения'}};
  tick(0);return tick}

/* ── Чтение файлов: WebVTT, SRT и JSON от съёмочной группы ── */
const VG_MAX={ch:60,cue:3000,title:80,text:800,step:200,steps:12,cueT:300};
const vidSec=s=>{const m=/^\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?\s*$/.exec(String(s||''));return m&&+m[3]<60&&(!m[1]||+m[2]<60)?(+m[1]||0)*3600+ +m[2]*60+ +m[3]+(m[4]?+('0.'+m[4]):0):null};
const vidStamp=s=>{const h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=(s%60).toFixed(3).padStart(6,'0');return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${x}`};
const vidVtt=l=>'WEBVTT\n\n'+l.map(c=>`${vidStamp(c.start)} --> ${vidStamp(c.end)}\n${c.text}`).join('\n\n')+'\n';
// Возвращает {cues} или {err} с номером строки; оформление (<b>, <c.x>) отбрасывается
function vidVttParse(raw){const L=String(raw||'').replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').split('\n'),out=[];
  for(let i=0;i<L.length;i++){if(!L[i].includes('-->'))continue;const p=L[i].split('-->'),a=vidSec(p[0]),b=vidSec(p[1].trim().split(/\s+/)[0]);if(a==null||b==null)return {err:`Строка ${i+1}: время пишется как 00:00:05.000 --> 00:00:08.000`};if(b<=a)return {err:`Строка ${i+1}: конец фразы раньше начала`};
    if(out.length&&a<out[out.length-1].start)return {err:`Строка ${i+1}: фразы идут не по порядку времени`};const t=[];while(i+1<L.length&&L[i+1].trim()&&!L[i+1].includes('-->'))t.push(L[++i].trim());
    const x=t.join(' ').replace(/<[^<>]*>/g,'').replace(/&nbsp;/g,' ').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();if(x)out.push({start:a,end:b,text:x.slice(0,VG_MAX.cueT)})}
  if(!out.length&&String(raw||'').trim())return {err:'Не нашлось ни одной фразы с временем'};if(out.length>VG_MAX.cue)return {err:`Фраз больше ${VG_MAX.cue}`};return {cues:out}}
// Разделы: ошибка по номеру раздела или ''
function vidChErr(l,dur){if(l.length>VG_MAX.ch)return {i:VG_MAX.ch,t:`Разделов больше ${VG_MAX.ch}`};for(let i=0;i<l.length;i++){const c=l[i],bad=(f,t)=>({i,f,t});
    if(c.start==null)return bad('s','Время пишется как 1:25');if(!i&&c.start>0)return bad('s','Первый раздел начинается с 0:00');if(i&&c.start<=l[i-1].start)return bad('s','Начало должно быть позже, чем у предыдущего раздела');if(dur&&c.start>=dur)return bad('s',`Видео длится ${vidT(dur)}`);
    if(!c.title)return bad('t','Введите название');if(!c.text)return bad('x','Поясните, что показано в разделе')}return null}
function vidJsonParse(raw){let d;try{d=JSON.parse(raw)}catch(e){return {err:'Файл JSON не читается'}}if(!d||typeof d!=='object'||!Array.isArray(d.chapters))return {err:'В файле нет списка разделов chapters'};
  const S_=(x,n)=>String(x==null?'':x).trim().slice(0,n),N=x=>typeof x==='number'&&isFinite(x)&&x>=0?Math.round(x*100)/100:null;
  const ch=d.chapters.map(c=>({start:N(c&&c.start),title:S_(c&&c.title,VG_MAX.title),text:S_(c&&c.text,VG_MAX.text),steps:(Array.isArray(c&&c.steps)?c.steps:[]).slice(0,VG_MAX.steps).map(s=>S_(s,VG_MAX.step)).filter(Boolean),stepIds:Array.isArray(c&&c.stepIds)?c.stepIds:[]}));
  // Шаг урока — у одного раздела видео: неизвестные коды и повторы отбрасываются
  const seen=new Set();ch.forEach(c=>{c.stepIds=c.stepIds.filter(id=>typeof id==='string'&&!seen.has(id)&&KBS.some(k=>k.id===id)&&seen.add(id))});
  const cues=(Array.isArray(d.cues)?d.cues:[]).slice(0,VG_MAX.cue).map(c=>({start:N(c&&c.start),end:N(c&&c.end),text:S_(c&&c.text,VG_MAX.cueT)})).filter(c=>c.start!=null&&c.end>c.start&&c.text).sort((a,b)=>a.start-b.start);
  return {ch,cues,desc:S_(d.desc,1000)}}
