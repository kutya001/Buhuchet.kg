// Эталон для «Платёжного календаря», «Долгов» и «Отчётов» «Учёта» (прототип v229 modules/mgmt-plan.js
// `maRecDates`, `maPlan`, `maNoPlan`, `maDue`; modules/mgmt-main.js `maDebts`; modules/mgmt-core.js
// `maProfit`, `maWhy`, `maState`, `maByCp`, `maForecast`). Данные — demoDB.json с добавленными счетами,
// повторами, займом и проектом; суммы — в тыйынах. Скилл prototype-oracle, способ 2:
//   node packages/domain/scripts/oracle-mgmt-reports.mjs <путь к dist/demo.html>
// Пишет packages/domain/src/mgmt/reports/__fixtures__/reports.json.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { format, resolveConfig } from 'prettier';

const { chromium } = createRequire(import.meta.url)('playwright');
const page = process.argv[2];
if (!page) throw new Error('Укажите путь к собранному прототипу (dist/demo.html)');

const browser = await chromium.launch();
const tab = await browser.newPage();
await tab.clock.setFixedTime(new Date('2027-01-15T06:00:00Z'));
await tab.goto(pathToFileURL(resolve(page)).href);
await tab.waitForFunction(() => typeof maPlan === 'function');
const data = await tab.evaluate(() => {
  /* global MA, TODAY, S, EMP, CPS, CPM, SERVICES, PROJECTS, ROLES, maAccs, maLedger, maMoney, maExps, maPlan,
     maPlSt, maNoPlan, maDebts, maDue, maProfit, maWhy, maState, maByCp, maForecast, maStart, maPayDay,
     maSheet, maBuild, maInMonth, maOuts, maLeft, maGot, maCarry, maPayTax, maR2, maSum, maRecDates, maRecs,
     maRespAt, maFlow, addMonths, addDays, ym, lastDay, shiftWork, isWorking, noSvc, inService, feeCharge,
     feeGot, feeDue, feeLeftAt, feeIn, bonusSum, feat */
  const t = (n) => Math.round(n * 100);
  S.me = EMP.find((e) => e.role === 'owner').id;
  const acc = maAccs()[0].id;
  const exp = (id, sum, o) =>
    MA.exps.push({
      id,
      date: '2026-12-10',
      sum,
      cat: 'rent',
      month: '2026-12',
      sup: 'spx',
      note: '',
      spread: 1,
      files: [],
      pays: [],
      ...o,
    });
  const pay = (id, date, sum, a = acc) => ({ id, date, acc: a, sum });
  MA.sups.push({ id: 'spx', name: 'Проверка' });
  exp('x1', 10000, { due: '2026-12-15', pays: [pay('x1p', '2026-12-12', 3333.33)] });
  exp('x2', 5000, { due: '2027-02-01', pays: [pay('x2p', '2026-12-13', 7000.5)] });
  exp('x3', 1500, { due: '2027-01-05', pays: [pay('x3p', '2026-12-14', 1200, 'adv')] });
  exp('x4', 1000, { spread: 3, month: '2026-11', pays: [pay('x4p', '2026-11-20', 1000, 'cash')] });
  exp('x5', 900, { old: 1, due: '2026-10-20' });
  const rec = (id, o) =>
    MA.recur.push({
      id,
      dir: 'out',
      cat: 'rent',
      sum: 1000,
      acc: '',
      note: '',
      skip: [],
      on: 1,
      ...o,
    });
  rec('q1', { freq: 'm', from: '2026-11', day: 31, skip: ['2027-02'] });
  rec('q2', { freq: 'q', from: '2026-11', day: 30, sum: 700.5, est: 1 });
  rec('q3', { freq: 'w', date: '2026-12-02', till: '2027-02-03', sum: 250, sup: 'spx' });
  rec('q4', { freq: 'once', date: '2027-01-20', dir: 'in', mv: 'loan+', cat: '', sum: 50000 });
  rec('q5', { freq: 'y', from: '2026-12', day: 29, name: 'Лицензия', note: 'раз в год' });
  rec('q6', { freq: 'd', date: '2027-01-10', till: '2027-01-18', sum: 30 });
  rec('q7', { freq: 'm', from: '2026-12', day: 3, on: 0 });
  rec('q8', { freq: 'm', from: '2026-12', day: 10, sum: 2000 });
  exp('x6', 2100, {
    month: '2026-12',
    rec: 'q8',
    recKey: '2026-12',
    recSum: 2000,
    pays: [pay('x6p', '2026-12-11', 2100)],
  });
  exp('x7', 2000, {
    month: '2027-01',
    rec: 'q8',
    recKey: '2027-01',
    pays: [pay('x7p', '2027-01-11', 500)],
  });
  MA.moves.push({ id: 'v1', kind: 'loan+', date: '2026-12-05', acc, sum: 30000, note: '' });
  MA.moves.push({ id: 'v2', kind: 'loan-', date: '2027-01-08', acc, sum: 5000.25, note: 'часть' });

  const s0 = maStart();
  const cur = ym(TODAY);
  const end = '2027-05-31';
  const fees = (c) => {
    const out = [];
    for (let m = addMonths(ym(s0), -24); m <= '2027-05'; m = addMonths(m, 1)) {
      if (!feeIn(c, m)) continue;
      const charge = feeCharge(c, m);
      if (!charge) continue;
      const l = feeLeftAt(c, m);
      out.push({
        month: m,
        charge: t(charge),
        got: t(feeGot(c, m)),
        due: feeDue(c, m),
        soonDue: l.soon && !l.over ? l.due : null,
      });
    }
    return out;
  };
  const pays = (s) =>
    (s.pays || [])
      .filter((p) => !p.del)
      .map((p) => ({ date: p.date, amount: t(p.amount), back: !!p.back }));
  const payMonths = [];
  for (let m = ym(s0); m <= cur; m = addMonths(m, 1)) {
    const s = maSheet(m);
    const ok = !!s && s.st === 'ok';
    const rows = s ? s.rows : maBuild(m);
    const sum = (k, f = () => true) => t(maSum(rows.filter(f), k));
    const over = (r) => Math.max(0, t(maGot(r.emp, m) + maCarry(r.emp, m) - r.net));
    payMonths.push({
      month: m,
      approved: ok,
      people: maInMonth(m).length,
      gross: sum('gross', (r) => r.kind !== 'st'),
      internGross: sum('gross', (r) => r.kind === 'st'),
      net: sum('net'),
      soc: sum('soc'),
      firm: sum('firm'),
      tax: sum('tax'),
      top: sum('top'),
      paid: t(maOuts(m).reduce((n, o) => n + Object.values(o.items).reduce((x, y) => x + y, 0), 0)),
      left: rows.reduce((n, r) => n + t(maLeft(r, m)), 0),
      over: rows.reduce((n, r) => n + over(r), 0),
      rows: ok
        ? rows.map((r) => ({
            id: r.emp,
            name: r.name,
            left: t(maLeft(r, m)),
            over: over(r),
            cost: t(r.cost),
          }))
        : null,
    });
  }
  const ref = (x) =>
    x.f || x.g === 'fee'
      ? { kind: 'fee', id: x.cp, contractorId: x.cp }
      : x.ent === 's'
        ? { kind: 'service', id: x.own.id, contractorId: x.cp }
        : x.ent === 'p'
          ? { kind: 'project', id: x.own.id, contractorId: x.cp }
          : x.e
            ? { kind: 'expense', id: x.e.id }
            : x.v
              ? { kind: 'move', id: x.v.id }
              : x.o
                ? { kind: 'pay', id: x.o.id || x.o.m }
                : x.x
                  ? { kind: 'paytax', id: x.x.id || x.x.m }
                  : { kind: 'bonus', id: 'b' };
  const book = {
    today: TODAY,
    since: s0,
    payDay: maPayDay(),
    closed: MA.closed.filter((x) => x.st === 'ok').map((x) => x.m),
    contractors: CPS.filter((c) => !noSvc(c))
      .map((c) => ({
        id: c.id,
        name: c.name,
        fees: fees(c),
        advance: t(Math.max(0, c.feeAdv || 0)),
      }))
      .filter((c) => c.fees.length || c.advance),
    contractorNames: Object.values(CPM).map((c) => [c.id, c.name]),
    services: SERVICES.filter((s) => !s.del).map((s) => ({
      id: s.id,
      contractorId: s.cp,
      name: s.name,
      date: s.date,
      amount: t(s.amount),
      pays: pays(s),
    })),
    projects: PROJECTS.filter((p) => !p.del).map((p) => ({
      id: p.id,
      contractorId: p.cp,
      name: p.name,
      plan: p.plan ? t(p.plan) : null,
      endsOn: p.to || null,
      cancelled: /Отмен/.test(p.status),
      pays: pays(p),
    })),
    categories: MA.cats.map((c) => ({ id: c.id, name: c.name, code: c.id, hidden: !!c.off })),
    suppliers: MA.sups.map((s) => ({ id: s.id, name: s.name })),
    expenses: maExps().map((e) => ({
      id: e.id,
      date: e.date,
      categoryId: e.cat,
      supplierId: e.sup || null,
      month: e.month,
      sum: t(e.sum),
      due: e.due || null,
      note: e.note || '',
      old: !!e.old,
      spread: e.spread || 1,
      recurringId: e.rec || null,
      recurringKey: e.recKey || null,
      plannedSum: e.recSum != null ? t(e.recSum) : null,
      pays: (e.pays || [])
        .filter((p) => !p.del)
        .map((p) => ({ sum: t(p.sum), advance: p.acc === 'adv' })),
    })),
    moves: MA.moves
      .filter((v) => !v.del)
      .map((v) => ({
        id: v.id,
        kind: v.kind,
        date: v.date,
        sum: t(v.sum),
        fee: t(v.fee || 0),
        recurringId: v.rec || null,
        recurringKey: v.recKey || null,
        plannedSum: v.recSum != null ? t(v.recSum) : null,
      })),
    recurring: maRecs().map((r) => ({
      id: r.id,
      dir: r.dir === 'in' ? 'in' : 'out',
      freq: r.freq || 'm',
      fromMonth: r.from || null,
      day: r.day || null,
      startDate: r.date || null,
      until: r.till || null,
      amount: t(r.sum || 0),
      estimated: !!r.est,
      categoryId: r.mv ? null : r.cat || null,
      move: r.mv || null,
      supplierId: r.sup || null,
      account: r.acc || null,
      name: r.name || '',
      note: r.note || '',
      active: r.on !== 0,
      skipped: r.skip || [],
    })),
    ledger: maLedger().map((x) => ({
      date: x.d,
      account: x.acc || null,
      sum: t(x.sum),
      group: x.g,
      title: x.t,
      ref: ref(x),
    })),
    pay: payMonths,
    payTax: maPayTax().map((x) => ({
      kind: x.k,
      month: x.m,
      sum: t(x.sum),
      left: t(x.left),
      due: x.due,
    })),
    bonuses:
      feat('accounts') || SERVICES.length
        ? EMP.map((e) => ({
            employeeId: e.id,
            name: e.fio,
            balance: t(Math.max(0, bonusSum(e.id).bal)),
          })).filter((b) => b.balance)
        : [],
    payView: true,
  };
  const shifts = {};
  for (let m = ym(s0); m <= '2028-03'; m = addMonths(m, 1))
    shifts[`${m}-20`] = shiftWork(`${m}-20`);
  const plan = maPlan(s0, end);
  const months = [];
  for (let m = ym(s0); m <= cur; m = addMonths(m, 1)) months.push(m);
  const debts = (x) => [x.side > 0 ? 'in' : 'out', x.who, x.g, x.due || null, t(x.sum), x.late];
  const state = maState();
  const wantDebts = maDebts().map(debts);
  const wantPlan = plan.map((x) => ({
    key: x.k,
    date: x.d,
    dir: x.dir,
    group: x.g,
    title: x.t,
    note: x.x,
    sum: t(x.sum),
    fact: t(x.fact),
    left: t(x.left),
    estimated: !!x.est,
    skipped: !!x.skip,
    status: maPlSt(x),
  }));
  const want = {
    plan: wantPlan,
    unplanned: maFlow(maLedger())
      .filter(maNoPlan)
      .map((x) => [x.d, t(x.sum), x.g]),
    due: maDue().map((x) => [x.due, t(x.sum)]),
    debts: wantDebts,
    profit: months.map((m) => {
      const p = maProfit(m);
      return {
        month: m,
        inc: t(p.inc),
        exp: t(p.exp),
        net: t(p.net),
        noPay: p.noPay,
        income: Object.fromEntries(
          [...new Set(p.I.map((x) => x.g))].map((g) => [
            g,
            t(p.I.filter((x) => x.g === g).reduce((a, x) => a + x.sum, 0)),
          ]),
        ),
        expenses: Object.fromEntries(
          Object.entries(p.E).map(([k, v]) => [k, v.reduce((a, x) => a + t(x.sum), 0)]),
        ),
      };
    }),
    why: months.map((m) => {
      const w = maWhy(m);
      return { month: m, cash: t(w.cash), rows: w.rows.map((r) => t(r.sum)) };
    }),
    money: t(maMoney()),
    state: {
      has: state.has.map((x) => t(x[1])),
      owe: state.owe.map((x) => t(x[1])),
      hasTotal: t(state.hasT),
      oweTotal: t(state.oweT),
    },
    byContractor: months.map((m) => ({
      month: m,
      served: CPS.filter((c) => !noSvc(c) && inService(c, m)).map((c) => ({
        contractorId: c.id,
        responsibleId: maRespAt(c, lastDay(m) > TODAY ? TODAY : lastDay(m)) || null,
      })),
      rows: maByCp(m).map((x) => [x.id, t(x.inc), t(x.w), x.emp || null]),
    })),
    forecast: Object.fromEntries(
      Object.entries(maForecast())
        .filter(([, v]) => typeof v === 'number')
        .map(([k, v]) => [k, t(v)]),
    ),
    times: maRecs().map((r) => ({
      id: r.id,
      rows: maRecDates(r, '2026-12-05', '2028-03-15').map((x) => [x.key, x.due]),
    })),
  };
  return { book, shifts, want };
});
await browser.close();
const out = fileURLToPath(
  new URL('../src/mgmt/reports/__fixtures__/reports.json', import.meta.url),
);
writeFileSync(
  out,
  await format(JSON.stringify(data), { ...(await resolveConfig(out)), parser: 'json' }),
);
console.log(
  `${out}: строк плана ${data.want.plan.length}, долгов ${data.want.debts.length}, сегодня ${data.book.today}`,
);
