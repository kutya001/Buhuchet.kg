'use strict';
// Админка: «Справочники платформы» → «ГКЭД» — дерево и список кодов, правка, «Действует», выгрузка и загрузка Excel
/* ═════════════ Справочник ГКЭД (gkedDB.json) ═════════════ */
const GK_LV_IN=Object.fromEntries(Object.entries(GK_LV).map(([k,v])=>[norm(v),k]));
// Где используется код: у контрагентов и в перечнях «Виды деятельности (ГКЭД)» справочников
function gkUsed(code){const cps=CPS.filter(c=>cpCodes(c).includes(code)).length;const rules=[...DICT.regimes.items,...DICT.benefits.items,...EN_TABLE,...TAXES,...RT].filter(x=>x.gked&&[...(x.gked.in||[]),...(x.gked.ex||[])].includes(code)).length;return {cps,rules,n:cps+rules}}
const gkUsedTxt=u=>[u.cps?`у ${u.cps} ${plural(u.cps,'контрагента','контрагентов','контрагентов')}`:'',u.rules?`в ${u.rules} ${plural(u.rules,'перечне','перечнях','перечнях')} справочников`:''].filter(Boolean).join(' и ');
const gkRuleHtml=r=>gkEmpty(r)?'<span class="faint">все виды</span>':`<span class="mono">${esc(gkRuleTxt(r))}</span>${gkToVerify(r)?` <span class="pill orange sm" title="${esc([r.note,r.verify&&'Сверить: '+r.verify].filter(Boolean).join('. '))}">${ic('alert')}сверить</span>`:''}`;
function gkOffToggle(x,on){x.active=on;touch(x);pdLog(`ГКЭД: ${x.code} — «Действует»: ${on?'да':'нет'}`,'gked');refreshAll();toast(on?'Код снова действует':'Код снят с действия: у контрагентов он останется с пометкой «Не действует»')}
function gkActions(x){const u=gkUsed(x.code),kids=gkKids(x.code).length;return [{label:'Изменить',icon:'edit',run:()=>gkEditDlg(x)},{sep:true},
  x.active!==false?{label:'Снять «Действует»',icon:'ban',sub:'Код не предлагается в новых записях; у контрагентов остаётся с пометкой «Не действует»',run:()=>gkOffToggle(x,false)}:{label:'Вернуть «Действует»',icon:'check',run:()=>gkOffToggle(x,true)},
  {label:'Удалить',icon:'trash',danger:true,disabled:!!(u.n||kids),reason:u.n?`Указан ${gkUsedTxt(u)} — можно только снять «Действует»`:kids?'У кода есть вложенные коды':'',run:()=>confirmDlg({title:`Удалить код ${esc(x.code)}?`,text:'Код нигде не используется и будет удалён из справочника.',ok:'Удалить',danger:true,run:()=>{GK.splice(GK.indexOf(x),1);gkIndex();pdLog(`ГКЭД: удалён код ${x.code} «${x.name}»`,'gked');refreshAll();toast('Удалено')}})}]}
