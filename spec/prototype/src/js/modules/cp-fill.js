'use strict';
/* Доработки 10.12.2026 (параметры оплаты), блок 1, пункт 3: «Заполнить по списку» — у каждого выбранного контрагента своё значение.
   Таблица ввода как в Excel (exTable): строка — контрагент, столбец — параметр; серым — текущее значение, пустая ячейка — «не менять».
   Ошибки подсвечиваются с причиной, «Далее» недоступно, пока они есть; шаг «Проверьте, что изменится» — «было → станет» и деньги */
const FILL_COLS=()=>{const fee=feat('fee')&&can('fee'),pay=c=>c.kind!=='oneoff'&&!c.archived?'':c.archived?'в архиве':'разовый контрагент';
  const cm=c=>String(c.contract||'').match(/№\s*(\S+)(?:\s+от\s+(\d\d)\.(\d\d)\.(\d{4}))?/);
  return [
  fee&&{k:'fee',l:'Стоимость обслуживания, сом',w:150,num:true,perm:['fee','tariff'],no:pay,cur:c=>{const t=curTariff(c);return t?fmtM(t.amount,false):''}},
  fee&&{k:'per',l:'Периодичность',w:120,perm:['fee','tariff'],no:pay,cur:c=>{const t=curTariff(c);return t?(t.per==='Y'?'в год':'в месяц'):''}},
  fee&&{k:'from',l:'Действует с месяца',w:130,perm:['fee','tariff'],no:pay,cur:c=>fillMonTxt(fillFrom0(c))},
  fee&&{k:'fday',l:'День оплаты обслуживания',w:120,num:true,perm:['createCp','fee'],no:pay,cur:c=>String(c.feeDay||1)},
  {k:'start',l:'Дата начала обслуживания',w:130,perm:['createCp'],no:c=>c.archived?'в архиве':c.kind==='oneoff'?'разовый контрагент':'',cur:c=>c.start?fmtD(c.start):''},
  {k:'phone',l:'Телефон',w:150,perm:['createCp'],no:c=>c.archived?'в архиве':'',cur:c=>fmtPhone(c.phone)||''},
  {k:'head',l:'Руководитель',w:170,perm:['createCp'],no:c=>c.archived?'в архиве':'',cur:c=>c.head||''},
  {k:'contact',l:'Контактное лицо',w:170,perm:['createCp'],no:c=>c.archived?'в архиве':'',cur:c=>c.contact||''},
  {k:'cno',l:'Номер договора',w:120,perm:['createCp'],no:c=>c.archived?'в архиве':'',cur:c=>{const m=cm(c);return m?m[1]:''}},
  {k:'cdate',l:'Дата договора',w:120,perm:['createCp'],no:c=>c.archived?'в архиве':'',cur:c=>{const m=cm(c);return m&&m[2]?`${m[2]}.${m[3]}.${m[4]}`:''}},
  {k:'note',l:'Примечание',w:200,perm:['createCp'],no:c=>c.archived?'в архиве':'',cur:c=>c.note||''}].filter(Boolean)};
// Месяц заранее, как в окне «Стоимость обслуживания» из списка: без ставки — первый месяц начислений, со ставкой — текущий
const fillFrom0=(c,pre)=>c.tariffs.length?ym(TODAY):feeMin(c,pre);
const fillMonTxt=m=>m?m.slice(5)+'.'+m.slice(0,4):'';
// Разбор ввода: месяц «11.2026», «2026-11», «ноябрь 2026»; дата «12.11.2026» или «2026-11-12»
function fillMon(t){t=String(t).trim().toLowerCase();let m=t.match(/^(\d{1,2})[./-](\d{4})$/);if(m)return +m[1]>=1&&+m[1]<=12?`${m[2]}-${String(+m[1]).padStart(2,'0')}`:null;
  m=t.match(/^(\d{4})-(\d{1,2})$/);if(m)return +m[2]>=1&&+m[2]<=12?`${m[1]}-${String(+m[2]).padStart(2,'0')}`:null;
  m=t.match(/^([а-яё]+)\s+(\d{4})$/);if(m){const i=MONTHS.findIndex(x=>x.toLowerCase().slice(0,3)===m[1].slice(0,3));if(i>=0)return `${m[2]}-${String(i+1).padStart(2,'0')}`}return null}
function fillDate(t){t=String(t).trim();let m=t.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/),d=null;if(m)d=`${m[3]}-${String(+m[2]).padStart(2,'0')}-${String(+m[1]).padStart(2,'0')}`;else if(/^\d{4}-\d{2}-\d{2}$/.test(t))d=t;
  if(!d)return null;const x=new Date(d+'T00:00:00Z');return isNaN(x)||x.toISOString().slice(0,10)!==d?null:d}
