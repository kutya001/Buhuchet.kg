'use strict';
/* Доработки 26.12.2026, П7: «Перенести другому контрагенту» — поступление, оплата обслуживания, разовой услуги или проекта, записанные не тому.
   Прежняя операция остаётся с отметкой «Перенесена» и уходит из сумм, у нового контрагента создаётся такая же; деньги распределяет opMovePlan — он же показывает «Куда ляжет» */
const MOVE_K=['in','fee','sp','pt'];
const opMoveCan=d=>MOVE_K.includes(opKind(d))&&!d.ref.back&&!opDelOf(d);
// Почему перенести нельзя: {txt, html} — html со ссылками на операции, которые мешают
function opMoveWhy(d){const k=opKind(d),x=d.ref,c=CPM[opCpId(d)],p=opPerm(d);
  if(!can(p))return {txt:`Нужно право «${permTitle(p)}»`};
  if(monShut(ym(x.date),mcOpK(k)))return {txt:'Месяц операции закрыт: переносить её нельзя'};
  if(k==='fee'&&x.op)return {txt:'Это часть общего поступления: оно переносится только целиком',html:`<table class="mini"><tbody><tr class="clk" data-opw="op:${x.op}"><td>Открыть общее поступление</td></tr></tbody></table>`};
  if(k==='in'){if(OPS.some(y=>y.kind==='corr'&&y.ref===x.id))return {txt:'По поступлению есть обратная запись: сначала удалите её'};
    if(x.amount>c.avail+0.001){const L=OPS.filter(y=>y.cp===c.id&&['pay','bonus','refund'].includes(y.kind)&&!y.self).sort((a,b)=>a.date<b.date?1:-1).slice(0,8);
      return {txt:`Из этих денег уже потрачено: свободно ${som(Math.max(0,c.avail))} из ${som(x.amount)}. Сначала измените или удалите эти операции`,html:`<table class="mini"><tbody>${L.map(y=>`<tr class="clk" data-opw="op:${y.id}"><td>${esc((OPK[y.kind]||[''])[0])}${y.report?' · '+esc((r=>r?repTitle(r)+' '+r.plabel:'')(REPORTS.find(r=>r.id===y.report))):''}</td><td>${fmtD(y.date)}</td><td class="num">${fmtM(y.amount)}</td></tr>`).join('')}</tbody></table>`}}}
  if(k==='fee'||k==='in'&&(x.feeAlloc||[]).length){const L=FEEPAYS.filter(f=>f.cp===c.id&&!f.del&&f.back);if(L.length){const own=k==='fee'?x.amount:x.feeAlloc.reduce((a,y)=>a+y.a,0),pool=FEEPAYS.filter(f=>f.cp===c.id&&!f.del).reduce((a,f)=>a+fpAdv(f),0)+feeOver(c),cv=k==='fee'?fpAlloc(x):x.feeAlloc,
      part=k==='fee'?fpAdv(x):0,over=cv.reduce((a,y)=>a+Math.min(y.a,Math.max(0,(c.feePaid[y.m]||0)-feeChIn(c,y.m))),0);
      if(own>0&&pool-part-over<-0.001)return {txt:'Аванс из этой оплаты уже возвращён контрагенту: сначала удалите возврат',html:`<table class="mini"><tbody>${L.map(f=>`<tr class="clk" data-opw="fee:${esc(f.id)}"><td>Возврат аванса</td><td>${fmtD(f.date)}</td><td class="num">${fmtM(f.amount)}</td></tr>`).join('')}</tbody></table>`}}}
  if(k==='sp'){const s=d.own;if(svcPaid(s)-x.amount<-0.001)return {txt:'По услуге уже был возврат из этих денег: сначала удалите возврат'};
    const was=svcBonusOn(s);if(was){x.del={};const now=svcBonusOn(s);delete x.del;const b=!now&&(s.bonus||[]).find(b=>bonusSum(b.emp).bal-b.amount<-0.001);if(b)return {txt:`Бонус за эту услугу уже списан: ${empName(b.emp)}, остаток бонусов ${som(bonusSum(b.emp).bal)}`}}}
  if(k==='pt'&&projPaid(d.own)-x.amount<-0.001)return {txt:'По проекту уже был возврат из этих денег: сначала удалите возврат'};
  return null}