function renderGked(body,fresh){gkIndex();const view=store.get('gk.view','tree');const nSel=GK.filter(gkLeaf).length,nOff=GK.filter(x=>x.active===false).length;
  body.innerHTML=`<div class="note">${ic('info')}<span>Государственный классификатор видов экономической деятельности КР, ред. 2022 (файл gkedDB.json): ${GK.length} ${plural(GK.length,'код','кода','кодов')}, из них ${nSel} подклассов — их выбирают у контрагентов. Связь с налогами задаётся не здесь, а полем «Виды деятельности (ГКЭД)» у режимов, ставок единого налога, льгот и статусов и видов отчётов. Код, который где-то указан, удалить нельзя — только снять «Действует».${nOff?` Снято с действия: ${nOff}.`:''}</span></div>
    <div class="row"><span class="muted">Выгрузка и загрузка через Excel: сопоставление по коду, перед применением — сравнение.</span><div class="grow"></div><div class="seg" role="group" aria-label="Вид" id="gk-view">${[['tree','Дерево'],['list','Список']].map(([k,l])=>`<button type="button" data-v="${k}" class="${view===k?'on':''}">${l}</button>`).join('')}</div><button class="btn sm" data-exp="gked">${ic('download','sm')}Выгрузить</button><button class="btn sm" data-imp="gked">${ic('upload','sm')}Загрузить</button></div>
    <div class="box"><div class="row"><h3 style="margin:0">Группы кодов</h3><span class="hint grow">Общие наборы кодов: что каждый делает в едином налоге (ст. 419) и в тарифе СПиНО (ЛЬГ-29). Изменение группы сразу меняет «Кроме» и «Предупреждать при ГКЭД» у обоих</span><button class="btn sm" data-exp="gkgroups">${ic('download','sm')}Выгрузить</button><button class="btn sm" data-imp="gkgroups">${ic('upload','sm')}Загрузить</button></div><div id="gk-grp"></div></div>
    <div id="pg"></div>${pdHistHtml('gked')}`;
  grid($('#gk-grp',body),{id:'adm-gkgrp',rid:g=>g.id,fixedView:'table',audit:false,cols:[{key:'name',label:'Группа',type:'text',w:280,val:g=>g.name,html:g=>`<span class="strong">${esc(g.name)}</span>`},{key:'codes',label:'Коды',type:'text',w:220,val:g=>(g.codes||[]).join(', '),cls:'mono'},
    {key:'en',label:'Единый налог',type:'text',w:220,val:g=>gkActTxt(g,'en')},{key:'spino',label:'СПиНО',type:'text',w:200,val:g=>gkActTxt(g,'spino')},{key:'why',label:'Почему',type:'text',w:360,val:g=>g.why||'',hide:true}],
    rows:()=>GKG,title:'name',noun:['группа','группы','групп'],open:gkGrpDlg,actions:g=>[{label:'Изменить',icon:'edit',run:()=>gkGrpDlg(g)}]});
  $('#gk-view',body).onclick=e=>{const b=e.target.closest('[data-v]');if(!b)return;store.set('gk.view',b.dataset.v);renderPage()};
  if(view==='tree')return gkTree($('#pg',body));
  grid($('#pg',body),{id:'adm-gked',rid:x=>x.code,bulk:[{label:'Снять «Действует»',icon:'ban',run:(rs,done)=>{rs.forEach(x=>{x.active=false;touch(x)});pdLog(`ГКЭД: снято с действия ${rs.length} ${plural(rs.length,'код','кода','кодов')}`,'gked');done();refreshAll()}},{label:'Вернуть «Действует»',icon:'check',run:(rs,done)=>{rs.forEach(x=>{x.active=true;touch(x)});pdLog(`ГКЭД: возвращено в действие ${rs.length} ${plural(rs.length,'код','кода','кодов')}`,'gked');done();refreshAll()}}],
    cols:[{key:'code',label:'Код',type:'text',w:110,val:x=>x.code,cls:'mono',match:(x,q)=>x.code.toLowerCase().startsWith(norm(q).trim())},{key:'name',label:'Название',type:'text',w:460,val:x=>x.name,html:x=>`<span class="${gkLeaf(x)?'':'strong'}">${esc(x.name)}</span>`},
      {key:'level',label:'Уровень',type:'enum',w:130,val:x=>GK_LV[x.level]||x.level},{key:'sec',label:'Секция',type:'enum',w:100,val:x=>gkSec(x.code)},{key:'parent',label:'Входит в',type:'text',w:110,val:x=>x.parent||'',cls:'mono',hide:true},
      {key:'note',label:'Примечание',type:'text',w:240,val:x=>x.note||'',hide:true},{key:'used',label:'Используется',type:'int',w:130,num:true,val:x=>gkUsed(x.code).n},
      {key:'active',label:'Действует',type:'enum',w:130,val:x=>x.active!==false?'Да':'Нет',html:x=>x.active!==false?pill('Действует',{Действует:['green','check']}):pill('Не действует',{'Не действует':['faint','ban']})}],
    rows:()=>GK,title:'name',noun:['код','кода','кодов'],sort:{key:'code',dir:1},rowClass:x=>x.active!==false?'':'muted',open:x=>gkEditDlg(x),simulateLoad:fresh,actions:gkActions})}
