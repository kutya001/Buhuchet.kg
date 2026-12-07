import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkDeviationStatuses, debtSummary, parseDeviations } from './deviations-status.mjs';

const FILE = `# Расхождения

\`\`\`
## <буква потока>-N. <Модуль>: <коротко>
- Статус: так задумано | долг — что осталось | закрыто — чем
\`\`\`

## 1. Вход: одно
- Статус: так задумано.
- ТЗ: …

## А-2. Деньги: другое
- Статус: долг — сделать при переезде на VPS.

## Б-3. Снятое
- Статус: закрыто — снято 07.12.
`;

test('пункты и статусы читаются, шаблон в начале пропускается (Н-72)', () => {
  assert.deepEqual(
    parseDeviations(FILE).map((it) => [it.num, it.status, it.note]),
    [
      ['1', 'так задумано', ''],
      ['А-2', 'долг', 'сделать при переезде на VPS'],
      ['Б-3', 'закрыто', 'снято 07.12'],
    ],
  );
  assert.deepEqual(checkDeviationStatuses(FILE), []);
});

test('без статуса, чужой статус и «долг» без пояснения — ошибки проверки', () => {
  const bad = `## 1. Без статуса\n- ТЗ: …\n\n## 2. Чужой\n- Статус: потом.\n\n## 3. Долг\n- Статус: долг.\n\n## 4. Низко\n- ТЗ: …\n- Статус: так задумано.\n`;
  const problems = checkDeviationStatuses(bad);
  assert.equal(problems.length, 4);
  assert.match(problems[3], /п\. 4 — «- Статус: …» должна быть второй строкой/);
  assert.match(problems[0], /п\. 1 — нет строки/);
  assert.match(problems[1], /п\. 2 — статус «потом»/);
  assert.match(problems[2], /п\. 3 — у «долг» нужно пояснение/);
});

test('сводка открытого долга называет только пункты «долг»', () => {
  const s = debtSummary(FILE);
  assert.match(s, /Отклонений: 3 — так задумано 1, долг 1, закрыто 1\./);
  assert.match(s, /- п\. А-2\. Деньги: другое — сделать при переезде на VPS/);
  assert.doesNotMatch(s, /Б-3/);
});
