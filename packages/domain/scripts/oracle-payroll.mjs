// Эталон зарплаты фирмы (прототип modules/mgmt-core.js: maCalc, maHold, maTopPrev, maLeft, maOver, maPayTax, maEmpBal,
// mgmt-time.js: maTabSum). Функции прототипа зависят от всего приложения, поэтому считает сама страница
// (скилл prototype-oracle, способ 2). «Входы» каждого случая пишутся полями продукта, суммы — тыйынами.
// Запуск: node packages/domain/scripts/oracle-payroll.mjs [путь к HTML прототипа]; без пути — собирает
// spec/prototype/build.py. Пишет packages/domain/src/mgmt/payroll/__fixtures__/payroll.json.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { format, resolveConfig } from 'prettier';

const root = new URL('../../../', import.meta.url);
let html = process.argv[2];
if (!html) {
  html = path.join(tmpdir(), 'oracle-payroll.html');
  execFileSync('python3', [fileURLToPath(new URL('spec/prototype/build.py', root)), html]);
}
const browser = await chromium.launch({ executablePath: process.env.ORACLE_CHROMIUM || undefined });
try {
  const page = await browser.newPage();
  await page.goto(pathToFileURL(path.resolve(html)).href);
  const out = await page.evaluate(() => {
    /* eslint-disable no-undef */
    const t = (n) => Math.round((+n || 0) * 100);
    const saved = JSON.stringify(MA);
    const reset = () => {
      const x = JSON.parse(saved);
      for (const k of Object.keys(MA)) delete MA[k];
      Object.assign(MA, x);
      maInit();
    };
    ORG.features.mgmt = true;
    S.me = 'e1';
    const met = (m) =>
      Object.fromEntries(
        Object.entries(m).map(([k, x]) => [
          k,
          k === 'fee' ? { v: x.v } : { v: t(x.v), ...(x.net ? { net: true } : {}) },
        ]),
      );
    const person = (p, m) => {
      const hours = {};
      for (const [m, E] of Object.entries(MA.tabs))
        for (const [d, h] of Object.entries(E[p.id] || {})) hours[`${m}-${d.padStart(2, '0')}`] = h;
      const f = MA.fired[p.id];
      return {
        id: p.id,
        name: p.name,
        terms: maTermsOf(p.id).map((x) => ({
          from: x.from,
          kind: x.kind,
          post: x.post || '',
          hired: x.hired,
          rate: x.rate || 1,
          extraDeduction: t(x.ded),
          methods: met(x.met),
          trialUntil: x.till || null,
          hasContract: !!x.ctr,
          noAvg: !!x.noAvg,
        })),
        absences: MA.abs
          .filter((a) => a.emp === p.id && !a.del)
          .map((a) => ({
            kind: a.kind,
            from: a.from,
            to: a.to,
            sum: a.sum == null ? null : t(a.sum),
          })),
        premiums: MA.prems
          .filter((x) => x.emp === p.id && !x.del)
          .map((x) => ({
            month: x.m,
            sum: t(x.sum),
            reason: x.why,
            monthly: !!x.every,
            until: x.till || null,
            correction: !!x.corr,
          })),
        dismissal: f ? { date: f.date, days: f.days || 0 } : null,
        hours,
        avgManual: t((MA.vac[p.id] || {}).avg),
        approvedGross: Object.fromEntries(
          MA.sheets
            .filter((s) => s.st === 'ok' && s.rows.some((r) => r.emp === p.id))
            .map((s) => [s.m, ((r) => t(r.gross) - t(r.sick))(s.rows.find((r) => r.emp === p.id))]),
        ),
        yearBefore: ((x) => ({ avg: t(x.ta), base: t(x.tb), top: t(x.top) }))(maTopPrev(p.id, m)),
      };
    };
    const row = (r) => ({
      personId: r.emp,
      kind: r.kind,
      lines: r.lines.map((l) => ({ title: l.t, how: l.how, sum: t(l.sum) })),
      ...Object.fromEntries(
        ['gross', 'soc', 'tax', 'net', 'firm', 'top', 'cost'].map((k) => [k, t(r[k])]),
      ),
      wage: t(r.av),
      deduction: t(r.dd),
      sick: t(r.sick),
      reports: r.reps.map((x) => ({ reportId: x.r, value: t(x.v), back: !!x.back })),
      noContract: !!r.bad,
    });
    const facts = (m) => {
      const r = maRates(m);
      return {
        month: m,
        start: maStart(),
        rates: {
          firm: r.firm,
          emp: r.emp,
          cap: r.cap === Infinity ? null : t(r.cap),
          avgWage: t(maAvgW(m)),
        },
        people: maPeople()
          .filter((p) => maTermsOf(p.id).length)
          .map((p) => person(p, m)),
        config: { off: maCfg(m).off || [], met: maCfg(m).met || {} },
        responsible: CPS.map((c) => [
          String(c.id),
          {
            current: c.resp || null,
            log: maRespKey(c).map((x) => ({ from: x.from, personId: x.emp, was: x.was || null })),
          },
        ]),
        served: CPS.filter((c) => !noSvc(c) && inService(c, m) && !feeOffM(c, m)).map((c) =>
          String(c.id),
        ),
        feePayments: FEEPAYS.filter((x) => !x.del && ym(x.date) === m && CPM[x.cp]).map((x) => ({
          contractorId: String(x.cp),
          date: x.date,
          amount: t(x.amount),
          back: !!x.back,
        })),
        reports: REPORTS.filter(
          (x) => x.status === 'Сдан' && !x.superseded && maSubDay(x).slice(0, 7) === m,
        ).map((x) => ({
          id: x.id,
          type: String(x.t),
          personId: maRepWho(x) || null,
          doneOn: maSubDay(x),
        })),
        reportSums: Object.fromEntries(
          Object.entries((MA.met.rep || {}).by || {}).map(([k, v]) => [k, t(v)]),
        ),
        paidReports: maRepPaid(null, m).map((x) => ({
          reportId: x.r,
          personId: x.emp,
          value: t(x.v),
          stillDone: (REPORTS.find((y) => y.id === x.r) || {}).status === 'Сдан',
        })),
      };
    };
    const cases = [];
    const add = (name, m) => {
      const rows = maBuild(m);
      cases.push({
        name,
        facts: facts(m),
        rows: rows.map(row),
        timesheet: maInMonth(m).map((p) => {
          const x = maTabSum(p.id, m);
          return { personId: p.id, cells: x.C.map((c) => c.c), days: x.days, hours: x.hours };
        }),
      });
    };
    const N = '2026-11';
    const M = '2026-12';
    const term = (id) => maTerm(id, M);
    add('Демо-организация, ноябрь', N);
    add('Демо-организация, декабрь', M);

    MA.abs.push(
      { id: 'ab1', emp: 'e2', kind: 'vac', from: '2026-12-07', to: '2026-12-15' },
      { id: 'ab2', emp: 'e3', kind: 'sick', from: '2026-12-10', to: '2026-12-11', sum: 1234.56 },
      { id: 'ab3', emp: 'e4', kind: 'free', from: '2026-11-28', to: '2026-12-02' },
      { id: 'ab4', emp: 'e5', kind: 'vac', from: '2026-12-28', to: '2027-01-03' },
    );
    MA.vac.e2 = { left: 12, avg: 77777 };
    MA.tabs[M] = { e2: { 1: 4, 5: 6 }, e4: { 21: 10, 22: 0, 23: 3.5 } };
    add('Отпуск, больничный, без содержания, табель', M);

    reset();
    Object.assign(term('e2'), { met: { salary: { v: 50000, net: 1 } } });
    Object.assign(term('e3'), { rate: 0.5, ded: 650 });
    Object.assign(term('e4'), { kind: 'ip' });
    Object.assign(term('e5'), { met: { salary: { v: 200, net: 1 }, rep: { v: 250 } }, rate: 1.5 });
    MA.met.rep.by = { [REPORTS.find((r) => r.status === 'Сдан' && maSubDay(r) >= N).t]: 777 };
    add('Оклад на руки, половина ставки, вычет, ИП, своя сумма за вид отчёта', M);
    Object.assign(term('e2'), { met: { salary: { v: 900000 } } });
    Object.assign(term('e3'), { noAvg: 1 });
    add('Предельная база, средняя не применяется', M);
    add('Предельная база, предел прошлого месяца', N);

    reset();
    const cps = CPS.filter((c) => !noSvc(c) && inService(c, M));
    cps.slice(0, 6).forEach((c, i) =>
      MA.resp.push({
        cp: c.id,
        from: `2026-12-${10 + i}`,
        emp: ['e5', 'e3'][i % 2],
        was: c.resp,
      }),
    );
    MA.fired.e5 = { date: '2026-12-18', days: 7 };
    Object.assign(term('e3'), { hired: '2026-12-03' });
    MA.prems.push(
      { id: 'x1', emp: 'e3', m: N, sum: 1500, why: 'Каждый месяц', every: 1 },
      { id: 'x2', emp: 'e3', m: N, sum: 900, why: 'До ноября', every: 1, till: N },
      { id: 'x3', emp: 'e4', m: M, sum: -9000, why: 'Ошибка в отчёте' },
      { id: 'x4', emp: 'e2', m: M, sum: -5000, why: 'Перерасчёт', corr: 1 },
      { id: 'x5', emp: 'w1', m: M, sum: -99000, why: 'Больше начисленного', corr: 1 },
    );
    add('Смена ответственного, увольнение, приём, премии и корректировки', M);

    reset();
    const done = REPORTS.filter((r) => r.status === 'Сдан' && maSubDay(r).slice(0, 7) === M);
    const open = REPORTS.find((r) => r.status !== 'Сдан');
    maSheet(N).rows[1].reps = [
      { r: done[0].id, v: 300 },
      { r: open.id, v: 300 },
    ];
    MA.terms.forEach((x) => (x.met.rep = { v: 300 }));
    add('За отчёт платим один раз, возвращённый вычитается', M);

    reset();
    MA.sheets = [];
    maCalcSave(M);
    maSheet(M).cfg = { off: ['e5'], met: { e3: ['fee'], e4: ['prem'] } };
    add('Настройка документа', M);

    reset();
    maSheet(N).rows = maBuild(N);
    Object.assign(term('e3'), { hired: '2026-12-21' });
    MA.fired.e4 = { date: '2026-12-10', days: 0 };
    MA.abs.push({
      id: 'ab9',
      emp: 'e2',
      kind: 'sick',
      from: '2026-12-01',
      to: '2026-12-31',
      sum: 5000,
    });
    MA.vac.e2 = { left: 0, avg: 0 };
    add('Доплата с начала года, договор меньше 15 дней, весь месяц на больничном', M);

    // Остатки, налог и взносы — на двух утверждённых документах с лишним авансом.
    reset();
    maCalcSave(M);
    const dec = maSheet(M);
    dec.st = 'ok';
    MA.outs.push({
      id: 'z1',
      m: N,
      kind: 'pay',
      acc: 'cash',
      date: '2026-12-04',
      items: { e4: 3000 },
    });
    MA.outs.push({
      id: 'z2',
      m: M,
      kind: 'pay',
      acc: 'cash',
      date: '2026-12-30',
      items: { e2: 1000 },
    });
    const DAYS = ['2026-11-15', '2026-11-30', '2026-12-17', '2026-12-30', '2026-12-31'];
    const ids = maPeople().map((p) => p.id);
    const tax = maPayTax().map((x) => ({
      kind: x.k,
      month: x.m,
      sum: t(x.sum),
      left: t(x.left),
      due: x.due,
    }));
    MA.holds.push({ id: 'h1', emp: 'e4', m: N, to: M, why: 'advance', sum: 500 });
    const balances = {
      sheets: MA.sheets.map((s) => ({
        month: s.m,
        status: s.st === 'ok' ? 'ok' : 'draft',
        rows: s.rows.map((r) => ({
          personId: r.emp,
          ...Object.fromEntries(['net', 'soc', 'tax', 'firm', 'top'].map((k) => [k, t(r[k])])),
        })),
      })),
      outs: MA.outs
        .filter((o) => !o.del)
        .flatMap((o) =>
          Object.entries(o.items).map(([personId, sum]) => ({
            personId,
            month: o.m,
            kind: o.kind,
            date: o.date,
            sum: t(sum),
          })),
        ),
      withheld: MA.holds.map((h) => ({
        personId: h.emp,
        fromMonth: h.m,
        month: h.to,
        sum: t(h.sum),
      })),
      payments: MA.taxp
        .filter((x) => !x.del)
        .map((x) => ({ month: x.m, kind: x.kind, sum: t(x.sum) })),
      rows: MA.sheets.flatMap((s) =>
        s.rows.map((r) => ({
          month: s.m,
          personId: r.emp,
          left: t(maLeft(r, s.m)),
          over: t(maOver(r.emp, s.m)),
          max: t(maHoldMax(r, s.m)),
          advance: t(maAdvOf(r, s.m)),
        })),
      ),
      status: MA.sheets.map((s) => [s.m, maSheetSt(s)]),
      balance: DAYS.map((d) => ({
        day: d,
        people: ids.map((id) => [id, t(maEmpBal(id, d))]),
      })),
      tax,
    };
    reset();
    return {
      holidays: [N, M, '2027-01'].flatMap((m) => maDays(m).filter((d) => !isWorking(d))),
      cases,
      balances,
    };
    /* eslint-enable no-undef */
  });
  const file = fileURLToPath(
    new URL('packages/domain/src/mgmt/payroll/__fixtures__/payroll.json', root),
  );
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    await format(JSON.stringify(out), { ...(await resolveConfig(file)), filepath: file }),
  );
  console.log(`Случаев: ${out.cases.length}`, out.cases.map((c) => c.rows.length).join(' '));
} finally {
  await browser.close();
}