// Дерево: секции → подсекции → разделы → группы → классы → подклассы; поиск показывает совпадения списком с путём
function gkTree(box){const st=gkTree.st=gkTree.st||{open:new Set(),q:''};
  const row=x=>{const kids=gkKids(x.code);const op=st.open.has(x.code);const u=gkLeaf(x)?gkUsed(x.code).cps:0;
    return `<div class="gk-row ${x.active===false?'off':''}" data-gkr="${esc(x.code)}">${kids.length?`<button type="button" class="tg ${op?'op':''}" data-tg="${esc(x.code)}" aria-label="${op?'Свернуть':'Развернуть'}" aria-expanded="${op}">${ic('right','sm')}</button>`:'<span style="width:22px;flex:none"></span>'}<span class="mono ${gkLeaf(x)?'':'strong'}" style="min-width:64px">${esc(x.code)}</span><span class="grow">${esc(x.name)}</span>${u?`<span class="badge" title="Контрагентов с этим кодом">${u}</span>`:''}${x.active===false?'<span class="pill faint sm">не действует</span>':''}<button type="button" class="icon-btn sm" data-gkm="${esc(x.code)}" aria-label="Действия">${ic('more','sm')}</button></div>${op&&kids.length?`<div class="kids">${kids.map(row).join('')}</div>`:''}`};
  const draw=()=>{const q=st.q.trim();const hits=q?gkSearch(q,{all:true}):null;
    $('#gk-tb',box).innerHTML=hits?`<div class="hint">Найдено: ${hits.length}${hits.length>200?' — показаны первые 200':''}</div>${hits.slice(0,200).map(x=>`<div class="gk-row ${x.active===false?'off':''}" data-gkr="${esc(x.code)}"><span class="mono strong" style="min-width:64px">${esc(x.code)}</span><span class="grow">${esc(x.name)}<small class="faint" style="display:block">${esc(GK_LV[x.level]||'')} · ${esc(gkUp(x.code).reverse().join(' › '))}</small></span><button type="button" class="icon-btn sm" data-gkm="${esc(x.code)}" aria-label="Действия">${ic('more','sm')}</button></div>`).join('')}`:GK.filter(x=>x.level==='section').map(row).join('')};
  box.innerHTML=`<div class="box gk-tree"><div class="gk-q"><span>${ic('search')}</span><input id="gk-tq" value="${esc(st.q)}" placeholder="Код, начало кода или слово из названия" aria-label="Поиск по ГКЭД"></div><div id="gk-tb" style="margin-top:8px"></div></div>`;
  draw();$('#gk-tq',box).oninput=e=>{st.q=e.target.value;draw()};
  $('#gk-tb',box).onclick=e=>{const m=e.target.closest('[data-gkm]');if(m){menu(m,gkActions(GKM[m.dataset.gkm]));return}const t=e.target.closest('[data-tg]');if(t){const k=t.dataset.tg;st.open.has(k)?st.open.delete(k):st.open.add(k);draw();return}
    const r=e.target.closest('[data-gkr]');if(r){const x=GKM[r.dataset.gkr];if(gkKids(x.code).length&&!st.q){st.open.has(x.code)?st.open.delete(x.code):st.open.add(x.code);draw()}else gkEditDlg(x)}}}
