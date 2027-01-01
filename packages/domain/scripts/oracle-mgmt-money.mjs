// Эталон для денег фирмы («Учёт»): расходы, долги и авансы поставщикам, раскладка по месяцам, движение
// денег, остатки счетов, доходы и расходы по месяцам, линия остатка (прототип modules/mgmt-core.js
// `maPaid`, `maExpLeft`, `maExpSt`, `maSupAdv`, `maSupDebt`, `maExpIn`, `maLedger`, `maBal`; mgmt-main.js
// `maInc`, `maOut`, `maOpRows`). Данные — demoDB.json с добавленными частичной оплатой, переплатой,
// зачётом аванса, раскладкой и возвратом; суммы — в тыйынах. Скилл prototype-oracle, способ 2:
//   python3 spec/prototype/build.py (собирает dist/prototype.html), затем
//   node packages/domain/scripts/oracle-mgmt-money.mjs <путь к dist/demo.html>
// Пишет packages/domain/src/mgmt/money/__fixtures__/money.json.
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
await tab.goto(pathToFileURL(resolve(page)).href);
await tab.waitForFunction(() => typeof maLedger === 'function');
const data = await tab.evaluate(() => {
  /* global MA, TODAY, maAccs, maLedger, maBal, maExps, maPaid, maExpLeft, maExpOver, maExpSt, maSupAdv,
     maSupDebt, maExpIn, maInc, maOut, maOpRows, maOpKind, maStart, maR2, addMonths, lastDay, ym, S, EMP */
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
  MA.sups.push({ id: 'spx', name: 'Проверка' });
  exp('x1', 10000, {
    due: '2026-12-15',
    pays: [{ id: 'x1p', date: '2026-12-12', acc, sum: 3333.33 }],
  });
  exp('x2', 5000, {
    due: '2027-02-01',
    pays: [{ id: 'x2p', date: '2026-12-13', acc, sum: 7000.5 }],
  });
  exp('x3', 1500, {
    due: '2027-01-05',
    pays: [{ id: 'x3p', date: '2026-12-14', acc: 'adv', sum: 1200 }],
  });
  exp('x4', 1000, {
    spread: 3,
    month: '2026-11',
    pays: [{ id: 'x4p', date: '2026-11-20', acc: 'cash', sum: 1000 }],
  });
  exp('x5', 777.77, {
    spread: 12,
    pays: [{ id: 'x5p', date: '2026-12-20', acc, sum: 777.77, del: { by: 'e1' } }],
  });
  const t = (n) => Math.round(n * 100);
  const L = maLedger();
  const months = [0, 1, 2, 3].map((k) => addMonths('2026-11', k));
  const all = maAccs().map((a) => a.id);
  const key = new Map(
    all.map((id, i) => [id, id === 'cash' || id === 'owner' ? id : `acc-${i + 1}`]),
  );
  const k = (id) => (id ? (key.get(id) ?? id) : '');
  const sum = (m, f) =>
    t(Math.abs(maR2(L.filter((x) => ym(x.d) === m && f(x)).reduce((a, x) => a + x.sum, 0))));
  return {
    today: TODAY,
    startsOn: maStart(),
    openings: Object.fromEntries(all.map((id) => [k(id), t(MA.acc0[id] || 0)])),
    ledger: L.map((x) => ({ date: x.d, account: k(x.acc), sum: t(x.sum), group: x.g })),
    balances: all.flatMap((id) =>
      [null, '2026-11-30', '2026-12-15', lastDay('2026-12')].map((till) => ({
        account: k(id),
        till,
        balance: t(maBal(id, L, till ?? undefined)),
      })),
    ),
    months: months.map((m) => ({ month: m, income: sum(m, maInc), expense: sum(m, maOut) })),
    ops: { rows: maOpRows(L).length, kinds: maOpRows(L).map(maOpKind) },
    expenses: maExps().map((e) => ({
      id: e.id,
      supplier: e.sup || null,
      amount: t(e.sum),
      dueOn: e.due || null,
      month: e.month,
      spread: e.spread || 1,
      beforeStart: !!e.old,
      payments: e.pays
        .filter((p) => !p.del)
        .map((p) => ({ amount: t(p.sum), fromAdvance: p.acc === 'adv' })),
      want: {
        paid: t(maPaid(e)),
        left: t(maExpLeft(e)),
        overdue: maExpOver(e),
        status: { 'Не оплачен': 'unpaid', 'Оплачен частично': 'part', Оплачен: 'paid' }[maExpSt(e)],
        shares: Object.fromEntries(
          Array.from({ length: 15 }, (_, i) => addMonths('2026-10', i)).map((m) => [
            m,
            t(maExpIn(e, m)),
          ]),
        ),
      },
    })),
    suppliers: MA.sups.map((s) => ({
      id: s.id,
      debt: t(maSupDebt(s.id)),
      advance: t(maSupAdv(s.id)),
    })),
  };
});
await browser.close();
const out = fileURLToPath(new URL('../src/mgmt/money/__fixtures__/money.json', import.meta.url));
writeFileSync(
  out,
  await format(JSON.stringify(data), { ...(await resolveConfig(out)), parser: 'json' }),
);
console.log(
  `${out}: ${data.ledger.length} движений, ${data.expenses.length} расходов, сегодня ${data.today}`,
);
