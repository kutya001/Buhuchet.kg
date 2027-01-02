'use strict';
// Производное состояние: просрочки, остатки, статусы контрагентов (derive)
/* ═════════════ Derived state ═════════════ */
const DONE=new Set(['Сдан','Не требуется']);
const OPEN=new Set(['К сдаче','В работе','Требует исправления']);
// Оплата за обслуживание: какие месяцы она закрывает (alloc; у старых записей — один month) и аванс — всё, что сверх них
const fpAlloc=f=>f.alloc||(f.month?[{m:f.month,a:f.amount}]:[]);
// Возврат аванса (back, доработки 26.12.2026, П8) вычитается из аванса; вернули больше, чем осталось (месяц снова начислили), — разница снова становится долгом последних месяцев
const fpAdv=f=>f.back?-f.amount:Math.max(0,Math.round((f.amount-fpAlloc(f).reduce((s,x)=>s+x.a,0))*100)/100);
// Аванс сам засчитывается в неоплаченные начисления от старых к новым (решение заказчика 24.10.2026)
function feeAdvSplit(c,adv,paidOf){const use={};if(adv<-0.001){feeMonths(c).reverse().forEach(m=>{const x=Math.min(Math.max(0,paidOf(m)),-adv);if(x>0.001){use[m]=-x;adv+=x}});return {use,left:0}}feeMonths(c).forEach(m=>{const need=feeCharge(c,m)-paidOf(m);if(adv>0.001&&need>0){const x=Math.min(need,adv);use[m]=x;adv-=x}});return {use,left:Math.round(adv*100)/100}}
// П3 (аудит 06.12.2026): оплачено за месяц больше начисленного (ставку снизили задним числом, месяц в паузе) — излишек переходит в аванс
// О-158 (v204): оплата за месяц, за который начисления нет (до первого месяца начислений — сняли «Начислить и за месяцы до заведения», вне периода обслуживания), целиком уходит в аванс
const feeChIn=(c,m)=>feeIn(c,m)?feeCharge(c,m):0;
const feePaidIn=(c,m)=>Math.min(c.feePaid[m]||0,feeChIn(c,m));
const feeOver=c=>Object.keys(c.feePaid||{}).reduce((a,m)=>a+Math.max(0,(c.feePaid[m]||0)-feeChIn(c,m)),0);
const feeGot=(c,m)=>feePaidIn(c,m)+((c.feeAdvUse||{})[m]||0);
const r2f=n=>Math.round(n*100)/100;
// Долг месяца на дату: over — просрочен (красный, «Должники», напоминания); soon — досчитан задним числом, его срок ещё не наступил
function feeLeftAt(c,m,d){d=d||TODAY;const left=Math.max(0,r2f(feeCharge(c,m)-feeGot(c,m)));if(!left||feeDue(c,m)>d)return {over:0,soon:0,left};
  const l=c.feeLate&&c.feeLate[m],s=l&&l.due>d?Math.min(left,l.a):0;return {over:r2f(left-s),soon:s,left,due:s?l.due:null}}
