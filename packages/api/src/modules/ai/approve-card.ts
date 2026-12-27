import type { Tr } from './tool';

/*
 * Карточка с кнопками «Одобрить» и «Отклонить» внутри чата (MCP Apps) — для программ, которые окно подтверждения
 * не показывают: прежний протокол о форме не говорит (docs/deviations.md#И4-1). Вид — окно одобрения прототипа
 * (`modules/ai-approve.js`, `aiWinDlg`). Программа рисует страницу в закрытой рамке без сети: наружу она говорит
 * только сообщениями программе, а нажатие уходит вызовом инструмента карточки, которого модель не видит.
 */

/** Программа хранит страницу по адресу: меняешь её — поднимай номер. */
export const CARD_URI = 'ui://buhuchet/approve-1';
export const CARD_MIME = 'text/html;profile=mcp-app';
/** Инструмент только для карточки: `visibility: ['app']` — программа не показывает его модели. */
export const CARD_TOOL = 'approve_card';
/** Данные карточки — в `_meta` ответа: модели они не передаются, вместе с ключом. */
export const CARD_META = 'buhuchet/card';
/** Возможность программы рисовать карточки (новый протокол называет её в запросе). */
export const CARD_EXTENSION = 'io.modelcontextprotocol/ui';

/** Что карточка показывает: строки с галочками и ключ нажатия или только слова со ссылкой. */
export type CardData =
  | {
      kind: 'ask';
      key: string;
      url: string;
      notes: readonly string[];
      rows: readonly { id: string; text: string }[];
      /** Одна запись целиком, без галочки: ответ на запрос, новость. */
      whole: boolean;
    }
  | { kind: 'info'; text: string; url: string }
  /** Временный отказ: предложение ещё ждёт, строки и кнопки остаются. */
  | { kind: 'retry'; text: string };

/** Отметки инструмента для программы: чем рисовать ответ. Второй ключ — прежнее имя того же поля. */
export const cardToolMeta = {
  ui: { resourceUri: CARD_URI },
  'ui/resourceUri': CARD_URI,
};

const CSS = `
:root{color-scheme:light dark}
*{box-sizing:border-box}
body{margin:0;font:14px/1.45 var(--font-sans,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif);
color:var(--color-text-primary,light-dark(#141413,#faf9f5));background:transparent}
[hidden]{display:none!important}
#card{display:flex;flex-direction:column;gap:10px;padding:12px}
h1{margin:0;font-size:16px;line-height:1.35;font-weight:600}
p{margin:0;overflow-wrap:anywhere;white-space:pre-wrap}
.box{border:1px solid var(--color-border-secondary,light-dark(#1f1e1d4d,#dedcd14d));border-radius:var(--border-radius-md,8px)}
#rows{display:flex;flex-direction:column}
#rows label{flex:none;display:flex;gap:10px;align-items:flex-start;min-height:44px;padding:11px;cursor:pointer}
#rows label+label{border-top:1px solid var(--color-border-tertiary,light-dark(#1f1e1d26,#dedcd126))}
#rows input{flex:none;width:18px;height:18px;margin:1px 0 0;accent-color:var(--color-text-primary,currentColor)}
#rows span{min-width:0;overflow-wrap:anywhere;white-space:pre-wrap}
#whole{padding:10px 12px}
#foot{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px}
button{min-height:44px;padding:0 16px;font:inherit;font-weight:500;color:inherit;cursor:pointer;background:transparent;
border:1px solid var(--color-border-primary,light-dark(#1f1e1d66,#dedcd166));border-radius:var(--border-radius-md,8px)}
button:focus-visible,input:focus-visible{outline:2px solid var(--color-ring-primary,currentColor);outline-offset:2px}
#yes{color:var(--color-text-inverse,light-dark(#fff,#141413));background:var(--color-background-inverse,light-dark(#141413,#faf9f5));border-color:transparent}
button:disabled{opacity:.5;cursor:default}
.tall #card{height:var(--room)}
.tall .box{min-height:0;overflow:auto}
@media(max-width:480px){#yes,#no{flex:1}#site,#full{flex:1 0 100%}}
`;

/**
 * Разговор с программой — по спецификации MCP Apps 2026-01-26 (`ui/initialize`, `tool-result`, `tools/call`),
 * без чужих скриптов. Тексты из данных попадают на экран только через `textContent`.
 */
