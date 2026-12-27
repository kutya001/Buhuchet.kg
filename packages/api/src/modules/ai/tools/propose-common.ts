import { aiContractorsByInn, type AiProposalLineInput, type Tx } from '@buhuchet/db';
import { AI_PROPOSAL_LINES_MAX } from '@buhuchet/shared';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Tr } from '../tool';

export { AI_PROPOSAL_LINES_MAX };

/** ИНН от ИИ: в файлах он бывает с пробелами и потерянным нулём впереди — ноль ИИ возвращает сам. */
export const innArg = z
  .string()
  .trim()
  .regex(/^\d{14}$/, 'ИНН — 14 цифр')
  .describe('ИНН контрагента, 14 цифр строкой, с нулём впереди');

export interface InnContractor {
  id: string;
  name: string;
  inn: string;
}

/**
 * Контрагенты строк по ИНН: только из области сотрудника и не из архива. Чужой и несуществующий ИНН — одна и
 * та же причина: по ответу не узнать, что контрагент есть у другого сотрудника.
 */
export async function contractorsOf(
  tx: Tx,
  inns: readonly string[],
  scope: SQL | undefined,
  t: Tr,
): Promise<(inn: string) => InnContractor | string> {
  const rows = await aiContractorsByInn(tx, [...new Set(inns)], scope);
  const byInn = new Map(rows.map((r) => [r.inn, r]));
  return (inn) => {
    const cp = byInn.get(inn);
    if (!cp) return t('ai.prop.skip.inn', { инн: inn });
    return cp.archived ? t('ai.prop.skip.archived', { кто: cp.name }) : cp;
  };
}

/**
 * Невидимые знаки и знаки смены направления: в окне одобрения их не видно, поэтому и записывать их нельзя.
 * Нулевой знак сюда не входит: на него — отказ.
 */
const HIDDEN =
  // eslint-disable-next-line no-control-regex
  /[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

/** Текст от ИИ: нулевой знак PostgreSQL не хранит — отказ со схемой, а не ошибка базы. */
export const aiText = (max: number) =>
  z
    .string()
    .overwrite((s) => s.replace(HIDDEN, ''))
    .trim()
    .max(max)
    .refine((s) => !s.includes('\u0000'), 'Недопустимый знак в тексте');

/**
 * Одну и ту же запись назвали дважды: какая строка верна, решает человек, — не входит ни одна. Возвращает
 * true, если запись уже встречалась; строку, вошедшую раньше, убирает.
 */
export function onlyOnce(lines: AiProposalLineInput[]) {
  const seen = new Map<string, 'one' | 'many'>();
  return (key: string, entityId: string, onTwice: () => void): boolean => {
    const was = seen.get(key);
    seen.set(key, was ? 'many' : 'one');
    if (!was) return false;
    if (was === 'one') {
      const at = lines.findIndex((l) => l.entityId === entityId);
      if (at >= 0) lines.splice(at, 1);
      onTwice();
    }
    return true;
  };
}

/** Сравнение названий от ИИ с названиями на платформе: без регистра, кавычек и лишних пробелов. */
export const sameName = (a: string, b: string) => plain(a) === plain(b);
const plain = (s: string) =>
  s
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[«»"']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