function gkEditDlg(x){const isNew=!x;const e=x?Object.assign({},x):{code:'',name:'',level:'subclass',parent:'',note:'',active:true};
  openModal({form:true,size:'mid',render:()=>({title:isNew?'Новый код ГКЭД':`${esc(x.code)} — ${esc(x.name)}`,sub:'Справочник платформы · ГКЭД, ред. 2022',body:`<div class="form">
    ${fld('Код',isNew?inp('gke-code',e.code,'class="inp mono" placeholder="69.20.0"'):`<span class="v mono">${esc(e.code)}</span>`,{req:true,id:'gke-code',hint:isNew?'Как в классификаторе: секция — буква, далее 01, 01.1, 01.11, 01.11.1':'Код не меняется: по нему сопоставляются контрагенты и загрузка'})}
    ${fld('Уровень',sel('gke-level',Object.entries(GK_LV),e.level),{id:'gke-level'})}
    ${fld('Название',`<textarea class="inp" id="gke-name" style="min-height:56px">${esc(e.name)}</textarea>`,{req:true,full:true,id:'gke-name'})}
    ${fld('Входит в (код верхнего уровня)',inp('gke-parent',e.parent||'','class="inp mono"'),{id:'gke-parent',hint:e.parent&&GKM[e.parent]?esc(gkT(e.parent)):'Пусто — только у секции'})}
    ${fld('Действует',`<label class="row" style="gap:8px"><input type="checkbox" class="sw" id="gke-act" ${e.active!==false?'checked':''}>снятый код не предлагается в новых записях</label>`,{id:'gke-act'})}
    ${fld('Примечание',`<textarea class="inp" id="gke-note" style="min-height:56px" placeholder="Что включает и не включает">${esc(e.note||'')}</textarea>`,{full:true,id:'gke-note'})}
    ${x?`<div class="hint full" style="grid-column:1/-1">Используется: ${gkUsedTxt(gkUsed(x.code))||'нигде'}. Вложенных кодов: ${gkKids(x.code).length}.</div>`:''}</div>`,
    foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="gke-ok">Сохранить</button>',
    mount(el,m){$('#gke-ok',el).onclick=()=>{const v={code:isNew?val(el,'gke-code').trim().toUpperCase():x.code,name:val(el,'gke-name').trim(),level:val(el,'gke-level'),parent:val(el,'gke-parent').trim().toUpperCase()||null,note:val(el,'gke-note').trim(),active:$('#gke-act',el).checked};
      const ok=[isNew?setErr(el,'gke-code',!v.code?'Введите код':GKM[v.code]?'Такой код уже есть':!/^([A-Z]{1,2}|\d\d(\.\d{1,2}(\.\d)?)?)$/.test(v.code)?'Формат кода: A, 01, 01.1, 01.11 или 01.11.1':''):true,setErr(el,'gke-name',v.name?'':'Введите название'),
        setErr(el,'gke-parent',v.level==='section'?(v.parent?'У секции нет верхнего уровня':''):!v.parent?'Укажите код верхнего уровня':!GKM[v.parent]?'Такого кода нет в справочнике':v.parent===v.code?'Код не может входить сам в себя':GK_LVS.indexOf(GKM[v.parent].level)>=GK_LVS.indexOf(v.level)?'Верхний уровень должен быть выше по классификатору':'')].every(Boolean);if(!ok)return;
      if(isNew){GK.push(born(v));pdLog(`ГКЭД: добавлен код ${v.code} «${v.name}»`,'gked')}else{const ch=['name','level','parent','note','active'].filter(k=>(v[k]??'')!==(x[k]??''));Object.assign(x,v);touch(x);if(ch.length)pdLog(`ГКЭД: ${x.code} изменён`,'gked')}
      gkIndex();m.close();refreshAll();toast('Сохранено')}}})})}
