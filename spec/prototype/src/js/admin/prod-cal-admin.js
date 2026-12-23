'use strict';
// Админка: правка дня производственного календаря и загрузка файла года — приказа Министерства труда в PDF (v215).
// Файл читает core/pdf-text.js; из текста берутся праздники, сокращённые дни, решения «является выходным днём» и таблица нормы рабочего времени
/* ═════════════ Производственный календарь: правка ═════════════ */
const pcalSnap=()=>({h:Object.assign({},HOLIDAYS),w:[...WORK_SAT],y:structuredClone(CAL_YEARS)});
function pcalBack(s){Object.keys(HOLIDAYS).forEach(k=>delete HOLIDAYS[k]);Object.assign(HOLIDAYS,s.h);WORK_SAT.clear();s.w.forEach(d=>WORK_SAT.add(d));if(s.y){CAL_YEARS.length=0;CAL_YEARS.push(...structuredClone(s.y))}}
// Предпросмотр: правка вносится и сразу откатывается (duePreview)
const pcalTry=fn=>{const s=pcalSnap();fn();return ()=>pcalBack(s)};
const PCAL_ED=[['std','Обычный день (по дню недели)'],['hol','Нерабочий праздничный день'],['mov','Перенесённый выходной'],['off','Выходной по решению (например, день голосования)'],['short','Сокращённый день (на час короче)'],['sth','Государственный праздник, день рабочий'],['work','Рабочая суббота']];
const PCAL_NEED=new Set(['hol','mov','off','short','sth']);
// Записать вид дня. Праздник «каждый год», отменённый на одну дату, хранится пустым названием на эту дату: другие годы не меняются
function pcalPut(d,k,n){const y=+d.slice(0,4),mm=d.slice(5),rec=HOLIDAYS[mm];let c=calYear(y);if(!c&&(k==='short'||k==='sth'||k==='off')){c={y,marks:{},own:1};CAL_YEARS.push(born(c))}
  const old=c&&c.marks[d]||{};if(c)delete c.marks[d];WORK_SAT.delete(d);delete HOLIDAYS[d];n=String(n||'').trim();
  if(k==='hol'||k==='mov'||k==='off'){const v=k==='mov'&&!/^Перенос/.test(n)?'Перенос: '+n:n;if(k!=='hol'||rec!==v)HOLIDAYS[d]=v;if(k==='off')c.marks[d]={o:1,n};else if(old.h)c.marks[d]={h:1,n}}
  else{if(rec)HOLIDAYS[d]='';if(k==='work')WORK_SAT.add(d);if(k==='short')c.marks[d]=Object.assign({n,s:1},old.h?{h:1}:{});if(k==='sth')c.marks[d]={n,h:1}}}