function cpFillDlg(cs0,done){
  // Порядок строк — как в списке «Контрагенты» на момент открытия
  const G=(typeof ACTIVE!=='undefined'?ACTIVE:[]).find(x=>x.cfg&&String(x.cfg.id).startsWith('cps-')&&x.host&&x.host.isConnected),ord=G&&G.rows?new Map(G.rows.map((r,i)=>[r.id,i])):null;
  const cs=cs0.filter(c=>seeAll('cps')||isMine(c.resp)).sort((a,b)=>ord?(ord.has(a.id)?ord.get(a.id):1e9)-(ord.has(b.id)?ord.get(b.id):1e9):0);
  const ALL=FILL_COLS(),miss=d=>d.perm.filter(p=>!can(p)).map(permNm).join('», «');
  const st={on:new Set(ALL.filter(d=>['fee','from'].includes(d.k)&&!miss(d)).map(d=>d.k)),v:{},why:'',pre:false,step:1};
  const early=cs.some(c=>feeEarly(c)&&!c.feeFromStart);
  const cols=()=>ALL.filter(d=>st.on.has(d.k));
  const V=(c,k)=>(st.v[c.id]||{})[k];
  // Значения строки после разбора: {ch: {k: значение}, err: {k: причина}}; ставка — сумма, периодичность и месяц вместе
  function row(c){const raw=st.v[c.id]||{},ch={},err={},has=k=>st.on.has(k)&&raw[k]!=null&&String(raw[k]).trim()!=='';
    if(has('fee')||has('per')||has('from')){const n=has('fee')?parseNum(raw.fee):NaN,ct=curTariff(c);
      if(!has('fee'))err[has('per')?'per':'from']='Укажите стоимость в этой строке';else if(isNaN(n))err.fee='Не число';else if(n<0)err.fee='Сумма меньше нуля';
      let per=ct?ct.per||'M':'M';if(has('per')){const p=String(raw.per).trim().toLowerCase();if(/^(в\s*)?(м|мес|месяц|m)$/.test(p))per='M';else if(/^(в\s*)?(г|год|y)$/.test(p))per='Y';else err.per='Введите «в месяц» или «в год»'}
      let from=fillFrom0(c,st.pre);if(has('from')){const m=fillMon(raw.from);if(!m)err.from='Месяц в виде 11.2026';else from=m}
      const min=feeMin(c,st.pre);if(!err.from&&from<min)err.from=`Раньше допустимого: не раньше ${ymLabel(min)}${feeEarly(c)&&!c.feeFromStart&&!st.pre?' (или отметьте «Начислить и за месяцы до заведения»)':''}`;
      if(!err.fee&&!err.per&&!err.from&&has('fee')){const e=c.tariffs.find(t=>t.from===from);if(!(e&&Math.abs(e.amount-n)<0.001&&(e.per||'M')===per))ch.tariff={n,per,from,e}}}
    if(has('fday')){const n=+String(raw.fday).trim();if(!Number.isInteger(n)||n<1||n>28)err.fday='Число от 1 до 28';else if(n!==+c.feeDay)ch.fday=n}
    if(has('start')){const d=fillDate(raw.start);if(!d)err.start='Дата в виде 12.11.2026';else{const w=cpStartWhy(c,d);if(w)err.start=w;else if(d!==c.start)ch.start=d}}
    if(has('phone')){const dg=String(raw.phone).replace(/\D/g,''),kg=PH.KG,max=kg.mask.split('X').length-1;let d=dg.startsWith(kg.code)?dg.slice(kg.code.length):dg.replace(/^0/,'');
      if(d.length!==max)err.phone=`Телефон Кыргызстана: ${max} цифр после +${kg.code}`;else{const ph={cc:'KG',digits:kg.code+d};if(fmtPhone(ph)!==fmtPhone(c.phone))ch.phone=ph}}
    ['head','contact','note'].forEach(k=>{if(has(k)){const t=String(raw[k]).trim();if(t!==(c[k]||''))ch[k]=t}});
    if(has('cno')||has('cdate')){const m=String(c.contract||'').match(/№\s*(\S+)(?:\s+от\s+(\d\d)\.(\d\d)\.(\d{4}))?/);let no=m?m[1]:'',cd=m&&m[2]?`${m[4]}-${m[3]}-${m[2]}`:'';
      if(has('cno'))no=String(raw.cno).trim().replace(/^№\s*/,'');if(has('cdate')){const d=fillDate(raw.cdate);if(!d)err.cdate='Дата в виде 12.11.2026';else if(d>TODAY)err.cdate='Позже сегодняшней даты';else cd=d}
      const ct=no||cd?`${no?'№ '+no:'Без номера'}${cd?' от '+fmtD(cd):''}`:'—';if(!err.cdate&&ct!==(c.contract||'—'))ch.contract=ct}
    return {ch,err}}
  const needWhy=()=>cs.some(c=>{const r=row(c).ch;return r.start||(r.tariff&&(r.tariff.from<=ym(TODAY)||r.tariff.e))});
  const money=ch=>!!(ch.tariff||ch.start);
  const mut=(c,ch)=>x=>{if(ch.start)feeStartMut(x,ch.start);if(ch.tariff){if(st.pre&&feeEarly(x))x.feeFromStart=true;const t=ch.tariff,e=x.tariffs.find(y=>y.from===t.from);if(e){e.amount=t.n;e.per=t.per}else x.tariffs.push({amount:t.n,per:t.per,from:t.from})}};
  const txt=(c,ch)=>{const L=[];if(ch.tariff){const t=ch.tariff;L.push(t.e?`ставка с ${ymG(t.from)}: ${som(t.e.amount)} → ${som(t.n)} ${feePer(t)}`:`новая ставка ${som(t.n)} ${feePer(t)} с ${ymG(t.from)}${t.from<=ym(TODAY)?' (задним числом)':''}`)}
    if(ch.fday)L.push(`день оплаты обслуживания: ${c.feeDay} → ${ch.fday}`);if(ch.start)L.push(`дата начала обслуживания: ${fmtD(c.start)} → ${fmtD(ch.start)}`);
    if(ch.phone)L.push(`телефон: ${fmtPhone(c.phone)||'—'} → ${fmtPhone(ch.phone)}`);[['head','руководитель'],['contact','контактное лицо'],['note','примечание']].forEach(([k,l])=>{if(ch[k]!=null)L.push(`${l}: ${c[k]||'—'} → ${ch[k]||'—'}`)});
    if(ch.contract)L.push(`договор: ${c.contract||'—'} → ${ch.contract}`);return L};
  openModal({form:true,size:'wide',render:m=>{const n=cs.length,N=`${n} ${plural(n,'контрагент','контрагента','контрагентов')}`;
    if(st.step===2){const R=cs.map(c=>({c,...row(c)})),go=R.filter(r=>Object.keys(r.ch).length),sk=R.filter(r=>!Object.keys(r.ch).length);
      const I=new Map();go.filter(r=>money(r.ch)).forEach(r=>I.set(r.c.id,feeImpact(r.c,mut(r.c,r.ch))));
      const grow=[...I.values()].reduce((a,x)=>a+Math.max(0,x.d1-x.d0),0),fall=[...I.values()].reduce((a,x)=>a+Math.max(0,x.d0-x.d1),0),adv=[...I.values()].reduce((a,x)=>a+Math.max(0,x.a1-x.a0),0),nd=[...I.values()].filter(x=>x.d0<0.005&&x.d1>0.004).length;
      return {title:`Заполнить по списку: ${N}`,sub:'Проверьте, что изменится',body:`<div class="note">${ic('info')}<span>Отменить разом будет нельзя: каждое изменение записывается в историю контрагента с пометкой «массовое изменение».</span></div>
        ${I.size?`<div class="box flat fee-imp"><h3>Деньги</h3><div class="row fee-imp-t">${grow?`<span class="pill red">${ic('alert')}долг вырастет на ${som(feeR2(grow))}</span>`:''}${fall?`<span class="pill green">${ic('ok')}долг уменьшится на ${som(feeR2(fall))}</span>`:''}${adv?`<span class="pill blue">${ic('info')}станет авансом ${som(feeR2(adv))}</span>`:''}${!grow&&!fall&&!adv?'<span class="faint">Долг и аванс не меняются</span>':''}<span class="muted">Долг появится у ${nd} ${plural(nd,'контрагента','контрагентов','контрагентов')}</span></div>${[...I.values()].some(x=>x.due)?`<div class="hint">Срок оплаты сумм, досчитанных за прошлые месяцы, — ближайший день оплаты обслуживания: до него долг не красный и напоминаний нет.</div>`:''}</div>`:''}
        <div class="box"><h3>Что изменится · ${go.length}</h3>${go.length?`<div class="tbl-wrap"><table class="mini m-cards"><thead><tr><th>Контрагент</th><th>Было → станет</th>${I.size?'<th class="num">Долг за обслуживание</th>':''}</tr></thead><tbody>${go.slice(0,200).map(r=>{const x=I.get(r.c.id);return `<tr><td>${esc(r.c.name)}</td><td class="wrap">${txt(r.c,r.ch).map(esc).join('<br>')}</td>${I.size?`<td class="num">${x?`${fmtM(x.d0)} → <b>${fmtM(x.d1)}</b>`:'<span class="faint">не меняется</span>'}</td>`:''}</tr>`}).join('')}</tbody></table></div>`:'<span class="faint">Изменений нет</span>'}</div>
        ${sk.length?`<div class="box"><h3>Пропускаются · ${sk.length}</h3><ul>${sk.slice(0,40).map(r=>{const C=cols(),no=C.length&&C.every(d=>d.no(r.c))?C[0].no(r.c):'';return `<li>${esc(r.c.name)} — ${no?esc(no)+': параметры не меняются':'пустые ячейки или значения уже такие'}</li>`}).join('')}${sk.length>40?`<li class="faint">и ещё ${sk.length-40}</li>`:''}</ul></div>`:''}`,
        foot:`<button class="btn ghost" id="cf-back">Назад</button><div class="grow"></div><button class="btn cta" id="cf-ok" ${go.length?'':'disabled'}>Применить: ${go.length}</button>`,
        mount(el){$('#cf-back',el).onclick=()=>{st.step=1;m.draw()};
          $('#cf-ok',el).onclick=e=>{if(e.currentTarget.disabled)return;e.currentTarget.disabled=true;const why=st.why.trim();
            go.forEach(r=>{const c=r.c,ch=r.ch,L=txt(c,ch),x=I.get(c.id),b0=feeSnap(c);
              if(ch.start){const was=c.start;c.start=ch.start;const p0=(c.periods||[])[0];if(p0&&(!was||p0.from===was.slice(0,7)))p0.from=ch.start.slice(0,7)}
              if(ch.tariff){const t=ch.tariff;if(st.pre&&feeEarly(c))c.feeFromStart=true;if(t.e)Object.assign(t.e,{amount:t.n,per:t.per,edited:{by:S.me,at:nowStamp(),why:why||'Заполнено по списку'}});else c.tariffs.push({amount:t.n,per:t.per,from:t.from,by:S.me,at:TODAY,note:why||'Заполнено по списку'})}
              if(ch.fday)c.feeDay=ch.fday;if(ch.phone)c.phone=ch.phone;['head','contact','note'].forEach(k=>{if(ch[k]!=null)c[k]=ch[k]});if(ch.contract)c.contract=ch.contract;
              if(money(ch))feeMarkLate(c,b0);touch(c);
              log('cp',c.id,`Заполнено по списку: ${L.join('; ')}${why?'. Причина: '+why:''}${x?`. Долг за обслуживание: ${som(x.d0)} → ${som(x.d1)}`:''} · массовое изменение`,c.id)});
            const k=go.length;m.close();done&&done();refreshAll();toast(`Изменено: ${k} ${plural(k,'контрагент','контрагента','контрагентов')}; пропущено: ${cs.length-k}`)}}}}
    const C=cols(),ok=C.length>0;
    return {title:`Заполнить по списку: ${N}`,sub:cs0.length>n?`Без ${cs0.length-n}: вне вашей области «Свои»`:'У каждого контрагента своё значение; пустая ячейка — не менять',
      body:`<div class="fill-cols">${ALL.map(d=>{const w=miss(d);return `<label class="check-row${w?' dis':''}" ${w?`title="Нужно право «${esc(w)}»"`:''}><input type="checkbox" data-fc="${d.k}" ${st.on.has(d.k)?'checked':''} ${w?'disabled':''}><span>${esc(d.l)}${w?` <span class="faint">— нужно право «${esc(w)}»</span>`:''}</span></label>`}).join('')}</div>
        ${early&&C.some(d=>d.k==='fee')?`<label class="check-row"><input type="checkbox" id="cf-pre" ${st.pre?'checked':''}><span class="grow">Начислить и за месяцы до заведения в программе — всем выбранным, у кого начало обслуживания раньше<div class="hint">Начисления пойдут с месяца начала обслуживания</div></span></label>`:''}
        ${ok?`<div class="tbl-wrap kpi-wrap fill-wrap"><table class="mini ex-t"><thead><tr><th class="ex-fix">Контрагент</th>${C.map((d,i)=>`<th data-exc="${i}" style="min-width:${d.w}px" class="${d.num?'num':''}">${esc(d.l)}</th>`).join('')}</tr></thead><tbody>
          ${cs.map((c,r)=>`<tr><th class="ex-fix" data-exr="${r}"><b>${esc(c.name)}</b><div class="hint">ИНН ${esc(c.inn||'—')}</div></th>${C.map((d,i)=>`<td data-sr="${r}" data-sc="${i}" class="${d.num?'num':''}"></td>`).join('')}</tr>`).join('')}</tbody></table></div>
          <div class="ex-stat" id="cf-st"></div>`:'<div class="state"><b>Отметьте столбцы</b><span>Галочками выше выберите параметры, которые нужно заполнить.</span></div>'}
        <div class="form">${fld('Причина',inp('cf-why',st.why,'placeholder="Например: ставки по договорам"'),{full:true,id:'cf-why',hint:'<span id="cf-whyh"></span>'})}</div>
        <div class="hint">Реквизиты, форма, режим, ГКЭД, льготы и статусы меняются только в карточке: от них зависит подбор отчётов. Месяц — в виде 11.2026, дата — 12.11.2026, периодичность — «в месяц» или «в год».</div>`,
      foot:`<button class="btn ghost" data-close>Отмена</button><span class="grow"></span><span class="hint" id="cf-err"></span><button class="btn cta" id="cf-next">Далее</button>`,
      mount(el){$$('[data-fc]',el).forEach(b=>b.onchange=()=>{if(b.checked)st.on.add(b.dataset.fc);else st.on.delete(b.dataset.fc);m.draw()});
        if($('#cf-pre',el))$('#cf-pre',el).onchange=e=>{st.pre=e.target.checked;m.draw()};
        const wi=$('#cf-why',el);wi.oninput=()=>{st.why=wi.value;chk()};
        const tds=(r,i)=>$(`td[data-sr="${r}"][data-sc="${i}"]`,el);
        const draw=(r,i)=>{const t=tds(r,i);if(!t)return;const c=cs[r],d=C[i],no=d.no(c),v=V(c,d.k),e=row(c).err[d.k];
          t.classList.toggle('ex-ro',!!no);t.classList.toggle('ex-bad',!!e);t.title=no?`Не меняется: ${no}`:e||'';
          t.innerHTML=no?'<span class="faint">—</span>':v!=null&&String(v)!==''?`${esc(String(v))}${e?` <span class="fill-err">${ic('alert','sm')}</span>`:''}`:`<span class="faint">${esc(d.cur(c)||'')}</span>`};
        const chk=()=>{let ne=0;cs.forEach((c,r)=>{const E=row(c).err;C.forEach((d,i)=>{if(E[d.k]&&!d.no(c))ne++;draw(r,i)})});
          const w=needWhy(),nb=$('#cf-next',el),er=$('#cf-err',el);nb.disabled=!ok||ne>0||(w&&!st.why.trim());
          er.textContent=ne?`Ошибок: ${ne} — наведите на красную ячейку, чтобы увидеть причину`:w&&!st.why.trim()?'Укажите причину':'';
          $('#cf-whyh',el).textContent=w?'Обязательна: меняется дата начала или ставка с прошлого либо текущего месяца':'Необязательна'};
        if(ok){const wrap=$('.fill-wrap',el);exTable(wrap,{rows:cs.length,cols:C.length,stat:$('#cf-st',el),hint:'Начните печатать в ячейке, Enter — вниз; можно вставить столбец из Excel (Ctrl+V). Пустая ячейка — «не менять».',
          label:(r,i)=>`${cs[r].name}: ${C[i].l}`,im:(r,i)=>C[i].num?'decimal':['from','start','cdate'].includes(C[i].k)?'numeric':'text',
          get:(r,i)=>{const c=cs[r],d=C[i],no=d.no(c),v=V(c,d.k);return {t:v!=null?String(v):'',n:d.num&&v!=null&&v!==''&&!isNaN(parseNum(v))?parseNum(v):null,ed:!no,why:no?`${d.l}: не меняется — ${no}`:''}},
          put:L=>{L.forEach(x=>{const c=cs[x.r],k=C[x.c].k,o=st.v[c.id]=st.v[c.id]||{};if(String(x.t).trim()==='')delete o[k];else o[k]=String(x.t).trim()});return {bad:[]}},
          draw:(r,i)=>draw(r,i),after:()=>chk()})}
        chk();
        $('#cf-next',el).onclick=()=>{if($('#cf-next',el).disabled)return;st.step=2;m.draw()}}}}});
}
