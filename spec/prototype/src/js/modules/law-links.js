'use strict';
// Ссылки на закон у налогов, видов отчётов, режимов, льгот и ставок единого налога (доработки 30.11.2026, ТЗ «Ссылки на закон у налогов и отчётов»)
// Ссылка: {act, ref, ed, url, exact, at?, check?} — акт из справочника «Акты и редакции», место («ст. 423»), сверенная редакция, адрес этой редакции,
// exact:false — откроется не сама статья, а место из at («глава 25»); check — ссылку надо сверить. Ссылка открывает сверенную редакцию, а не последнюю
const LAW_ACTS=DB.ref.lawActs||(DB.ref.lawActs=[]);
const lawAct=k=>LAW_ACTS.find(a=>a.key===k);
// Только https: другой адрес не становится ссылкой (страница закона не загружается платформой, текст закона не хранится)
const lawHttps=u=>/^https:\/\/[^\s"'<>]+$/i.test(String(u||'').trim())?String(u).trim():'';
const lawName=l=>{const a=lawAct(l.act);return `${a?a.short:l.act||'Акт'}${l.ref?', '+l.ref:''}`};
// «Налоговый кодекс, ст. 423 · ред. 06.08.2026»
const lawLabel=l=>lawName(l)+(l.ed?' · ред. '+l.ed:'');
// Серые пометки: куда откроется, если не на саму статью; адреса нет; надо сверить
const lawMarks=l=>[!lawHttps(l.url)?'адрес уточняется':l.exact===false&&l.at?'откроется: '+l.at:'',l.check?'сверить':''].filter(Boolean);
const lawA=(url,html,cls)=>`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer"${cls?` class="${cls}"`:''}>${html}</a>`;
// Список ссылок записи: по одной в строке
function lawHtml(list){list=(list||[]).filter(l=>l&&(l.act||l.ref));if(!list.length)return '';
  return `<ul class="law-ul">${list.map(l=>{const u=lawHttps(l.url),m=lawMarks(l);
    return `<li>${ic('link','sm')}<span>${u?lawA(u,esc(lawLabel(l))):`<span>${esc(lawLabel(l))}</span>`}${m.length?` <span class="faint law-m">· ${esc(m.join(' · '))}</span>`:''}</span></li>`}).join('')}</ul>`}
// Строка «Закон» для tgKv (значение уже HTML)
const lawRow=x=>x&&(x.law||[]).length?['Закон',lawHtml(x.law),1]:null;
// Сколько ссылок справочников ведёт на акт, по редакциям: {"06.08.2026": 120, …}
const LAW_DICTS=()=>[['taxes','Налоги',TAXES,'code'],['types','Виды отчётов',RT,'id'],['regimes','Режимы',DICT.regimes.items,'code'],['benefits','Льготы и статусы',DICT.benefits.items,'code'],['enrates','Ставки единого налога',EN_TABLE,'code']];
function lawUses(key){const by={};let n=0;LAW_DICTS().forEach(([,,rows])=>rows.forEach(r=>(r.law||[]).forEach(l=>{if(l.act===key){n++;by[l.ed||'—']=(by[l.ed||'—']||0)+1}})));return {n,by}}
// Окно акта: название, редакция, чем внесена, адрес; у администратора — ещё ссылки по редакциям и перевод на новую редакцию (law-admin.js)
function lawActViewDlg(a){const u=lawHttps(a.url),us=lawUses(a.key);
  openModal({size:'mid',render:()=>({title:esc(a.short||a.name),sub:'Справочник платформы «Акты и редакции»',body:`<div class="tg">${tgSec('Акт',tgKv([['Полное название',a.name],['Редакция',a.edition?'от '+a.edition:'без редакции'],['Чем внесена',a.editionLaw],['Адрес',u?lawA(u,esc(u.replace(/^https:\/\//,'')),'law-url'):'адрес уточняется',1],['Примечание',a.note]]),'book')}
    ${tgSec('Где используется',us.n?`<p class="pk-p">${us.n} ${plural(us.n,'ссылка','ссылки','ссылок')} в описаниях налогов, видов отчётов, режимов, льгот и ставок единого налога: ${Object.entries(us.by).map(([e,c])=>`ред. ${esc(e)} — ${c}`).join(', ')}.</p>`:'<p class="pk-p faint">Пока ни одна запись справочников не ссылается на этот акт.</p>','list')}</div>`,
    foot:`${u?lawA(u,`${ic('link','sm')}Открыть`,'btn'):''}<div class="grow"></div><button class="btn cta" data-close>Закрыть</button>`})})}
// Вкладка для организации в «Справочниках платформы»: только просмотр
const lawOrgDef=()=>({n:LAW_ACTS.length,rows:()=>LAW_ACTS,cols:[{key:'short',label:'Акт',type:'text',w:260,val:a=>a.short,html:a=>`<span class="strong">${esc(a.short)}</span>`},{key:'edition',label:'Редакция',type:'text',w:120,val:a=>a.edition||'—'},{key:'name',label:'Полное название',type:'text',w:380,val:a=>a.name},
  {key:'url',label:'Открыть',type:'text',w:110,val:a=>lawHttps(a.url)?'Открыть':'',html:a=>lawHttps(a.url)?lawA(lawHttps(a.url),`${ic('link','sm')}Открыть`,'linkbtn'):'<span class="faint">адрес уточняется</span>'}],open:lawActViewDlg,title:'short',sort:null});