function pcalEditDlg(d0,pre={}){const cy=+TODAY.slice(0,4),st={d:d0||TODAY,k:null,n:null};const load=()=>{st.k=pcalKind(st.d);if(st.k==='wk')st.k=(calMark(st.d)||{}).s?'short':(calMark(st.d)||{}).h?'sth':'std';st.n=pcalName(st.d);if(st.k==='work')st.n=''};load();if(pre.k)st.k=pre.k;let saved=false;
  openModal({form:true,onClose:()=>{if(pre.after)pre.after(saved?st:null)},render:m=>({title:'Изменить день календаря',sub:`Сейчас: ${esc(PCAL_K[pcalKind(st.d)][0])}${pcalName(st.d)?`, ${esc(pcalName(st.d))}`:''}`,
    body:`<div class="form">${fld('Дата',inp('pe-d',st.d,`type="date" min="${cy}-01-01" max="${cy+1}-12-31"`),{req:true,id:'pe-d'})}${fld('Вид дня',sel('pe-k',PCAL_ED,st.k),{req:true,id:'pe-k'})}${PCAL_NEED.has(st.k)?fld('Название',inp('pe-n',st.n||'','maxlength="160" placeholder="Например: Орозо айт"'),{req:true,full:true,id:'pe-n'}):''}</div><div class="note" id="pe-due">${ic('info')}<span></span></div><div class="hint">Изменение действует только на эту дату и сразу видно всем организациям.</div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="pe-ok">Сохранить</button>',
    mount(el){const snap=()=>{st.k=val(el,'pe-k');if($('#pe-n',el))st.n=val(el,'pe-n')};const ok=()=>/^\d{4}-\d\d-\d\d$/.test(st.d)&&[cy,cy+1].includes(+st.d.slice(0,4));
      const due=()=>{const n=ok()?duePreview(()=>pcalTry(()=>pcalPut(st.d,st.k,st.n||'Праздник')),true):0;$('#pe-due',el).classList.toggle('warn',n>0);$('#pe-due span',el).textContent=ok()?dueNote(n):'Укажите дату текущего или следующего года'};due();
      $('#pe-d',el).onchange=e=>{st.d=e.target.value;if(ok())load();m.draw()};$('#pe-k',el).onchange=()=>{snap();m.draw()};if($('#pe-n',el))$('#pe-n',el).oninput=()=>{st.n=val(el,'pe-n')};
      $('#pe-ok',el).onclick=()=>{snap();const w=D(st.d||TODAY).getUTCDay();
        if(![setErr(el,'pe-d',ok()?'':`Дата — только ${cy} или ${cy+1} года`),setErr(el,'pe-k',st.k==='work'&&w!==6?'«Рабочая суббота» — только у субботы':''),setErr(el,'pe-n',PCAL_NEED.has(st.k)&&!st.n.trim()?'Введите название':'')].every(Boolean))return;
        const was=PCAL_K[pcalKind(st.d)][0]+(pcalName(st.d)?` «${pcalName(st.d)}»`:'');pcalPut(st.d,st.k,st.n);HOL_AUD[st.d]=Object.assign(HOL_AUD[st.d]||born({}),{_ub:S.me,_ua:nowStamp()});
        const now=PCAL_K[pcalKind(st.d)][0]+(pcalName(st.d)?` «${pcalName(st.d)}»`:''),n=recalcDues();pdLog(`Календарь: ${fmtD(st.d)} — было: ${was}, стало: ${now}`,'calendar');saved=true;PCAL.d=st.d;PCAL.y=+st.d.slice(0,4);m.close();refreshAll();toast(`Календарь обновлён${dueDone(n)}`,'calendar')}}})})}

/* ═════════════ Файл года ═════════════ */
const PCAL_NR={d5:'рабочие дни, 5 дней',w5:'выходные, 5 дней',h5:'нерабочие праздничные, 5 дней',d6:'рабочие дни, 6 дней',w6:'выходные, 6 дней',h6:'нерабочие праздничные, 6 дней',cal:'календарные дни',h40:'часы при 40-часовой неделе',h36:'часы при 36-часовой неделе',h24:'часы при 24-часовой неделе'};
const PCAL_RX={m:'('+MONTHS_G.join('|')+')',days:'((?:\\d{1,2}(?:\\s*,\\s*|\\s+и\\s+|\\s*[-–]\\s*(?=\\d))?)+)'};
const pcalCap=s=>{s=s.replace(/\s+/g,' ').replace(/[«»*]/g,'').trim();return s.charAt(0).toUpperCase()+s.slice(1)};
// «1, 2 и 5 января – название» → даты; диапазон «1–7 января» раскрывается
function pcalDates(y,txt,named){const o={},re=new RegExp(PCAL_RX.days+'\\s*[-–]?\\s*'+PCAL_RX.m+(named?'\\s*[–—-]\\s*([^;.]+)':''),'gi');let m;
  while(m=re.exec(txt)){const mo=MONTHS_G.indexOf(m[2].toLowerCase())+1;m[1].split(/,|\sи\s/).forEach(p=>{const r=p.trim().split(/\s*[-–]\s*/).filter(Boolean).map(Number);if(!r.length)return;for(let i=r[0];i<=(r[1]||r[0]);i++){const d=mkDate(y,mo,i);if(i>=1&&+d.slice(5,7)===mo)o[d]=named?pcalCap(m[3].replace(/\s+явля(ют|ет)ся.*$/i,'')):''}})}
  return o}
function pcalParse(raw){const txt=raw.split('\n').filter(l=>!/Powered by TCPDF|Кол койгон/.test(l)).join('\n').replace(/\s+/g,' ');let m;const R={warn:[]};
  m=/Производственный календарь на (\d{4}) год/i.exec(txt);if(!m)return {err:raw.trim().length<200?'В файле нет текста: похоже, это скан. Нужен файл, в котором текст можно выделить.':'Это не похоже на производственный календарь: нет строки «Производственный календарь на … год».'};
  const y=R.y=+m[1];
  m=/№\s*(\d+)\s*,\s*(\d\d)\.(\d\d)\.(\d{4})\s+Кол койгон|Кол койгон[^\n№]*№\s*(\d+)\s*,\s*(\d\d)\.(\d\d)\.(\d{4})/.exec(raw.replace(/\n/g,' '));if(m){const g=m[1]?m.slice(1,5):m.slice(5,9);R.no=g[0];R.date=`${g[3]}-${g[2]}-${g[1]}`}
  m=new RegExp('Отменить приказ[^№]*№\\s*(\\d+)\\s+от\\s+(\\d{1,2})\\s+'+PCAL_RX.m+'\\s+(\\d{4})','i').exec(txt);if(m)R.rep=`№ ${m[1]} от ${fmtD(mkDate(+m[4],MONTHS_G.indexOf(m[3].toLowerCase())+1,+m[2]))}`;
  R.avg={};for(const x of txt.matchAll(/при (40|36|24)-часовой рабочей неделе\s*[–-]\s*([\d,]+)/g))R.avg['h'+x[1]]=+x[2].replace(',','.');if(!Object.keys(R.avg).length)R.avg=null;
  const seg=(a,b)=>{const i=txt.search(a);if(i<0)return '';const r=txt.slice(i),j=r.slice(5).search(b);return j<0?r.slice(0,3000):r.slice(0,j+5)};
  const st=seg(/Государственны[а-я]+ праздничны[а-я]+ дн/i,/Нерабочие праздничные дни/i),nh=seg(/Нерабочие праздничные дни/i,/Предпраздничные сокращ/i),sh=seg(/Предпраздничные сокращ/i,/День голосования|Приложение|Норма рабочего|Примечание|является выходным/i);
  R.state=pcalDates(y,st,true);R.hol=pcalDates(y,nh.replace(/определяемые по лунному календарю, и /i,'; '),true);R.short=pcalDates(y,sh);R.off={};
  for(const x of txt.matchAll(new RegExp('([^.;]{3,160}?)\\s(\\d{1,2})\\s+'+PCAL_RX.m+'\\s+явля(?:ется|ются) выходным','gi')))R.off[mkDate(y,MONTHS_G.indexOf(x[3].toLowerCase())+1,+x[2])]=pcalCap(x[1]);
  if(!Object.keys(R.hol).length)return {err:`Нашёлся календарь на ${y} год, но в нём не удалось прочитать список нерабочих праздничных дней.`};
  if(!Object.keys(R.short).length)R.warn.push('Сокращённые дни в файле не найдены.');
  if(/перенос[а-я]*\s+(выходн|рабоч)|переносится\s+(выходн|рабоч|на)/i.test(txt))R.warn.push('В файле есть слова о переносе выходных. Проверьте эти дни и поправьте их вручную после загрузки.');
  // Норма: строки по 17 чисел — 12 месяцев, 4 квартала и год
  const nt=seg(/Норма рабочего времени (на|в) \d{4}/i,/Примечание|жылга иш убакты|Кыргыз Республикасынын/i).replace(/\bгод[уа]?\b/g,' '),rows=[...nt.matchAll(/(?<![\d,-])(?:\d+(?:,\d+)?\s+){16}\d+(?:,\d+)?(?![\d,-])/g)].map(x=>x[0].trim().split(/\s+/).map(v=>+v.replace(',','.'))).slice(0,10);
  const near=(a,b)=>Math.abs(a-b)<.06,good=r=>[0,1,2,3].every(q=>near(r[q*4]+r[q*4+1]+r[q*4+2],r[q*4+3]))&&near(r[3]+r[7]+r[11]+r[15],r[16]),mon=r=>r.slice(0,16).filter((_,i)=>i%4<3),K=['d5','w5','h5','d6','w6','h6','cal','h40','h36','h24'];
  if(rows.length===10&&rows[6][16]===(pcalDays(y,2).length===29?366:365)){R.norm={};rows.forEach((r,i)=>R.norm[K[i]]=mon(r));const bad=rows.map((r,i)=>good(r)?'':K[i]).filter(Boolean);if(bad.length)R.warn.push(`В таблице приказа итоги не сходятся с месяцами, строка: ${bad.map(k=>PCAL_NR[k]).join('; ')}. Похоже на опечатку в файле.`)}
  else R.warn.push('Таблицу нормы рабочего времени прочитать не удалось: часы будут посчитаны по календарю.');
  // Сверка дней с нормой: рабочие дни и часы по списку праздников против таблицы приказа
  const src={h:d=>d in R.hol,o:d=>d in R.off,w:()=>false,s:d=>d in R.short};R.calc=Array.from({length:12},(_,i)=>pcalCount(pcalDays(y,i+1),src));
  if(R.norm){const dd=R.calc.map((r,i)=>r.d5!==R.norm.d5[i]?`${MONTHS[i]}: ${r.d5} по списку, ${R.norm.d5[i]} в таблице`:'').filter(Boolean),hh=R.calc.map((r,i)=>r.d5===R.norm.d5[i]&&r.h40!==R.norm.h40[i]?i:-1).filter(i=>i>=0);
    if(dd.length)R.warn.push('Рабочие дни в списке и в таблице приказа не сходятся: '+dd.join('; ')+'.');if(hh.length)R.note=`В приказе часы за ${hh.map(i=>MONTHS[i]).join(', ')} посчитаны без вычета часа за сокращённые дни.`}
  return R}
// Чем файл отличается от того, что в календаре сейчас. Орозо айт и Курман айт в файле без дат, поэтому остаются как есть
function pcalDiff(R){const y=R.y,a=[],now=d=>PCAL_K[pcalKind(d)][0];for(let m=1;m<=12;m++)pcalDays(y,m).forEach(d=>{const k=pcalKind(d),n=pcalName(d);if(pcalLunar(holidayName(d))&&!(d in R.hol))return;
    const w=D(d).getUTCDay(),h=R.state[d]?1:0,k2=d in R.hol?'hol':d in R.off?'off':w===0||w===6?'wk':d in R.short?'short':h?'sth':'std',mk=calMark(d)||{},m2=(d in R.short?1:0)+'|'+h,m1=(mk.s?1:0)+'|'+(mk.h?1:0);
    if(k!==k2)a.push({d,from:k,to:k2,n:R.hol[d]||R.off[d]||R.state[d]||n});else if(k2!=='hol'&&m1!==m2)a.push({d,from:k,to:k2,n:R.state[d]||'Сокращённый день для шестидневной недели',soft:1})});return a}
function pcalShortName(R,d){if(R.state[d])return R.state[d];const nx=addDays(d,1);return R.hol[nx]?`Перед праздником: ${R.hol[nx]}`:d.slice(5)==='12-31'?'Перед Новым годом':'Предпраздничный день'}
function pcalApply(R,file){const y=R.y,Y=String(y);Object.keys(HOLIDAYS).forEach(k=>{if(k.length===10&&k.startsWith(Y)&&(!pcalLunar(HOLIDAYS[k])||k in R.hol))delete HOLIDAYS[k]});[...WORK_SAT].forEach(d=>{if(d.startsWith(Y))WORK_SAT.delete(d)});
  Object.keys(HOLIDAYS).forEach(k=>{if(k.length===5){const d=Y+'-'+k;if(!(d in R.hol)&&!(d in R.off)&&HOLIDAYS[d]==null&&+k.slice(3)<=pcalDays(y,+k.slice(0,2)).length)HOLIDAYS[d]=''}});
  Object.entries(R.hol).forEach(([d,n])=>{if(!HOLIDAYS[d.slice(5)])HOLIDAYS[d]=n});const marks={};Object.entries(R.off).forEach(([d,n])=>{HOLIDAYS[d]=n;marks[d]={o:1,n}});
  Object.entries(R.state).forEach(([d,n])=>{if(!(d in R.hol))marks[d]={n,h:1}});Object.keys(R.short).forEach(d=>{marks[d]=Object.assign({n:pcalShortName(R,d),s:1},R.state[d]?{h:1}:{})});
  const i=CAL_YEARS.findIndex(x=>x.y===y),c=born({y,no:R.no||'',date:R.date||'',rep:R.rep||'',file:file||'',note:R.note||'',marks,norm:R.norm||null,avg:R.avg||null});if(i>=0)CAL_YEARS[i]=c;else CAL_YEARS.push(c);CAL_YEARS.sort((a,b)=>a.y-b.y)}
function pcalFileDlg(){const cy=+TODAY.slice(0,4),st={busy:false,err:'',R:null,file:'',txt:'',man:false};
  const take=raw=>{const R=pcalParse(raw);if(!R.err&&R.y!==cy&&R.y!==cy+1)R.err=`В файле календарь на ${R.y} год. Загрузить можно ${cy} или ${cy+1} год.`;if(R.err){st.err=R.err;st.R=null}else{st.err='';st.R=R;st.diff=pcalDiff(R);st.due=duePreview(()=>pcalTry(()=>pcalApply(R)),true);st.fp=JSON.stringify(pcalSnap())}};
  openModal({size:'mid',form:false,render:m=>{const R=st.R;
    if(!R)return {title:'Загрузить файл года',sub:'Приказ Министерства труда с производственным календарём, один файл на год',body:`${st.err?`<div class="note bad" role="alert">${ic('alert')}<span>${esc(st.err)}</span></div>`:''}
      <label class="drop" id="pf-drop">${ic('upload')}<b>${st.busy?'Читаю файл…':'Выберите PDF или перетащите его сюда'}</b><span>До 20 МБ. Подходит файл с сайта министерства, в котором текст можно выделить</span><input type="file" id="pf-f" accept=".pdf,application/pdf" hidden ${st.busy?'disabled':''}></label>
      ${st.man?fld('Текст приказа',`<textarea class="inp" id="pf-t" style="min-height:160px" maxlength="60000" placeholder="Производственный календарь на ${cy+1} год…">${esc(st.txt)}</textarea>`,{full:true,id:'pf-t',hint:'Скопируйте из файла русский текст обоих приложений'})+'<button type="button" class="btn" id="pf-go">Прочитать текст</button>':'<button type="button" class="linkbtn" id="pf-man">Файл не читается? Вставить текст приказа</button>'}`,
      foot:'<div class="grow"></div><button class="btn ghost" data-close>Отмена</button>',
      mount(el){const f=$('#pf-f',el),dz=$('#pf-drop',el),read=async x=>{if(!x||st.busy)return;st.err='';if(x.size>PDF_MAX){st.err='Файл больше 20 МБ.';m.draw();return}st.busy=true;st.file=x.name;m.draw();
          try{take(await pdfText(await x.arrayBuffer()))}catch(e){st.err=e.message==='not pdf'?'Это не PDF. Нужен файл приказа в формате PDF.':e.message==='locked'?'Файл защищён паролем. Сохраните копию без защиты.':'Файл не удалось прочитать. Вставьте текст приказа вручную.'}st.busy=false;if(!m.closed)m.draw()};
        f.onchange=()=>read(f.files[0]);dz.ondragover=e=>{e.preventDefault();dz.classList.add('over')};dz.ondragleave=()=>dz.classList.remove('over');dz.ondrop=e=>{e.preventDefault();dz.classList.remove('over');read(e.dataTransfer.files[0])};
        const b=$('#pf-man',el);if(b)b.onclick=()=>{st.man=true;m.draw()};const g=$('#pf-go',el);if(g)g.onclick=()=>{st.txt=val(el,'pf-t');st.file='';take(st.txt);m.draw()}}};
    const tot=pcalSum(R.calc),D1=st.diff,old=calYear(R.y),nn=k=>R.norm?R.norm[k].reduce((a,b)=>a+b,0):tot[k];
    return {title:`Календарь на ${R.y} год`,sub:R.no?`Приказ № ${esc(R.no)} от ${fmtD(R.date)}${R.rep?`, отменяет приказ ${esc(R.rep)}`:''}`:'Номер и дата приказа в файле не указаны',
      body:`<div class="plates static">${plate({id:'a',icon:'briefcase',color:'green',label:'Рабочих дней',value:nn('d5')})}${plate({id:'b',icon:'star',color:'red',label:'Нерабочих праздничных',value:Object.keys(R.hol).length})}${plate({id:'c',icon:'clock',color:'yellow',label:'Сокращённых дней',value:Object.keys(R.short).length})}${plate({id:'d',icon:'gauge',color:'blue',label:'Рабочих часов',value:pcalN(Math.round(nn('h40')*10)/10)})}</div>
        ${R.warn.map(w=>`<div class="note warn">${ic('alert')}<span>${esc(w)}</span></div>`).join('')}${R.norm&&!R.warn.some(w=>/^Рабочие дни в списке/.test(w))?`<div class="note">${ic('check')}<span>Дни из списка праздников сходятся с таблицей нормы по всем 12 месяцам.</span></div>`:''}
        ${R.no?'':`<div class="form">${fld('Номер приказа',inp('pf-no',st.no||'','maxlength="20"'),{id:'pf-no',hint:'Необязательно'})}${fld('Дата приказа',inp('pf-dt',st.dt||'','type="date"'),{id:'pf-dt',hint:'Необязательно'})}</div>`}
        <div class="note ${st.due?'warn':''}">${ic(st.due?'alert':'info')}<span>${dueNote(st.due)}</span></div>
        <div class="box"><h3>Что изменится: ${D1.length}</h3>${D1.length?`<ul class="tl pcal-df">${D1.map(x=>`<li><span class="t">${fmtD(x.d)}</span><span>${esc(x.n||'')}<br><span class="w">${x.soft?'уточнится отметка':`${esc(PCAL_K[x.from][0])} → ${esc(PCAL_K[x.to][0])}`}</span></span></li>`).join('')}</ul>`:`<span class="faint">Дни совпадают с календарём${old&&!old.own?'':'. Добавятся сведения о приказе и норма часов'}.</span>`}</div>
        <div class="hint">Даты Орозо айт и Курман айт в приказ не входят, они останутся как есть.${old&&!old.own?` Календарь на ${R.y} год уже загружен: новый файл его заменит. Правки этого года, сделанные вручную, пропадут.`:''}</div>`,
      foot:`<button class="btn ghost" id="pf-back">${ic('left','sm')}Другой файл</button><div class="grow"></div><button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="pf-ok">Загрузить ${R.y} год</button>`,
      mount(el){$('#pf-back',el).onclick=()=>{st.R=null;st.err='';m.draw()};$('#pf-ok',el).onclick=()=>{const s=pcalSnap();if(JSON.stringify(s)!==st.fp){take(st.txt||'');st.R=null;st.err='Календарь изменился, пока было открыто окно. Выберите файл ещё раз.';m.draw();return}
        if(!R.no&&$('#pf-no',el)){R.no=val(el,'pf-no').trim();R.date=R.no?val(el,'pf-dt'):''}
        pcalApply(R,st.file);const add=D1.filter(x=>pcalOff(x.to)&&!pcalOff(x.from)).length;PD_LOADS.push({id:'L'+(PD_LOADS.length+1),at:nowStamp(),by:S.me,dict:'calendar',rows:Object.keys(R.hol).length+Object.keys(R.off).length+Object.keys(R.short).length,add,chg:D1.length-add,off:0,err:0,snap:{},all:s,added:[],rolled:false});
        const n=recalcDues();pdLog(`Календарь: загружен файл ${R.y} года${R.no?` (приказ № ${R.no}${R.date?` от ${fmtD(R.date)}`:''})`:''}, изменено дней: ${D1.length}`,'calendar');PCAL.y=R.y;PCAL.d=null;m.close();refreshAll();toast(`Календарь ${R.y} года загружен${dueDone(n)}`,'calendar')}}}}})}
