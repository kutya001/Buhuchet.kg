'use strict';
/* Доработки 26.12.2026, П1 и П8: сколько должен контрагент (и из архива), «Вернуть аванс» за обслуживание и «Возврат по услуге».
   Возврат аванса — запись FEEPAYS с back:true (сумма вычитается из аванса, выручки и «Получено»), возврат по услуге — запись в оплатах услуги с back:true */
// Неоплаченные начисления за обслуживание целиком; у архивного это и есть его долг: новых начислений нет, срок не важен
const cpOwed=c=>!c||noSvc(c)?0:feeR2(feeMonths(c).reduce((a,m)=>a+Math.max(0,feeCharge(c,m)-feeGot(c,m)),0));
// Неоплаченный налог контрагента: столько можно принять от архивного
const taxLeft=r=>Math.max(0,r.sum-Math.max(r.paid,r.recv||0));
const cpTaxOwed=c=>feeR2(REPORTS.filter(r=>r.cp===c.id&&!r.superseded&&r.status!=='Не требуется'&&tR(r).sum&&r.sum>0).reduce((a,r)=>a+taxLeft(r),0));
const cpInOk=c=>feat('taxpay')&&can('money')&&!!c&&(!c.archived||cpTaxOwed(c)>0);
const cpSvcOwed=c=>feeR2(SERVICES.filter(s=>!s.del&&s.cp===c.id).reduce((a,s)=>a+Math.max(0,s.amount-svcPaid(s)),0));
const arcTag=c=>c&&c.archived?' <span class="tag">в архиве</span>':'';
const feeBackOk=c=>feat('fee')&&can('fee')&&can('tariff')&&!!c&&!noSvc(c)&&c.feeAdv>0;
// Сколько за обслуживание принято на этот счёт и ещё не возвращено (по всей организации)
const feeAccBal=(to,skip)=>feeR2(FEEPAYS.filter(f=>!f.del&&f!==skip&&(f.to||'org')===to).reduce((a,f)=>a+(f.back?-f.amount:f.amount),0));
/* Окно возврата, одно на оба случая. o: {title, sub, max, maxMsg, accs, acc, bal(acc), cp, run({amount,date,to,note,files},lk), done} */
function refundDlg(o){const lk=[];openModal({form:true,render:()=>({title:o.title,sub:o.sub,body:`<div class="form">${fld('Сумма, сом',inp('bk-sum',o.max,'inputmode="decimal" class="inp tnum"'),{req:true,id:'bk-sum',hint:o.hint})}${fld('Дата',inp('bk-date',TODAY,`type="date" max="${TODAY}"`),{req:true,id:'bk-date'})}
    ${fld('С какого счёта',sel('bk-acc',o.accs,o.acc),{full:true,id:'bk-acc'})}${fld('Причина',inp('bk-why','','placeholder="Например: клиент уходит, вернули остаток" maxlength="300"'),{req:true,full:true,id:'bk-why'})}
    ${fld('Файл: расходный чек',`${feat('files')?fPickRow(lk,'bk-lk'):''}<input class="inp" type="file" id="bk-f" multiple>`,{full:true,id:'bk-f'})}</div>`,
  foot:`<button class="btn ghost" data-close>Отмена</button><button class="btn cta" id="bk-ok">${ic('refresh','sm')}Вернуть</button>`,
  mount(el,m){fPickBind(el,'bk-lk',o.cp,lk);$('#bk-ok',el).onclick=()=>{const n=parseNum(val(el,'bk-sum')),dt=val(el,'bk-date'),acc=val(el,'bk-acc'),why=val(el,'bk-why'),bal=o.bal?o.bal(acc):null;
    if(![setErr(el,'bk-sum',isNaN(n)||n<=0?'Введите сумму больше нуля':n>o.max+0.001?o.maxMsg:''),setErr(el,'bk-date',!dt?'Укажите дату':dt>TODAY?'Дата не может быть позже сегодняшней':monShut(ym(dt),'fee')?mcDate(dt,'fee')||'Этот месяц закрыт':''),
      setErr(el,'bk-acc',bal!=null&&!isNaN(n)&&n<=o.max+0.001&&n>bal+0.001?`На этом счёте не хватает денег: осталось ${som(Math.max(0,bal))}`:''),setErr(el,'bk-why',why?'':'Укажите причину')].every(Boolean))return;
    o.run({amount:feeR2(n),date:dt,to:acc,note:why,files:[...$('#bk-f',el).files].map(x=>x.name)},lk);m.close();refreshAll();toast('Возврат записан','refresh')}}})})}
function feeBackDlg(c){if(!feeBackOk(c))return;const ps=FEEPAYS.filter(f=>f.cp===c.id&&!f.del&&!f.back).sort((a,b)=>a.date<b.date?1:-1),acc=(ps[0]&&ps[0].to)||'org',accs=fpTo().slice();[...new Set(ps.map(f=>f.to||'org'))].forEach(t=>{if(!accs.some(a=>a[0]===t))accs.unshift([t,fpToName(t)])});
  refundDlg({title:'Вернуть аванс',sub:`${esc(c.name)} · аванс за обслуживание ${som(c.feeAdv)}`,max:c.feeAdv,hint:`Весь аванс: ${som(c.feeAdv)}`,maxMsg:`Не больше аванса: ${som(c.feeAdv)}`,accs,acc,bal:a=>feeAccBal(a),cp:c.id,
    run:(x,lk)=>{x.files.forEach(n=>FUP.add(n));const f=born({id:fpId(),cp:c.id,back:true,amount:x.amount,alloc:[],month:null,date:x.date,by:S.me,holder:'org',to:x.to,note:x.note,files:x.files});FEEPAYS.push(f);log('fp',f.id,`Возвращён аванс за обслуживание ${som(x.amount)}. Причина: ${x.note}`,c.id);fPickSave(f,lk,'fp',f.id,c.id)}})}
const svcBackOk=s=>can('projects')&&!s.del&&svcPaid(s)>0.001;
function svcBackDlg(s){const got=feeR2(svcPaid(s));if(!svcBackOk(s))return;
  refundDlg({title:'Возврат по услуге',sub:`${esc(s.name)} · ${esc(CPM[s.cp].name)}`,max:got,hint:`Получено по услуге: ${som(got)}`,maxMsg:`Не больше полученного: ${som(got)}`,accs:[['org','Счёт организации']],acc:'org',cp:s.cp,
    run:(x,lk)=>{x.files.forEach(n=>FUP.add(n));const p={id:s.id+'p'+(s.pays.length+1),back:true,amount:x.amount,date:x.date,note:x.note,by:S.me,_ca:nowStamp(),files:x.files,...maBackAcc(s)};s.pays.push(p);log('s',s.id,`Возврат по услуге ${som(x.amount)}. Причина: ${x.note}`,s.cp,{sub:p.id});fPickSave(p,lk,'s',s.id,s.cp,p.id)}})}