function derive(){
  // Повторы задач: следующая задача серии ставится после срока предыдущей (в продукте — ночной запуск, в прототипе — при открытии и смене дня)
  if(typeof reqNormAll==='function')reqNormAll();
  if(typeof depTick==='function')depTick();
  if(typeof cpiTick==='function'){cpiTick();cpPlanTick()}if(typeof reregTick==='function')reregTick();
  if(typeof tsRun==='function')tsRun();
  if(typeof dLinesTick==='function')dLinesTick();
  // Обращение с сайта «Новое» дольше рабочего дня — одно повторное сообщение (доработки 20.12.2026, П8; в продукте — ночной запуск)
  if(typeof sapRepeatTick==='function')sapRepeatTick();
  if(typeof cplIn==='function'){CPS.forEach(cplIn);if(typeof TG_LOG!=='undefined')cplTick()}
  kpiIndex();enNorm();
  CPS.forEach(c=>{c.overdue=0;c.avail=0;c.free=0;c.status=cpStatus(c);c.paused=c.status==='Приостановлен'});
  const recv={},selfP={};OPS.forEach(o=>{if(o.kind==='in')(o.alloc||[]).forEach(x=>{recv[x.r]=(recv[x.r]||0)+x.a});if(o.kind==='pay'&&o.self&&o.report)selfP[o.report]=(selfP[o.report]||0)+o.amount});
  const fadv={};FEEPAYS.forEach(f=>{if(f.del)return;const a=fpAdv(f);if(a)fadv[f.cp]=(fadv[f.cp]||0)+a});
  const by={};
  REPORTS.forEach(r=>{const t=tR(r);clTop(r);
    const sch=schedule(r);const u=sch.find(x=>x.paid<x.amount);r.payDue=t.sum?(u?u.due:(sch.length?sch[sch.length-1].due:r.due)):null;
    r.payStatus=!t.sum||r.status==='Не требуется'?'Не требуется':r.sum==null?clP(r)?'Оплачено':'Не оплачено':r.sum===0?'Не требуется':r.paid>=r.sum?'Оплачено':r.paid>0?'Оплачено частично':'Не оплачено';
    if(t.payOnly&&r.status!=='Не требуется')r.status=clP(r)||r.sum>0&&r.paid>=r.sum?'Сдан':'К сдаче';
    // r.got — «Получено от контрагента» (решение заказчика 25.10.2026): его деньги, уже оплаченные по отчёту, и отложенные под него из поступлений; «Оплатил контрагент сам» (r.selfPaid) сюда не входит
    r.recv=recv[r.id]||0;r.selfPaid=selfP[r.id]||0;r.got=Math.max(0,Math.round((r.paid-r.selfPaid-(r.clPaid||0))*100)/100);r.ear=0;const cpP=CPM[r.cp].paused;
    r.overdue=!cpP&&!r.superseded&&!t.payOnly&&OPEN.has(r.status)&&r.due<TODAY;
    // П5 (аудит 06.12.2026): у отчёта «Уплата» без суммы срок оплаты тоже прошёл — «Оплата просрочена»
    r.payOverdue=!cpP&&!r.superseded&&feat('taxpay')&&['Не оплачено','Оплачено частично'].includes(r.payStatus)&&(r.sum>0||r.sum==null&&!!t.payOnly&&r.status!=='Не требуется')&&!!r.payDue&&r.payDue<TODAY;
    r.money=null;
    if(r.overdue)CPM[r.cp].overdue++;
    (by[r.cp]=by[r.cp]||[]).push(r);
  });
  CPS.forEach(c=>{
    let av=0;OPS.forEach(o=>{if(o.cp!==c.id||!OPK[o.kind]||o.kind==='xfer'||o.self)return;av+=(o.kind==='in'||o.kind==='back'||o.kind==='corr')?o.amount:-o.amount});
    c.avail=av;let left=av;
    const pend=(by[c.id]||[]).filter(r=>tR(r).sum&&r.sum>0&&r.status!=='Не требуется'&&!r.superseded).sort((a,b)=>a.payDue<b.payDue?-1:1);
    // Сначала под каждый отчёт резервируются деньги, принятые именно за него (детализация поступлений), потом свободный остаток идёт по сроку оплаты
    // r.ear — сколько денег отложено именно под этот отчёт: в сверке за месяц деньги под отчёты с более поздним сроком показываются отдельной строкой
    const ear={};pend.forEach(r=>{if(r.paid>=r.sum)return;const e=Math.max(0,Math.min(r.sum-r.paid,(r.recv||0)-r.paid,left));ear[r.id]=e;r.ear=e;left-=e});
    pend.forEach(r=>{
      if(r.paid>=r.sum){r.money={s:'paid'};return}
      const need=r.sum-r.paid,rest=need-(ear[r.id]||0);r.got=Math.round((r.got+(ear[r.id]||0)+Math.min(rest,Math.max(0,left)))*100)/100;if(left>=rest){r.money={s:'ok',need};left-=rest}else{r.money={s:'short',n:rest-left,need};left=0}
    });
    c.free=left;
    const sp=feeAdvSplit(c,Math.round(((fadv[c.id]||0)+feeOver(c))*100)/100,m=>feePaidIn(c,m));c.feeAdvUse=sp.use;c.feeAdv=sp.left;
    // feeDebt — просроченный долг (красный, «Должники», напоминания); feeSoon — досчитано задним числом, срок оплаты ещё не наступил (Доработки 10.12.2026, блок 2, пункт 6)
    let debt=0,soon=0;feeMonths(c).forEach(m=>{const x=feeLeftAt(c,m);debt+=x.over;soon+=x.soon});c.feeDebt=Math.round(debt*100)/100;c.feeSoon=Math.round(soon*100)/100;
  });
}

