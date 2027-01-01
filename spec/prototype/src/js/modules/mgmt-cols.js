'use strict';
// Управленческий учёт: дополнительные столбцы таблиц (v229, О2). Сначала скрыты, включаются кнопкой «Столбцы»; на ширину таблицы не влияют, пока их не включили
/* ═════════════ Дополнительные столбцы ═════════════
   get — как из строки получить контрагента, поставщика или сотрудника; нет его — пустая клетка */
const maCx=(key,label,val,o={})=>({key,label,type:'text',w:150,hide:1,val,...o}),maCm=(key,label,val,o={})=>maCx(key,label,val,{type:'money',num:true,w:130,...o}),maCn=(key,label,val,o={})=>maCx(key,label,val,{type:'int',num:true,w:120,...o}),maCd=(key,label,val,o={})=>maCx(key,label,val,{type:'date',w:125,...o}),maCe=(key,label,val,o={})=>maCx(key,label,val,{type:'enum',...o});
const maMax=L=>L.reduce((a,x)=>x>a?x:a,''),maPh=p=>typeof p==='string'?p:fmtPhone(p);
const maCpPay=c=>maMax(FEEPAYS.filter(f=>!f.del&&!f.back&&f.cp===c.id).map(f=>f.date));
// Контрагент
const maColsCp=(get,no=[])=>{const v=f=>r=>{const c=get(r);return c?f(c)??'':''};return [maCx('c_inn','ИНН контрагента',v(c=>c.inn||'')),maCx('c_ph','Телефон контрагента',v(c=>maPh(c.phone)),{w:165}),maCe('c_resp','Ответственный',v(c=>empName(c.resp))),maCe('c_form','Форма',v(c=>c.form||''),{w:100}),maCe('c_reg','Налоговый режим',v(c=>c.regime||'')),
  maCx('c_ctr','Договор',v(c=>c.contract||''),{w:190}),maCx('c_cont','Контактное лицо',v(c=>c.contact||''),{w:170}),maCd('c_from','На обслуживании с',v(c=>c.start||''),{w:145}),maCd('c_last','Последняя оплата',v(maCpPay),{w:140})].filter(x=>!no.includes(x.key))};
// Поставщик
const maSupX=(s,k)=>maExps().filter(e=>e.sup===s.id).filter(e=>k!=='open'||maExpLeft(e)>0);
const maSupLast=s=>maMax(maSupX(s).flatMap(e=>(e.pays||[]).filter(p=>!p.del&&p.acc!=='adv').map(p=>p.date)));
const maColsSup=(get,no=[])=>{const v=f=>r=>{const s=get(r);return s?f(s)??'':''};return [maCx('s_inn','ИНН поставщика',v(s=>s.inn||'')),maCx('s_ph','Телефон поставщика',v(s=>s.phone||'')),maCx('s_rq','Реквизиты поставщика',v(s=>s.rq||''),{w:220}),maCd('s_last','Последняя оплата поставщику',v(maSupLast),{w:205}),maCm('s_adv','Ваш аванс',v(s=>Math.max(0,maSupAdv(s.id))))].filter(x=>!no.includes(x.key))};
// Сотрудник: только там, где видна зарплата всех
const maColsEmp=(get,no=[])=>{if(!can('payView'))return [];const v=f=>r=>{const i=get(r);return i?f(maWho(i),maTerm(i)||{},i)??'':''};return [maCx('e_post','Должность',v((p,t)=>t.post||''),{w:160}),maCe('e_role','Роль в платформе',v(p=>p.e?(ROLES.find(x=>x.id===p.e.role)||{}).name:'Без входа'),{w:160}),maCe('e_kind','Вид договора',v((p,t)=>t.kind?maKindName(t.kind):''),{w:170}),
  maCx('e_ph','Телефон сотрудника',v(p=>p.e?maPh(p.e.phone):''),{w:165}),maCx('e_rq','Куда платить',v(p=>p.w?p.w.rq||'':((w=>w?rqProv(w)+' '+rqNum(w):'')((p.e&&p.e.wallets||[]).find(x=>x.main)||(p.e&&p.e.wallets||[])[0]))),{w:240}),maCd('e_hired','Дата приёма',v((p,t)=>t.hired||'')),maCx('e_what','За что платим',v((p,t)=>t.met?maTermTxt(t):''),{w:220})].filter(x=>!no.includes(x.key))};
// Операция: к какому контрагенту, поставщику или сотруднику она относится и кто её записал
const maLw=x=>x.f||x.pay||x.v||x.o||x.x||x.b||(x.e?x.p||x.e:null)||{};
const maLwBy=x=>{const w=maLw(x);return whoName(w._cb||w.by||x.e&&x.e._cb||'')},maLwAt=x=>{const w=maLw(x);return String(w._ca||'').slice(0,10)};
const maLcp=x=>x.cp?CPM[x.cp]:null,maLsup=x=>x.e?maSup(x.e.sup):null,maLemp=x=>x.o?Object.keys(x.o.items)[0]:x.b?x.b.emp:null;
const maColsOp=()=>[maCx('who','Контрагент, поставщик, сотрудник',x=>(maLcp(x)||maLsup(x)||{}).name||(can('payView')&&maLemp(x)?maWho(maLemp(x)).name:''),{w:240}),maCx('mon','За какой месяц',x=>(x.e&&x.e.month)||(x.o&&x.o.m)||(x.x&&x.x.m)||'',{w:140,text:x=>(m=>m?ymLabel(m):'')((x.e&&x.e.month)||(x.o&&x.o.m)||(x.x&&x.x.m)||''),html:x=>(m=>m?maCap(ymLabel(m)):'<span class="faint">—</span>')((x.e&&x.e.month)||(x.o&&x.o.m)||(x.x&&x.x.m)||'')}),
  maCm('e_sum','Сумма счёта',x=>x.e?x.e.sum:''),maCm('e_left','Осталось по счёту',x=>x.e?maExpLeft(x.e):'',{w:150}),maCn('files','Файлов',x=>x.e?(x.e.files||[]).length:'',{w:90}),maCe('by','Кто записал',maLwBy),maCd('at','Когда записано',maLwAt,{w:135}),...maColsCp(maLcp,['c_cont','c_from']),...maColsSup(maLsup,['s_adv']),...maColsEmp(maLemp,['e_what','e_hired'])];