const moveSum=d=>d.src==='op'?(d.ref.total??d.ref.amount):d.ref.amount;
// Услуги и проекты нового контрагента, куда помещается вся сумма
const moveTargets=(d,c)=>{const a=moveSum(d),k=opKind(d);return k==='sp'?SERVICES.filter(s=>!s.del&&s.cp===c.id&&s!==d.own&&s.amount-svcPaid(s)>=a-0.001).map(s=>[s.id,`${s.name} · осталось ${som(s.amount-svcPaid(s))}`]):k==='pt'?PROJECTS.filter(p=>p.cp===c.id&&p!==d.own&&p.status!=='Отменён'&&(!p.plan||projLeft(p)>=a-0.001)).map(p=>[p.id,`${p.name}${p.plan?` · осталось ${som(projLeft(p))}`:''}`]):[]};
function moveCps(d){const k=opKind(d),cp=opCpId(d);return visCps(true,'fin').filter(c=>c.id!==cp&&(k!=='fee'||!noSvc(c))&&(!c.archived||(k==='in'?cpTaxOwed(c)>0:k==='fee'?cpOwed(c)>0:moveTargets(d,c).length>0)))}
// Обычное распределение по долгам нового контрагента: от старых к новым, остаток — аванс. {err} — сохранить нельзя
function opMovePlan(d,c,s){const k=opKind(d);let t=moveSum(d);const L=[];
  if(k==='sp'||k==='pt'){const T_=moveTargets(d,c),x=T_.find(y=>y[0]===s.tgt);return T_.length?{err:x?'':k==='sp'?'Выберите услугу':'Выберите проект',lines:x?[[x[1].split(' · осталось')[0],t]]:[]}:{none:true,err:k==='sp'?`У контрагента нет разовой услуги с остатком от ${som(t)}`:`У контрагента нет проекта, куда поместится ${som(t)}`,lines:[]}}
  const alloc=[],fee=[],fees=()=>feeMonths(c).forEach(m=>{const x=feeR2(Math.min(t,Math.max(0,feeCharge(c,m)-feeGot(c,m))));if(x>0){fee.push({m,a:x});t=feeR2(t-x);L.push(['Обслуживание · '+ymLabel(m),x])}});
  if(k==='in'){REPORTS.filter(r=>r.cp===c.id&&!r.superseded&&tR(r).sum&&r.sum>0&&r.status!=='Не требуется'&&taxLeft(r)>0).sort((a,b)=>a.payDue<b.payDue?-1:1).forEach(r=>{const x=feeR2(Math.min(t,taxLeft(r)));if(x>0){alloc.push({r:r.id,a:x});t=feeR2(t-x);L.push([`${repTitle(r)} · ${r.plabel}`,x])}});
    if(!c.archived&&s.acc==='org'&&c.paysTo==='org'&&feat('fee')&&can('fee')&&!noSvc(c))fees()}
  else fees();
  if(t>0.001&&c.archived)return {err:`Не больше долга архивного контрагента: ${som(moveSum(d)-t)}`,lines:L};
  if(t>0.001)L.push(['Аванс, не распределён',t]);return {alloc,fee,adv:t,lines:L}}
function opMoveDo(d,c,s,why){const k=opKind(d),x=d.ref,c0=CPM[opCpId(d)],P=opMovePlan(d,c,s),mk={at:nowStamp(),by:S.me,why},a=moveSum(d),lab=opMeta(d)[0].toLowerCase(),files=[...new Set([...(x.files||[]),...(x.lk||[])])];let n,nd;
  const base={date:x.date,by:x.by,files,_ca:nowStamp(),_cb:S.me,_ub:S.me,_ua:nowStamp(),movedFrom:{cp:c0.id,name:c0.name,why}};
  if(k==='in'){const fa=P.fee.reduce((q,y)=>q+y.a,0);n=Object.assign({id:OPID++,cp:c.id,kind:'in',amount:feeR2(a-fa),total:a,alloc:P.alloc,feeAlloc:P.fee,holder:s.acc,note:x.note&&!/^(За |Аванс)/.test(x.note)?x.note:P.alloc.length?'За '+P.alloc.map(y=>T[REPORTS.find(r=>r.id===y.r).t].short).join(', '):P.fee.length?'За обслуживание':'Аванс'},base);OPS.push(n);
    P.fee.forEach(y=>{c.feePaid[y.m]=(c.feePaid[y.m]||0)+y.a;FEEPAYS.push({id:fpId(),cp:c.id,month:y.m,amount:y.a,date:x.date,by:x.by,holder:'org',op:n.id,_ca:nowStamp()})});nd={src:'op',ref:n};
    x.kind='in_x';x.xAt=mk.at;x.xBy=S.me;x.xWhy=why;x.xDel=1;FEEPAYS.filter(f=>f.op===x.id&&!f.del).forEach(f=>{f.del=mk;fpAlloc(f).forEach(y=>{c0.feePaid[y.m]=(c0.feePaid[y.m]||0)-y.a})})}
  else if(k==='fee'){n=Object.assign({id:fpId(),cp:c.id,amount:a,alloc:P.fee,month:P.fee.length?P.fee[0].m:null,holder:'org',to:x.to,note:x.note||''},base);FEEPAYS.push(n);P.fee.forEach(y=>{c.feePaid[y.m]=(c.feePaid[y.m]||0)+y.a});nd={src:'fee',ref:n};x.del=mk;fpAlloc(x).forEach(y=>{c0.feePaid[y.m]=(c0.feePaid[y.m]||0)-y.a})}
  else{const own=k==='sp'?SERVICES.find(y=>y.id===s.tgt):PROJECTS.find(y=>y.id===s.tgt);n=Object.assign({id:k==='sp'?own.id+'p'+(own.pays.length+1):own.pays.reduce((q,y)=>Math.max(q,+y.id||0),0)+1,amount:a,note:x.note||''},base);own.pays.push(n);nd={src:k,ref:n,own};x.del=mk}
  x.movedTo={cp:c.id,name:c.name,key:opKey(nd)};
  opLog(d,`Перенесена контрагенту ${c.name}: ${lab} на ${som(a)} от ${fmtD(x.date)}. Причина: ${why}`);
  opLog(nd,`Перенесена от контрагента ${c0.name}: ${lab} на ${som(a)} от ${fmtD(x.date)}. Причина: ${why}`);return nd}