/* ═════════════ Группы кодов (gkedGroups): действие в едином налоге и в тарифе СПиНО ═════════════ */
const GK_ACT={ex:'Запрет',warn:'Предупреждение'};
const gkActTxt=(g,k)=>!g[k]?'—':typeof g[k]==='string'?GK_ACT[g[k]]||g[k]:Object.entries(g[k]).map(([c,a])=>`${c} — ${(GK_ACT[a]||a).toLowerCase()}`).join('; ')||'—';
// Excel: «запрет», «предупреждение», пусто — для всей группы; «64.91 — предупреждение; 66.12.9 — запрет» — по кодам
function gkActIn(v){const s=norm(String(v||'')).trim();const one=x=>/запрет/.test(x)?'ex':/предупр/.test(x)?'warn':'';if(!s||s==='—'||s==='-')return '';
  if(!/[—:]/.test(s)){const a=one(s);return a||{err:'действие: запрет, предупреждение или пусто'}}const m={};
  for(const part of s.split(';').map(x=>x.trim()).filter(Boolean)){const[c,a]=part.split(/\s*[—:]\s*/);const act=one(a||'');if(!c||!act||!GKM[c.toUpperCase()])return {err:'по кодам: «64.91 — предупреждение; 66.12.9 — запрет»'};m[c.toUpperCase()]=act}return m}
// Правила, которые меняет группа: единый налог — режим с запретом по основному ГКЭД и записи с тем же перечнем (виды отчётов, налог); СПиНО — статус ЛЬГ-29
function gkGrpTargets(k){if(k==='spino'){const b=sfSpBen();return b?[b]:[]}const r=DICT.regimes.items.find(x=>x.gked&&x.gked.strict==='main');if(!r)return [];
  const sig=x=>JSON.stringify([(x.gked||{}).ex||[],(x.gked||{}).warn||[]]),s=sig(r);return [r,...RT.filter(x=>x.gked&&sig(x)===s),...TAXES.filter(x=>x.gked&&sig(x)===s)]}
const gkTgName=x=>x.short&&x.id?`вид «${x.short}»`:x.code&&/^НАЛ|^ПЛТ/.test(x.code)?`налог «${x.name}»`:x.code&&/^ЛЬГ/.test(x.code)?`статус «${x.name}»`:`режим «${x.name}»`;
// Коды прежней группы убираются из «Кроме» и «Предупреждать при ГКЭД», коды новой добавляются по действию
function gkGrpApply(old,g){['en','spino'].forEach(k=>gkGrpTargets(k).forEach(x=>{const r=x.gked=x.gked||{in:[],ex:[]};const drop=new Set(old?old.codes||[]:[]);
  const ex=new Set((r.ex||[]).filter(c=>!drop.has(c))),wr=new Set((r.warn||[]).filter(c=>!drop.has(c)));(g.codes||[]).forEach(c=>{const a=gkGrpAct(g,k,c);if(a==='ex')ex.add(c);else if(a==='warn')wr.add(c)});
  r.ex=[...ex];if(wr.size)r.warn=[...wr];else delete r.warn;touch(x)}))}
