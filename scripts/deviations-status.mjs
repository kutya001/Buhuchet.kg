#!/usr/bin/env node
// Статус пунктов docs/deviations.md (аудит 06.12, Н-72; docs/decisions.md п. Ф-15).
// У каждого пункта вторая строка — «- Статус: так задумано.», «- Статус: долг — что осталось.» или
// «- Статус: закрыто — чем закрыто.»
//   node scripts/deviations-status.mjs --check  — у каждого пункта есть статус из трёх (входит в
//                                                 pnpm check:acceptance, а значит в CI);
//   node scripts/deviations-status.mjs          — сводка открытого долга для отчёта этапа (Markdown).

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEVIATION_STATUSES = ['так задумано', 'долг', 'закрыто'];

/** Пункты файла: номер, заголовок, статус (или null) и пояснение статуса. Шаблон в начале файла пропускается. */
export function parseDeviations(text) {
  const items = [];
  const lines = text.split('\n');
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.startsWith('```')) inFence = !inFence;
    if (inFence) continue;
    const m = /^## ([^\s.]+)\.\s+(.*)$/.exec(line);
    if (!m) continue;
    const item = { num: m[1], title: m[2], line: i + 1, status: null, note: '', second: false };
    for (let j = i + 1; j < lines.length && !lines[j].startsWith('## '); j += 1) {
      const s = /^- Статус:\s*(.+?)\s*$/.exec(lines[j]);
      if (!s) continue;
      const value = s[1].replace(/\.$/, '');
      const [kind, ...rest] = value.split(' — ');
      item.status = kind.trim();
      item.note = rest.join(' — ').trim();
      // правило п. Ф-15: статус — вторая строка, сразу под заголовком
      item.second = j === i + 1;
      break;
    }
    items.push(item);
  }
  return items;
}

/** Ошибки проверки: пункт без статуса, статус не второй строкой, не из трёх, «долг» без пояснения. */
export function checkDeviationStatuses(text) {
  const problems = [];
  for (const it of parseDeviations(text)) {
    if (!it.status) problems.push(`строка ${it.line}: п. ${it.num} — нет строки «- Статус: …»`);
    else if (!it.second)
      problems.push(
        `строка ${it.line}: п. ${it.num} — «- Статус: …» должна быть второй строкой, сразу под заголовком`,
      );
    else if (!DEVIATION_STATUSES.includes(it.status))
      problems.push(
        `строка ${it.line}: п. ${it.num} — статус «${it.status}», допустимы: ${DEVIATION_STATUSES.join(', ')}`,
      );
    else if (it.status === 'долг' && !it.note)
      problems.push(
        `строка ${it.line}: п. ${it.num} — у «долг» нужно пояснение: «долг — что осталось»`,
      );
  }
  return problems;
}

/** Сводка открытого долга (Markdown) — раз в этап в отчёт заказчику (скилл `combined-build`). */
export function debtSummary(text) {
  const items = parseDeviations(text);
  const debt = items.filter((it) => it.status === 'долг');
  const count = (s) => items.filter((it) => it.status === s).length;
  const head = `Отклонений: ${items.length} — так задумано ${count('так задумано')}, долг ${debt.length}, закрыто ${count('закрыто')}.`;
  if (!debt.length) return `${head}\n\nОткрытого долга нет.\n`;
  return `${head}\n\nОткрытый долг:\n${debt.map((it) => `- п. ${it.num}. ${it.title} — ${it.note}`).join('\n')}\n`;
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = readFileSync(path.join(root, 'docs/deviations.md'), 'utf8');
  if (process.argv.includes('--check')) {
    const problems = checkDeviationStatuses(text);
    if (problems.length) {
      console.error(
        `docs/deviations.md: ${problems.length} пунктов без верного статуса:\n${problems.join('\n')}`,
      );
      process.exit(1);
    }
    console.log(`docs/deviations.md: статус есть у всех ${parseDeviations(text).length} пунктов.`);
  } else {
    process.stdout.write(debtSummary(text));
  }
}