const SCRIPT = `
const words=JSON.parse(document.getElementById('words').textContent);
const $=(id)=>document.getElementById(id);
const waits=new Map();
let last=0,host={},caps={},data=null,busy=false,full=false;
const post=(m)=>parent.postMessage({jsonrpc:'2.0',...m},'*');
const tell=(method,params={})=>post({method,params});
const ask=(method,params)=>new Promise((yes,no)=>{const id=++last;waits.set(id,{yes,no});post({id,method,params})});
const show=(id,on)=>{$(id).hidden=!on};
function size(){
  const room=host.containerDimensions||{};
  const max=full?innerHeight:room.maxHeight||room.height;
  document.documentElement.classList.remove('tall');
  const need=Math.ceil($('card').getBoundingClientRect().height);
  const tall=!!max&&need>max;
  document.documentElement.classList.toggle('tall',tall);
  document.documentElement.style.setProperty('--room',max+'px');
  show('full',tall&&!full&&(host.availableDisplayModes||[]).includes('fullscreen'));
  tell('ui/notifications/size-changed',{width:document.documentElement.clientWidth,height:tall?max:need});
}
function dress(next){
  host={...host,...next};
  const root=document.documentElement;
  if(host.theme)root.style.colorScheme=host.theme;
  const vars=(host.styles&&host.styles.variables)||{};
  for(const k in vars)if(k.startsWith('--')&&vars[k])root.style.setProperty(k,vars[k]);
  const s=host.safeAreaInsets;
  if(s)$('card').style.padding=['top','right','bottom','left'].map((x)=>12+(+s[x]||0)+'px').join(' ');
  full=host.displayMode==='fullscreen';
  size();
}
function say(text,url){
  if(!data)$('head').textContent=words.title;
  data=null;
  $('notes').textContent=text;
  show('rows',false);show('whole',false);show('yes',false);show('no',false);
  $('site').dataset.url=url||'';show('site',!!url&&!!caps.openLinks);
  size();
}
function paint(d){
  if(d.kind==='retry'){$('notes').textContent=d.text;return size()}
  if(d.kind!=='ask')return say(d.text,d.url);
  data=d;
  $('head').textContent=d.notes[0];
  $('notes').textContent=d.notes.slice(1).join('\\n');
  $('whole').textContent=d.whole?d.rows[0].text:'';
  $('rows').replaceChildren(...(d.whole?[]:d.rows).map((r)=>{
    const label=document.createElement('label'),box=document.createElement('input'),text=document.createElement('span');
    box.type='checkbox';box.checked=true;box.value=r.id;text.textContent=r.text;
    label.append(box,text);return label;
  }));
  show('rows',!d.whole);show('whole',d.whole);show('yes',true);show('no',true);
  $('site').dataset.url=d.url;show('site',!!caps.openLinks);
  size();
}
const lock=(on)=>{busy=on;for(const b of document.querySelectorAll('#yes,#no,#rows input'))b.disabled=on};
const call=(action,lines)=>ask('tools/call',{name:words.tool,arguments:{key:data.key,action,lines}});
const textOf=(r)=>((r.content||[]).find((c)=>c.type==='text')||{}).text||'';
const cardOf=(r)=>(r._meta||{})[words.meta];
async function decide(action){
  if(busy||!data)return;
  const url=data.url;
  const lines=data.whole?[data.rows[0].id]:[...document.querySelectorAll('#rows input')].filter((x)=>x.checked).map((x)=>x.value);
  lock(true);
  try{
    const res=await call(action,lines),again=cardOf(res);
    if(again)return paint(again);
    const text=textOf(res)||words.failed;
    say(text,url);
    // Claude узнаёт итог от сервера, а не со слов человека.
    if(caps.updateModelContext)ask('ui/update-model-context',{content:[{type:'text',text}]}).catch(()=>{});
  }catch{
    // Ответ не дошёл: записано или нет, карточка не знает — кнопки остаются, повтор второй раз не запишет.
    $('notes').textContent=words.failed;size();
  }finally{lock(false)}
}
async function result(res){
  const card=cardOf(res);
  if(!card)return say(textOf(res).slice(0,600)||words.empty);
  paint(card);
  if(card.kind!=='ask')return;
  // Чат открыли заново: предложение могли решить раньше.
  lock(true);
  try{const now=cardOf(await call('look',[]));if(now)paint(now)}catch{}finally{lock(false)}
}
addEventListener('message',(e)=>{
  const m=e.data;
  if(e.source!==parent||!m||m.jsonrpc!=='2.0')return;
  if(m.method===undefined){
    const w=waits.get(m.id);waits.delete(m.id);
    if(w)m.error?w.no(m.error):w.yes(m.result||{});
  }else if(m.method==='ui/notifications/tool-result')result(m.params||{});
  else if(m.method==='ui/notifications/tool-cancelled')say(words.empty);
  else if(m.method==='ui/notifications/host-context-changed')dress(m.params||{});
  else if(m.method==='ping'||m.method==='ui/resource-teardown')post({id:m.id,result:{}});
  else if(m.id!==undefined)post({id:m.id,error:{code:-32601,message:'Method not found'}});
});
$('yes').onclick=()=>decide('accept');
$('no').onclick=()=>decide('reject');
$('site').onclick=()=>ask('ui/open-link',{url:$('site').dataset.url}).catch(()=>{});
$('full').onclick=()=>ask('ui/request-display-mode',{mode:'fullscreen'}).then((r)=>dress({displayMode:r.mode})).catch(()=>{});
addEventListener('resize',()=>size());
ask('ui/initialize',{protocolVersion:'2026-01-26',appInfo:{name:'buhuchet-approve',version:'1'},
  appCapabilities:{availableDisplayModes:['inline','fullscreen']}}).then((r)=>{
  caps=r.hostCapabilities||{};dress(r.hostContext||{});tell('ui/notifications/initialized');
}).catch(()=>say(words.failed));
`;

const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

/** Страница карточки: слова — из словаря, данных предложения в ней нет. */
export function approveCardHtml(t: Tr, title: string): string {
  const words = JSON.stringify({
    title,
    tool: CARD_TOOL,
    meta: CARD_META,
    failed: t('ai.chat.card_failed'),
    empty: t('ai.chat.card_empty'),
  }).replaceAll('<', '\\u003c');
  const button = (id: string, key: string) =>
    `<button type="button" id="${id}" hidden>${escape(t(key))}</button>`;
  return `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)}</title><style>${CSS}</style></head>
<body><main id="card"><h1 id="head">${escape(title)}</h1><p id="notes" role="status">${escape(t('ai.chat.card_wait'))}</p>
<div id="rows" class="box" hidden></div><p id="whole" class="box" hidden></p>
<div id="foot">${button('full', 'ai.chat.card_full')}${button('site', 'ai.chat.card_site')}${button('no', 'ai.chat.card_no')}${button('yes', 'ai.chat.card_yes')}</div></main>
<script type="application/json" id="words">${words}</script><script type="module">${SCRIPT}</script></body></html>`;
}