function gkGrpDlg(g){const st={codes:(g.codes||[]).join(', '),act:{en:{},spino:{}}};(g.codes||[]).forEach(c=>['en','spino'].forEach(k=>st.act[k][c]=gkGrpAct(g,k,c)));
  const opts=[['','—'],['ex','Запрет'],['warn','Предупреждение']];
  openModal({form:true,size:'mid',render:m=>{const cs=gkParse(st.codes);const list=cs.v||[];
    const used=['en','spino'].map(k=>`<div><span class="k">${k==='en'?'Единый налог (ст. 419)':'Тариф СПиНО (ЛЬГ-29)'}</span><span class="v">${gkGrpTargets(k).map(gkTgName).map(esc).join(', ')||'—'}</span></div>`).join('');
    return {title:esc(g.name),sub:'Справочник платформы · ГКЭД · группа кодов',body:`<div class="form">
      ${fld('Название',inp('gg-name',g.name),{req:true,full:true,id:'gg-name'})}
      ${fld('Коды',inp('gg-codes',st.codes,'class="inp mono"'),{req:true,full:true,id:'gg-codes',hint:'Коды или начала кодов через запятую'})}
      <div class="fld full"><label>Что делает код</label><table class="mini"><thead><tr><th>Код</th><th>Единый налог</th><th>СПиНО</th></tr></thead><tbody>${list.map(c=>`<tr><td><span class="mono strong">${esc(c)}</span> <span class="faint">${esc(gkName(c))}</span></td>${['en','spino'].map(k=>`<td>${sel(`gg-${k}-${c.replace(/\./g,'_')}`,opts,st.act[k][c]||'',`data-ga="${k}" data-gc="${esc(c)}"`)}</td>`).join('')}</tr>`).join('')}</tbody></table><div class="hint">«Предупреждение» — вопрос с подтверждением при выборе режима или тарифа, после него в карточке жёлтая отметка</div></div>
      ${fld('Вопрос при предупреждении',inp('gg-ask',g.ask||'','placeholder="Например: Оказывает услуги интернета?"'),{full:true,id:'gg-ask'})}
      ${fld('Почему (со ссылкой на закон)',`<textarea class="inp" id="gg-why" style="min-height:56px">${esc(g.why||'')}</textarea>`,{full:true,id:'gg-why'})}
      <div class="kv full" style="grid-column:1/-1">${used}</div></div>`,
      foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="gg-ok">Сохранить</button>',
      mount(el){$('#gg-codes',el).onchange=e=>{st.codes=e.target.value;m.draw()};$$('[data-ga]',el).forEach(s=>s.onchange=()=>{st.act[s.dataset.ga][s.dataset.gc]=s.value});
        $('#gg-ok',el).onclick=()=>{const name=val(el,'gg-name').trim(),p=gkParse(val(el,'gg-codes'));if(![setErr(el,'gg-name',name?'':'Введите название'),setErr(el,'gg-codes',p.err||(p.v.length?'':'Укажите коды'))].every(Boolean))return;
          const old=structuredClone(g);const pack=k=>{const a=p.v.map(c=>st.act[k][c]||'');return a.every(x=>x===a[0])?(a[0]||null):Object.fromEntries(p.v.filter((c,i)=>a[i]).map((c,i)=>[c,st.act[k][c]]))};
          Object.assign(g,{name,codes:p.v,en:pack('en'),spino:pack('spino'),ask:val(el,'gg-ask').trim(),why:val(el,'gg-why').trim()});if(!g.ask)delete g.ask;touch(g);gkGrpApply(old,g);
          pdLog(`ГКЭД: группа кодов «${g.name}» изменена — коды ${g.codes.join(', ')}; единый налог: ${gkActTxt(g,'en')}; СПиНО: ${gkActTxt(g,'spino')}`,'gked');m.close();refreshAll();toast('Сохранено: перечни единого налога и СПиНО обновлены')}}}}})}
/* Ставки по датам (доработки 20.12.2026, Д1 п. 3): периоды с «Действует с» и (или) «Действует по», у периода ставка, пара «безнал + нал» или варианты по месту;
   проверки — у периода есть дата, периоды не пересекаются, варианты одни и те же во всех периодах */