function opMoveDlg(d,done){const W=opMoveWhy(d),v=opView(d),k=v.k,c0=v.c,cur0=d.src==='op'?d.ref.holder:null,st={cp:'',acc:cur0,tgt:'',why:''};
  if(W)return openModal({render:()=>({title:'Перенести нельзя',sub:`${esc(v.label)} · ${esc(c0.name)} · ${som(moveSum(d))} от ${fmtD(v.date)}`,body:`<div class="note warn">${ic('lock')}<span>${esc(W.txt)}</span></div>${W.html||''}`,foot:'<button class="btn cta" data-close>Понятно</button>'})});
  const want=c=>c.paysTo==='org'?'org':c.resp;
  openModal({form:true,size:'mid',render:m=>{const c=st.cp?CPM[st.cp]:null,diff=c&&k==='in'&&want(c)!==cur0,P=c?opMovePlan(d,c,st):null,tg=c?moveTargets(d,c):[];
    return {title:'Перенести другому контрагенту',sub:`${esc(v.label)} · ${esc(c0.name)} · ${som(moveSum(d))} от ${fmtD(v.date)}`,body:`<div class="form">${fld('Новый контрагент',cpSel('mv-cp',moveCps(d),st.cp,{empty:'— выберите —',label:c=>c.name+(c.archived?' · в архиве':'')}),{req:true,full:true,id:'mv-cp'})}
      ${diff?fld('Счёт',sel('mv-acc',[['org','Счёт организации'],...EMP.filter(e=>(e.active&&e.role!=='owner')||e.id===cur0).map(e=>[e.id,'Счёт '+e.short+(e.id===c.resp?' — ответственный':'')])],st.acc),{req:true,full:true,id:'mv-acc',hint:`Деньги лежат: ${accName(cur0)}. Этот контрагент получает деньги на ${accName(want(c))}`}):''}
      ${c&&(k==='sp'||k==='pt')&&!P.none?fld(k==='sp'?'Разовая услуга':'Проект',sel('mv-tgt',[['','— выберите —'],...tg],st.tgt),{req:true,full:true,id:'mv-tgt'}):''}
      ${fld('Причина',inp('mv-why',st.why,'placeholder="Например: записали не тому контрагенту" maxlength="300"'),{req:true,full:true,id:'mv-why'})}</div>
      ${P?`<div class="box flat"><h3>Куда ляжет</h3>${P.lines.length?`<table class="mini"><tbody>${P.lines.map(([a,b])=>`<tr><td>${esc(a)}</td><td class="num">${fmtM(b)}</td></tr>`).join('')}</tbody></table>`:''}${P.err&&(P.none||!['sp','pt'].includes(k))?`<div class="note warn">${ic('alert')}<span>${esc(P.err)}</span></div>`:''}</div>`:''}
      <div class="note">${ic('info')}<span>Сумма, дата, чек и примечание перенесутся сами. У ${esc(c0.name)} долг и остаток вернутся как до этой операции. Клиентам ничего не отправляется.</span></div>`,
    foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="mv-ok">${ic('repeat','sm')}Перенести</button>`,
    mount(el){$('#mv-cp',el).onchange=e=>{st.cp=+e.target.value||'';const c=CPM[st.cp];st.acc=c&&k==='in'?want(c):cur0;const t=c?moveTargets(d,c):[];st.tgt=t.length===1?t[0][0]:'';m.draw()};
      if($('#mv-acc',el))$('#mv-acc',el).onchange=e=>{st.acc=e.target.value;m.draw()};if($('#mv-tgt',el))$('#mv-tgt',el).onchange=e=>{st.tgt=e.target.value;m.draw()};$('#mv-why',el).oninput=e=>{st.why=e.target.value};
      $('#mv-ok',el).onclick=()=>{const c=st.cp?CPM[st.cp]:null,why=st.why.trim(),P=c?opMovePlan(d,c,st):null;
        if(![setErr(el,'mv-cp',!c?'Выберите контрагента':P.err&&!$('#mv-tgt',el)?P.err:''),$('#mv-tgt',el)?setErr(el,'mv-tgt',P.err||''):true,setErr(el,'mv-why',why?'':'Укажите причину')].every(Boolean))return;
        const nd=opMoveDo(d,c,st,why);m.close();refreshAll();done&&done();opWin(nd);toast(`Перенесено: ${c.name}`,'repeat')}}}}})}