const erPct=v=>{v=String(v||'').trim().replace('.',',');return /^\d+(,\d+)?$/.test(v)?v+' %':/^\d+(,\d+)?\s*%$/.test(v)?v.replace(/\s*%$/,' %'):v};
const erPerUi=p=>({from:p.from||'',to:p.to||'',art:p.art||'',vars:(p.vars||[]).length?p.vars.map(o=>({n:o.n||'',rate:o.rate||'',cl:o.rateCashless||'',ca:o.rateCash||''})):[{n:'',rate:p.rate||'',cl:p.rateCashless||'',ca:p.rateCash||''}]});
function erPerHtml(ps){return `<div class="fld full er-pers" data-f="er-per"><label>Ставки по датам</label><div class="hint">Период: «Действует с» и (или) «Действует по»; у варианта — одна ставка или пара «безнал + нал». Название варианта пусто — ставка для всех. Варианты по месту одни и те же во всех периодах</div>
  ${ps.map((p,i)=>`<div class="er-per"><div class="row er-per-h"><b>Период ${i+1}</b><span class="grow"></span><button type="button" class="icon-btn sm" data-erdel="${i}" aria-label="Удалить период ${i+1}">${ic('trash','sm')}</button></div>
    <div class="er-g3"><label>Действует с<input class="inp" type="date" data-erp="${i}.from" value="${esc(p.from)}"></label><label>Действует по<input class="inp" type="date" data-erp="${i}.to" value="${esc(p.to)}"></label><label>Статья закона<input class="inp" data-erp="${i}.art" value="${esc(p.art)}" maxlength="200"></label></div>
    <div class="er-vars">${p.vars.map((o,j)=>`<div class="er-var"><input class="inp" data-erv="${i}.${j}.n" value="${esc(o.n)}" placeholder="Вариант, например «Бишкек и Ош»" aria-label="Вариант"><input class="inp" data-erv="${i}.${j}.rate" value="${esc(o.rate)}" placeholder="Ставка" aria-label="Ставка"><input class="inp" data-erv="${i}.${j}.cl" value="${esc(o.cl)}" placeholder="Безнал" aria-label="Безналичная выручка"><input class="inp" data-erv="${i}.${j}.ca" value="${esc(o.ca)}" placeholder="Нал" aria-label="Наличная выручка">${p.vars.length>1?`<button type="button" class="icon-btn sm" data-ervdel="${i}.${j}" aria-label="Убрать вариант">${ic('x','sm')}</button>`:'<span></span>'}</div>`).join('')}
    <button type="button" class="linkbtn" data-ervadd="${i}">${ic('plus','sm')}Добавить вариант</button></div></div>`).join('')}
  <button type="button" class="btn sm" data-eradd>${ic('plus','sm')}Добавить период</button><div class="err" hidden></div></div>`}
function erPerRead(el,ps){el.querySelectorAll('[data-erp]').forEach(f=>{const [i,k]=f.dataset.erp.split('.');ps[+i][k]=f.value.trim()});el.querySelectorAll('[data-erv]').forEach(f=>{const [i,j,k]=f.dataset.erv.split('.');ps[+i].vars[+j][k]=f.value.trim()})}
function erPerCheck(ps){const iso=/^\d{4}-\d\d-\d\d$/;for(const [i,p] of ps.entries()){if(!p.from&&!p.to)return `У периода ${i+1} укажите хотя бы одну дату`;if(p.from&&p.to&&p.from>p.to)return `Период ${i+1}: «Действует с» позже «Действует по»`;
    if([p.from,p.to].some(d=>d&&!iso.test(d)))return `Период ${i+1}: дата в формате ДД.ММ.ГГГГ`;
    for(const o of p.vars){if(!(o.rate||(o.cl&&o.ca)))return `Период ${i+1}: у варианта${o.n?` «${o.n}»`:''} укажите ставку или пару «безнал + нал»`}
    if(p.vars.length>1&&p.vars.some(o=>!o.n))return `Период ${i+1}: у каждого варианта нужно название`}
  const s=ps.map(p=>({a:p.from||'0000-01-01',b:p.to||'9999-12-31',p})).sort((x,y)=>x.a<y.a?-1:1);
  for(let k=1;k<s.length;k++)if(s[k].a<=s[k-1].b)return `Периоды пересекаются: ${rtPerLbl(s[k-1].p)} и ${rtPerLbl(s[k].p)}`;
  const nm=p=>p.vars.map(o=>o.n).join('|');if(ps.some(p=>nm(p)!==nm(ps[0])))return 'Варианты должны совпадать во всех периодах';return ''}
const erPerOut=ps=>ps.map(p=>{const o=Object.assign({},p.from?{from:p.from}:{},p.to?{to:p.to}:{});const r=v=>v.rate?{rate:erPct(v.rate)}:{rateCashless:erPct(v.cl),rateCash:erPct(v.ca)};
  if(p.vars.length===1&&!p.vars[0].n)Object.assign(o,r(p.vars[0]));else o.vars=p.vars.map(v=>Object.assign({n:v.n},r(v)));if(p.art)o.art=p.art;return o});
const erPerTxt=x=>(rtPers(x)||[]).map(p=>`${rtPerLbl(p)}: ${p.vars&&p.vars.length?p.vars.map(o=>`${o.n} — ${rtPairTxt(o)}`).join(', '):rtPairTxt(p)}`).join('; ');
// Ставка единого налога: виды деятельности (ГКЭД) для подбора ставки по основному ГКЭД контрагента; ставки по датам
function enRateDlg(x){const ps=(rtPers(x)||[]).map(erPerUi);
  openModal({form:true,size:'mid',render:()=>({title:`${esc(x.code)} · ${esc(x.activity)}`,sub:`Ставка ${esc(rtRateTxt(x,TODAY))} · ${esc(x.art||'ст. 423 НК КР')}`,body:`${x.explain?`<div class="note">${ic('info')}<span><b>Когда применяется.</b> ${esc(x.explain)}</span></div>`:''}<div class="form">${lawBoxHtml('enrates',x.code)}${gkRuleFields('er',x.gked)}<div class="hint full" style="grid-column:1/-1">Ставка подбирается по основному ГКЭД контрагента: из подходящих ставок берётся та, где код указан точнее. Пустой перечень — ставка не подбирается по виду деятельности.</div>${erPerHtml(ps)}</div>`,
  foot:'<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="er-ok">Сохранить</button>',
  mount(el,m){const nv=()=>({n:'',rate:'',cl:'',ca:''});
    $('.er-pers',el).onclick=ev=>{const b=ev.target.closest('[data-eradd],[data-erdel],[data-ervadd],[data-ervdel]');if(!b)return;erPerRead(el,ps);
      if(b.dataset.eradd!=null){const l=ps[ps.length-1];ps.push({from:'',to:'',art:'',vars:l?l.vars.map(o=>Object.assign(nv(),{n:o.n})):[nv()]})}
      else if(b.dataset.erdel!=null)ps.splice(+b.dataset.erdel,1);else if(b.dataset.ervadd!=null)ps[+b.dataset.ervadd].vars.push(nv());else{const [i,j]=b.dataset.ervdel.split('.');ps[+i].vars.splice(+j,1)}
      m.draw()};
    $('#er-ok',el).onclick=()=>{erPerRead(el,ps);const g=gkRuleRead(el,'er',x.gked);if(g===undefined)return;if(!setErr(el,'er-per',erPerCheck(ps)))return;
      const was=gkRuleTxt(x.gked);if(g)x.gked=Object.assign(g,{main:true});else delete x.gked;
      const wasP=erPerTxt(x),np=erPerOut(ps);if(np.length)x.periods=np;else delete x.periods;touch(x);
      if(was!==gkRuleTxt(x.gked))pdLog(`Ставки единого налога: ${x.code} — виды деятельности (ГКЭД): «${was||'все'}» → «${gkRuleTxt(x.gked)||'все'}»`,'taxes');
      if(wasP!==erPerTxt(x))pdLog(`Ставки единого налога: ${x.code} — ставки по датам: «${wasP||'нет'}» → «${erPerTxt(x)||'нет'}»`,'taxes');
      m.close();refreshAll();toast('Сохранено')}}})})}
